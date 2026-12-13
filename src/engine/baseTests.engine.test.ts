import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { EngineEvent } from '../shared/api'
import type { Ticket } from '../shared/domain'
import { runGit } from './git/git'
import { FakeClock } from './holds/clock'
import { type HomePaths } from './home'
import { createEngine, type Engine } from './index'
import { makeRepo } from './intake/testBoard'
import { FakeRuntime, type FakeStep } from './runtime/fakeRuntime'
import type { ExecFn } from './runtime/resolveClaude'
import type { SetupCommandRequest, SetupCommandResult } from './setup/setupCommand'
import { eventually } from './testWait'
import { testHome } from './testFixtures'

// Each test starts an engine over a real repository: allow for a loaded machine.
vi.setConfig({ testTimeout: 30_000 })

const migrationsDir = path.join(import.meta.dirname, 'db', 'migrations')
const exec: ExecFn = async () => ({ code: 1, stdout: '', stderr: 'no claude here' })

let tmp: string
let repoPath: string
let paths: HomePaths
let engines: Engine[]

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-base-tests-'))
  repoPath = await makeRepo(path.join(tmp, 'repo'))
  paths = await testHome(path.join(tmp, 'home'))
  engines = []
})

afterEach(async () => {
  for (const e of engines) await e.dispose()
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const JUNIT = '<testsuites><testsuite><testcase classname="math" name="adds"/><testcase classname="math" name="divides"><failure/></testcase></testsuite></testsuites>'

/** Stands in for the shell: writes the results file the command names, as a failing JUnit run does. */
async function fakeCommand(req: SetupCommandRequest): Promise<SetupCommandResult> {
  const file = /"([^"]+\.xml)"/.exec(req.command)?.[1]
  if (file) await fs.writeFile(file, JUNIT)
  return { exitCode: 1, timedOut: false, aborted: false, tail: [] }
}

async function makeEngine(
  script: FakeStep[],
  opts: { developer?: boolean; commands?: (req: SetupCommandRequest) => Promise<SetupCommandResult>; orchestrator?: FakeStep[] } = {}
): Promise<{ engine: Engine; runtime: FakeRuntime; events: EngineEvent[]; clock: FakeClock }> {
  const runtime = new FakeRuntime(script, opts.orchestrator ? { orchestrator: opts.orchestrator } : {})
  const clock = new FakeClock(new Date())
  const engine = await createEngine({
    paths,
    migrationsDir,
    runtime,
    git: runGit,
    exec,
    developerFromEnv: opts.developer ?? true,
    baseTests: { commands: opts.commands ?? fakeCommand, timer: clock }
  })
  engines.push(engine)
  const events: EngineEvent[] = []
  engine.on((e) => events.push(e))
  await engine.invoke('workspace.open', repoPath)
  return { engine, runtime, events, clock }
}

const newTicket = (engine: Engine, title: string): Promise<Ticket> =>
  engine.invoke('ticket.create', { title, intent: `Do ${title}`, spec: '', criteria: [], labels: [], column: 'ready' })

async function recordRun(engine: Engine): Promise<void> {
  await engine.invoke('workspace.setTestCommands', [{ name: 'Unit', command: 'run --out <results>', format: 'junit-xml' }])
  await engine.invoke('workspace.runBaseTests')
  await eventually(async () => expect((await engine.invoke('workspace.baseTests')).summary).not.toBeNull(), { timeout: 15_000 })
}

describe('base branch tests', () => {
  test('a manual run records the failing test, and the view and the Workspace settings read it back', async () => {
    const { engine, events } = await makeEngine([{ emit: { kind: 'session', sessionId: 's' } }, { waitForSend: true }])
    expect((await engine.invoke('workspace.baseTests')).summary).toBeNull()
    await recordRun(engine)

    const view = await engine.invoke('workspace.baseTests')
    expect(view.summary!.knownFailures).toMatchObject([{ command: 'Unit', test: 'math > divides', intermittent: false }])
    expect(view.results[0]).toMatchObject({ name: 'Unit', exitCode: 1, failures: ['math > divides'] })
    expect(events.some((e) => e.type === 'baseTests.changed')).toBe(true)
    // It ran in the engine's own baseline folder, which is a worktree of the repository.
    expect((await fs.stat(path.join(paths.baselines, (await engine.invoke('workspace.get'))!.slug, 'r', 'README.md'))).isFile()).toBe(true)
  })

  test('the commands are refused for a bad list and the run for none', async () => {
    const { engine } = await makeEngine([{ waitForSend: true }])
    await expect(engine.invoke('workspace.setTestCommands', [{ name: 'Unit', command: 'no placeholder', format: 'junit-xml' }])).rejects.toThrow('<results>')
    await expect(engine.invoke('workspace.runBaseTests')).rejects.toThrow('Add a test command first')
  })

  test('a started role is told the known failure in its system prompt', async () => {
    const { engine, runtime } = await makeEngine([{ emit: { kind: 'session', sessionId: 's' } }, { waitForSend: true }])
    await recordRun(engine)
    const t = await newTicket(engine, 'Do it')
    await engine.invoke('agent.start', t.id)
    await eventually(() => expect(runtime.specs).toHaveLength(1), { timeout: 15_000 })
    const prompt = runtime.specs[0]!.appendSystemPrompt
    expect(prompt).toContain('## Known test results on the base branch')
    expect(prompt).toContain('- Unit: math > divides')
  })

  test('the orchestrator’s read tools and the intake read show the known failure', async () => {
    const { engine } = await makeEngine([{ waitForSend: true }])
    await recordRun(engine)
    const t = await newTicket(engine, 'Do it')
    const got = await engine.intake('get', { cwd: repoPath, number: t.number })
    expect(got.baseTests).toMatchObject({ base: expect.any(String), error: null, knownFailures: [{ command: 'Unit', test: 'math > divides', intermittent: false }] })
  })

  test('with Developer features off, briefs, the orchestrator and the intake say nothing about base tests; on again, all of it is back', async () => {
    const { engine, runtime } = await makeEngine([{ emit: { kind: 'session', sessionId: 's' } }, { waitForSend: true }], {
      developer: false,
      orchestrator: [{ emit: { kind: 'session', sessionId: 'orch' } }, { waitForSend: true }]
    })
    await engine.invoke('settings.setDeveloperFeatures', true)
    await recordRun(engine)
    const first = await newTicket(engine, 'One')
    const second = await newTicket(engine, 'Two')
    await engine.invoke('orchestrator.send', 'Hello')
    await eventually(() => expect(runtime.orchestratorSpecs).toHaveLength(1))
    const tools = runtime.orchestratorSpecs[0]!.tools
    const read = async () => ({
      list: await tools.listWorkspaces(),
      ticket: await tools.getTicket({ number: first.number }),
      intake: await engine.intake('get', { cwd: repoPath, number: first.number })
    })
    const on = await read()
    expect(on.list).toContain(' · base tests: 1 known failures')
    expect(on.ticket).toContain('## Known test results on')
    expect(on.intake.baseTests).toMatchObject({ knownFailures: [{ test: 'math > divides' }] })

    await engine.invoke('settings.setDeveloperFeatures', false)
    const off = await read()
    expect(off.list).not.toContain('base tests')
    expect(off.ticket).not.toContain('Known test results')
    expect(off.ticket).not.toContain('math > divides')
    expect(off.intake).not.toHaveProperty('baseTests')
    await engine.invoke('agent.start', first.id)
    await eventually(() => expect(runtime.specs).toHaveLength(1), { timeout: 15_000 })
    expect(runtime.specs[0]!.appendSystemPrompt).not.toContain('Known test results')
    expect((await engine.invoke('workspace.baseTests')).runs).toBe(1)

    await engine.invoke('settings.setDeveloperFeatures', true)
    const again = await read()
    expect(again.list).toContain(' · base tests: 1 known failures')
    expect(again.intake.baseTests).toEqual(on.intake.baseTests)
    await engine.invoke('agent.start', second.id)
    await eventually(() => expect(runtime.specs).toHaveLength(2), { timeout: 15_000 })
    expect(runtime.specs[1]!.appendSystemPrompt).toContain('## Known test results on the base branch')
  })

  test('removing the workspace removes its baseline worktree', async () => {
    const { engine } = await makeEngine([{ waitForSend: true }])
    await recordRun(engine)
    const ws = (await engine.invoke('workspace.get'))!
    const folder = path.join(paths.baselines, ws.slug)
    await engine.invoke('workspace.remove', ws.id)
    await expect(fs.access(folder)).rejects.toThrow()
    const list = await runGit(['worktree', 'list', '--porcelain'], repoPath)
    expect(list.stdout.match(/^worktree /gm)).toHaveLength(1)
  })

  test('with Developer features off no scheduled run starts and the saved commands are kept; turning them on runs', async () => {
    let calls = 0
    const { engine, clock } = await makeEngine([{ waitForSend: true }], {
      developer: false,
      commands: async (req) => {
        calls++
        return fakeCommand(req)
      }
    })
    expect((await engine.invoke('settings.get')).developerFeatures).toBe(false)
    await engine.invoke('workspace.setTestCommands', [{ name: 'Unit', command: 'run --out <results>', format: 'junit-xml' }])
    await clock.advance(10 * 60 * 1000)
    await clock.advance(10 * 60 * 1000)
    expect(calls).toBe(0)
    expect((await engine.invoke('workspace.baseTests')).runs).toBe(0)
    await expect(engine.invoke('workspace.runBaseTests')).rejects.toThrow('Developer features')

    await engine.invoke('settings.setDeveloperFeatures', true)
    await clock.advance(1)
    await eventually(async () => expect((await engine.invoke('workspace.baseTests')).runs).toBe(1), { timeout: 15_000 })
    expect(calls).toBeGreaterThan(0)
    expect((await engine.invoke('workspace.get'))!.testCommands).toHaveLength(1)
  })

  test('MAINBUS_DEVELOPER (developerFromEnv) turns the setting on and says so', async () => {
    const { engine } = await makeEngine([{ waitForSend: true }])
    expect(await engine.invoke('settings.get')).toMatchObject({ developerFeatures: true, developerFeaturesFromEnv: true })
    const off = await engine.invoke('settings.setDeveloperFeatures', false)
    expect(off).toMatchObject({ developerFeatures: true, developerFeaturesFromEnv: true })
  })
})

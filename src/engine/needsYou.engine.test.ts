import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { runGit } from './git/git'
import { FakeClock } from './holds/clock'
import { type HomePaths } from './home'
import { createEngine, type Engine } from './index'
import { makeRepo } from './intake/testBoard'
import { FakeRuntime, type FakeStep } from './runtime/fakeRuntime'
import type { ExecFn } from './runtime/resolveClaude'
import { testHome } from './testFixtures'
import { eventually } from './testWait'

// Each test starts an engine over a real repository: allow for a loaded machine.
vi.setConfig({ testTimeout: 30_000 })

const migrationsDir = path.join(import.meta.dirname, 'db', 'migrations')
const exec: ExecFn = async () => ({ code: 1, stdout: '', stderr: 'no claude here' })
const START = new Date('2026-11-02T09:00:00.000Z')
const MIN = 60_000

let tmp: string
let repoPath: string
let paths: HomePaths
let engines: Engine[]
let clock: FakeClock

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-needsyou-'))
  repoPath = await makeRepo(path.join(tmp, 'repo'))
  paths = await testHome(path.join(tmp, 'home'))
  engines = []
  clock = new FakeClock(START)
})

afterEach(async () => {
  for (const e of engines) await e.dispose()
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const turnEnd = (): FakeStep => ({ emit: { kind: 'turn_end', ok: true } })
const ASKING: FakeStep[] = [
  { emit: { kind: 'session', sessionId: 'role-sess' } },
  { callTool: 'askUser', args: { question: 'Which API?', options: ['Old API', 'New API'] } },
  turnEnd(),
  { waitForSend: true }
]
const PERMISSION: FakeStep[] = [
  { emit: { kind: 'session', sessionId: 'role-sess' } },
  { requestPermission: { toolName: 'Bash', input: { command: 'npm test' }, toolUseId: 'tool-1' } },
  { waitForSend: true }
]
const ORCHESTRATOR: FakeStep[] = [{ emit: { kind: 'session', sessionId: 's' } }, { waitForSend: true }]

async function start(script: FakeStep[], opts: { stuck?: boolean } = {}) {
  const runtime = new FakeRuntime(script, { orchestrator: ORCHESTRATOR })
  const engine = await createEngine({
    paths,
    migrationsDir,
    runtime,
    git: runGit,
    exec,
    clock,
    ...(opts.stuck ? { stuck: { timer: clock, newestChange: async () => null } } : {})
  })
  engines.push(engine)
  const workspace = await engine.invoke('workspace.open', repoPath)
  const create = (title = 'Login') => engine.invoke('ticket.create', { title, intent: 'Add a login form', spec: '', criteria: [], labels: [], column: 'ready' })
  const inbox = async () => (await engine.invoke('board.get')).needsYou
  const rail = async () => (await engine.invoke('workspace.summaries')).find((w) => w.id === workspace.id)!.needsYou
  return { engine, runtime, workspace, create, inbox, rail }
}

describe('the Needs you inbox', () => {
  test('a permission prompt is an item, and allowing it empties the inbox and the rail count', async () => {
    const { engine, create, inbox, rail } = await start(PERMISSION)
    const ticket = await create()
    await engine.invoke('agent.start', ticket.id)
    await eventually(async () => expect(await inbox()).toHaveLength(1))
    const [item] = await inbox()
    expect(item).toMatchObject({
      kind: 'permission', ticketId: ticket.id, number: ticket.number, role: 'Planner', actions: ['allow_once', 'always_allow', 'deny', 'later'],
      request: expect.objectContaining({ tool: 'Bash', command: 'npm test' })
    })
    expect(await rail()).toBe(1)

    await engine.invoke('decision.answer', item!.id, { kind: 'permission', choice: 'allow_once' }, 'board')
    await eventually(async () => expect(await inbox()).toEqual([]))
    expect(await rail()).toBe(0)
  })

  test('a question leaves the inbox when answered by option, deferred (and returns when brought back), or replied to', async () => {
    const { engine, create, inbox, rail } = await start(ASKING)
    const ticket = await create()
    await engine.invoke('agent.start', ticket.id)
    await eventually(async () => expect(await inbox()).toHaveLength(1))
    const [item] = await inbox()
    expect(item).toMatchObject({ kind: 'question', question: 'Which API?', options: ['Old API', 'New API'], actions: ['option', 'reply', 'later'] })

    await engine.invoke('decision.defer', item!.id, new Date(START.getTime() + 24 * 60 * MIN).toISOString())
    expect(await inbox()).toEqual([])
    expect(await rail()).toBe(0)
    await engine.invoke('decision.bringBack', item!.id)
    expect(await inbox()).toHaveLength(1)
    expect(await rail()).toBe(1)

    await engine.invoke('decision.answer', item!.id, { kind: 'option', index: 1 }, 'board')
    await eventually(async () => expect(await inbox()).toEqual([]))
    expect(await rail()).toBe(0)
  })

  test('replying with a message settles the question', async () => {
    const { engine, create, inbox } = await start(ASKING)
    const ticket = await create()
    await engine.invoke('agent.start', ticket.id)
    await eventually(async () => expect(await inbox()).toHaveLength(1))
    await engine.invoke('agent.send', ticket.id, 'Use the new one')
    await eventually(async () => expect(await inbox()).toEqual([]))
  })

  test('a human-owned ticket has no Needs you lane to be put in, and is not counted', async () => {
    const { engine, create, inbox, rail } = await start(ASKING)
    const ticket = await create()
    await engine.invoke('agent.start', ticket.id)
    await eventually(async () => expect(await inbox()).toHaveLength(1))
    const mine = await create('Write the post')
    await engine.invoke('ticket.setOwner', mine.id, 'human')
    await expect(engine.invoke('ticket.move', mine.id, 'needs_you')).rejects.toThrow(/no such lane/)
    expect(await inbox()).toHaveLength(1)
    expect(await rail()).toBe(1)
  })

  test('a failed run is not an item', async () => {
    const failing: FakeStep[] = [
      { emit: { kind: 'turn_end', ok: false, error: 'API Error: 500' } },
      { emit: { kind: 'turn_end', ok: false, error: 'API Error: 529 overloaded' } },
      { waitForSend: true }
    ]
    const { engine, create, inbox, rail } = await start(failing)
    const ticket = await create()
    await engine.invoke('agent.start', ticket.id)
    await eventually(async () => {
      const t = (await engine.invoke('board.get')).tickets.find((x) => x.id === ticket.id)!
      expect(t.state.agentStatus).toBe('failed')
    })
    expect(await inbox()).toEqual([])
    expect(await rail()).toBe(0)
  })
})

describe('a stuck suggestion', () => {
  const failing = (n: number): FakeStep[] => [
    { emit: { kind: 'tool_call', id: `t${n}`, name: 'Bash', input: { command: 'npm test' } } },
    { emit: { kind: 'tool_result', id: `t${n}`, ok: false, summary: 'timed out' } }
  ]
  const STUCK: FakeStep[] = [
    { emit: { kind: 'session', sessionId: 'role-sess' } },
    ...[1, 2, 3, 4, 5].flatMap(failing),
    { waitForSend: true },
    { emit: { kind: 'message', text: 'Checking the fixtures.' } },
    { waitForSend: true }
  ]
  const MESSAGE = 'Timeouts are ruled out; check the shared fixtures instead.'

  async function stuck() {
    const s = await start(STUCK, { stuck: true })
    const ticket = await s.create()
    await s.engine.invoke('agent.start', ticket.id)
    await s.runtime.started(1)
    await eventually(async () =>
      expect((await s.engine.invoke('thread.get', ticket.id)).events.filter((e) => e.event.kind === 'tool_result')).toHaveLength(5)
    )
    await s.engine.invoke('orchestrator.send', 'Login looks stuck')
    await eventually(() => expect(s.runtime.orchestratorSpecs).toHaveLength(1))
    await clock.advance(3 * MIN)
    const tools = s.runtime.orchestratorSpecs[0]!.tools
    const propose = () => tools.proposeRedirect({ ticket: ticket.number, message: MESSAGE, evidence: 'The same command failed five times' })
    return { ...s, ticket, propose }
  }

  test('appears with the episode evidence and the message, and Send it delivers the message and removes it', async () => {
    const { engine, runtime, inbox, rail, propose } = await stuck()
    expect(await inbox()).toEqual([])
    await propose()
    const [item] = await inbox()
    expect(item).toMatchObject({
      kind: 'stuck', role: 'Planner', message: MESSAGE, reason: 'The same command failed five times',
      evidence: expect.arrayContaining([expect.stringContaining('Bash failed 5 times')]), actions: ['send_it', 'edit_first', 'ignore']
    })
    expect(await rail()).toBe(1)

    await engine.invoke('proposal.confirm', (item as { proposalId: string }).proposalId)
    await eventually(() => expect(runtime.sent).toContain(MESSAGE))
    expect(await inbox()).toEqual([])
    expect(await rail()).toBe(0)
  })

  test('Edit first delivers the edited text', async () => {
    const { engine, runtime, inbox, propose } = await stuck()
    await propose()
    const [item] = await inbox()
    await engine.invoke('proposal.confirm', item!.id, { message: 'Look at the fixtures only.' })
    await eventually(() => expect(runtime.sent).toContain('Look at the fixtures only.'))
    expect(await inbox()).toEqual([])
  })

  test('Ignore removes it without sending anything', async () => {
    const { engine, runtime, inbox, propose } = await stuck()
    await propose()
    const [item] = await inbox()
    await engine.invoke('proposal.reject', item!.id)
    expect(await inbox()).toEqual([])
    expect(runtime.interrupted).toEqual([])
  })
})

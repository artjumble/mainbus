import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { EngineEvent } from '../../shared/api'
import { LOGIN_PAUSE_REASON, LOGIN_RESUME_TEXT } from '../../shared/login'
import { USAGE_PAUSED_PREFIX } from '../../shared/usage'
import { runGit } from '../git/git'
import { FakeClock } from '../holds/clock'
import { type HomePaths } from '../home'
import { createEngine, type Engine } from '../index'
import { makeRepo } from '../intake/testBoard'
import { QUEUE_HELD_LOGIN } from '../orchestrator/session'
import { FakeRuntime, type FakeStep } from '../runtime/fakeRuntime'
import type { ExecFn } from '../runtime/resolveClaude'
import type { RunSpec } from '../runtime/types'
import { eventually } from '../testWait'
import { testHome } from '../testFixtures'

vi.setConfig({ testTimeout: 30_000 })

const waitFor: typeof vi.waitFor = (fn, options) => eventually(fn, { timeout: 10_000, ...(typeof options === 'object' ? options : {}) })

const migrationsDir = path.join(import.meta.dirname, '..', 'db', 'migrations')
const START = new Date('2026-11-02T09:00:00.000Z')
const CHECK_MS = 60_000
const AUTH_ERROR = 'Failed to authenticate: this login reached its time limit'

let tmp: string
let repoPath: string
let paths: HomePaths
let engines: Engine[]
let clock: FakeClock
let loggedIn: boolean
let authChecks: number

/** A fake `claude`: it is found and has a version; `auth status` succeeds only while `loggedIn`. Never touches a real login. */
const exec: ExecFn = async (_file, args) => {
  if (args[0] === 'auth') {
    authChecks++
    return loggedIn ? { code: 0, stdout: 'ok', stderr: '' } : { code: 1, stdout: '', stderr: 'not logged in' }
  }
  if (args[0] === '--version') return { code: 0, stdout: '2.0.0', stderr: '' }
  return { code: 0, stdout: 'C:\\bin\\claude.exe', stderr: '' }
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-login-'))
  repoPath = await makeRepo(path.join(tmp, 'repo'))
  paths = await testHome(path.join(tmp, 'home'))
  engines = []
  clock = new FakeClock(START)
  loggedIn = false
  authChecks = 0
})

afterEach(async () => {
  for (const e of engines) await e.dispose()
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const session = (id: string): FakeStep => ({ emit: { kind: 'session', sessionId: id } })

/** Ticket A's turn fails on the login when it is sent a message; the others just work; a resumed session waits quietly. */
function script(spec: RunSpec): FakeStep[] {
  if (spec.resumeSessionId) return [session(spec.resumeSessionId), { waitForSend: true }]
  const id = `sess-${path.basename(spec.cwd)}`
  if (!spec.cwd.endsWith('-a')) return [session(id), { waitForSend: true }]
  return [session(id), { waitForSend: true }, { emit: { kind: 'turn_end', ok: false, error: AUTH_ERROR } }, { waitForSend: true }]
}

async function makeEngine(runtime: FakeRuntime): Promise<{ engine: Engine; events: EngineEvent[] }> {
  const engine = await createEngine({ paths, migrationsDir, runtime, git: runGit, exec, clock, loginCheckMs: CHECK_MS, stuck: { timer: clock, newestChange: async () => null } })
  engines.push(engine)
  if (!(await engine.invoke('workspace.get'))) await engine.invoke('workspace.open', repoPath)
  const events: EngineEvent[] = []
  engine.on((e) => events.push(e))
  return { engine, events }
}

const board = async (engine: Engine) => (await engine.invoke('board.get')).tickets
const stateOf = async (engine: Engine, title: string) => (await board(engine)).find((t) => t.title === title)!.state
const create = (engine: Engine, title: string) =>
  engine.invoke('ticket.create', { title, intent: 'x', spec: '', criteria: [], labels: [], column: 'ready' })

/** Two tickets, A and B, working; A is sent a message and its turn fails on the login, which pauses both. */
async function expired(runtime: FakeRuntime) {
  const { engine, events } = await makeEngine(runtime)
  const a = await create(engine, 'A')
  const b = await create(engine, 'B')
  await engine.invoke('agent.start', a.id)
  await engine.invoke('agent.start', b.id)
  await waitFor(() => expect(runtime.specs).toHaveLength(2))
  await engine.invoke('agent.send', a.id, 'go')
  await waitFor(async () => {
    expect(await stateOf(engine, 'A')).toMatchObject({ agentStatus: 'paused', pausedByLimit: true })
    expect(await stateOf(engine, 'B')).toMatchObject({ agentStatus: 'paused', pausedByLimit: true })
  })
  return { engine, events, a, b }
}

const expiredEvents = (events: EngineEvent[]) => events.filter((e) => e.type === 'login.changed' && e.state.kind === 'expired')

describe('an expired Claude login in the engine', () => {
  test('one failed turn pauses every agent without failing them, with one announced state, and nothing new starts', async () => {
    const runtime = new FakeRuntime(script)
    const { engine, events, a, b } = await expired(runtime)

    expect(await engine.invoke('login.get')).toMatchObject({ kind: 'expired', paused: 2 })
    // The usage limit is a different condition.
    expect(await engine.invoke('usage.get')).toEqual({ kind: 'ok' })
    expect(await stateOf(engine, 'A')).not.toMatchObject({ agentStatus: 'failed' })
    expect((await board(engine)).filter((t) => t.state.column === 'needs_you')).toEqual([])
    const since = new Set(expiredEvents(events).map((e) => (e.type === 'login.changed' && e.state.kind === 'expired' ? e.state.since : '')))
    expect(since.size).toBe(1)

    // A new start waits as Queued: no new agent runs.
    const c = await create(engine, 'C')
    await engine.invoke('agent.start', c.id)
    await engine.settled()
    expect(runtime.specs).toHaveLength(2)
    expect(await stateOf(engine, 'C')).toMatchObject({ agentStatus: 'queued' })
    // Every paused agent's thread says why, in the login's words and never as a usage limit.
    for (const t of [a, b]) {
      const notices = (await engine.invoke('thread.get', t.id)).events.flatMap((e) => (e.event.kind === 'notice' ? [e.event.text] : []))
      expect(notices).toContain(LOGIN_PAUSE_REASON)
      expect(notices.some((n) => n.startsWith(USAGE_PAUSED_PREFIX))).toBe(false)
    }
  })

  test('paused agents are never flagged as stuck while the login is expired, A whose turn failed included', async () => {
    const runtime = new FakeRuntime(script)
    const { engine, a, b } = await expired(runtime)
    // Well past the silence limit, with the login still signed out.
    for (let i = 0; i < 30; i++) await clock.advance(CHECK_MS)
    expect(await engine.invoke('login.get')).toMatchObject({ kind: 'expired' })
    for (const t of [a, b]) expect((await board(engine)).find((x) => x.id === t.id)!.stuck).toBeNull()
  })

  test('the login is checked now and then; once it works the agents resume in order with a note, the failed turn too, and C starts after', async () => {
    const runtime = new FakeRuntime(script)
    const { engine, events } = await expired(runtime)
    const c = await create(engine, 'C')
    await engine.invoke('agent.start', c.id)

    // Still signed out: the checks fail and nothing resumes.
    await clock.advance(CHECK_MS)
    await clock.advance(CHECK_MS)
    expect(runtime.specs).toHaveLength(2)
    expect(await engine.invoke('login.get')).toMatchObject({ kind: 'expired' })

    loggedIn = true
    await clock.advance(CHECK_MS)

    await waitFor(() => expect(runtime.specs).toHaveLength(4))
    for (const spec of runtime.specs.slice(2)) expect(spec.prompt.endsWith(LOGIN_RESUME_TEXT)).toBe(true)
    expect(runtime.specs.slice(2).map((s) => path.basename(s.cwd).replace(/^\d+-/, ''))).toEqual(['a', 'b'])
    await waitFor(async () => expect(await engine.invoke('login.get')).toEqual({ kind: 'ok' }))
    expect(events.filter((e) => e.type === 'login.changed').at(-1)).toEqual({ type: 'login.changed', state: { kind: 'ok' } })
    await waitFor(() => expect(runtime.specs).toHaveLength(5))
  })

  test("a login that status calls fine is only ended by the user's button, which checks right away", async () => {
    loggedIn = true
    const runtime = new FakeRuntime(script)
    const { engine } = await expired(runtime)
    await clock.advance(CHECK_MS * 3)
    expect(await engine.invoke('login.get')).toMatchObject({ kind: 'expired' })
    expect(runtime.specs).toHaveLength(2)

    expect(await engine.invoke('login.recheck')).toEqual({ kind: 'ok' })
    await waitFor(() => expect(runtime.specs).toHaveLength(4))
  })

  test('the button while still signed out keeps everything paused', async () => {
    const runtime = new FakeRuntime(script)
    const { engine } = await expired(runtime)
    expect(await engine.invoke('login.recheck')).toMatchObject({ kind: 'expired', paused: 2 })
    await engine.settled()
    expect(runtime.specs).toHaveLength(2)
    expect(authChecks).toBeGreaterThan(0)
  })

  test('the expired login and the paused agents survive a restart', async () => {
    const first = await expired(new FakeRuntime(script))
    await first.engine.dispose()

    const runtime2 = new FakeRuntime(script)
    const { engine } = await makeEngine(runtime2)
    await waitFor(async () => expect(await engine.invoke('login.get')).toMatchObject({ kind: 'expired', paused: 2 }))
    await engine.settled()
    expect(runtime2.specs).toHaveLength(0)

    loggedIn = true
    expect(await engine.invoke('login.recheck')).toEqual({ kind: 'ok' })
    await waitFor(() => expect(runtime2.specs).toHaveLength(2))
  })

  test("an orchestrator turn that fails on the login pauses the agents; queued messages are kept and sent after signing in", async () => {
    const runtime = new FakeRuntime(script, {
      orchestrator: [
        session('orch'),
        { waitForFile: 'release' },
        { emit: { kind: 'turn_end', ok: false, error: AUTH_ERROR } },
        { waitForSend: true },
        { emit: { kind: 'message', text: 'back' } },
        { emit: { kind: 'turn_end', ok: true } }
      ]
    })
    const { engine } = await makeEngine(runtime)
    const a = await create(engine, 'A')
    await engine.invoke('agent.start', a.id)
    await waitFor(() => expect(runtime.specs).toHaveLength(1))

    await engine.invoke('orchestrator.send', 'first')
    await engine.invoke('orchestrator.send', 'second')
    await fs.writeFile(path.join(paths.root, 'orchestrator', 'release'), 'go')

    await waitFor(async () => expect(await stateOf(engine, 'A')).toMatchObject({ agentStatus: 'paused', pausedByLimit: true }))
    await waitFor(async () => expect((await engine.invoke('orchestrator.get')).queue.held).toBe(QUEUE_HELD_LOGIN))
    expect((await engine.invoke('orchestrator.get')).queue.items.map((i) => i.text)).toEqual(['second'])

    // A message sent now waits too.
    await engine.invoke('orchestrator.send', 'third')
    expect((await engine.invoke('orchestrator.get')).queue.items.map((i) => i.text)).toEqual(['second', 'third'])
    expect(runtime.sent).toEqual([])

    loggedIn = true
    await engine.invoke('login.recheck')
    await waitFor(() => expect(runtime.sent.length).toBeGreaterThan(0))
    expect((await engine.invoke('orchestrator.get')).queue.held).toBeNull()
  })
})

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { EngineEvent } from '../../shared/api'
import { runGit } from '../git/git'
import { FakeClock } from '../holds/clock'
import { type HomePaths } from '../home'
import { createEngine, type Engine } from '../index'
import { makeRepo } from '../intake/testBoard'
import { FakeRuntime, type FakeStep } from '../runtime/fakeRuntime'
import type { ExecFn } from '../runtime/resolveClaude'
import { eventually } from '../testWait'
import { testHome } from '../testFixtures'

// Each test starts an engine over a real repository: allow for a loaded machine.
vi.setConfig({ testTimeout: 30_000 })

const migrationsDir = path.join(import.meta.dirname, '..', 'db', 'migrations')
const exec: ExecFn = async () => ({ code: 1, stdout: '', stderr: 'no claude here' })

const START = new Date('2026-11-02T09:00:00.000Z')

let tmp: string
let repoPath: string
let paths: HomePaths
let engines: Engine[]
let clock: FakeClock

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-owner-'))
  repoPath = await makeRepo(path.join(tmp, 'repo'))
  paths = await testHome(path.join(tmp, 'home'))
  engines = []
  clock = new FakeClock(START)
})

afterEach(async () => {
  for (const e of engines) await e.dispose()
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const session = (id: string): FakeStep => ({ emit: { kind: 'session', sessionId: id } })
const turnEnd = (): FakeStep => ({ emit: { kind: 'turn_end', ok: true } })
const WORKING: FakeStep[] = [session('role-sess'), { waitForSend: true }]
const FAILING: FakeStep[] = [session('role-sess'), { emit: { kind: 'turn_end', ok: false, error: 'API is down' } }, { emit: { kind: 'turn_end', ok: false, error: 'API is down' } }]
const HANDING_OFF: FakeStep[] = [session('role-sess'), { callTool: 'handoff', args: { summary: 'Did it', notesForNext: 'n' } }, turnEnd()]
const QUIET_ORCHESTRATOR: FakeStep[] = [session('orch'), turnEnd(), { waitForSend: true }]

async function makeEngine(role: FakeStep[] = WORKING, orchestrator: FakeStep[] = QUIET_ORCHESTRATOR) {
  const runtime = new FakeRuntime(role, { orchestrator })
  const events: EngineEvent[] = []
  const engine = await createEngine({ paths, migrationsDir, runtime, git: runGit, exec, clock })
  engine.on((e) => events.push(e))
  engines.push(engine)
  await engine.invoke('workspace.open', repoPath)
  return { engine, runtime, events }
}

const newTicket = (engine: Engine, title = 'Login', column: 'backlog' | 'ready' = 'ready', extra: object = {}) =>
  engine.invoke('ticket.create', { title, intent: `Do ${title}`, spec: '', criteria: [], labels: [], column, ...extra })
const ticketOf = async (engine: Engine, id: string) => (await engine.invoke('board.get')).tickets.find((t) => t.id === id)!
const humanTicket = async (engine: Engine, title = 'Mine', column: 'backlog' | 'ready' = 'ready', extra: object = {}) => {
  const t = await newTicket(engine, title, column, extra)
  await engine.invoke('ticket.setOwner', t.id, 'human')
  return t
}
const pendingStarts = async (engine: Engine) =>
  (await engine.invoke('orchestrator.get')).proposals.filter((p) => p.kind === 'start_lineup' && p.status === 'pending')
const wakes = async (engine: Engine) => (await engine.invoke('orchestrator.get')).events.filter((e) => e.event.kind === 'wake')


const LANES = ['backlog', 'ready', 'in_progress', 'review', 'done'] as const
const DERIVED = ['in_progress', 'needs_you', 'review'] as const

describe('a human-owned ticket can be put in any lane', () => {
  test('each of the five lanes can be set, from any other, and is shown', async () => {
    const { engine } = await makeEngine()
    const t = await humanTicket(engine)
    for (const lane of [...LANES, 'in_progress', 'backlog', 'review', 'ready'] as const) {
      await engine.invoke('ticket.move', t.id, lane)
      expect((await ticketOf(engine, t.id)).state.column).toBe(lane)
    }
  })

  test('the lane is kept over an engine restart', async () => {
    const first = await makeEngine()
    const t = await humanTicket(first.engine)
    await first.engine.invoke('ticket.move', t.id, 'review')
    await first.engine.dispose()
    engines.splice(engines.indexOf(first.engine), 1)
    const second = await makeEngine()
    expect((await ticketOf(second.engine, t.id)).state.column).toBe('review')
  })

  test('an agent ticket is refused In progress, Needs you and Review, and stays where it was', async () => {
    const { engine } = await makeEngine()
    const t = await newTicket(engine)
    for (const lane of DERIVED) {
      await expect(engine.invoke('ticket.move', t.id, lane)).rejects.toThrow(/comes from its runs/)
      expect((await ticketOf(engine, t.id)).state.column).toBe('ready')
    }
    await engine.invoke('ticket.move', t.id, 'backlog')
    expect((await ticketOf(engine, t.id)).state.column).toBe('backlog')
  })

  test('a lane that is not one is refused', async () => {
    const { engine } = await makeEngine()
    const t = await humanTicket(engine)
    await expect(engine.invoke('ticket.move', t.id, 'doing' as never)).rejects.toThrow()
    expect((await ticketOf(engine, t.id)).state.column).toBe('ready')
  })

  test('moving never starts an agent, proposes a start, wakes the orchestrator or records a run event', async () => {
    const { engine, runtime } = await makeEngine()
    const t = await humanTicket(engine)
    const wokenBefore = (await wakes(engine)).length
    for (const lane of [...LANES, 'review', 'in_progress'] as const) await engine.invoke('ticket.move', t.id, lane)
    expect(runtime.specs).toEqual([])
    expect(await pendingStarts(engine)).toEqual([])
    expect((await wakes(engine)).length).toBe(wokenBefore)
    expect((await ticketOf(engine, t.id)).branch).toBeNull()
  })

  test('Done keeps done_at, and leaving it clears it', async () => {
    const { engine } = await makeEngine()
    const t = await humanTicket(engine)
    await engine.invoke('ticket.move', t.id, 'done')
    expect((await ticketOf(engine, t.id)).doneAt).not.toBeNull()
    await engine.invoke('ticket.move', t.id, 'review')
    const back = await ticketOf(engine, t.id)
    expect(back.state.column).toBe('review')
    expect(back.doneAt).toBeNull()
  })

  test('an earlier run does not decide the lane of a ticket that became the user\'s', async () => {
    const { engine } = await makeEngine(HANDING_OFF)
    const t = await newTicket(engine)
    await engine.invoke('agent.start', t.id)
    await eventually(async () => expect((await ticketOf(engine, t.id)).state.column).toBe('review'))
    await engine.invoke('ticket.setOwner', t.id, 'human')
    // Converting keeps the lane it shows.
    expect((await ticketOf(engine, t.id)).state.column).toBe('review')
    await engine.invoke('ticket.move', t.id, 'backlog')
    expect((await ticketOf(engine, t.id)).state.column).toBe('backlog')
    await engine.invoke('ticket.move', t.id, 'in_progress')
    expect((await ticketOf(engine, t.id)).state.column).toBe('in_progress')
  })
})

describe('handing a ticket back to agents from a lane an agent owns', () => {
  test.each(['in_progress', 'review'] as const)('from %s it lands in Ready, can go to Backlog and starts', async (lane) => {
    const { engine, runtime } = await makeEngine()
    const t = await humanTicket(engine)
    await engine.invoke('ticket.move', t.id, lane)
    await engine.invoke('ticket.setOwner', t.id, 'agent')
    expect((await ticketOf(engine, t.id)).state.column).toBe('ready')
    await engine.invoke('ticket.move', t.id, 'backlog')
    await engine.invoke('ticket.move', t.id, 'ready')
    await engine.invoke('agent.start', t.id)
    await eventually(() => expect(runtime.specs).toHaveLength(1))
  })

  test('with a handed-off run behind it, it lands in Ready and derives from a new run again', async () => {
    const { engine, runtime } = await makeEngine(HANDING_OFF)
    const t = await newTicket(engine)
    await engine.invoke('agent.start', t.id)
    await eventually(async () => expect((await ticketOf(engine, t.id)).state.column).toBe('review'))
    await engine.invoke('ticket.setOwner', t.id, 'human')
    await engine.invoke('ticket.setOwner', t.id, 'agent')
    expect((await ticketOf(engine, t.id)).state.column).toBe('ready')
    await engine.invoke('ticket.move', t.id, 'backlog')
    expect((await ticketOf(engine, t.id)).state.column).toBe('backlog')
    const earlier = runtime.specs.length
    await engine.invoke('agent.start', t.id)
    await eventually(async () => expect(runtime.specs.length).toBeGreaterThan(earlier))
    await eventually(async () => expect((await ticketOf(engine, t.id)).state.column).toBe('review'))
  })

  test('with a failed run behind it (Needs you), converting puts it in In progress and handing back lands in Ready', async () => {
    const { engine } = await makeEngine(FAILING)
    const t = await newTicket(engine)
    await engine.invoke('agent.start', t.id)
    await eventually(async () => expect((await ticketOf(engine, t.id)).state.agentStatus).toBe('failed'))
    expect((await ticketOf(engine, t.id)).state.column).toBe('needs_you')
    await engine.invoke('ticket.setOwner', t.id, 'human')
    // The board has no Needs you lane for a ticket of the user's: it shows in In progress.
    expect((await ticketOf(engine, t.id)).state.column).toBe('in_progress')
    expect((await ticketOf(engine, t.id)).state.agentStatus).toBeNull()
    await engine.invoke('ticket.setOwner', t.id, 'agent')
    expect((await ticketOf(engine, t.id)).state.column).toBe('ready')
    expect((await ticketOf(engine, t.id)).state.agentStatus).toBeNull()
  })

  test('moving a human ticket with an old run behind it wakes and starts nothing', async () => {
    const { engine, runtime } = await makeEngine(HANDING_OFF)
    const t = await newTicket(engine)
    await engine.invoke('agent.start', t.id)
    await eventually(async () => expect((await ticketOf(engine, t.id)).state.column).toBe('review'))
    await engine.invoke('ticket.setOwner', t.id, 'human')
    const specs = runtime.specs.length
    const woken = (await wakes(engine)).length
    for (const lane of ['review', 'in_progress', 'backlog', 'ready'] as const) await engine.invoke('ticket.move', t.id, lane)
    expect(runtime.specs.length).toBe(specs)
    expect((await wakes(engine)).length).toBe(woken)
    expect(await pendingStarts(engine)).toEqual([])
  })

  test('from Backlog or Ready it stays where it is', async () => {
    const { engine } = await makeEngine()
    const t = await humanTicket(engine, 'Mine', 'backlog')
    await engine.invoke('ticket.setOwner', t.id, 'agent')
    expect((await ticketOf(engine, t.id)).state.column).toBe('backlog')
  })
})

describe('unattended mode and a human ticket in In progress', () => {
  test('does not count toward tickets at once', async () => {
    const { engine, runtime } = await makeEngine()
    const mine = await humanTicket(engine, 'Mine')
    await engine.invoke('ticket.move', mine.id, 'in_progress')
    const open = await newTicket(engine, 'Open')
    await engine.invoke('unattended.set', true)
    await eventually(async () => expect((await ticketOf(engine, open.id)).state.column).toBe('in_progress'))
    expect(runtime.specs).toHaveLength(1)
    expect((await ticketOf(engine, mine.id)).state.column).toBe('in_progress')
  })
})

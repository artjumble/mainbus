import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineEvent } from '../../shared/api'
import type { Column, Ticket, TicketState, UnattendedState } from '../../shared/domain'
import type { ThreadEvent } from '../../shared/events'
import { runGit } from '../git/git'
import { resolveHome, type HomePaths } from '../home'
import { createEngine, type Engine } from '../index'
import { FakeRuntime, type FakeStep } from '../runtime/fakeRuntime'
import { defaultLineup } from '../store/lineups'
import type { ExecFn } from '../runtime/resolveClaude'
import type { RunSpec } from '../runtime/types'
import { UnattendedMode, type UnattendedDeps } from './unattended'
import { eventually } from '../testWait'
import { FakeClock } from '../holds/clock'
import { copyTemplateRepo, testHome } from '../testFixtures'

const migrationsDir = path.join(import.meta.dirname, '..', 'db', 'migrations')
const exec: ExecFn = async () => ({ code: 1, stdout: '', stderr: 'no claude here' })

let tmp: string
let repoPath: string
let paths: HomePaths
let engines: Engine[]

// --- scripts, by what the ticket's agent does ---

const handoff: FakeStep[] = [
  { emit: { kind: 'session', sessionId: 's' } },
  { callTool: 'handoff', args: { summary: 'Done', notesForNext: '' } },
  { emit: { kind: 'turn_end', ok: true } },
  { waitForSend: true }
]
const ask: FakeStep[] = [
  { emit: { kind: 'session', sessionId: 's' } },
  { callTool: 'askUser', args: { question: 'Which API?', options: ['Old', 'New'] } },
  { emit: { kind: 'turn_end', ok: true } },
  { waitForSend: true },
  ...handoff.slice(1)
]
const failing = (error: string): FakeStep[] => [
  { emit: { kind: 'session', sessionId: 's' } },
  { emit: { kind: 'turn_end', ok: false, error } },
  { emit: { kind: 'turn_end', ok: false, error } },
  { waitForSend: true }
]
const permission = (command: string, then: FakeStep[]): FakeStep[] => [
  { emit: { kind: 'session', sessionId: 's' } },
  { emit: { kind: 'tool_call', id: 'tool-1', name: 'Bash', input: { command } } },
  { requestPermission: { toolName: 'Bash', input: { command }, toolUseId: 'tool-1' } },
  ...then
]
/** Never settles: the agent keeps working. */
const working: FakeStep[] = [{ emit: { kind: 'session', sessionId: 's' } }, { waitForSend: true }]

/** Plays each ticket's script by the number in its worktree folder; a resumed run plays `resumed`. */
function runtimeFor(scripts: Record<number, FakeStep[]>, resumed: FakeStep[] = handoff): FakeRuntime {
  return new FakeRuntime((spec: RunSpec) => {
    if (spec.resumeSessionId !== undefined) return resumed
    const n = Number(/^(\d+)-/.exec(path.basename(spec.cwd))?.[1])
    return scripts[n] ?? handoff
  })
}

interface Harness {
  engine: Engine
  runtime: FakeRuntime
  events: EngineEvent[]
  awake: { starts: number; stops: number; held: () => boolean }
  tickets: Ticket[]
}

async function harness(runtime: FakeRuntime, columns: ('ready' | 'backlog')[], clock?: FakeClock): Promise<Harness> {
  const awake = { starts: 0, stops: 0, held: () => awake.starts > awake.stops }
  const engine = await createEngine({
    paths,
    migrationsDir,
    runtime,
    git: runGit,
    exec,
    ...(clock ? { clock } : {}),
    keepAwake: { start: () => void awake.starts++, stop: () => void awake.stops++ }
  })
  engines.push(engine)
  const events: EngineEvent[] = []
  engine.on((e) => events.push(e))
  await engine.invoke('workspace.open', repoPath)
  // One role per ticket, so a single handoff settles it; the lineup test below sets its own.
  const implementer = (await engine.invoke('lineup.get')).find((r) => r.name === 'Implementer')!
  await engine.invoke('lineup.save', [{ ...implementer, handBackTo: null }])
  const tickets: Ticket[] = []
  for (const [i, column] of columns.entries()) {
    tickets.push(
      await engine.invoke('ticket.create', { title: `Ticket ${i + 1}`, intent: 'x', spec: '', criteria: [], labels: [], column })
    )
  }
  return { engine, runtime, events, awake, tickets }
}

async function columnOf(h: Harness, n: number): Promise<Column> {
  const t = (await h.engine.invoke('board.get')).tickets.find((x) => x.number === n)
  return t!.state.column
}

async function waitForColumn(h: Harness, n: number, column: Column): Promise<void> {
  await eventually(async () => expect(await columnOf(h, n)).toBe(column), { timeout: 10_000 })
}

async function waitForState(h: Harness, match: Partial<UnattendedState> | ((s: UnattendedState) => boolean)): Promise<void> {
  await eventually(
    async () => {
      const s = await h.engine.invoke('unattended.get')
      if (typeof match === 'function') expect(match(s)).toBe(true)
      else expect(s).toMatchObject(match)
    },
    { timeout: 10_000 }
  )
}

async function threadOf(h: Harness, n: number): Promise<ThreadEvent[]> {
  const t = h.tickets.find((x) => x.number === n)!
  return (await h.engine.invoke('thread.get', t.id)).events.map((e) => e.event)
}

/** The ticket numbers the runtime started (not resumed), in order. */
function started(h: Harness): number[] {
  return h.runtime.specs.filter((s) => s.resumeSessionId === undefined).map((s) => Number(/^(\d+)-/.exec(path.basename(s.cwd))?.[1]))
}

describe('unattended mode', () => {
  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-unattended-'))
    repoPath = path.join(tmp, 'repo')
    await copyTemplateRepo(repoPath)
    paths = await testHome(path.join(tmp, 'home'))
    engines = []
  })

  afterEach(async () => {
    for (const e of engines) await e.dispose()
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  // Six agents in real worktrees: slow on a busy machine.
  it("runs each ticket through its whole lineup, and starts no other ticket between one ticket's roles", { timeout: 30_000 }, async () => {
    const h = await harness(runtimeFor({}), ['ready', 'ready'])
    await h.engine.invoke('lineup.save', defaultLineup())

    await h.engine.invoke('unattended.set', true)
    await waitForState(h, { on: true, status: { kind: 'idle' } })

    // Planner, Implementer and Reviewer of ticket 1, then the same of ticket 2.
    expect(started(h)).toEqual([1, 1, 1, 2, 2, 2])
    expect(h.runtime.specs.map((s) => /## Your role: (\w+)/.exec(s.appendSystemPrompt)?.[1])).toEqual([
      'Planner',
      'Implementer',
      'Reviewer',
      'Planner',
      'Implementer',
      'Reviewer'
    ])
    expect(await columnOf(h, 1)).toBe('review')
    expect(await columnOf(h, 2)).toBe('review')
    const statuses = h.events.flatMap((e) => (e.type === 'unattended.changed' ? [e.state.status] : []))
    expect(statuses).not.toContainEqual(expect.objectContaining({ kind: 'stopped' }))
  })

  it('starts the Ready ticket at the top after a reorder, not the lowest number', { timeout: 30_000 }, async () => {
    const h = await harness(runtimeFor({}), ['ready', 'ready', 'ready'])
    await h.engine.invoke('ticket.reorder', h.tickets[2]!.id, h.tickets[0]!.id)

    await h.engine.invoke('unattended.set', true)
    await waitForState(h, { on: true, status: { kind: 'idle' } })
    expect(started(h)).toEqual([3, 1, 2])
  })

  it('is off at launch, works through Ready lowest number first, then stays on and waits when Ready is empty', async () => {
    const h = await harness(runtimeFor({}), ['ready', 'backlog', 'ready'])
    expect(await h.engine.invoke('unattended.get')).toEqual({ on: false, status: { kind: 'off' } })

    await h.engine.invoke('unattended.set', true)
    await waitForState(h, { on: true, status: { kind: 'idle' } })

    expect(started(h)).toEqual([1, 3])
    expect(await columnOf(h, 1)).toBe('review')
    expect(await columnOf(h, 3)).toBe('review')
    // Backlog is never started.
    expect(await columnOf(h, 2)).toBe('backlog')
    const statuses = h.events.flatMap((e) => (e.type === 'unattended.changed' ? [e.state.status] : []))
    expect(statuses).toContainEqual({ kind: 'working', ticketNumbers: [1] })
    expect(statuses).toContainEqual({ kind: 'working', ticketNumbers: [3] })
    // The machine was kept awake while tickets worked, and is let go while the mode waits.
    expect(h.awake).toMatchObject({ starts: 1, stops: 1 })

    // A ticket moved to Ready is started at once.
    await h.engine.invoke('ticket.move', h.tickets[1]!.id, 'ready')
    await waitForColumn(h, 2, 'review')
    await waitForState(h, { on: true, status: { kind: 'idle' } })
    expect(started(h)).toEqual([1, 3, 2])
    expect(h.awake).toMatchObject({ starts: 2, stops: 2 })
  })

  it('switched on with Ready empty, stays on and idle without holding the machine awake', async () => {
    const h = await harness(runtimeFor({}), ['backlog'])
    await h.engine.invoke('unattended.set', true)
    await waitForState(h, { on: true, status: { kind: 'idle' } })
    await h.engine.settled()
    expect(h.awake).toMatchObject({ starts: 0, stops: 0 })
    expect(started(h)).toEqual([])
    // Switching off from idle has nothing to release.
    await h.engine.invoke('unattended.set', false)
    expect(h.awake).toMatchObject({ starts: 0, stops: 0 })
  })

  it('switched on while a hand-started ticket works, starts nothing until it settles, and allows its requests meanwhile', async () => {
    const handStarted: FakeStep[] = [
      { emit: { kind: 'session', sessionId: 's' } },
      { waitForSend: true },
      { emit: { kind: 'tool_call', id: 'tool-1', name: 'Bash', input: { command: 'npm install zod' } } },
      { requestPermission: { toolName: 'Bash', input: { command: 'npm install zod' }, toolUseId: 'tool-1' } },
      ...handoff.slice(1)
    ]
    const h = await harness(runtimeFor({ 1: handStarted, 2: working }), ['ready', 'ready'])
    await h.engine.invoke('agent.start', h.tickets[0]!.id)
    await waitForColumn(h, 1, 'in_progress')

    await h.engine.invoke('unattended.set', true)
    await waitForState(h, { on: true, status: { kind: 'other_working', ticketNumbers: [1] } })
    await h.engine.settled()
    expect(started(h)).toEqual([1])
    expect(await columnOf(h, 2)).toBe('ready')
    expect(h.awake.held()).toBe(true)

    // Ticket 1 asks for a permission: the mode allows it, then the ticket reaches Review and the mode starts ticket 2.
    await h.engine.invoke('agent.send', h.tickets[0]!.id, 'go on')
    await waitForColumn(h, 1, 'review')
    expect((await h.engine.invoke('thread.get', h.tickets[0]!.id)).decisions).toEqual([])
    expect(await threadOf(h, 1)).toContainEqual({
      kind: 'notice',
      text: 'Allowed by unattended mode: Implementer wants to run `npm install zod`'
    })
    await waitForColumn(h, 2, 'in_progress')
    expect(started(h)).toEqual([1, 2])
    expect(await h.engine.invoke('unattended.get')).toEqual({ on: true, status: { kind: 'working', ticketNumbers: [2] } })
  })

  it('stores the line about an allowed request after the tool call it allowed, though the call was still queued', async () => {
    // The runtime asks for permission in the same tick as it queues the events before it.
    const script: FakeStep[] = [
      { emit: { kind: 'session', sessionId: 's' } },
      { emit: { kind: 'tool_call', id: 'tool-1', name: 'Read', input: { file_path: 'a.ts' } } },
      { emit: { kind: 'tool_result', id: 'tool-1', ok: true, summary: 'read' } },
      { emit: { kind: 'thinking', text: 'Now install.' } },
      { emit: { kind: 'tool_call', id: 'tool-2', name: 'Bash', input: { command: 'npm install zod' } } },
      { requestPermission: { toolName: 'Bash', input: { command: 'npm install zod' }, toolUseId: 'tool-2' } },
      ...handoff.slice(1)
    ]
    const h = await harness(runtimeFor({ 1: script }), ['ready'])
    await h.engine.invoke('unattended.set', true)
    await waitForColumn(h, 1, 'review')

    const thread = await threadOf(h, 1)
    const call = thread.findIndex((e) => e.kind === 'tool_call' && e.id === 'tool-2')
    const notice = thread.findIndex((e) => e.kind === 'notice' && e.text.startsWith('Allowed by unattended mode'))
    expect(call).toBeGreaterThan(-1)
    expect(notice).toBeGreaterThan(call)
  })

  it('still records a request that no tool call comes with, and opens no card', async () => {
    const script: FakeStep[] = [
      { emit: { kind: 'session', sessionId: 's' } },
      { requestPermission: { toolName: 'Bash', input: { command: 'npm install zod' }, toolUseId: 'no-such-call' } },
      ...handoff.slice(1)
    ]
    const h = await harness(runtimeFor({ 1: script }), ['ready'])
    await h.engine.invoke('unattended.set', true)
    await waitForColumn(h, 1, 'review')

    expect(await threadOf(h, 1)).toContainEqual({
      kind: 'notice',
      text: 'Allowed by unattended mode: Implementer wants to run `npm install zod`'
    })
    expect((await h.engine.invoke('thread.get', h.tickets[0]!.id)).decisions).toEqual([])
  })

  it('never starts a Ready ticket while any ticket is working, and Stop on a ticket it did not start leaves it on', async () => {
    // Ticket 1 asks; answered, it goes on working alongside ticket 2.
    const askThenWork: FakeStep[] = [...ask.slice(0, 4), { waitForSend: true }]
    const h = await harness(runtimeFor({ 1: askThenWork, 2: handoff }), ['ready', 'ready', 'backlog'])
    await h.engine.invoke('unattended.set', true)
    await waitForColumn(h, 1, 'needs_you')
    const { decisions } = await h.engine.invoke('thread.get', h.tickets[0]!.id)
    await h.engine.invoke('decision.answer', decisions[0]!.id, { kind: 'option', index: 1 }, 'thread')
    await waitForColumn(h, 2, 'review')
    await waitForColumn(h, 1, 'in_progress')
    await waitForState(h, { on: true, status: { kind: 'other_working', ticketNumbers: [1] } })

    await h.engine.invoke('ticket.move', h.tickets[2]!.id, 'ready')
    await h.engine.settled()
    expect(await columnOf(h, 3)).toBe('ready')
    expect(started(h)).toEqual([1, 2])

    // Stopping ticket 1, which the mode did not start, leaves the mode on and frees it to start ticket 3.
    // Ticket 1 is back in Ready, but the user stopped it: the mode does not start it again.
    await h.engine.invoke('agent.stop', h.tickets[0]!.id)
    await waitForColumn(h, 3, 'review')
    await waitForState(h, { on: true, status: { kind: 'idle' } })
    expect(await columnOf(h, 1)).toBe('ready')
    expect(started(h)).toEqual([1, 2, 3])

    // Moved to Ready by the user, it is started like any other.
    await h.engine.invoke('ticket.move', h.tickets[0]!.id, 'ready')
    await eventually(() => expect(started(h)).toEqual([1, 2, 3, 1]), { timeout: 10_000 })
  }, 20_000)

  it('starts one ticket at a time: the next waits until the first settles', async () => {
    const h = await harness(runtimeFor({ 1: working }), ['ready', 'ready'])
    await h.engine.invoke('unattended.set', true)
    await waitForState(h, { status: { kind: 'working', ticketNumbers: [1] } })
    await waitForColumn(h, 1, 'in_progress')
    // Give the queue every chance to start another.
    await h.engine.settled()
    expect(started(h)).toEqual([1])
    expect(await columnOf(h, 2)).toBe('ready')
    expect(h.awake.held()).toBe(true)
  })

  it('a question moves the ticket to Needs you and the queue moves on; answering it resumes it alongside', async () => {
    const h = await harness(runtimeFor({ 1: ask, 2: working }), ['ready', 'ready'])
    await h.engine.invoke('unattended.set', true)
    await waitForColumn(h, 1, 'needs_you')
    await waitForState(h, { on: true, status: { kind: 'working', ticketNumbers: [2] } })
    await waitForColumn(h, 2, 'in_progress')

    const { decisions } = await h.engine.invoke('thread.get', h.tickets[0]!.id)
    await h.engine.invoke('decision.answer', decisions[0]!.id, { kind: 'option', index: 1 }, 'thread')
    // Ticket 1 goes on at once, while the queue's ticket 2 is still working.
    await waitForColumn(h, 1, 'review')
    expect(await columnOf(h, 2)).toBe('in_progress')
    expect(await h.engine.invoke('unattended.get')).toMatchObject({ on: true, status: { kind: 'working', ticketNumbers: [2] } })
  })

  it('a hard-stop card blocks the ticket in Needs you and the queue moves on', async () => {
    const h = await harness(runtimeFor({ 1: permission('git push origin main', handoff.slice(1)), 2: working }), ['ready', 'ready'])
    await h.engine.invoke('unattended.set', true)
    await waitForColumn(h, 1, 'needs_you')
    await waitForState(h, { status: { kind: 'working', ticketNumbers: [2] } })
    const { decisions } = await h.engine.invoke('thread.get', h.tickets[0]!.id)
    expect(decisions[0]).toMatchObject({ kind: 'permission', status: 'pending' })
    expect(decisions[0]!.question).toBe('Implementer wants to run `git push origin main`')
  })

  it('three failed tickets in a row stop the mode with the last error', async () => {
    const h = await harness(runtimeFor({ 1: failing('one'), 2: failing('two'), 3: failing('three'), 4: handoff }), [
      'ready',
      'ready',
      'ready',
      'ready'
    ])
    await h.engine.invoke('unattended.set', true)
    await waitForState(h, { on: false, status: { kind: 'stopped', reason: '3 tickets failed in a row: three' } })
    expect(started(h)).toEqual([1, 2, 3])
    expect(await columnOf(h, 4)).toBe('ready')
    expect(h.awake).toMatchObject({ starts: 1, stops: 1 })
  })

  it('a ticket reaching Review or Needs you resets the failure count', async () => {
    const h = await harness(
      runtimeFor({ 1: failing('one'), 2: failing('two'), 3: handoff, 4: failing('four'), 5: ask, 6: failing('six') }),
      ['ready', 'ready', 'ready', 'ready', 'ready', 'ready']
    )
    await h.engine.invoke('unattended.set', true)
    // Wait for each ticket in turn, so a slow runner has the time for each and not one budget for all six.
    for (let n = 1; n <= 6; n++) {
      await eventually(async () => expect(started(h)).toContain(n), { timeout: 15_000 })
    }
    await waitForState(h, { on: true, status: { kind: 'idle' } })
    expect(started(h)).toEqual([1, 2, 3, 4, 5, 6])
  }, 90_000)

  it('pressing Stop on the queue’s ticket turns the mode off', async () => {
    const h = await harness(runtimeFor({ 1: working }), ['ready', 'ready'])
    await h.engine.invoke('unattended.set', true)
    await waitForColumn(h, 1, 'in_progress')
    await h.engine.invoke('agent.stop', h.tickets[0]!.id)
    expect(await h.engine.invoke('unattended.get')).toEqual({ on: false, status: { kind: 'off' } })
    await h.engine.settled()
    expect(started(h)).toEqual([1])
    expect(h.awake).toMatchObject({ starts: 1, stops: 1 })
  })

  it('pressing Pause on the queue’s ticket turns the mode off, and the ticket stays paused', async () => {
    const h = await harness(runtimeFor({ 1: working }), ['ready', 'ready'])
    await h.engine.invoke('unattended.set', true)
    await waitForColumn(h, 1, 'in_progress')
    await waitForState(h, { status: { kind: 'working', ticketNumbers: [1] } })
    await h.engine.invoke('agent.pause', h.tickets[0]!.id)
    expect(await h.engine.invoke('unattended.get')).toEqual({ on: false, status: { kind: 'off' } })
    await h.engine.settled()
    expect(started(h)).toEqual([1])
    const t1 = (await h.engine.invoke('board.get')).tickets.find((t) => t.number === 1)!
    expect(t1.state).toMatchObject({ column: 'in_progress', agentStatus: 'paused', pausedByUser: true })
    expect(h.awake).toMatchObject({ starts: 1, stops: 1 })
  })

  it('pausing a hand-started ticket leaves the mode on, and it starts the next Ready ticket', async () => {
    const h = await harness(runtimeFor({ 1: working, 2: working }), ['ready', 'ready'])
    await h.engine.invoke('agent.start', h.tickets[0]!.id)
    await waitForColumn(h, 1, 'in_progress')
    await h.engine.invoke('unattended.set', true)
    await waitForState(h, { on: true, status: { kind: 'other_working', ticketNumbers: [1] } })
    expect(started(h)).toEqual([1])

    // A paused ticket isn't working, so the queue goes on to ticket 2; ticket 1 stays paused.
    await h.engine.invoke('agent.pause', h.tickets[0]!.id)
    await waitForState(h, { on: true, status: { kind: 'working', ticketNumbers: [2] } })
    await waitForColumn(h, 2, 'in_progress')
    expect(started(h)).toEqual([1, 2])
    const t1 = (await h.engine.invoke('board.get')).tickets.find((t) => t.number === 1)!
    expect(t1.state).toMatchObject({ agentStatus: 'paused', pausedByUser: true })
  })

  it('a usage limit pauses the ticket, waits for the reset, and continues the same ticket', async () => {
    // A fake clock, so the wait for the reset lasts until the test moves it: a real 1 s wait can pass unobserved under load.
    const clock = new FakeClock(new Date())
    const resetsAt = Math.ceil(clock.now().getTime() / 1000) + 60
    const limited: FakeStep[] = [
      { emit: { kind: 'session', sessionId: 's1' } },
      { emit: { kind: 'rate_limit', status: 'rejected', resetsAt, windows: {} } },
      { emit: { kind: 'turn_end', ok: false, error: "You've hit your limit · resets 3pm" } },
      { waitForSend: true }
    ]
    const h = await harness(runtimeFor({ 1: limited }), ['ready', 'ready'], clock)
    await h.engine.invoke('unattended.set', true)

    await waitForState(h, {
      on: true,
      status: { kind: 'waiting', until: new Date(resetsAt * 1000).toISOString() }
    })
    // Paused, not failed, and the queue did not move on.
    expect(await columnOf(h, 1)).toBe('in_progress')
    expect(started(h)).toEqual([1])
    expect(await threadOf(h, 1)).toContainEqual({ kind: 'notice', text: expect.stringContaining('Usage limit; resumes at') })

    // After the reset the same ticket is continued, and the queue goes on from there.
    await clock.advance(61_000)
    await waitForState(h, { on: true, status: { kind: 'idle' } })
    expect(h.runtime.specs.filter((s) => s.resumeSessionId === 's1')).toHaveLength(1)
    expect(started(h)).toEqual([1, 2])
    expect(await columnOf(h, 1)).toBe('review')
  }, 30_000)

  it('cannot be switched on without a runtime or a workspace', async () => {
    const engine = await createEngine({ paths, migrationsDir, runtime: null, git: runGit, exec })
    engines.push(engine)
    await expect(engine.invoke('unattended.set', true)).rejects.toThrow('Open a workspace first')
    await engine.invoke('workspace.open', repoPath)
    await expect(engine.invoke('unattended.set', true)).rejects.toThrow(/not set up/)
    expect(await engine.invoke('unattended.get')).toMatchObject({ on: false })

    const fresh = await createEngine({
      paths: resolveHome({ MAINBUS_HOME: path.join(tmp, 'home2') }, 'dev', os.homedir()),
      migrationsDir,
      runtime: new FakeRuntime([]),
      git: runGit,
      exec
    })
    engines.push(fresh)
    await expect(fresh.invoke('unattended.set', true)).rejects.toThrow('Open a workspace first')
  })

  it('is not reachable through the agent intake', async () => {
    const h = await harness(runtimeFor({}), ['ready'])
    for (const method of ['unattended.set', 'unattended.get', 'agent.start', 'agent.pause', 'agent.resume', 'agent.skip']) {
      await expect(h.engine.intake(method as never, { on: true } as never)).rejects.toThrow(`Unknown method: ${method}`)
    }
    expect(await h.engine.invoke('unattended.get')).toMatchObject({ on: false })
  })

  it('switching it off releases the machine, and stops nothing that is running', async () => {
    const h = await harness(runtimeFor({ 1: working }), ['ready', 'ready'])
    await h.engine.invoke('unattended.set', true)
    await waitForColumn(h, 1, 'in_progress')
    await h.engine.invoke('unattended.set', false)
    expect(h.awake).toMatchObject({ starts: 1, stops: 1 })
    expect(await columnOf(h, 1)).toBe('in_progress')
    // Switching off twice is harmless.
    await h.engine.invoke('unattended.set', false)
    expect(h.awake.stops).toBe(1)
  })
})

// --- the controller on its own, with a stub runner, for timing ---

describe('UnattendedMode timing', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  /** One ticket, #7, Ready until started; the test sets `box.state` after that. */
  function stub(limit: () => number | null = () => null) {
    const ticket = { id: 't1', number: 7, owner: 'agent' } as Ticket
    const box = { state: ready }
    const state = () => box.state
    const runner = {
      start: vi.fn(async () => {
        box.state = working
      }),
      stateOf: vi.fn(async () => state()),
      isLaunching: vi.fn(() => false)
    }
    const emitted: UnattendedState[] = []
    const deps: UnattendedDeps = {
      workspaceId: 'w',
      runner,
      tickets: async () => [ticket],
      checkCanRun: async () => {},
      emit: (e) => {
        if (e.type === 'unattended.changed') emitted.push(e.state)
      },
      keepAwake: { start: () => {}, stop: () => {} },
      now: () => new Date(),
      // The shared limit holds once a ticket has been paused by it.
      limitedUntil: () => (box.state.pausedByLimit ? limit() : null)
    }
    return { mode: new UnattendedMode(deps), runner, emitted, box }
  }

  const none = { summary: null, canContinue: false, pausedByUser: false, deferredUntil: null }
  const ready: TicketState = { ...none, column: 'ready', phase: 'not_started', agentStatus: null }
  const working: TicketState = { ...none, column: 'in_progress', phase: 'implementing', agentStatus: 'working' }
  const paused: TicketState = { ...none, column: 'in_progress', phase: 'implementing', agentStatus: 'paused', canContinue: true }
  const limitPaused: TicketState = { ...paused, canContinue: false, pausedByLimit: true, summary: 'Usage limit; resumes at 14:00' }

  it('a ticket queued for a free agent slot counts as working: the queue waits for it and starts nothing else', async () => {
    const { mode, runner, box } = stub()
    await mode.set(true)
    await mode.settled()
    expect(runner.start).toHaveBeenCalledTimes(1)

    box.state = { ...working, agentStatus: 'queued', queuePosition: 1 }
    mode.observe({ type: 'board.changed', workspaceId: 'w' })
    await mode.settled()
    expect(mode.get()).toEqual({ on: true, status: { kind: 'working', ticketNumbers: [7] } })
    mode.dispose()
  })

  it('a ticket paused by the shared usage limit waits for its reset time, then the mode goes on when it is resumed', async () => {
    const reset = Date.now() + 3_600_000
    const { mode, runner, box } = stub(() => reset)
    await mode.set(true)
    await mode.settled()
    expect(runner.start).toHaveBeenCalledTimes(1)

    box.state = limitPaused
    mode.observe({ type: 'board.changed', workspaceId: 'w' })
    await mode.settled()
    expect(mode.get()).toEqual({ on: true, status: { kind: 'waiting', until: new Date(reset).toISOString() } })

    // The shared state resumes the ticket by itself (the mode neither continues it nor starts another).
    box.state = working
    mode.observe({ type: 'board.changed', workspaceId: 'w' })
    await mode.settled()
    expect(mode.get()).toEqual({ on: true, status: { kind: 'working', ticketNumbers: [7] } })
    expect(runner.start).toHaveBeenCalledTimes(1)
    mode.dispose()
  })

  it('waits until the next try when the shared limit has no reset time', async () => {
    const retry = Date.now() + 900_000
    const { mode, box } = stub(() => retry)
    await mode.set(true)
    await mode.settled()
    box.state = limitPaused
    mode.observe({ type: 'board.changed', workspaceId: 'w' })
    await mode.settled()
    expect(mode.get()).toEqual({ on: true, status: { kind: 'waiting', until: new Date(retry).toISOString() } })
    mode.dispose()
  })

  it('a ticket paused by the usage limit counts as working for the others', async () => {
    const { mode, box } = stub(() => Date.now() + 1000)
    await mode.set(true)
    await mode.settled()
    box.state = limitPaused
    mode.observe({ type: 'board.changed', workspaceId: 'w' })
    await mode.settled()
    expect(mode.get().status.kind).toBe('waiting')
    mode.dispose()
  })

  it('a paused ticket without a usage limit counts as failed and the queue moves on', async () => {
    const { mode, box } = stub()
    await mode.set(true)
    await mode.settled()
    box.state = paused
    mode.observe({ type: 'board.changed', workspaceId: 'w' })
    await mode.settled()
    // Ticket 7 is no longer Ready, so the queue finds nothing else and waits.
    expect(mode.get()).toEqual({ on: true, status: { kind: 'idle' } })
  })

  it('a ticket waiting on a deferred decision counts as settled, not failed', async () => {
    const { mode, box } = stub()
    await mode.set(true)
    await mode.settled()
    box.state = { ...working, agentStatus: 'waiting_on_you', phase: 'waiting_on_you', deferredUntil: '2026-11-03T09:00:00.000Z' }
    mode.observe({ type: 'board.changed', workspaceId: 'w' })
    await mode.settled()
    expect(mode.get()).toEqual({ on: true, status: { kind: 'idle' } })
  })
})

describe('UnattendedMode remembering', () => {
  function mode(over: Partial<UnattendedDeps> = {}) {
    const stored = { on: false }
    const m = new UnattendedMode({
      workspaceId: 'w',
      runner: {
        start: async () => {},
        stateOf: async () => ({ column: 'ready' }) as TicketState,
        isLaunching: () => false
      },
      tickets: async () => [],
      checkCanRun: async () => {},
      emit: () => {},
      keepAwake: { start: () => {}, stop: () => {} },
      now: () => new Date(),
      limitedUntil: () => null,
      remember: async (on) => void (stored.on = on),
      remembered: async () => stored.on,
      ...over
    })
    return { m, stored }
  }

  it('remembers on and off', async () => {
    const { m, stored } = mode()
    await m.set(true)
    expect(stored.on).toBe(true)
    await m.set(false)
    expect(stored.on).toBe(false)
  })

  it('stays remembered as on when the app quits', async () => {
    const { m, stored } = mode()
    await m.set(true)
    m.dispose()
    expect(stored.on).toBe(true)
  })

  it('forgets when the user stops or pauses the queue ticket', async () => {
    const { m, stored } = mode()
    await m.set(true)
    ;(m as unknown as { mine: Map<string, Ticket> }).mine.set('t1', { id: 't1' } as Ticket)
    m.userStopped('t1')
    expect(stored.on).toBe(false)
    await m.set(true)
    ;(m as unknown as { mine: Map<string, Ticket> }).mine.set('t1', { id: 't1' } as Ticket)
    m.userPaused('t1')
    expect(stored.on).toBe(false)
  })

  it('restore turns it back on when it was on', async () => {
    const { m, stored } = mode()
    stored.on = true
    await m.restore()
    expect(m.get().on).toBe(true)
    m.dispose()
  })

  it('restore does nothing when it was off', async () => {
    const { m } = mode()
    await m.restore()
    expect(m.get()).toEqual({ on: false, status: { kind: 'off' } })
  })

  it('restore stays off, says why and forgets when agents cannot run', async () => {
    const { m, stored } = mode({
      checkCanRun: async () => {
        throw new Error('Claude Code is not set up')
      }
    })
    stored.on = true
    await m.restore()
    expect(m.get()).toEqual({ on: false, status: { kind: 'stopped', reason: 'Claude Code is not set up' } })
    expect(stored.on).toBe(false)
  })
})

describe('UnattendedMode with several tickets at once', () => {
  const none = { summary: null, canContinue: false, pausedByUser: false, deferredUntil: null }
  const ready: TicketState = { ...none, column: 'ready', phase: 'not_started', agentStatus: null }
  const working: TicketState = { ...none, column: 'in_progress', phase: 'implementing', agentStatus: 'working' }
  const review: TicketState = { ...none, column: 'review', phase: 'reviewing', agentStatus: 'handed_off' }
  const failedState: TicketState = { ...none, column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'failed', summary: 'Failed: boom' }
  const limitPaused: TicketState = { ...none, column: 'in_progress', phase: 'implementing', agentStatus: 'paused', pausedByLimit: true }

  /** Tickets #1..#count, all Ready; `start` makes a ticket working. */
  function multi(count: number, atOnce: number) {
    const tickets = Array.from({ length: count }, (_, i) => ({ id: `t${i + 1}`, number: i + 1, rank: i + 1, owner: 'agent' }) as Ticket)
    const states = new Map<string, TicketState>(tickets.map((t) => [t.id, ready]))
    const box = { atOnce, limit: null as number | null, held: new Set<string>(), blocked: new Set<string>(), failStart: new Set<string>() }
    const startedIds: string[] = []
    const awake = { starts: 0, stops: 0 }
    const runner = {
      start: vi.fn(async (id: string) => {
        startedIds.push(id)
        if (box.failStart.has(id)) throw new Error(`cannot start ${id}`)
        states.set(id, working)
      }),
      stateOf: vi.fn(async (id: string) => states.get(id)!),
      isLaunching: vi.fn(() => false)
    }
    const mode = new UnattendedMode({
      workspaceId: 'w',
      runner,
      tickets: async () => tickets,
      held: async () => box.held,
      blocked: async () => box.blocked,
      checkCanRun: async () => {},
      emit: () => {},
      keepAwake: { start: () => void awake.starts++, stop: () => void awake.stops++ },
      now: () => new Date(),
      limitedUntil: () => box.limit,
      atOnce: async () => box.atOnce
    })
    const change = async (): Promise<void> => {
      mode.observe({ type: 'board.changed', workspaceId: 'w' })
      await mode.settled()
    }
    const numbers = (): number[] => startedIds.map((id) => Number(id.slice(1)))
    return { mode, states, box, runner, awake, change, numbers, tickets }
  }

  it('starts up to N tickets, lowest numbers first, skipping held and blocked ones', async () => {
    const m = multi(5, 3)
    m.box.held.add('t2')
    m.box.blocked.add('t3')
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([1, 4, 5])
    expect(m.mode.get()).toEqual({ on: true, status: { kind: 'working', ticketNumbers: [1, 4, 5] } })
    await m.change()
    expect(m.numbers()).toEqual([1, 4, 5])
    expect(m.awake).toEqual({ starts: 1, stops: 0 })
    m.mode.dispose()
    expect(m.awake).toEqual({ starts: 1, stops: 1 })
  })

  it('starts from the top of Ready by rank, not number, skipping held and blocked ones; N > 1 takes them top-down', async () => {
    const m = multi(5, 3)
    // Top to bottom: #4, #2 (held), #5, #1 (blocked), #3.
    const rank: Record<string, number> = { t4: 1, t2: 2, t5: 3, t1: 4, t3: 5 }
    for (const t of m.tickets) t.rank = rank[t.id]!
    m.box.held.add('t2')
    m.box.blocked.add('t1')
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([4, 5, 3])
    m.mode.dispose()
  })

  it('with N = 1 it starts one ticket at a time', async () => {
    const m = multi(3, 1)
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([1])
    m.mode.dispose()
  })

  it('a settled ticket frees its place for the next Ready ticket', async () => {
    const m = multi(4, 3)
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([1, 2, 3])
    m.states.set('t1', review)
    await m.change()
    expect(m.numbers()).toEqual([1, 2, 3, 4])
    expect(m.mode.get().status).toEqual({ kind: 'working', ticketNumbers: [2, 3, 4] })
    m.mode.dispose()
  })

  it('tickets started by hand count toward N', async () => {
    const m = multi(4, 3)
    m.states.set('t1', working)
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([2, 3])
    m.mode.dispose()
  })

  it('says it is waiting for hand-started tickets when N is used up', async () => {
    const m = multi(3, 1)
    m.states.set('t1', working)
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([])
    expect(m.mode.get().status).toEqual({ kind: 'other_working', ticketNumbers: [1] })
    m.mode.dispose()
  })

  it('stops after three failures in a row across parallel tickets', async () => {
    const m = multi(5, 3)
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([1, 2, 3])
    for (const id of ['t1', 't2', 't3']) m.states.set(id, failedState)
    await m.change()
    expect(m.mode.get()).toEqual({ on: false, status: { kind: 'stopped', reason: '3 tickets failed in a row: boom' } })
    expect(m.awake).toEqual({ starts: 1, stops: 1 })
  })

  it('a settled ticket resets the failure count', async () => {
    const m = multi(3, 3)
    await m.mode.set(true)
    await m.mode.settled()
    m.states.set('t1', failedState)
    m.states.set('t2', failedState)
    m.states.set('t3', review)
    await m.change()
    expect(m.mode.get().on).toBe(true)
    m.mode.dispose()
  })

  it('a ticket that fails to start frees its place and is not tried again', async () => {
    const m = multi(3, 2)
    m.box.failStart.add('t1')
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([1, 2, 3])
    expect(m.mode.get()).toEqual({ on: true, status: { kind: 'working', ticketNumbers: [2, 3] } })
    m.mode.dispose()
  })

  it('starts nothing new while a usage limit holds, then goes on', async () => {
    const m = multi(4, 3)
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([1, 2, 3])
    m.states.set('t1', limitPaused)
    m.states.set('t2', review)
    m.box.limit = Date.now() + 60_000
    await m.change()
    expect(m.numbers()).toEqual([1, 2, 3])
    expect(m.mode.get().status).toEqual({ kind: 'waiting', until: new Date(m.box.limit).toISOString() })
    expect(m.awake.stops).toBe(0)

    m.states.set('t1', working)
    m.box.limit = null
    await m.change()
    expect(m.numbers()).toEqual([1, 2, 3, 4])
    m.mode.dispose()
  })

  it('does not start while the limit holds even when nothing is working', async () => {
    const m = multi(2, 3)
    m.box.limit = Date.now() + 60_000
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([])
    expect(m.mode.get().status.kind).toBe('waiting')
    m.mode.dispose()
  })

  it('Stop or Pause on one of its tickets only frees the place; a stopped ticket is not picked again', async () => {
    const m = multi(5, 3)
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([1, 2, 3])
    // Stop: the ticket goes back to Ready.
    m.mode.userStopped('t1')
    m.states.set('t1', ready)
    // Pause: the ticket stays in progress, paused by the user.
    m.mode.userPaused('t2')
    m.states.set('t2', { ...working, agentStatus: 'paused', pausedByUser: true })
    await m.change()
    expect(m.mode.get().on).toBe(true)
    expect(m.numbers()).toEqual([1, 2, 3, 4, 5])
    // Moved to Ready by the user, it may be started again once a place is free.
    m.mode.userMoved('t1', 'ready')
    m.states.set('t4', review)
    await m.change()
    expect(m.numbers()).toEqual([1, 2, 3, 4, 5, 1])
    m.mode.dispose()
  })

  it('Stop on its ticket at N = 1 still switches the mode off', async () => {
    const m = multi(2, 1)
    await m.mode.set(true)
    await m.mode.settled()
    m.mode.userStopped('t1')
    expect(m.mode.get()).toEqual({ on: false, status: { kind: 'off' } })
  })

  it('lowering N stops nothing and starts nothing until fewer are working', async () => {
    const m = multi(6, 3)
    await m.mode.set(true)
    await m.mode.settled()
    expect(m.numbers()).toEqual([1, 2, 3])
    m.box.atOnce = 1
    await m.change()
    expect(m.numbers()).toEqual([1, 2, 3])
    m.states.set('t1', review)
    m.states.set('t2', review)
    await m.change()
    expect(m.numbers()).toEqual([1, 2, 3])
    m.states.set('t3', review)
    await m.change()
    expect(m.numbers()).toEqual([1, 2, 3, 4])
    m.mode.dispose()
  })

  it('raising N starts more', async () => {
    const m = multi(4, 1)
    await m.mode.set(true)
    await m.mode.settled()
    m.box.atOnce = 3
    await m.change()
    expect(m.numbers()).toEqual([1, 2, 3])
    m.mode.dispose()
  })
})

describe('UnattendedMode when a ticket is deleted meanwhile', () => {
  const none = { summary: null, canContinue: false, pausedByUser: false, deferredUntil: null }
  const ready: TicketState = { ...none, column: 'ready', phase: 'not_started', agentStatus: null }

  function deps(tickets: Ticket[], gone: Set<string>) {
    const startedState = new Set<string>()
    const started: string[] = []
    const working: TicketState = { ...none, column: 'in_progress', phase: 'implementing', agentStatus: 'working' }
    const mode = new UnattendedMode({
      workspaceId: 'w',
      runner: {
        start: async (id: string) => void (started.push(id), startedState.add(id)),
        // The list was read before the delete: reading a deleted ticket's state fails as the store does.
        stateOf: async (id: string) => {
          if (gone.has(id)) throw new Error(`Ticket not found: ${id}`)
          return startedState.has(id) ? working : ready
        },
        isLaunching: () => false
      },
      tickets: async () => tickets,
      checkCanRun: async () => {},
      emit: () => {},
      keepAwake: { start: () => {}, stop: () => {} },
      now: () => new Date(),
      limitedUntil: () => null
    })
    return { mode, started }
  }

  it('skips the deleted ticket, stays on, and starts the next', async () => {
    const t = (id: string, n: number) => ({ id, number: n, rank: n, owner: 'agent' }) as Ticket
    const { mode, started } = deps([t('t1', 1), t('t2', 2)], new Set(['t1']))
    await mode.set(true)
    await mode.settled()
    expect(mode.get().on).toBe(true)
    expect(started).toEqual(['t2'])
  })

  it('a ticket it is waiting on that is gone, before forget ran, frees its place without switching the mode off', async () => {
    const t = (id: string, n: number) => ({ id, number: n, rank: n, owner: 'agent' }) as Ticket
    const gone = new Set<string>()
    const { mode, started } = deps([t('t1', 1), t('t2', 2)], gone)
    await mode.set(true)
    await mode.settled()
    expect(started).toEqual(['t1'])
    gone.add('t1')
    mode.observe({ type: 'board.changed', workspaceId: 'w' })
    await mode.settled()
    expect(mode.get().on).toBe(true)
    expect(started).toEqual(['t1', 't2'])
  })

  it('forget lets go of a ticket it was waiting on', async () => {
    const t = { id: 't1', number: 1, rank: 1, owner: 'agent' } as Ticket
    const gone = new Set<string>()
    const { mode } = deps([t], gone)
    await mode.set(true)
    await mode.settled()
    gone.add('t1')
    mode.forget('t1')
    await mode.settled()
    expect(mode.get().on).toBe(true)
  })
})

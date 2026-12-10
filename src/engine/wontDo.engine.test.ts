import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { BoardTicket } from '../shared/api'
import type { Ticket } from '../shared/domain'
import { runGit } from './git/git'
import { type HomePaths } from './home'
import { createEngine, type Engine } from './index'
import { makeRepo } from './intake/testBoard'
import { FakeRuntime, type FakeStep } from './runtime/fakeRuntime'
import type { ExecFn } from './runtime/resolveClaude'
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
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-wont-do-'))
  repoPath = await makeRepo(path.join(tmp, 'repo'))
  paths = await testHome(path.join(tmp, 'home'))
  engines = []
})

afterEach(async () => {
  for (const e of engines) await e.dispose()
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const WORKING: FakeStep[] = [{ emit: { kind: 'session', sessionId: 'role-sess' } }, { waitForSend: true }]

let runtime: FakeRuntime

async function makeEngine(): Promise<Engine> {
  runtime = new FakeRuntime(WORKING, { orchestrator: [{ emit: { kind: 'session', sessionId: 'orch' } }, { waitForSend: true }] })
  const engine = await createEngine({ paths, migrationsDir, runtime, git: runGit, exec })
  engines.push(engine)
  await engine.invoke('workspace.open', repoPath)
  return engine
}

const newTicket = (engine: Engine, title: string, column: 'backlog' | 'ready' = 'backlog', blockedBy?: string[]): Promise<Ticket> =>
  engine.invoke('ticket.create', { title, intent: `Do ${title}`, spec: '', criteria: [], labels: [], column, ...(blockedBy ? { blockedBy } : {}) })

const ticketOf = async (engine: Engine, id: string): Promise<BoardTicket> => (await engine.invoke('board.get')).tickets.find((t) => t.id === id)!

async function startedTicket(engine: Engine): Promise<Ticket> {
  const a = await newTicket(engine, 'First', 'ready')
  await engine.invoke('agent.start', a.id)
  await eventually(async () => expect((await ticketOf(engine, a.id)).state.column).toBe('in_progress'))
  return a
}

describe("closing a ticket as Won't do", () => {
  test('from Backlog it lands in Done with the outcome and a trimmed reason; a blank reason is none', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    expect(await engine.invoke('ticket.wontDo', a.id, { reason: '  not needed  ' })).toEqual({ outcome: 'moved', stopped: false })
    const t = await ticketOf(engine, a.id)
    expect(t.state.column).toBe('done')
    expect(t.outcome).toEqual({ kind: 'wont_do', reason: 'not needed', at: expect.any(String) })
    expect(t.doneAt).not.toBeNull()

    const b = await newTicket(engine, 'Second', 'ready')
    await engine.invoke('ticket.wontDo', b.id, { reason: '   ' })
    expect((await ticketOf(engine, b.id)).outcome?.reason).toBeNull()
  })

  test('a Done ticket, archived or not, can be marked; marking again changes the reason and keeps the first time', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    await engine.invoke('ticket.move', a.id, 'done')
    expect((await ticketOf(engine, a.id)).outcome).toBeNull()
    await engine.invoke('ticket.wontDo', a.id, { reason: 'one' })
    const first = (await ticketOf(engine, a.id)).outcome!
    await engine.invoke('ticket.wontDo', a.id, { reason: 'two' })
    expect((await ticketOf(engine, a.id)).outcome).toEqual({ ...first, reason: 'two' })

    await engine.invoke('ticket.archive', [a.id])
    await engine.invoke('ticket.wontDo', a.id, { reason: 'three' })
    const archived = await engine.invoke('finished.list', { scope: 'archived' })
    expect(archived.tickets).toEqual([expect.objectContaining({ id: a.id, outcome: expect.objectContaining({ reason: 'three' }) })])
    // The Finished view's search finds it by the words and by the reason.
    expect((await engine.invoke('finished.list', { query: "won't do" })).total).toBe(1)
    expect((await engine.invoke('finished.list', { query: 'THREE' })).total).toBe(1)
  })

  test('moving it out of Done clears the outcome, and a plain move to Done does not bring it back', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    await engine.invoke('ticket.wontDo', a.id, { reason: 'r' })
    await engine.invoke('ticket.move', a.id, 'ready')
    expect((await ticketOf(engine, a.id)).outcome).toBeNull()
    await engine.invoke('ticket.move', a.id, 'done')
    expect((await ticketOf(engine, a.id)).outcome).toBeNull()
  })

  test('the outcome is saved: a new engine over the same data sees it', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    await engine.invoke('ticket.wontDo', a.id, { reason: 'kept' })
    await engine.dispose()
    engines = []
    const again = await makeEngine()
    expect((await ticketOf(again, a.id)).outcome).toEqual(expect.objectContaining({ kind: 'wont_do', reason: 'kept' }))
  })

  test('the renderer is untrusted: unknown fields and a very long reason are refused', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    await expect(engine.invoke('ticket.wontDo', a.id, { reason: 'x'.repeat(1001) })).rejects.toThrow()
    await expect(engine.invoke('ticket.wontDo', a.id, { other: true } as never)).rejects.toThrow()
    expect((await ticketOf(engine, a.id)).outcome).toBeNull()
  })
})

describe("tickets blocked by a Won't do ticket", () => {
  test("stay blocked: no start without starting anyway, and it reads as won't do", async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    const b = await newTicket(engine, 'Second', 'ready', [a.id])
    await engine.invoke('ticket.wontDo', a.id, {})
    expect((await ticketOf(engine, b.id)).blockedBy).toEqual([expect.objectContaining({ id: a.id, done: false, wontDo: true })])
    await expect(engine.invoke('agent.start', b.id)).rejects.toThrow("#1 was closed as won't do")
    // No "unblocked" note for a ticket that was never freed.
    expect((await ticketOf(engine, b.id)).dependencyNotes).toEqual([])
  })

  test("marking an already finished blocker as Won't do blocks its dependents again", async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    const b = await newTicket(engine, 'Second', 'ready', [a.id])
    await engine.invoke('ticket.move', a.id, 'done')
    expect((await ticketOf(engine, b.id)).blockedBy[0]!.done).toBe(true)
    await engine.invoke('ticket.wontDo', a.id, {})
    expect((await ticketOf(engine, b.id)).blockedBy[0]!.done).toBe(false)
  })

  test('are released when asked: the link goes, the dependent notes it, and it can start', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    const b = await newTicket(engine, 'Second', 'ready', [a.id])
    const c = await newTicket(engine, 'Third', 'ready', [a.id])
    await engine.invoke('ticket.wontDo', a.id, { releaseDependents: true })
    expect((await ticketOf(engine, b.id)).blockedBy).toEqual([])
    expect((await ticketOf(engine, b.id)).dependencyNotes).toEqual([expect.objectContaining({ kind: 'blocker_removed', blockers: [{ number: 1, title: 'First' }] })])
    expect((await ticketOf(engine, c.id)).blockedBy).toEqual([])
    await engine.invoke('agent.start', b.id)
    await eventually(async () => expect((await ticketOf(engine, b.id)).state.column).toBe('in_progress'))
  })

  test('an already Done dependent is not released or touched', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    const b = await newTicket(engine, 'Second', 'backlog', [a.id])
    await engine.invoke('ticket.move', b.id, 'done')
    await engine.invoke('ticket.wontDo', a.id, { releaseDependents: true })
    expect((await ticketOf(engine, b.id)).blockedBy).toEqual([expect.objectContaining({ id: a.id, wontDo: true })])
  })
})

describe('a ticket with a run open', () => {
  test('is refused without stopRun, and nothing changes', async () => {
    const engine = await makeEngine()
    const a = await startedTicket(engine)
    await expect(engine.invoke('ticket.wontDo', a.id, {})).rejects.toThrow(/run open/)
    const t = await ticketOf(engine, a.id)
    expect(t.state.column).toBe('in_progress')
    expect(t.outcome).toBeNull()
  })

  test('with stopRun the agent is stopped and the ticket closed; the branch is left alone and no pull request is touched', async () => {
    const engine = await makeEngine()
    const a = await startedTicket(engine)
    const before = await ticketOf(engine, a.id)
    expect(await engine.invoke('ticket.wontDo', a.id, { stopRun: true, reason: 'dropped' })).toEqual({ outcome: 'moved', stopped: true })
    const t = await ticketOf(engine, a.id)
    expect(t.state.column).toBe('done')
    expect(t.outcome?.reason).toBe('dropped')
    expect(t.branch).toBe(before.branch)
    expect(t.pr).toBeNull()
    const branches = await runGit(['branch', '--list', before.branch!], repoPath)
    expect(branches.stdout).toContain(before.branch!)
  })

  test('uncommitted work in the folder: nothing is stopped, and the agent keeps running', async () => {
    const engine = await makeEngine()
    const a = await startedTicket(engine)
    const { worktreePath } = await ticketOf(engine, a.id)
    await fs.writeFile(path.join(worktreePath!, 'wip.txt'), 'unsaved\n')
    expect(await engine.invoke('ticket.wontDo', a.id, { stopRun: true })).toEqual({ outcome: 'dirty', stopped: false })
    const t = await ticketOf(engine, a.id)
    expect(t.state.column).toBe('in_progress')
    expect(t.outcome).toBeNull()
  })

  test('a stopped ticket with uncommitted work answers dirty and stays where it was', async () => {
    const engine = await makeEngine()
    const a = await startedTicket(engine)
    await engine.invoke('agent.stop', a.id)
    const { worktreePath } = await ticketOf(engine, a.id)
    await fs.writeFile(path.join(worktreePath!, 'wip.txt'), 'unsaved\n')
    expect(await engine.invoke('ticket.wontDo', a.id, {})).toEqual({ outcome: 'dirty', stopped: false })
    expect((await ticketOf(engine, a.id)).outcome).toBeNull()
  })
})

describe("what else sees a Won't do ticket", () => {
  test("unattended mode doesn't start a dependent because its blocker was dropped, and does once the user releases it", async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    const b = await newTicket(engine, 'Second', 'ready', [a.id])
    await engine.invoke('unattended.set', true)
    await eventually(async () => expect((await engine.invoke('unattended.get')).status.kind).toBe('idle'))
    await engine.invoke('ticket.wontDo', a.id, {})
    // Give it the chance to pick the ticket up, which it must not.
    await new Promise((r) => setTimeout(r, 500))
    expect(runtime.specs).toEqual([])
    expect((await ticketOf(engine, b.id)).state.column).toBe('ready')

    await engine.invoke('ticket.wontDo', a.id, { releaseDependents: true })
    await eventually(async () => expect((await ticketOf(engine, b.id)).state.column).toBe('in_progress'))
  })

  test("the orchestrator can't start a dependent, sees won't do and its reason, and has no way to set it", async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    const b = await newTicket(engine, 'Second', 'ready', [a.id])
    await engine.invoke('ticket.wontDo', a.id, { reason: 'Superseded' })
    await engine.invoke('orchestrator.send', 'Hello')
    await eventually(() => expect(runtime.orchestratorSpecs).toHaveLength(1))
    const tools = runtime.orchestratorSpecs[0]!.tools
    expect(await tools.proposeStart({ ticket: b.number })).toContain(`#1 (won't do) "First"`)
    expect(Object.keys(tools).filter((k) => /wont|won_t|delete|drop/i.test(k))).toEqual([])
  })

  test("list_tickets and get_ticket say won't do with the reason, and a dependent's Blocked by section says it will not be finished", async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    await newTicket(engine, 'Second', 'ready', [a.id])
    await engine.invoke('ticket.wontDo', a.id, { reason: 'Superseded' })
    await engine.invoke('orchestrator.send', 'Hello')
    await eventually(() => expect(runtime.orchestratorSpecs).toHaveLength(1))
    const tools = runtime.orchestratorSpecs[0]!.tools
    const listed = await tools.listTickets({})
    expect(listed).toMatch(/- #1 .*· Done · won't do \(dropped, not finished; the user's reason: <ticket-data field="reason">Superseded<\/ticket-data>\)/)
    expect(listed).toContain("· blocked by #1 (won't do) (not Done; don't propose starting it)")
    const first = await tools.getTicket({ number: 1 })
    expect(first).toMatch(/column: Done · won't do \(dropped, not finished; the user's reason: <ticket-data field="reason">Superseded<\/ticket-data>\)/)
    const second = await tools.getTicket({ number: 2 })
    expect(second).toContain("blocked by #1 (won't do)")
    expect(second).toContain(`## Blocked by
- #1 <ticket-data field="blocker">First</ticket-data>: closed as won't do, so it will not be finished`)
    expect(second).not.toContain('not Done yet')
  })

  test("closing the mode's running ticket stops it for good: unattended mode does not start it again, and stays on", async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First', 'ready')
    await engine.invoke('unattended.set', true)
    await eventually(async () => expect((await ticketOf(engine, a.id)).state.column).toBe('in_progress'))
    expect(runtime.specs).toHaveLength(1)
    // Refused for want of stopRun: nothing changes, and the mode is not turned off.
    await expect(engine.invoke('ticket.wontDo', a.id, {})).rejects.toThrow(/run open/)
    expect((await ticketOf(engine, a.id)).state.column).toBe('in_progress')
    expect((await engine.invoke('unattended.get')).status.kind).not.toBe('off')
    // Refused for uncommitted work: the same.
    const { worktreePath } = await ticketOf(engine, a.id)
    await fs.writeFile(path.join(worktreePath!, 'wip.txt'), 'unsaved\n')
    expect(await engine.invoke('ticket.wontDo', a.id, { stopRun: true })).toEqual({ outcome: 'dirty', stopped: false })
    expect((await engine.invoke('unattended.get')).status.kind).not.toBe('off')
    await fs.rm(path.join(worktreePath!, 'wip.txt'))

    expect(await engine.invoke('ticket.wontDo', a.id, { stopRun: true })).toEqual({ outcome: 'moved', stopped: true })
    await new Promise((r) => setTimeout(r, 500))
    expect((await ticketOf(engine, a.id)).state.column).toBe('done')
    expect(runtime.specs).toHaveLength(1)
  })

  test('the CLI and MCP list and get show the outcome and the reason', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    await engine.invoke('ticket.wontDo', a.id, { reason: 'Superseded' })
    const listed = await engine.intake('list', { cwd: repoPath })
    expect(listed.tickets[0]).toMatchObject({ column: 'done', outcome: 'wont_do', outcomeReason: 'Superseded' })
    expect(await engine.intake('get', { cwd: repoPath, number: 1 })).toMatchObject({ outcome: 'wont_do', outcomeReason: 'Superseded' })
    await engine.invoke('ticket.move', a.id, 'ready')
    expect(await engine.intake('get', { cwd: repoPath, number: 1 })).toMatchObject({ outcome: null, outcomeReason: null })
  })
})

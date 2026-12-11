import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { EngineEvent } from '../../shared/api'
import type { Ticket } from '../../shared/domain'
import { runGit } from '../git/git'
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

let tmp: string
let repoPath: string
let paths: HomePaths
let engines: Engine[]

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-reorder-tickets-'))
  repoPath = await makeRepo(path.join(tmp, 'repo'))
  paths = await testHome(path.join(tmp, 'home'))
  engines = []
})

afterEach(async () => {
  for (const e of engines) await e.dispose()
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** A session whose first turn stays open, so its tools can be called in it. */
const OPEN_TURN: FakeStep[] = [{ emit: { kind: 'session', sessionId: 'orch' } }, { waitForSend: true }]
const WORKING: FakeStep[] = [{ emit: { kind: 'session', sessionId: 'role-sess' } }, { waitForSend: true }]

async function makeEngine(): Promise<{ engine: Engine; runtime: FakeRuntime; events: EngineEvent[] }> {
  const runtime = new FakeRuntime(WORKING, { orchestrator: OPEN_TURN })
  const engine = await createEngine({ paths, migrationsDir, runtime, git: runGit, exec })
  engines.push(engine)
  await engine.invoke('workspace.open', repoPath)
  const events: EngineEvent[] = []
  engine.on((e) => events.push(e))
  return { engine, runtime, events }
}

const newTicket = (engine: Engine, title: string, column: 'backlog' | 'ready' = 'ready', owner?: 'human'): Promise<Ticket> =>
  engine.invoke('ticket.create', { title, intent: `Do ${title}`, spec: '', criteria: [], labels: [], column, ...(owner ? { owner } : {}) })

/** The tickets' numbers in a column of the board, top first. */
async function order(engine: Engine, column: string): Promise<number[]> {
  const { tickets } = await engine.invoke('board.get')
  return tickets
    .filter((t) => t.state.column === column)
    .sort((a, b) => a.rank - b.rank || a.number - b.number)
    .map((t) => t.number)
}

async function liveTools(engine: Engine, runtime: FakeRuntime) {
  await engine.invoke('orchestrator.send', 'Sort them')
  await eventually(() => expect(runtime.orchestratorSpecs).toHaveLength(1))
  return runtime.orchestratorSpecs[0]!.tools
}

/** Five tickets in Ready: #1 .. #5. */
async function five(engine: Engine, column: 'backlog' | 'ready' = 'ready'): Promise<Ticket[]> {
  const out: Ticket[] = []
  for (const title of ['A', 'B', 'C', 'D', 'E']) out.push(await newTicket(engine, title, column))
  return out
}

describe('reorder_tickets', () => {
  test.each([
    ['the top (the default)', { order: [4, 2] }, [4, 2, 1, 3, 5]],
    ['the top', { order: [5], placement: 'top' }, [5, 1, 2, 3, 4]],
    ['the bottom', { order: [2, 1], placement: 'bottom' }, [3, 4, 5, 2, 1]],
    ['before a ticket', { order: [5, 1], placement: { before: 3 } }, [2, 5, 1, 3, 4]],
    ['after a ticket', { order: [1, 2], placement: { after: 4 } }, [3, 4, 1, 2, 5]],
    ['after the last ticket', { order: [1], placement: { after: 5 } }, [2, 3, 4, 5, 1]]
  ])('moves the block to %s, in the order given, and the others keep theirs', async (_name, args, expected) => {
    const { engine, runtime, events } = await makeEngine()
    await five(engine)
    const tools = await liveTools(engine, runtime)

    const answer = await tools.reorderTickets({ column: 'ready', ...args })
    expect(answer).toMatch(/^Reordered Ready in repo: moved #\d/)
    expect(answer).toContain('The user can Undo it. Tell the user the new order.')
    expect(await order(engine, 'ready')).toEqual(expected)
    expect(events).toContainEqual({ type: 'board.changed', workspaceId: expect.any(String) })

    const thread = await engine.invoke('orchestrator.get')
    expect(thread.reorders).toHaveLength(1)
    expect(thread.events.at(-1)?.event).toMatchObject({ kind: 'tickets_reordered', workspace: 'repo', column: 'ready', reorderId: thread.reorders[0]!.id })
    expect(thread.reorders[0]!.moved.map((m) => m.number)).toEqual(args.order)
  })

  test('works in Backlog, and says nothing about unattended mode there', async () => {
    const { engine, runtime } = await makeEngine()
    await five(engine, 'backlog')
    const tools = await liveTools(engine, runtime)
    const answer = await tools.reorderTickets({ column: 'backlog', order: [3] })
    expect(answer).not.toContain('Unattended')
    expect(await order(engine, 'backlog')).toEqual([3, 1, 2, 4, 5])
    expect((await engine.invoke('orchestrator.get')).reorders[0]!.nextUp).toBeNull()
  })

  test('sorting a whole column names every ticket', async () => {
    const { engine, runtime } = await makeEngine()
    await five(engine)
    const tools = await liveTools(engine, runtime)
    await tools.reorderTickets({ column: 'ready', order: [5, 4, 3, 2, 1] })
    expect(await order(engine, 'ready')).toEqual([5, 4, 3, 2, 1])
  })

  test('refuses the whole call, changing nothing, for an unknown ticket, one in another column, a duplicate or a bad anchor', async () => {
    const { engine, runtime, events } = await makeEngine()
    await five(engine)
    const backlog = await newTicket(engine, 'F', 'backlog')
    const tools = await liveTools(engine, runtime)
    events.length = 0

    expect(await tools.reorderTickets({ column: 'ready', order: [3, 99] })).toBe('There is no ticket #99 in repo. Nothing was changed.')
    expect(await tools.reorderTickets({ column: 'ready', order: [3, backlog.number] })).toBe(`#${backlog.number} is in Backlog, not Ready. Nothing was changed.`)
    expect(await tools.reorderTickets({ column: 'ready', order: [3, 3] })).toBe('#3 is named twice. Nothing was changed.')
    expect(await tools.reorderTickets({ column: 'ready', order: [3], placement: { before: 3 } })).toMatch(/^#3 is both in the order .* Nothing was changed\.$/)
    expect(await tools.reorderTickets({ column: 'ready', order: [3], placement: { after: backlog.number } })).toMatch(/not Ready\. Nothing was changed\.$/)
    expect(await tools.reorderTickets({ column: 'ready', order: [] })).toMatch(/^Invalid: order/)
    expect(await tools.reorderTickets({ column: 'done', order: [1] })).toMatch(/^Invalid: column/)
    expect(await tools.reorderTickets({ column: 'ready', order: [1], placement: 'middle' })).toMatch(/^Invalid: /)
    expect(await tools.reorderTickets({ column: 'ready', order: [1], extra: true })).toMatch(/^Invalid: Unknown field: extra/)

    expect(await order(engine, 'ready')).toEqual([1, 2, 3, 4, 5])
    expect(await order(engine, 'backlog')).toEqual([backlog.number])
    expect(events.filter((e) => e.type === 'board.changed' || e.type === 'ticketReorder.changed')).toEqual([])
    expect((await engine.invoke('orchestrator.get')).reorders).toEqual([])
  })

  test('changes only the order: lanes, owners, holds and runs stay, and a ticket of the user can be moved', async () => {
    const { engine, runtime } = await makeEngine()
    const [a, b] = [await newTicket(engine, 'A'), await newTicket(engine, 'B')]
    const mine = await newTicket(engine, 'Mine', 'ready', 'human')
    await engine.invoke('ticket.hold', b!.id, {})
    const before = (await engine.invoke('board.get')).tickets
    const tools = await liveTools(engine, runtime)

    await tools.reorderTickets({ column: 'ready', order: [mine.number, b!.number] })
    expect(await order(engine, 'ready')).toEqual([mine.number, b!.number, a!.number])
    const after = (await engine.invoke('board.get')).tickets
    for (const t of after) {
      const was = before.find((x) => x.id === t.id)!
      expect({ column: t.state.column, owner: t.owner, held: t.held, title: t.title, updatedAt: t.updatedAt }).toEqual({
        column: was.state.column,
        owner: was.owner,
        held: was.held,
        title: was.title,
        updatedAt: was.updatedAt
      })
    }
    expect(await engine.invoke('run.list', a!.id).catch(() => [])).toEqual([])
  })

  test('says in Ready when the new order changes what unattended mode starts next, and records it', async () => {
    const { engine, runtime } = await makeEngine()
    await five(engine)
    const tools = await liveTools(engine, runtime)

    const answer = await tools.reorderTickets({ column: 'ready', order: [3] })
    expect(answer).toContain('Unattended mode starts Ready from the top, so it would now start #3 next instead of #1.')
    expect((await engine.invoke('orchestrator.get')).reorders[0]!.nextUp).toEqual({ before: 1, after: 3 })

    // Moving a ticket below the first does not change what starts next.
    const quiet = await tools.reorderTickets({ column: 'ready', order: [5], placement: { after: 3 } })
    expect(quiet).not.toContain('Unattended')
    expect((await engine.invoke('orchestrator.get')).reorders[1]!.nextUp).toBeNull()
  })

  test("skips held, blocked and the user's own tickets when it says what starts next", async () => {
    const { engine, runtime } = await makeEngine()
    const [a, b, c, d] = [await newTicket(engine, 'A'), await newTicket(engine, 'B'), await newTicket(engine, 'C'), await newTicket(engine, 'D')]
    const mine = await newTicket(engine, 'Mine', 'ready', 'human')
    await engine.invoke('ticket.hold', a!.id, {})
    await engine.invoke('ticket.setBlockedBy', b!.id, [d!.id])
    const tools = await liveTools(engine, runtime)

    // Before: #3 (C) is first startable; moving the user's own, held and blocked tickets to the top changes nothing.
    const none = await tools.reorderTickets({ column: 'ready', order: [mine.number, a!.number, b!.number] })
    expect(none).not.toContain('Unattended')
    const some = await tools.reorderTickets({ column: 'ready', order: [d!.number], placement: 'top' })
    expect(some).toContain(`would now start #${d!.number} next instead of #${c!.number}`)
  })

  test('says already in that order, and records nothing, when nothing would move', async () => {
    const { engine, runtime, events } = await makeEngine()
    await five(engine)
    const tools = await liveTools(engine, runtime)
    events.length = 0
    expect(await tools.reorderTickets({ column: 'ready', order: [1, 2] })).toBe('Ready in repo is already in that order; nothing was changed.')
    expect(await tools.reorderTickets({ column: 'ready', order: [5], placement: 'bottom' })).toMatch(/already in that order/)
    expect((await engine.invoke('orchestrator.get')).reorders).toEqual([])
    expect(events.filter((e) => e.type === 'board.changed')).toEqual([])
  })

  test('needs a workspace when more than one is open', async () => {
    const { engine, runtime } = await makeEngine()
    await five(engine)
    const other = await makeRepo(path.join(tmp, 'other'))
    await engine.invoke('workspace.open', other)
    const tools = await liveTools(engine, runtime)
    expect(await tools.reorderTickets({ column: 'ready', order: [3] })).toMatch(/Nothing was changed\.$/)
    expect((await engine.invoke('orchestrator.get')).reorders).toEqual([])
    expect(await tools.reorderTickets({ workspace: 'repo', column: 'ready', order: [3] })).toMatch(/^Reordered Ready in repo/)
    expect((await engine.invoke('orchestrator.get')).reorders).toHaveLength(1)
  })
})

describe('Undo of a reorder', () => {
  async function reordered() {
    const made = await makeEngine()
    await five(made.engine)
    const tools = await liveTools(made.engine, made.runtime)
    await tools.reorderTickets({ column: 'ready', order: [4, 5] })
    const [reorder] = (await made.engine.invoke('orchestrator.get')).reorders
    return { ...made, tools, reorder: reorder! }
  }

  test('restores the earlier order exactly, including the ranks, and cannot be done twice', async () => {
    const { engine, events, reorder } = await reordered()
    const ranksBefore = reorder.before.map((t) => [t.number, t.rank])
    expect(await order(engine, 'ready')).toEqual([4, 5, 1, 2, 3])
    events.length = 0

    const undone = await engine.invoke('ticket.undoReorder', reorder.id)
    expect(undone.undoneAt).not.toBeNull()
    expect(await order(engine, 'ready')).toEqual([1, 2, 3, 4, 5])
    const { tickets } = await engine.invoke('board.get')
    expect(ranksBefore.map(([n]) => [n, tickets.find((t) => t.number === n)!.rank])).toEqual(ranksBefore)
    expect(events).toContainEqual({ type: 'ticketReorder.changed', reorder: undone })
    expect(events).toContainEqual({ type: 'board.changed', workspaceId: reorder.workspaceId })
    await expect(engine.invoke('ticket.undoReorder', reorder.id)).rejects.toThrow(/already undone/)
  })

  test('is refused once the user reordered the column since, saying so', async () => {
    const { engine, reorder } = await reordered()
    const { tickets } = await engine.invoke('board.get')
    await engine.invoke('ticket.reorder', tickets.find((t) => t.number === 1)!.id, null)
    await expect(engine.invoke('ticket.undoReorder', reorder.id)).rejects.toThrow("Can't undo: Ready's order was changed since")
    expect(await order(engine, 'ready')).toEqual([4, 5, 2, 3, 1])
    expect((await engine.invoke('orchestrator.get')).reorders[0]!.undoneAt).toBeNull()
  })

  test('is refused when a ticket left the column, or one joined it', async () => {
    const { engine, reorder } = await reordered()
    const { tickets } = await engine.invoke('board.get')
    await engine.invoke('ticket.move', tickets.find((t) => t.number === 2)!.id, 'backlog')
    await expect(engine.invoke('ticket.undoReorder', reorder.id)).rejects.toThrow("Can't undo: #2 is no longer in Ready")
    await engine.invoke('ticket.move', tickets.find((t) => t.number === 2)!.id, 'ready')
    await newTicket(engine, 'F')
    await expect(engine.invoke('ticket.undoReorder', reorder.id)).rejects.toThrow(/Can't undo: /)
  })

  test("does not stop the Undo of an edit of the same ticket: a reorder is not a change to the ticket", async () => {
    const { engine, runtime } = await makeEngine()
    await five(engine)
    const tools = await liveTools(engine, runtime)
    await tools.updateTicket({ ticket: 1, title: 'Renamed' })
    await tools.reorderTickets({ column: 'ready', order: [1], placement: 'bottom' })
    const { edits } = await engine.invoke('orchestrator.get')
    await expect(engine.invoke('ticket.undoEdit', edits[0]!.id)).resolves.toMatchObject({ undoneAt: expect.any(String) })
  })
})

import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Db } from '../db/open'
import { createOrchestratorRepo } from './orchestrator'
import { FIXED_NOW, openTestDb } from './testDb'
import { createTicketReorderRepo, type NewTicketReorder, type TicketReorderRepo } from './ticketReorders'
import { createTicketRepo, type TicketRepo } from './tickets'
import { createWorkspaceRepo } from './workspaces'

let db: Db
let cleanup: () => void
let tickets: TicketRepo
let reorders: TicketReorderRepo
let workspaceId: string
let orchestratorRunId: string
let ids: string[]

beforeEach(async () => {
  ;({ db, cleanup } = await openTestDb())
  const now = () => FIXED_NOW
  workspaceId = (await createWorkspaceRepo(db, now).create('/r', 'main', 'r', 'r')).id
  orchestratorRunId = (await createOrchestratorRepo(db, now).create()).id
  tickets = createTicketRepo(db, now)
  reorders = createTicketReorderRepo(db, now)
  ids = []
  for (const title of ['A', 'B', 'C']) {
    ids.push((await tickets.create({ workspaceId, title, intent: title, spec: '', criteria: [], labels: [], column: 'ready' })).id)
  }
})
afterEach(() => cleanup())

const rankOf = async (id: string) => (await tickets.get(id)).rank
const topFirst = async () => (await tickets.list(workspaceId)).sort((a, b) => a.rank - b.rank).map((t) => t.title)

async function input(): Promise<NewTicketReorder> {
  const before = await Promise.all(ids.map(async (id, i) => ({ id, number: i + 1, rank: await rankOf(id) })))
  return {
    workspaceId,
    orchestratorRunId,
    column: 'ready',
    placement: 'top',
    moved: [{ id: ids[2]!, number: 3, title: 'C', from: 3, to: 1 }],
    before,
    after: [ids[2]!, ids[0]!, ids[1]!],
    nextUp: { before: 1, after: 3 }
  }
}

describe('ticket reorders', () => {
  test('apply writes the ranks and the record together, and the record reads back', async () => {
    const rec = await input()
    const lowest = Math.min(...rec.before.map((t) => t.rank))
    const made = await reorders.apply([{ id: ids[2]!, rank: lowest - 1 }], rec)
    expect(await topFirst()).toEqual(['C', 'A', 'B'])
    expect(made).toMatchObject({ workspaceId, column: 'ready', placement: 'top', after: rec.after, nextUp: { before: 1, after: 3 }, undoneAt: null })
    expect(made.before).toEqual(rec.before)
    expect(await reorders.get(made.id)).toEqual(made)
    expect(await reorders.listAll()).toEqual([made])
  })

  test('a placement next to a ticket and a missing nextUp round-trip', async () => {
    const made = await reorders.apply([], { ...(await input()), placement: { before: 2 }, nextUp: null })
    expect(made.placement).toEqual({ before: 2 })
    expect(made.nextUp).toBeNull()
  })

  test('does not stamp the tickets updatedAt', async () => {
    const was = (await tickets.get(ids[2]!)).updatedAt
    await reorders.apply([{ id: ids[2]!, rank: -5 }], await input())
    expect((await tickets.get(ids[2]!)).updatedAt).toBe(was)
  })

  test('undo puts every earlier rank back exactly and marks it undone; a second undo is refused', async () => {
    const rec = await input()
    const made = await reorders.apply([{ id: ids[2]!, rank: rec.before[0]!.rank - 1 }], rec)
    const undone = await reorders.undo(made)
    expect(undone.undoneAt).not.toBeNull()
    for (const t of rec.before) expect(await rankOf(t.id)).toBe(t.rank)
    expect(await topFirst()).toEqual(['A', 'B', 'C'])
    await expect(reorders.undo(undone)).rejects.toThrow('already undone')
  })

  test('a missing reorder is an error', async () => {
    await expect(reorders.get('nope')).rejects.toThrow('Reorder not found')
  })
})

import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Db } from '../db/open'
import { archiveBatches, criteria, holds, orchestratorEvents, orchestratorRuns, orchestratorWakes, pendingCleanups, proposals, ticketDeletions, ticketDependencies, ticketDependencyNotes, tickets, workspaces } from '../db/schema'
import { replaceDependencyStatements } from './dependencies'
import { createRepos, type Repos } from './index'
import { FIXED_NOW, openTestDb } from './testDb'

let db: Db
let cleanup: () => void
let repos: Repos
let wsId: string

beforeEach(async () => {
  ;({ db, cleanup } = await openTestDb())
  repos = createRepos(db, () => FIXED_NOW)
  wsId = (await repos.workspaces.create('C:\\code\\shop', 'main', 'shop', 'shop')).id
  await db.insert(orchestratorRuns).values({ id: 'orch', startedAt: FIXED_NOW.toISOString() })
})
afterEach(() => cleanup())

const make = (title: string, extra: { criteria?: string[] } = {}) =>
  repos.tickets.create({ workspaceId: wsId, title, intent: 'x', spec: '', criteria: extra.criteria ?? [], labels: [], column: 'backlog' })

const NOTHING = { release: [] as string[], attachmentsPath: null, scratchPaths: [] as string[] }

describe('ticket numbers are never reused', () => {
  test('deleting the newest ticket does not give its number to the next one', async () => {
    const a = await make('A')
    const b = await make('B')
    await repos.ticketDeletions.deleteRows(b.id, NOTHING)
    expect((await make('C')).number).toBe(3)
    expect(a.number).toBe(1)
  })

  test('createMany and a promotion take the next numbers too, after a deletion', async () => {
    await make('A')
    const b = await make('B')
    await repos.ticketDeletions.deleteRows(b.id, NOTHING)
    const many = await repos.tickets.createMany(
      ['X', 'Y'].map((title) => ({ workspaceId: wsId, title, intent: 'x', spec: '', criteria: [], labels: [], column: 'backlog' as const }))
    )
    expect(many.map((t) => t.number)).toEqual([3, 4])
    const promoted = await repos.tickets.createPromoted(many[0]!, { title: 'P', spec: '' })
    expect(promoted.number).toBe(5)
  })

  test('a failed batch gives the counter back', async () => {
    await make('A')
    await expect(
      repos.tickets.createMany([
        { workspaceId: wsId, title: 'ok', intent: 'x', spec: '', criteria: [], labels: [], column: 'backlog' },
        { workspaceId: 'nope', title: 'bad', intent: 'x', spec: '', criteria: [], labels: [], column: 'backlog' }
      ])
    ).rejects.toThrow()
    expect((await db.select().from(workspaces).where(eq(workspaces.id, wsId)))[0]!.lastTicketNumber).toBe(1)
    expect((await make('B')).number).toBe(2)
  })
})

describe('deleting a ticket', () => {
  test('removes its rows and the references that have no cascade, and nothing of a twin', async () => {
    const a = await make('A', { criteria: ['one', 'two'] })
    const twin = await make('Twin', { criteria: ['t'] })
    const at = FIXED_NOW.toISOString()
    // A hold, wakes of each kind, a cleanup row and proposals, for the ticket and for the twin.
    for (const t of [a, twin]) {
      await db.insert(holds).values({ id: `hold-${t.id}`, targetKind: 'ticket', targetId: t.id, createdAt: at })
      await db.insert(orchestratorWakes).values([
        { id: `w-${t.id}`, workspaceId: wsId, kind: 'done_review', ref: t.id, createdAt: at },
        { id: `wh-${t.id}`, workspaceId: wsId, kind: 'released_hold', ref: `hold-${t.id}`, createdAt: at, ackedAt: at }
      ])
      await db.insert(pendingCleanups).values({ ticketId: t.id, repoPath: 'r', worktreePath: 'p', branch: 'b', createdAt: at })
      await db.insert(proposals).values({ id: `p-${t.id}`, workspaceId: wsId, orchestratorRunId: 'orch', kind: 'hold', payload: JSON.stringify({ ticketId: t.id }), status: 'pending', createdAt: at })
    }
    await db.insert(proposals).values({ id: 'settled', workspaceId: wsId, orchestratorRunId: 'orch', kind: 'hold', payload: JSON.stringify({ ticketId: a.id }), status: 'confirmed', createdAt: at })

    await repos.ticketDeletions.deleteRows(a.id, NOTHING)

    expect(await db.select().from(tickets).where(eq(tickets.id, a.id))).toEqual([])
    expect((await db.select().from(criteria)).map((c) => c.ticketId)).toEqual([twin.id])
    expect((await db.select().from(holds)).map((h) => h.id)).toEqual([`hold-${twin.id}`])
    expect((await db.select().from(orchestratorWakes)).map((w) => w.id).sort()).toEqual([`w-${twin.id}`, `wh-${twin.id}`].sort())
    expect((await db.select().from(pendingCleanups)).map((c) => c.ticketId)).toEqual([twin.id])
    const ps = Object.fromEntries((await db.select().from(proposals)).map((p) => [p.id, p]))
    expect(ps[`p-${a.id}`]).toMatchObject({ status: 'failed', result: JSON.stringify({ error: `#${a.number} was deleted`, dropped: true }) })
    expect(ps[`p-${a.id}`]!.decidedAt).not.toBeNull()
    expect(ps[`p-${twin.id}`]!.status).toBe('pending')
    expect(ps.settled!.status).toBe('confirmed')
    expect(await repos.ticketDeletions.deletedOne(a.id)).toEqual({ id: a.id, workspaceId: wsId, number: a.number })
    expect(await repos.ticketDeletions.deletedOne(twin.id)).toBeNull()
  })

  test('the orchestrator thread and queue are free text and stay as they are', async () => {
    const a = await make('A')
    await db.insert(orchestratorEvents).values({ runId: 'orch', seq: 1, at: FIXED_NOW.toISOString(), json: JSON.stringify({ kind: 'text', text: `see #${a.number}` }) })
    await repos.ticketDeletions.deleteRows(a.id, NOTHING)
    expect(await db.select().from(orchestratorEvents)).toHaveLength(1)
  })

  test('released dependents lose the link and get a note; the others keep theirs', async () => {
    const blocker = await make('Blocker')
    const d1 = await make('D1')
    const d2 = await make('D2')
    const other = await make('Other')
    for (const t of [d1, d2]) {
      const [first, ...rest] = replaceDependencyStatements(db, t.id, [blocker.id, other.id], FIXED_NOW.toISOString())
      await db.batch([first!, ...rest])
    }
    await repos.ticketDeletions.deleteRows(blocker.id, { ...NOTHING, release: [d1.id, d2.id] })
    expect((await db.select().from(ticketDependencies)).map((l) => [l.ticketId, l.blockedById]).sort()).toEqual([[d1.id, other.id], [d2.id, other.id]].sort())
    const notes = await db.select().from(ticketDependencyNotes)
    expect(notes.map((n) => [n.ticketId, n.kind]).sort()).toEqual([[d1.id, 'blocker_removed'], [d2.id, 'blocker_removed']].sort())
    expect(JSON.parse(notes[0]!.blockers)).toEqual([{ number: blocker.number, title: 'Blocker' }])
  })

  test('pending create_tickets drafts lose the deleted number as a blocker, others are untouched', async () => {
    const a = await make('A')
    const at = FIXED_NOW.toISOString()
    const payload = { intent: 'i', column: 'backlog', tickets: [{ title: 'x', spec: '', criteria: [], labels: [], blocked_by: [a.number, 9] }, { title: 'y', spec: '', criteria: [], labels: [] }] }
    await db.insert(proposals).values({ id: 'ct', workspaceId: wsId, orchestratorRunId: 'orch', kind: 'create_tickets', payload: JSON.stringify(payload), status: 'pending', createdAt: at })
    expect(await repos.ticketDeletions.draftsBlockedBy(wsId, a.number)).toEqual([{ id: 'ct', drafts: 1 }])
    await repos.ticketDeletions.deleteRows(a.id, NOTHING)
    const [row] = await db.select().from(proposals).where(eq(proposals.id, 'ct'))
    expect(row!.status).toBe('pending')
    expect(JSON.parse(row!.payload).tickets[0].blocked_by).toEqual([9])
  })

  test('an archive batch counts one fewer, and its notice closes at none', async () => {
    const a = await make('A')
    await db.insert(archiveBatches).values({ id: 'batch', workspaceId: wsId, kind: 'sweep', olderThanDays: 7, count: 1, createdAt: FIXED_NOW.toISOString() })
    await db.update(tickets).set({ archiveBatchId: 'batch' }).where(eq(tickets.id, a.id))
    await repos.ticketDeletions.deleteRows(a.id, NOTHING)
    const [b] = await db.select().from(archiveBatches)
    expect(b).toMatchObject({ count: 0 })
    expect(b!.noticeClosedAt).not.toBeNull()
  })

  test('the tombstone keeps the files still to remove, and records them as removed', async () => {
    const a = await make('A')
    await repos.ticketDeletions.deleteRows(a.id, { release: [], attachmentsPath: '/h/attachments/shop/1', scratchPaths: ['/h/scratch/shop/1-a'] })
    expect(await repos.ticketDeletions.withFilesLeft()).toEqual([{ ticketId: a.id, number: 1, attachmentsPath: '/h/attachments/shop/1', scratchPaths: ['/h/scratch/shop/1-a'] }])
    await repos.ticketDeletions.filesRemoved(a.id, 'attachments')
    await repos.ticketDeletions.filesRemoved(a.id, 'scratch')
    expect(await repos.ticketDeletions.withFilesLeft()).toEqual([])
    expect(await db.select().from(ticketDeletions)).toHaveLength(1)
  })

  test('a promotion whose source was deleted still shows the source as deleted', async () => {
    const source = await make('Investigate')
    const promoted = await repos.tickets.createPromoted(source, { title: 'P', spec: '' })
    await repos.ticketDeletions.deleteRows(source.id, NOTHING)
    expect(await repos.tickets.promotions(wsId)).toEqual([
      { from: { id: source.id, number: 1, title: '', archived: false, deleted: true }, to: expect.objectContaining({ id: promoted.id }) }
    ])
  })

  test('every table that names a ticket is covered: a new ticket_id column must be classified here', async () => {
    const { getTableConfig } = await import('drizzle-orm/sqlite-core')
    const schema = await import('../db/schema')
    // Cascade from tickets (deleted with it), or handled by name in deleteRows.
    const handled = new Set(['pending_cleanups', 'ticket_deletions'])
    const unclassified: string[] = []
    for (const table of Object.values(schema)) {
      let cfg
      try {
        cfg = getTableConfig(table as never)
      } catch {
        continue
      }
      for (const col of cfg.columns) {
        // `tickets.promoted_from` is kept on purpose: the tombstone says what it was.
        if (!/(^|_)ticket_id$|^blocked_by_id$/.test(col.name) || cfg.name === 'tickets') continue
        const cascades = cfg.foreignKeys.some((fk) => fk.reference().columns.some((c) => c.name === col.name) && fk.onDelete === 'cascade' && getTableConfig(fk.reference().foreignTable).name === 'tickets')
        if (!cascades && !handled.has(cfg.name)) unclassified.push(`${cfg.name}.${col.name}`)
      }
    }
    expect(unclassified).toEqual([])
  })
})

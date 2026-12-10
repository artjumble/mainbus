import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Db } from '../db/open'
import {
  agentEvents,
  agentRuns,
  autoApprovals,
  criteria,
  decisions,
  holds,
  orchestratorRuns,
  orchestratorWakes,
  proposals,
  stuckEpisodes,
  ticketAttachments,
  ticketDependencies,
  ticketDependencyNotes,
  ticketEdits,
  ticketOwnerChanges,
  ticketRuns
} from '../db/schema'
import { replaceDependencyStatements } from './dependencies'
import { createRepos, type Repos } from './index'
import { FIXED_NOW, openTestDb, testRole } from './testDb'

let db: Db
let cleanup: () => void
let repos: Repos
let wsId: string
const AT = FIXED_NOW.toISOString()
const NOTHING = { release: [] as string[], attachmentsPath: null, scratchPaths: [] as string[] }

beforeEach(async () => {
  ;({ db, cleanup } = await openTestDb())
  repos = createRepos(db, () => FIXED_NOW)
  wsId = (await repos.workspaces.create('C:\\code\\shop', 'main', 'shop', 'shop')).id
  await db.insert(orchestratorRuns).values({ id: 'orch', startedAt: AT })
})
afterEach(() => cleanup())

const make = (title: string) => repos.tickets.create({ workspaceId: wsId, title, intent: 'x', spec: '', criteria: ['c'], labels: [], column: 'ready' })

/** Everything that hangs off a ticket: a run with events and a stuck episode, a decision, an edit, a link and a note, an attachment, an owner change, and the references without a cascade. */
async function populate(t: { id: string }, tag: string, other: { id: string }): Promise<void> {
  const runId = await repos.runs.create(t.id, [testRole()])
  await db.insert(agentEvents).values({ runId, seq: 1, at: AT, json: '{}' })
  await db.insert(stuckEpisodes).values({ id: `ep-${tag}`, agentRunId: runId, rule: 'silence', evidence: '[]', hitCount: 1, openedAt: AT, lastHitAt: AT })
  await db.insert(autoApprovals).values({ id: `aa-${tag}`, workspaceId: wsId, ticketId: t.id, agentRunId: runId, role: 'Implementer', tool: 'Bash', command: 'npm install', createdAt: AT })
  const decision = await repos.decisions.open({ ticketId: t.id, agentRunId: runId, kind: 'question', question: 'q', options: ['a'], recommended: null, allowAlways: false })
  await db.insert(ticketEdits).values({ id: `edit-${tag}`, ticketId: t.id, workspaceId: wsId, orchestratorRunId: 'orch', at: AT, fields: '[]', before: '{}', after: '{}', intentAdded: '[]', ticketUpdatedAt: AT })
  const [first, ...rest] = replaceDependencyStatements(db, t.id, [other.id], AT)
  await db.batch([first!, ...rest])
  await db.insert(ticketDependencyNotes).values({ id: `note-${tag}`, ticketId: t.id, kind: 'blocker_removed', at: AT, blockers: '[]', via: null })
  await db.insert(ticketAttachments).values({ id: `att-${tag}`, ticketId: t.id, filename: 'a.png', mime: 'image/png', size: 1, sha256: 'x', createdAt: AT })
  await db.insert(ticketOwnerChanges).values({ id: `own-${tag}`, ticketId: t.id, owner: 'human', at: AT })
  await db.insert(holds).values([
    { id: `hold-t-${tag}`, targetKind: 'ticket', targetId: t.id, createdAt: AT },
    { id: `hold-d-${tag}`, targetKind: 'decision', targetId: decision.id, createdAt: AT }
  ])
  await db.insert(orchestratorWakes).values([
    { id: `w-failure-${tag}`, workspaceId: wsId, kind: 'failure', ref: runId, createdAt: AT },
    { id: `w-stuck-${tag}`, workspaceId: wsId, kind: 'stuck', ref: `ep-${tag}`, createdAt: AT },
    { id: `w-resurfaced-${tag}`, workspaceId: wsId, kind: 'resurfaced', ref: decision.id, createdAt: AT, ackedAt: AT },
    { id: `w-hold-${tag}`, workspaceId: wsId, kind: 'released_hold', ref: `hold-d-${tag}`, createdAt: AT },
    { id: `w-review-${tag}`, workspaceId: wsId, kind: 'done_review', ref: t.id, createdAt: AT }
  ])
}

async function counts(tag: string, id: string): Promise<Record<string, number>> {
  const n = async (q: Promise<unknown[]>): Promise<number> => (await q).length
  const runs = await db.select().from(agentRuns).where(eq(agentRuns.ticketId, id))
  let events = 0
  for (const r of runs) events += await n(db.select().from(agentEvents).where(eq(agentEvents.runId, r.id)))
  return {
    autoApprovals: await n(db.select().from(autoApprovals).where(eq(autoApprovals.ticketId, id))),
    criteria: await n(db.select().from(criteria).where(eq(criteria.ticketId, id))),
    agentRuns: runs.length,
    ticketRuns: await n(db.select().from(ticketRuns).where(eq(ticketRuns.ticketId, id))),
    events,
    stuck: await n(db.select().from(stuckEpisodes).where(eq(stuckEpisodes.id, `ep-${tag}`))),
    decisions: await n(db.select().from(decisions).where(eq(decisions.ticketId, id))),
    edits: await n(db.select().from(ticketEdits).where(eq(ticketEdits.ticketId, id))),
    links: await n(db.select().from(ticketDependencies).where(eq(ticketDependencies.ticketId, id))),
    notes: await n(db.select().from(ticketDependencyNotes).where(eq(ticketDependencyNotes.ticketId, id))),
    attachments: await n(db.select().from(ticketAttachments).where(eq(ticketAttachments.ticketId, id))),
    owners: await n(db.select().from(ticketOwnerChanges).where(eq(ticketOwnerChanges.ticketId, id))),
    holds: (await db.select().from(holds)).filter((h) => h.id.endsWith(`-${tag}`)).length,
    wakes: (await db.select().from(orchestratorWakes)).filter((w) => w.id.endsWith(`-${tag}`)).length
  }
}

describe('deleting a ticket with everything attached', () => {
  test('every related row of the ticket is gone, and every one of its twin remains', async () => {
    const a = await make('A')
    const twin = await make('Twin')
    const anchor = await make('Anchor')
    await populate(a, 'a', anchor)
    await populate(twin, 't', anchor)
    const before = await counts('t', twin.id)
    expect(Object.values(await counts('a', a.id)).every((c) => c > 0)).toBe(true)

    await repos.ticketDeletions.deleteRows(a.id, NOTHING)

    expect(Object.values(await counts('a', a.id)).every((c) => c === 0)).toBe(true)
    expect(await counts('t', twin.id)).toEqual(before)
    expect(Object.values(before).every((c) => c > 0)).toBe(true)
  })
})

describe('proposals when a ticket is deleted', () => {
  const put = (id: string, kind: string, payload: unknown, status = 'pending') =>
    db.insert(proposals).values({ id, workspaceId: wsId, orchestratorRunId: 'orch', kind, payload: JSON.stringify(payload), status: status as 'pending', createdAt: AT })

  test('only a proposal whose ticketId is the ticket is dropped; a mention in text is left pending', async () => {
    const a = await make('A')
    await put('about', 'answer', { ticketId: a.id, decisionId: 'd' })
    await put('mention', 'create_tickets', { intent: `see ${a.id}`, column: 'backlog', tickets: [{ title: `uses ${a.id}`, spec: '', criteria: [], labels: [] }] })
    await put('other', 'hold', { ticketId: 'someone-else' })
    const changed = await repos.ticketDeletions.deleteRows(a.id, NOTHING)
    expect(changed).toEqual({ dropped: ['about'], rewritten: [] })
    const byId = Object.fromEntries((await db.select().from(proposals)).map((p) => [p.id, p]))
    expect(byId.about).toMatchObject({ status: 'failed' })
    expect(JSON.parse(byId.about!.result!)).toEqual({ error: '#1 was deleted', dropped: true })
    expect(byId.mention!.status).toBe('pending')
    expect(byId.other!.status).toBe('pending')
  })

  test('rewritten drafts are reported, so their cards can be refreshed', async () => {
    const a = await make('A')
    await put('drafts', 'create_tickets', { intent: 'i', column: 'backlog', tickets: [{ title: 'x', spec: '', criteria: [], labels: [], blocked_by: [1] }] })
    expect(await repos.ticketDeletions.deleteRows(a.id, NOTHING)).toEqual({ dropped: [], rewritten: ['drafts'] })
  })
})

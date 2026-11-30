import { randomUUID } from 'node:crypto'
import { and, asc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { ANSWERED_VIA_PHRASES, type CardVia, type Decision, type DecisionAnswer, type PermissionRequestParts } from '../../shared/domain'
import type { Db } from '../db/open'
import { decisions, holds, tickets } from '../db/schema'

/**
 * What Mainbus itself does with the answer to a question it asked on a role's behalf. Role ids are those of the
 * ticket run's snapshot; `fromRoleId` is the role that reported the problem.
 * - problem: the role reported a problem; one option hands it back to `toRoleId` (null: no earlier role), the
 *   other ("Keep going") reaches the agent as an answer.
 * - missing_worktree: the run's folder is gone after a restart; one option recreates it from `branch` and continues, the other stops the run.
 * - setup_failed: the workspace's setup command failed in the ticket's folder; Retry runs it again, Start without setup continues without it, Stop stops the run.
 * - leftover_folder: the ticket's own folder is no longer a git worktree but still holds files; one option deletes it and moves the ticket to Done (as Won't do when `wontDo` is set, which the answer then carries out), the other keeps it.
 * - round_trip: the pair has gone back and forth too often; "Keep going" does the hand-back, "Take over" stops.
 */
export type DecisionAction =
  | { kind: 'problem'; fromRoleId: string; toRoleId: string | null; details: string }
  | { kind: 'round_trip'; fromRoleId: string; toRoleId: string; details: string }
  | { kind: 'missing_worktree'; path: string; branch: string }
  | { kind: 'setup_failed' }
  | { kind: 'leftover_folder'; path: string; wontDo?: { reason: string | null; release: boolean } }

export interface DecisionRepo {
  open(
    d: Omit<Decision, 'id' | 'status' | 'deferredUntil' | 'answer' | 'createdAt' | 'answeredAt' | 'answeredBy' | 'answeredVia' | 'request'> & { request?: PermissionRequestParts | null },
    action?: DecisionAction): Promise<Decision>
  /** What Mainbus does with the decision's answer itself, or null when the answer goes to the agent as it is. */
  actionOf(id: string): Promise<DecisionAction | null>
  /** Replaces what the decision's answer does; the decision stays as it is. */
  setAction(id: string, action: DecisionAction): Promise<void>
  /** Throws unless the decision is still open (pending or deferred), and releases its hold; for one already answered, says where from ("Already answered from the board"). */
  answer(id: string, a: DecisionAnswer, via: CardVia): Promise<Decision>
  /**
   * Settles every open (pending or deferred) question of the run whose answer goes to the agent as it is (not a
   * permission, nor one with a DecisionAction) as answered by the user's message, releasing their holds, in one step.
   * Returns the ones it settled.
   */
  answerByMessage(agentRunId: string, text: string): Promise<Decision[]>
  /** Throws unless the decision is still pending or deferred. */
  expire(id: string): Promise<Decision>
  /** Puts a pending decision off until `until` (ISO) with a hold on it, in one step. Throws unless it is pending. */
  defer(id: string, until: string): Promise<Decision>
  /** The ticket's pending decisions: the ones waiting on the user now. */
  pending(ticketId: string): Promise<Decision[]>
  /** The ticket's deferred decisions, oldest first. */
  deferred(ticketId: string): Promise<Decision[]>
  /** The ticket's open decisions: pending and deferred. */
  unsettled(ticketId: string): Promise<Decision[]>
  /** Every decision of the ticket, whatever its status, in the order they were opened. */
  forTicket(ticketId: string): Promise<Decision[]>
  get(id: string): Promise<Decision>
  /** The workspace's decisions answered at or after `since` (every answered one when null), oldest answer first, with their ticket's number and title. */
  answeredSince(workspaceId: string, since: string | null): Promise<{ number: number; title: string; decision: Decision }[]>
  /** Every open (pending or deferred) decision of the workspace, oldest first, with their ticket's number and title. */
  openIn(workspaceId: string): Promise<{ number: number; title: string; decision: Decision }[]>
}

function toDecision(row: typeof decisions.$inferSelect, deferredUntil: string | null = null): Decision {
  return {
    id: row.id,
    ticketId: row.ticketId,
    agentRunId: row.agentRunId,
    kind: row.kind as Decision['kind'],
    question: row.question,
    request: row.request === null ? null : (JSON.parse(row.request) as PermissionRequestParts),
    options: JSON.parse(row.options) as string[],
    recommended: row.recommended,
    allowAlways: row.allowAlways,
    status: row.status as Decision['status'],
    deferredUntil: row.status === 'deferred' ? deferredUntil : null,
    answer: row.answer === null ? null : (JSON.parse(row.answer) as DecisionAnswer),
    createdAt: row.createdAt,
    answeredAt: row.answeredAt,
    answeredBy: row.answeredBy as Decision['answeredBy'],
    answeredVia: row.answeredVia as Decision['answeredVia']
  }
}

/** Why a decision can't be settled again: someone answered it (and from where), or it expired or was cancelled. */
function notPending(d: Decision): Error {
  if (d.status === 'answered' && d.answeredVia) return new Error(`Already answered ${ANSWERED_VIA_PHRASES[d.answeredVia]}`)
  return new Error(`Decision ${d.id} is ${d.status}, not pending`)
}

export function createDecisionRepo(db: Db, now: () => Date): DecisionRepo {
  /** The decisions of `rows`, the deferred ones with the date of their unreleased hold. */
  async function withDates(rows: (typeof decisions.$inferSelect)[]): Promise<Decision[]> {
    const deferredIds = rows.filter((r) => r.status === 'deferred').map((r) => r.id)
    const dates = new Map<string, string | null>()
    if (deferredIds.length > 0) {
      const held = await db
        .select({ targetId: holds.targetId, until: holds.until })
        .from(holds)
        .where(and(eq(holds.targetKind, 'decision'), isNull(holds.releasedAt), inArray(holds.targetId, deferredIds)))
      for (const h of held) dates.set(h.targetId, h.until)
    }
    return rows.map((r) => toDecision(r, dates.get(r.id) ?? null))
  }

  async function get(id: string): Promise<Decision> {
    const [row] = await db.select().from(decisions).where(eq(decisions.id, id))
    if (!row) throw new Error(`Decision not found: ${id}`)
    return (await withDates([row]))[0]
  }

  async function withStatus(ticketId: string, statuses: string[]): Promise<Decision[]> {
    const rows = await db
      .select()
      .from(decisions)
      .where(and(eq(decisions.ticketId, ticketId), inArray(decisions.status, statuses)))
      .orderBy(asc(sql`rowid`))
    return withDates(rows)
  }

  /**
   * Moves an open (pending or deferred) decision to a new state and releases its hold in the same step; the status
   * check is part of the UPDATE, so only one caller wins.
   */
  async function settle(id: string, set: Partial<typeof decisions.$inferInsert>): Promise<Decision> {
    const current = await get(id)
    if (current.status !== 'pending' && current.status !== 'deferred') throw notPending(current)
    const [changed] = await db.batch([
      db
        .update(decisions)
        .set(set)
        .where(and(eq(decisions.id, id), inArray(decisions.status, ['pending', 'deferred'])))
        .returning({ id: decisions.id }),
      // Whoever settled it, its hold goes; a settled decision has nothing to come back for.
      db
        .update(holds)
        .set({ releasedAt: now().toISOString() })
        .where(and(eq(holds.targetKind, 'decision'), eq(holds.targetId, id), isNull(holds.releasedAt)))
    ])
    // Someone else settled it between our check and our update.
    if (changed.length === 0) throw notPending(await get(id))
    return get(id)
  }

  async function defer(id: string, until: string): Promise<Decision> {
    const current = await get(id)
    if (current.status === 'deferred') throw new Error(`Already deferred until ${current.deferredUntil ?? 'later'}`)
    if (current.status !== 'pending') throw notPending(current)
    const [changed] = await db.batch([
      db.update(decisions).set({ status: 'deferred' }).where(and(eq(decisions.id, id), eq(decisions.status, 'pending'))).returning({ id: decisions.id }),
      db.insert(holds).select(
        sql`select ${randomUUID()}, 'decision', ${id}, null, ${until}, 'user', ${now().toISOString()}, null
          where exists (select 1 from decisions where id = ${id} and status = 'deferred')
          and not exists (select 1 from holds where target_kind = 'decision' and target_id = ${id} and released_at is null)`
      )
    ])
    // Someone else settled or deferred it between our check and our update.
    if (changed.length === 0) throw notPending(await get(id))
    return get(id)
  }

  return {
    async open(d, action) {
      const id = randomUUID()
      await db.insert(decisions).values({
        id,
        ticketId: d.ticketId,
        agentRunId: d.agentRunId,
        kind: d.kind,
        question: d.question,
        request: d.request ? JSON.stringify(d.request) : null,
        options: JSON.stringify(d.options),
        recommended: d.recommended,
        allowAlways: d.allowAlways,
        action: action ? JSON.stringify(action) : null,
        status: 'pending',
        answer: null,
        createdAt: now().toISOString(),
        answeredAt: null
      })
      return get(id)
    },

    async setAction(id, action) {
      await db.update(decisions).set({ action: JSON.stringify(action) }).where(eq(decisions.id, id))
    },

    async actionOf(id) {
      const [row] = await db.select({ action: decisions.action }).from(decisions).where(eq(decisions.id, id))
      if (!row) throw new Error(`Decision not found: ${id}`)
      return row.action === null ? null : (JSON.parse(row.action) as DecisionAction)
    },

    answer(id, a, via) {
      return settle(id, {
        status: 'answered',
        answer: JSON.stringify(a),
        answeredAt: now().toISOString(),
        answeredBy: 'user',
        answeredVia: via
      })
    },

    async answerByMessage(agentRunId, text) {
      const open = and(
        eq(decisions.agentRunId, agentRunId),
        eq(decisions.kind, 'question'),
        isNull(decisions.action),
        inArray(decisions.status, ['pending', 'deferred'])
      )
      const at = now().toISOString()
      // The holds go first: their condition selects the open decisions, which the second update settles.
      const [, settled] = await db.batch([
        db
          .update(holds)
          .set({ releasedAt: at })
          .where(
            and(
              eq(holds.targetKind, 'decision'),
              isNull(holds.releasedAt),
              inArray(holds.targetId, db.select({ id: decisions.id }).from(decisions).where(open))
            )
          ),
        db
          .update(decisions)
          .set({ status: 'answered', answer: JSON.stringify({ kind: 'message', text }), answeredAt: at, answeredBy: 'user', answeredVia: 'message' })
          .where(open)
          .returning({ id: decisions.id })
      ])
      return Promise.all(settled.map((r) => get(r.id)))
    },

    expire(id) {
      return settle(id, { status: 'expired', answeredAt: now().toISOString() })
    },

    defer,
    pending: (ticketId) => withStatus(ticketId, ['pending']),
    deferred: (ticketId) => withStatus(ticketId, ['deferred']),
    unsettled: (ticketId) => withStatus(ticketId, ['pending', 'deferred']),

    async forTicket(ticketId) {
      const rows = await db.select().from(decisions).where(eq(decisions.ticketId, ticketId)).orderBy(asc(sql`rowid`))
      return withDates(rows)
    },

    async answeredSince(workspaceId, since) {
      const rows = await db
        .select({ decision: decisions, number: tickets.number, title: tickets.title })
        .from(decisions)
        .innerJoin(tickets, eq(decisions.ticketId, tickets.id))
        .where(
          and(
            eq(tickets.workspaceId, workspaceId),
            eq(decisions.status, 'answered'),
            isNotNull(decisions.answeredAt),
            // At or after: one answered in the same millisecond is told twice rather than never.
            since === null ? undefined : gte(decisions.answeredAt, since)
          )
        )
        .orderBy(asc(decisions.answeredAt), asc(sql`${decisions}.rowid`))
      // Answered decisions are never deferred, so they carry no date.
      return rows.map((r) => ({ number: r.number, title: r.title, decision: toDecision(r.decision) }))
    },

    async openIn(workspaceId) {
      const rows = await db
        .select({ decision: decisions, number: tickets.number, title: tickets.title })
        .from(decisions)
        .innerJoin(tickets, eq(decisions.ticketId, tickets.id))
        .where(and(eq(tickets.workspaceId, workspaceId), inArray(decisions.status, ['pending', 'deferred'])))
        .orderBy(asc(decisions.createdAt), asc(sql`${decisions}.rowid`))
      const dated = await withDates(rows.map((r) => r.decision))
      return rows.map((r, i) => ({ number: r.number, title: r.title, decision: dated[i]! }))
    },

    get
  }
}

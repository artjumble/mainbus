import { randomUUID } from 'node:crypto'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { Db } from '../db/open'
import {
  agentRuns,
  archiveBatches,
  criteria,
  decisions,
  holds,
  orchestratorWakes,
  pendingCleanups,
  proposals,
  stuckEpisodes,
  ticketAttachments,
  ticketDeletions,
  ticketDependencies,
  ticketDependencyNotes,
  tickets
} from '../db/schema'

/** What the dialog tells the user will go, counted from the database. */
export interface DeletionCounts {
  criteria: number
  runs: number
  decisions: number
  attachments: number
}

/** A ticket that was deleted for good: what is left of it. */
export interface DeletedTicket {
  id: string
  workspaceId: string
  number: number
}

/** Files of a deleted ticket that are still to be removed (the app may have quit before they were). */
export interface DeletionLeftovers {
  ticketId: string
  number: number
  attachmentsPath: string | null
  scratchPaths: string[]
}

export interface TicketDeletionRepo {
  counts(ticketId: string): Promise<DeletionCounts>
  /**
   * Deletes the ticket's rows and every reference to it in ONE batch: it all goes, or nothing does. `release` are the dependents the
   * user agreed to free (their link goes, with a note); the others must have no link left to this ticket by then, which the caller
   * checks. `files` are recorded in the ticket's tombstone, to be removed after.
   */
  deleteRows(ticketId: string, opts: { release: string[]; attachmentsPath: string | null; scratchPaths: string[] }): Promise<{ dropped: string[]; rewritten: string[] }>
  /** Every deleted ticket of the workspace (or of all), for "#N (deleted)". */
  deleted(workspaceId?: string): Promise<DeletedTicket[]>
  /** One deleted ticket, or null. */
  deletedOne(ticketId: string): Promise<DeletedTicket | null>
  /** The deleted tickets whose files are not all removed. */
  withFilesLeft(): Promise<DeletionLeftovers[]>
  /** Marks a kind of file as removed; the tombstone stays. */
  filesRemoved(ticketId: string, what: 'attachments' | 'scratch'): Promise<void>
  /** Pending create_tickets proposals of the workspace whose drafts name this ticket number as a blocker. */
  draftsBlockedBy(workspaceId: string, number: number): Promise<{ id: string; drafts: number }[]>
}

export function createTicketDeletionRepo(db: Db, now: () => Date): TicketDeletionRepo {
  async function draftsPayloads(workspaceId: string, number: number) {
    const rows = await db
      .select({ id: proposals.id, payload: proposals.payload })
      .from(proposals)
      .where(and(eq(proposals.workspaceId, workspaceId), eq(proposals.kind, 'create_tickets'), eq(proposals.status, 'pending')))
    const out: { id: string; payload: string; stripped: string; drafts: number }[] = []
    for (const r of rows) {
      let parsed: { tickets?: { blocked_by?: unknown[] }[] }
      try {
        parsed = JSON.parse(r.payload)
      } catch {
        continue
      }
      let drafts = 0
      for (const t of parsed.tickets ?? []) {
        if (!Array.isArray(t.blocked_by) || !t.blocked_by.includes(number)) continue
        t.blocked_by = t.blocked_by.filter((b) => b !== number)
        drafts++
      }
      if (drafts > 0) out.push({ id: r.id, payload: r.payload, stripped: JSON.stringify(parsed), drafts })
    }
    return out
  }

  return {
    async counts(ticketId) {
      const n = async (query: Promise<{ c: number }[]>): Promise<number> => (await query)[0]!.c
      const count = sql<number>`count(*)`
      return {
        criteria: await n(db.select({ c: count }).from(criteria).where(eq(criteria.ticketId, ticketId))),
        runs: await n(db.select({ c: count }).from(agentRuns).where(eq(agentRuns.ticketId, ticketId))),
        decisions: await n(db.select({ c: count }).from(decisions).where(eq(decisions.ticketId, ticketId))),
        attachments: await n(db.select({ c: count }).from(ticketAttachments).where(eq(ticketAttachments.ticketId, ticketId)))
      }
    },

    async deleteRows(ticketId, opts) {
      const [row] = await db.select().from(tickets).where(eq(tickets.id, ticketId))
      if (!row) throw new Error(`Ticket not found: ${ticketId}`)
      const at = now().toISOString()
      const runs = db.select({ id: agentRuns.id }).from(agentRuns).where(eq(agentRuns.ticketId, ticketId))
      const episodes = db.select({ id: stuckEpisodes.id }).from(stuckEpisodes).where(inArray(stuckEpisodes.agentRunId, runs))
      const decisionIds = db.select({ id: decisions.id }).from(decisions).where(eq(decisions.ticketId, ticketId))
      const holdIds = db
        .select({ id: holds.id })
        .from(holds)
        .where(
          sql`(${holds.targetKind} = 'ticket' and ${holds.targetId} = ${ticketId}) or (${holds.targetKind} = 'decision' and ${holds.targetId} in (${decisionIds}))`
        )
      const droppedBefore = (
        await db
          .select({ id: proposals.id })
          .from(proposals)
          .where(and(eq(proposals.status, 'pending'), sql`json_extract(${proposals.payload}, '$.ticketId') = ${ticketId}`))
      ).map((p) => p.id)
      const items: BatchItem<'sqlite'>[] = [
        // News about the ticket's runs, episodes, holds and decisions, and its own review: nothing is left to hear.
        db
          .delete(orchestratorWakes)
          .where(
            sql`(${orchestratorWakes.kind} = 'failure' and ${orchestratorWakes.ref} in (${runs}))
              or (${orchestratorWakes.kind} = 'stuck' and ${orchestratorWakes.ref} in (${episodes}))
              or (${orchestratorWakes.kind} = 'released_hold' and ${orchestratorWakes.ref} in (${holdIds}))
              or (${orchestratorWakes.kind} = 'resurfaced' and ${orchestratorWakes.ref} in (${decisionIds}))
              or (${orchestratorWakes.kind} = 'done_review' and ${orchestratorWakes.ref} = ${ticketId})`
          ),
        db.delete(holds).where(sql`${holds.id} in (${holdIds})`),
        // A pending proposal about the ticket can no longer be carried out; settled ones stay as receipts.
        db
          .update(proposals)
          .set({ status: 'failed', result: JSON.stringify({ error: `#${row.number} was deleted`, dropped: true }), decidedAt: at })
          // The structured field only: a mention of the id in free text leaves a proposal alone.
          .where(and(eq(proposals.status, 'pending'), sql`json_extract(${proposals.payload}, '$.ticketId') = ${ticketId}`))
      ]
      // Pending create_tickets drafts that name this number as a blocker lose it, only while unchanged.
      const drafts = await draftsPayloads(row.workspaceId, row.number)
      for (const p of drafts) {
        items.push(
          db
            .update(proposals)
            .set({ payload: p.stripped })
            .where(and(eq(proposals.id, p.id), eq(proposals.status, 'pending'), eq(proposals.payload, p.payload)))
        )
      }
      // Dependents the user agreed to free: the link goes, with a note, as Won't do's release does.
      const release = [...new Set(opts.release)]
      for (const dependent of release) {
        items.push(
          db.delete(ticketDependencies).where(and(eq(ticketDependencies.blockedById, ticketId), eq(ticketDependencies.ticketId, dependent))),
          db.insert(ticketDependencyNotes).values({
            id: randomUUID(),
            ticketId: dependent,
            kind: 'blocker_removed',
            at,
            blockers: JSON.stringify([{ number: row.number, title: row.title }]),
            via: null
          }),
          db.update(tickets).set({ updatedAt: at }).where(eq(tickets.id, dependent))
        )
      }
      if (row.archiveBatchId !== null) {
        items.push(
          db
            .update(archiveBatches)
            .set({ count: sql`max(${archiveBatches.count} - 1, 0)`, noticeClosedAt: sql`case when ${archiveBatches.count} <= 1 then coalesce(${archiveBatches.noticeClosedAt}, ${at}) else ${archiveBatches.noticeClosedAt} end` })
            .where(eq(archiveBatches.id, row.archiveBatchId))
        )
      }
      items.push(
        db.delete(pendingCleanups).where(eq(pendingCleanups.ticketId, ticketId)),
        db.insert(ticketDeletions).values({
          ticketId,
          workspaceId: row.workspaceId,
          number: row.number,
          deletedAt: at,
          attachmentsPath: opts.attachmentsPath,
          scratchPaths: opts.scratchPaths.length > 0 ? JSON.stringify(opts.scratchPaths) : null
        }),
        // Last: the rows below it cascade (criteria, attachments, runs, events, stuck, decisions, edits, links, notes, owner changes).
        db.delete(tickets).where(eq(tickets.id, ticketId))
      )
      const [first, ...rest] = items
      await db.batch([first!, ...rest])
      // What the batch dropped, read back (a proposal made between the read above and the batch is included).
      const dropped = (
        await db
          .select({ id: proposals.id })
          .from(proposals)
          .where(and(eq(proposals.status, 'failed'), eq(proposals.decidedAt, at), sql`json_extract(${proposals.result}, '$.dropped') = 1`))
      ).map((p) => p.id)
      return { dropped: [...new Set([...droppedBefore, ...dropped])], rewritten: drafts.map((d) => d.id) }
    },

    async deleted(workspaceId) {
      const rows = workspaceId
        ? await db.select().from(ticketDeletions).where(eq(ticketDeletions.workspaceId, workspaceId))
        : await db.select().from(ticketDeletions)
      return rows.map((r) => ({ id: r.ticketId, workspaceId: r.workspaceId, number: r.number }))
    },

    async deletedOne(ticketId) {
      const [r] = await db.select().from(ticketDeletions).where(eq(ticketDeletions.ticketId, ticketId))
      return r ? { id: r.ticketId, workspaceId: r.workspaceId, number: r.number } : null
    },

    async withFilesLeft() {
      const rows = await db.select().from(ticketDeletions)
      return rows
        .filter((r) => r.attachmentsPath !== null || r.scratchPaths !== null)
        .map((r) => ({
          ticketId: r.ticketId,
          number: r.number,
          attachmentsPath: r.attachmentsPath,
          scratchPaths: r.scratchPaths === null ? [] : (JSON.parse(r.scratchPaths) as string[])
        }))
    },

    async filesRemoved(ticketId, what) {
      await db
        .update(ticketDeletions)
        .set(what === 'attachments' ? { attachmentsPath: null } : { scratchPaths: null })
        .where(eq(ticketDeletions.ticketId, ticketId))
    },

    async draftsBlockedBy(workspaceId, number) {
      return (await draftsPayloads(workspaceId, number)).map((p) => ({ id: p.id, drafts: p.drafts }))
    }
  }
}

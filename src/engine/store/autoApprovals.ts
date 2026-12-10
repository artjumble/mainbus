import { randomUUID } from 'node:crypto'
import { and, desc, eq, gte, lt, or, sql } from 'drizzle-orm'
import type { ApprovalTicket, AutoApproval } from '../../shared/autoApprovals'
import type { Db } from '../db/open'
import { autoApprovals, tickets } from '../db/schema'

export interface NewAutoApproval {
  workspaceId: string
  ticketId: string
  agentRunId: string
  role: string
  tool: string
  command: string | null
  path: string | null
  input: string | null
  reason: string | null
}

export interface AutoApprovalRepo {
  add(row: NewAutoApproval): Promise<void>
  /** Newest first; `before` continues after the last row of a page. */
  list(workspaceId: string, opts?: { ticketId?: string; before?: { at: string; id: string }; limit?: number }): Promise<AutoApproval[]>
  /** The times of the approvals at or after `sinceIso`, newest first. */
  since(workspaceId: string, sinceIso: string): Promise<string[]>
  count(workspaceId: string, ticketId?: string): Promise<number>
  /** The tickets that appear in the log, newest number first. */
  tickets(workspaceId: string): Promise<ApprovalTicket[]>
}

export function createAutoApprovalRepo(db: Db, now: () => Date): AutoApprovalRepo {
  return {
    async add(row) {
      await db.insert(autoApprovals).values({ id: randomUUID(), ...row, createdAt: now().toISOString() })
    },
    async list(workspaceId, opts = {}) {
      const where = and(
        eq(autoApprovals.workspaceId, workspaceId),
        opts.ticketId !== undefined ? eq(autoApprovals.ticketId, opts.ticketId) : undefined,
        opts.before
          ? or(
              lt(autoApprovals.createdAt, opts.before.at),
              and(eq(autoApprovals.createdAt, opts.before.at), lt(autoApprovals.id, opts.before.id))
            )
          : undefined
      )
      const rows = await db
        .select({ a: autoApprovals, number: tickets.number, title: tickets.title })
        .from(autoApprovals)
        .innerJoin(tickets, eq(tickets.id, autoApprovals.ticketId))
        .where(where)
        .orderBy(desc(autoApprovals.createdAt), desc(autoApprovals.id))
        .limit(opts.limit ?? 100)
      return rows.map(({ a, number, title }) => ({
        id: a.id,
        at: a.createdAt,
        ticketId: a.ticketId,
        number,
        title,
        runId: a.agentRunId,
        role: a.role,
        tool: a.tool,
        command: a.command,
        path: a.path,
        input: a.input,
        reason: a.reason
      }))
    },
    async since(workspaceId, sinceIso) {
      const rows = await db
        .select({ at: autoApprovals.createdAt })
        .from(autoApprovals)
        .where(and(eq(autoApprovals.workspaceId, workspaceId), gte(autoApprovals.createdAt, sinceIso)))
        .orderBy(desc(autoApprovals.createdAt))
      return rows.map((r) => r.at)
    },
    async count(workspaceId, ticketId) {
      const [row] = await db
        .select({ n: sql<number>`count(*)` })
        .from(autoApprovals)
        .where(and(eq(autoApprovals.workspaceId, workspaceId), ticketId !== undefined ? eq(autoApprovals.ticketId, ticketId) : undefined))
      return Number(row?.n ?? 0)
    },
    async tickets(workspaceId) {
      return db
        .selectDistinct({ id: tickets.id, number: tickets.number, title: tickets.title })
        .from(autoApprovals)
        .innerJoin(tickets, eq(tickets.id, autoApprovals.ticketId))
        .where(eq(autoApprovals.workspaceId, workspaceId))
        .orderBy(desc(tickets.number))
    }
  }
}

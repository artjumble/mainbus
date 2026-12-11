import { randomUUID } from 'node:crypto'
import { asc, eq, and, isNull } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { ReorderPlacement, TicketReorder } from '../../shared/domain'
import type { Db } from '../db/open'
import { ticketReorders, tickets } from '../db/schema'

export interface NewTicketReorder {
  workspaceId: string
  orchestratorRunId: string
  column: 'backlog' | 'ready'
  placement: ReorderPlacement
  moved: TicketReorder['moved']
  before: TicketReorder['before']
  after: string[]
  nextUp: TicketReorder['nextUp']
}

export interface TicketReorderRepo {
  /** Writes the new ranks and the record of the reorder in one batch: all of it or none. Only ranks change, not the tickets' updatedAt. */
  apply(ranks: { id: string; rank: number }[], input: NewTicketReorder): Promise<TicketReorder>
  get(id: string): Promise<TicketReorder>
  /** Every reorder, oldest first. */
  listAll(): Promise<TicketReorder[]>
  /** Puts every ticket of the column back at its earlier rank and marks the reorder undone; refuses one already undone. The caller checks the column. */
  undo(reorder: TicketReorder, at?: string): Promise<TicketReorder>
}

function toReorder(row: typeof ticketReorders.$inferSelect): TicketReorder {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    column: row.column,
    at: row.at,
    placement: JSON.parse(row.placement) as ReorderPlacement,
    moved: JSON.parse(row.moved) as TicketReorder['moved'],
    before: JSON.parse(row.before) as TicketReorder['before'],
    after: JSON.parse(row.after) as string[],
    nextUp: row.nextUp === null ? null : (JSON.parse(row.nextUp) as TicketReorder['nextUp']),
    undoneAt: row.undoneAt
  }
}

const rankStatement = (db: Db, e: { id: string; rank: number }): BatchItem<'sqlite'> =>
  db.update(tickets).set({ rank: e.rank }).where(eq(tickets.id, e.id))

export function createTicketReorderRepo(db: Db, now: () => Date): TicketReorderRepo {
  async function get(id: string): Promise<TicketReorder> {
    const [row] = await db.select().from(ticketReorders).where(eq(ticketReorders.id, id))
    if (!row) throw new Error(`Reorder not found: ${id}`)
    return toReorder(row)
  }

  return {
    get,

    async apply(ranks, input) {
      const id = randomUUID()
      const insert = db.insert(ticketReorders).values({
        id,
        workspaceId: input.workspaceId,
        orchestratorRunId: input.orchestratorRunId,
        column: input.column,
        at: now().toISOString(),
        placement: JSON.stringify(input.placement),
        moved: JSON.stringify(input.moved),
        before: JSON.stringify(input.before),
        after: JSON.stringify(input.after),
        nextUp: input.nextUp === null ? null : JSON.stringify(input.nextUp)
      })
      const [first, ...rest] = [...ranks.map((r) => rankStatement(db, r)), insert]
      await db.batch([first!, ...rest])
      return get(id)
    },

    async listAll() {
      return (await db.select().from(ticketReorders).orderBy(asc(ticketReorders.at))).map(toReorder)
    },

    async undo(reorder, at = now().toISOString()) {
      if (reorder.undoneAt !== null) throw new Error('This reorder is already undone')
      const mark = db
        .update(ticketReorders)
        .set({ undoneAt: at })
        .where(and(eq(ticketReorders.id, reorder.id), isNull(ticketReorders.undoneAt)))
      const [first, ...rest] = [...reorder.before.map((t) => rankStatement(db, { id: t.id, rank: t.rank })), mark]
      await db.batch([first!, ...rest])
      return get(reorder.id)
    }
  }
}

import type { BoardTicket } from '../../shared/api'
import type { Column } from '../../shared/domain'
import { agentsMayAct } from '../../shared/owner'

/** What the tray shows: how many agents work, how many items wait for the user, and how many agents keep a closed window's app running. */
export interface Activity {
  working: number
  /** Items in the Needs you inboxes, summed over the workspaces. */
  needsYou: number
  /**
   * Agents that are working or queued: "keep running until agents finish" waits for these. One waiting on the user or
   * paused isn't counted: restart recovery brings it back on the next launch.
   */
  busy: number
}

const BUSY_STATUSES = new Set(['working', 'queued'])

export function countActivity(boards: BoardTicket[][]): Activity {
  const a: Activity = { working: 0, needsYou: 0, busy: 0 }
  for (const ticket of boards.flat()) {
    if (!agentsMayAct(ticket)) continue
    const { agentStatus, column } = ticket.state
    if (agentStatus === 'working') a.working++
    if (column === 'needs_you') a.needsYou++
    if (agentStatus && BUSY_STATUSES.has(agentStatus)) a.busy++
  }
  return a
}

/** A ticket that just reached Needs you or Review. */
export interface Arrival {
  workspaceId: string
  ticketId: string
  number: number
  title: string
  column: 'needs_you' | 'review'
  summary: string | null
}

export type ColumnSnapshot = Map<string, Column>

export function snapshotOf(tickets: BoardTicket[]): ColumnSnapshot {
  return new Map(tickets.map((t) => [t.id, t.state.column]))
}

/**
 * The tickets that moved into Needs you or Review since `prev`. The first snapshot (`prev` null) only seeds, so
 * nothing announces at launch; a ticket that was in the column already is not an arrival.
 */
export function arrivals(prev: ColumnSnapshot | null, tickets: BoardTicket[]): Arrival[] {
  if (!prev) return []
  const out: Arrival[] = []
  for (const t of tickets) {
    const column = t.state.column
    if (column !== 'needs_you' && column !== 'review') continue
    // The user's own ticket in these lanes is where they put it, not an agent asking for them.
    if (!agentsMayAct(t)) continue
    if (prev.get(t.id) === column) continue
    out.push({ workspaceId: t.workspaceId, ticketId: t.id, number: t.number, title: t.title, column, summary: t.state.summary })
  }
  return out
}

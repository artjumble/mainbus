import { z } from 'zod'
import type { ReorderPlacement, Ticket } from '../../shared/domain'
import { agentsMayAct } from '../../shared/owner'
import { parsePayload } from '../proposals/kind'

/** The most tickets one reorder_tickets call may name. */
export const MAX_REORDER = 500

const ticketNumber = z.number().int().positive()

/** What reorder_tickets takes, besides the `workspace` the session takes off first. */
const reorderInput = z
  .object({
    column: z.enum(['backlog', 'ready']),
    /** The ticket numbers in the wanted order. */
    order: z.array(ticketNumber).min(1).max(MAX_REORDER),
    placement: z.union([z.literal('top'), z.literal('bottom'), z.strictObject({ before: ticketNumber }), z.strictObject({ after: ticketNumber })]).optional()
  })
  .strict()

export interface ReorderInput {
  column: 'backlog' | 'ready'
  order: number[]
  placement: ReorderPlacement
}

export function parseReorderInput(input: unknown): ReorderInput {
  const parsed = parsePayload(reorderInput, input)
  return { column: parsed.column, order: parsed.order, placement: parsed.placement ?? 'top' }
}

/**
 * The ticket unattended mode would start first from Ready's `order` (top first): the first that agents may work on, that
 * isn't held and isn't blocked, or null. Mirrors UnattendedMode's fill, which takes Ready from the top.
 */
export function nextUpOf(
  order: Pick<Ticket, 'id' | 'number' | 'owner'>[],
  skip: { held: Set<string>; blocked: Set<string> }
): number | null {
  for (const t of order) {
    if (!agentsMayAct(t)) continue
    if (skip.held.has(t.id) || skip.blocked.has(t.id)) continue
    return t.number
  }
  return null
}

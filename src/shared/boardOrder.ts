// The order of tickets on the board, shared by the engine and the renderer: Backlog and Ready are ordered by the
// user (a stored rank, smaller is higher); the other columns stay in ticket-number order.
import type { Column } from './domain'

export const BOARD_COLUMNS: readonly Column[] = ['backlog', 'ready', 'in_progress', 'needs_you', 'review', 'done']

/** Columns whose order the user sets. */
export const RANKED_COLUMNS: readonly Column[] = ['backlog', 'ready']

export function isRanked(column: Column): column is 'backlog' | 'ready' {
  return column === 'backlog' || column === 'ready'
}

type Ranked = { rank: number; number: number }

/** Rank first, then number; a missing rank (NaN) falls back to number. */
export function compareRank(a: Ranked, b: Ranked): number {
  return a.rank - b.rank || a.number - b.number
}

/** The tickets grouped by column in the board's order; Backlog and Ready by rank, the rest by number. */
export function inBoardOrder<T extends Ranked>(tickets: T[], columnOf: (t: T) => Column): T[] {
  const out: T[] = []
  for (const column of BOARD_COLUMNS) {
    const inColumn = tickets.filter((t) => columnOf(t) === column)
    inColumn.sort(isRanked(column) ? compareRank : (a, b) => a.number - b.number)
    out.push(...inColumn)
  }
  return out
}

export interface Placement {
  /** The moving ticket's new rank, or 'bottom' for the end of its column. */
  rank: number | 'bottom'
  /** Other tickets to renumber first (keeping their order) when no rank fits between the neighbours. */
  rebalance: { id: string; rank: number }[]
}

/**
 * Where a ticket goes among `column` (the target column's tickets in order, without or with the moving one):
 * just before `before`, or at the bottom when `before` is null.
 */
export function placement(column: { id: string; rank: number }[], movingId: string, before: string | null): Placement {
  if (before === null) return { rank: 'bottom', rebalance: [] }
  if (before === movingId) throw new Error('A ticket cannot be placed before itself')
  const others = column.filter((t) => t.id !== movingId)
  const i = others.findIndex((t) => t.id === before)
  if (i < 0) throw new Error(`That ticket isn't in the column: ${before}`)
  const next = others[i]!.rank
  if (i === 0) return { rank: next - 1, rebalance: [] }
  const prev = others[i - 1]!.rank
  const mid = (prev + next) / 2
  if (mid > prev && mid < next) return { rank: mid, rebalance: [] }
  return { rank: i + 0.5, rebalance: others.map((t, k) => ({ id: t.id, rank: k + 1 })) }
}

/**
 * The lane a ticket shows in on the board. The board has no Needs you lane: what agents wait on is in the inbox above
 * it, and the ticket itself stays in In progress.
 */
export function boardLane(column: Column): Column {
  return column === 'needs_you' ? 'in_progress' : column
}

export type BlockPlace = { at: 'top' } | { at: 'bottom' } | { at: 'before'; id: string } | { at: 'after'; id: string }

/**
 * Where a block of tickets goes among `column` (the column's tickets in order): `ids`, in the order given, at the top, at
 * the bottom, or just before or after the `id` ticket. The other tickets keep their order. `ranks` are the new ranks of the
 * block's tickets only, unless no rank fits between the neighbours: then the whole new order is renumbered 1..n.
 */
export function blockPlacement(
  column: { id: string; rank: number }[],
  ids: string[],
  place: BlockPlace
): { order: string[]; ranks: { id: string; rank: number }[] } {
  const inColumn = new Set(column.map((t) => t.id))
  if (new Set(ids).size !== ids.length) throw new Error('A ticket is named twice')
  for (const id of ids) if (!inColumn.has(id)) throw new Error(`That ticket isn't in the column: ${id}`)
  const moving = new Set(ids)
  const others = column.filter((t) => !moving.has(t.id))
  let i: number
  if (place.at === 'top') i = 0
  else if (place.at === 'bottom') i = others.length
  else {
    if (moving.has(place.id)) throw new Error('A block cannot be placed next to one of its own tickets')
    const at = others.findIndex((t) => t.id === place.id)
    if (at < 0) throw new Error(`That ticket isn't in the column: ${place.id}`)
    i = place.at === 'before' ? at : at + 1
  }
  const order = [...others.slice(0, i).map((t) => t.id), ...ids, ...others.slice(i).map((t) => t.id)]
  const k = ids.length
  const prev = i > 0 ? others[i - 1]!.rank : null
  const next = i < others.length ? others[i]!.rank : null
  const rankAt = (j: number): number =>
    prev === null && next === null ? j + 1 : prev === null ? next! - k + j : next === null ? prev + 1 + j : prev + ((next - prev) * (j + 1)) / (k + 1)
  const ranks = ids.map((id, j) => ({ id, rank: rankAt(j) }))
  const inside = ranks.every((r, j) => (j === 0 || r.rank > ranks[j - 1]!.rank) && (prev === null || r.rank > prev) && (next === null || r.rank < next))
  if (inside) return { order, ranks }
  return { order, ranks: order.map((id, j) => ({ id, rank: j + 1 })) }
}

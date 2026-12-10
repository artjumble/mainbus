import { KeyboardCode, type KeyboardCoordinateGetter } from '@dnd-kit/core'
import { isRanked } from '../../../shared/boardOrder'
import type { Column } from '../../../shared/domain'
import { canDropOn } from '../../../shared/owner'

interface Box {
  top: number
  bottom: number
}

const centerOf = (r: Box): number => (r.top + r.bottom) / 2

/**
 * The slot a card held with its centre at `centerY` takes among the other cards (rects top to bottom, the held card
 * left out): the number of cards whose centre is above it. 0 is the top; `others.length` is the bottom.
 */
export function slotIn(centerY: number, others: Box[]): number {
  return others.filter((r) => centerOf(r) < centerY).length
}

/** The y of a card's centre when it sits in `slot` among `others`: the boundary the slot's drop line is drawn at. */
export function slotCenter(slot: number, others: Box[]): number {
  if (others.length === 0) return 0
  if (slot <= 0) return others[0]!.top
  if (slot >= others.length) return others[others.length - 1]!.bottom
  return (centerOf(others[slot - 1]!) + centerOf(others[slot]!)) / 2
}

/** The cards of a column, top to bottom, with their rects, leaving out the one held. */
export function cardRects(column: Element | null, heldId: string): { id: string; top: number; bottom: number }[] {
  if (!column) return []
  return [...column.querySelectorAll<HTMLElement>('[data-ticket-id]')]
    .filter((el) => el.dataset.ticketId !== heldId)
    .map((el) => {
      const r = el.getBoundingClientRect()
      return { id: el.dataset.ticketId!, top: r.top, bottom: r.bottom }
    })
    .sort((a, b) => a.top - b.top)
}

/** The lane (`section`) of a column, found by its heading. */
export const laneOf = (columnId: string): Element | null =>
  document.querySelector(`section[aria-labelledby="column-${columnId}"]`)

/** The column a card is in, from where its element sits. */
function columnOfCard(id: string): Column | null {
  const heading = document
    .querySelector(`[data-ticket-id="${id}"]`)
    ?.closest('section[aria-labelledby]')
    ?.getAttribute('aria-labelledby')
  return heading?.startsWith('column-') ? (heading.slice('column-'.length) as Column) : null
}

/**
 * Left and Right for a card of the user's own, which takes every lane: one lane at a time, counted from the lane it is
 * over (a narrow strip, like an empty Needs you, can't be found by position alone). The card is centred on a lane
 * narrower than itself so its centre, which decides the lane it is over, lies inside the strip.
 */
function yoursCoordinates(
  code: string,
  context: Parameters<KeyboardCoordinateGetter>[1]['context'],
  at: { x: number; y: number }
): { x: number; y: number } | undefined {
  const lanes = context.droppableContainers
    .getEnabled()
    .flatMap((c) => {
      const rect = context.droppableRects.get(c.id)
      return rect ? [{ id: c.id, rect }] : []
    })
    .sort((a, b) => a.rect.left - b.rect.left)
  const here = context.over ? lanes.findIndex((l) => l.id === context.over!.id) : -1
  const next =
    here >= 0
      ? lanes[here + (code === KeyboardCode.Right ? 1 : -1)]
      : code === KeyboardCode.Right
        ? lanes.find((l) => l.rect.left > at.x)
        : lanes.findLast((l) => l.rect.right <= at.x)
  if (!next) return undefined
  const width = context.collisionRect?.width ?? context.activeNode?.getBoundingClientRect().width ?? 0
  const x = next.rect.width < width ? next.rect.left + next.rect.width / 2 - width / 2 : next.rect.left + 8
  return { x, y: next.rect.top + 48 }
}

/**
 * Arrow Left and Right carry a card being moved by keyboard to the next column that takes drops, skipping the ones
 * that don't. Up and Down move it one place up or down inside Backlog and Ready, and do nothing elsewhere, or while
 * `reorderOff()` says a search is on.
 */
export function makeCoordinates(reorderOff: () => boolean): KeyboardCoordinateGetter {
  return (event, { active, context, currentCoordinates }) => {
    if (event.code === KeyboardCode.Up || event.code === KeyboardCode.Down) {
      if (reorderOff() || active === null) return undefined
      const column = columnOfCard(String(active))
      if (column === null || !isRanked(column)) return undefined
      const others = cardRects(laneOf(column), String(active))
      const height = context.collisionRect?.height ?? context.activeNode?.getBoundingClientRect().height ?? 0
      const slot = slotIn(currentCoordinates.y + height / 2, others)
      const next = Math.min(others.length, Math.max(0, slot + (event.code === KeyboardCode.Down ? 1 : -1)))
      if (next === slot) return undefined
      return { x: currentCoordinates.x, y: slotCenter(next, others) - height / 2 }
    }
    if (event.code !== KeyboardCode.Left && event.code !== KeyboardCode.Right) return undefined
    if (context.active?.data.current?.yours === true) return yoursCoordinates(event.code, context, currentCoordinates)
    // An agent's card skips the lanes that follow its runs (Needs you, Review), which are droppable for the user's own.
    const rects = context.droppableContainers
      .getEnabled()
      .filter((c) => canDropOn({ owner: 'agent' }, String(c.id) as Column))
      .map((c) => context.droppableRects.get(c.id))
      .filter((r): r is NonNullable<typeof r> => r !== undefined)
      .sort((a, b) => a.left - b.left)
    const next =
      event.code === KeyboardCode.Right
        ? rects.find((r) => r.left > currentCoordinates.x)
        : rects.findLast((r) => r.right <= currentCoordinates.x)
    if (!next) return undefined
    // Inside the column, near its top. A lane narrower than the card (an empty one) is entered by the card's centre,
    // which decides the lane it is over; a wider one by its left edge, so the card overlaps that lane and no other.
    const width = context.collisionRect?.width ?? context.activeNode?.getBoundingClientRect().width ?? 0
    const x = next.width < width ? next.left + next.width / 2 - width / 2 : next.left + 8
    return { x, y: next.top + 48 }
  }
}

/** The rank a card shows at before the engine has answered: between its neighbours, or after the last one. */
export function displayRank(column: { id: string; rank: number }[], movingId: string, before: string | null): number {
  const others = column.filter((t) => t.id !== movingId)
  const bottom = others.length === 0 ? 1 : others[others.length - 1]!.rank + 1
  if (before === null) return bottom
  const i = others.findIndex((t) => t.id === before)
  if (i < 0) return bottom
  return i === 0 ? others[0]!.rank - 1 : (others[i - 1]!.rank + others[i]!.rank) / 2
}

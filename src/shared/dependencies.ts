// Shared by the engine and the renderer: the words used for a ticket's blockers.
import type { Blocker } from './domain'

/** The blockers that aren't Done, in number order. */
export function openBlockers<T extends { done: boolean; number: number }>(blockedBy: T[]): T[] {
  return blockedBy.filter((b) => !b.done).sort((a, b) => a.number - b.number)
}

function joinNumbers(numbers: number[]): string {
  const tags = numbers.map((n) => `#${n}`)
  return tags.length <= 1 ? tags.join('') : `${tags.slice(0, -1).join(', ')} and ${tags[tags.length - 1]}`
}

type Open = Pick<Blocker, 'number'> & { wontDo?: boolean }

/** "#39", or "#39 (won't do)" for a blocker that was dropped rather than finished. */
export function blockerTag(b: Open): string {
  return b.wontDo ? `#${b.number} (won't do)` : `#${b.number}`
}

/** "Blocked by #39", "Blocked by #39 and #40", "Blocked by #39, #40 and #41", then "Blocked by #39, #40, #41 +2". A dropped one reads "#39 (won't do)". */
export function blockedLabel(open: Open[]): string {
  const tags = open.map(blockerTag)
  if (open.length <= 3) return `Blocked by ${tags.length <= 1 ? tags.join('') : `${tags.slice(0, -1).join(', ')} and ${tags[tags.length - 1]}`}`
  return `Blocked by ${tags.slice(0, 3).join(', ')} +${open.length - 3}`
}

/** "#39 isn't Done yet", "#39 and #40 aren't Done yet", or "#41 was closed as won't do" for one that was dropped; both can follow each other. */
export function notDoneYetText(open: Open[]): string {
  const waiting = open.filter((b) => !b.wontDo)
  const dropped = open.filter((b) => b.wontDo)
  const parts: string[] = []
  if (waiting.length > 0) parts.push(`${joinNumbers(waiting.map((b) => b.number))} ${waiting.length === 1 ? "isn't" : "aren't"} Done yet`)
  if (dropped.length > 0) parts.push(`${joinNumbers(dropped.map((b) => b.number))} ${dropped.length === 1 ? 'was' : 'were'} closed as won't do`)
  return parts.join(' and ')
}

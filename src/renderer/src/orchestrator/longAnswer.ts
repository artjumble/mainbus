export const LONG_LINES = 12
export const LONG_CHARS = 900

/** Whether an answer is long enough to show only its first lines, with "Show full answer". A streaming answer isn't clamped. */
export function isLongAnswer(text: string, partial = false): boolean {
  if (partial) return false
  return text.length > LONG_CHARS || text.split('\n').length > LONG_LINES
}

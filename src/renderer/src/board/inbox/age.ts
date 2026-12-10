/** How long ago something happened, as one short word group: "now", "4 min", "2 h", "3 d". */
export function ageLabel(createdAt: string, now: number): string {
  const then = Date.parse(createdAt)
  if (Number.isNaN(then)) return ''
  const minutes = Math.max(0, Math.floor((now - then) / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h`
  return `${Math.floor(hours / 24)} d`
}

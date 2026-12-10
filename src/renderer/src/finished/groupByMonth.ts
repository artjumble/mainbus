import type { FinishedTicket } from '../../../shared/domain'

export interface MonthGroup {
  /** "2026-11" in the viewer's time zone: what makes two tickets the same month. */
  key: string
  /** "November 2026". */
  heading: string
  tickets: FinishedTicket[]
}

/**
 * Splits tickets into runs of the same month they finished in, in the order given (newest first), so a month is one
 * heading. The month is the viewer's own: a ticket finished at midnight UTC belongs to where they are.
 */
export function groupByMonth(tickets: FinishedTicket[], locale?: string): MonthGroup[] {
  const groups: MonthGroup[] = []
  for (const t of tickets) {
    const at = new Date(t.finishedAt)
    const key = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`
    const last = groups[groups.length - 1]
    if (last?.key === key) last.tickets.push(t)
    else groups.push({ key, heading: at.toLocaleDateString(locale, { month: 'long', year: 'numeric' }), tickets: [t] })
  }
  return groups
}

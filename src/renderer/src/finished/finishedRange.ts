import type { TicketKind } from '../../../shared/domain'
import { systemLocale } from '../systemLocale'

/** How far back the Finished view looks: any time, the last 7 or 30 days, or picked dates ("YYYY-MM-DD", both inclusive). */
export type FinishedDates = 'any' | '7d' | '30d' | { from: string; to: string }

/** The Finished view's filters (the search text and the tab are kept next to them in the store). */
export interface FinishedFilters {
  owner: 'all' | 'mine' | 'agents'
  outcome: 'any' | 'done' | 'wont_do'
  kind: 'any' | TicketKind
  label: string | null
  dates: FinishedDates
}

export const NO_FINISHED_FILTERS: FinishedFilters = { owner: 'all', outcome: 'any', kind: 'any', label: null, dates: 'any' }

export function hasFinishedFilters(f: FinishedFilters): boolean {
  return f.owner !== 'all' || f.outcome !== 'any' || f.kind !== 'any' || f.label !== null || f.dates !== 'any'
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Local midnight of a "YYYY-MM-DD" date, or null when it isn't one. */
function localMidnight(date: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * The finish-time bounds a date choice means, as ISO times: from is inclusive, to is exclusive. The last N days run to
 * now; picked dates run from local midnight of the first day to local midnight after the last, so the last day counts whole.
 */
export function finishedRange(dates: FinishedDates, now: Date = new Date()): { finishedFrom?: string; finishedTo?: string } {
  if (dates === 'any') return {}
  if (dates === '7d' || dates === '30d') return { finishedFrom: new Date(now.getTime() - (dates === '7d' ? 7 : 30) * DAY_MS).toISOString() }
  const from = localMidnight(dates.from)
  const last = localMidnight(dates.to)
  const out: { finishedFrom?: string; finishedTo?: string } = {}
  if (from) out.finishedFrom = from.toISOString()
  if (last) out.finishedTo = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).toISOString()
  return out
}

const short = (date: string): string => {
  const d = localMidnight(date)
  return d ? d.toLocaleDateString(systemLocale(),{ month: 'short', day: 'numeric' }) : date
}

/** What the Finished chip says: "any time", "last 7 days", "Nov 1 – Nov 30". */
export function finishedDatesLabel(dates: FinishedDates): string {
  if (dates === 'any') return 'any time'
  if (dates === '7d') return 'last 7 days'
  if (dates === '30d') return 'last 30 days'
  if (dates.from === '' && dates.to === '') return 'any time'
  if (dates.from === '') return `until ${short(dates.to)}`
  if (dates.to === '') return `from ${short(dates.from)}`
  return `${short(dates.from)} – ${short(dates.to)}`
}

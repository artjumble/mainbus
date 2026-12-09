import type { Criterion, Verdict } from './domain'

export const VERDICT_LABEL: Record<Verdict | 'unchecked', string> = {
  met: 'Met',
  partly: 'Partly',
  not_met: 'Not met',
  unchecked: 'Not checked'
}

/** The verdict if one is set; otherwise Met for a ticked criterion; otherwise null (not checked). */
export function effectiveVerdict(c: Pick<Criterion, 'checked' | 'verdict'>): Verdict | null {
  if (c.verdict) return c.verdict.verdict
  return c.checked ? 'met' : null
}

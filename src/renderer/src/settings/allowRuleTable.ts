import type { AllowRule } from '../../../shared/domain'

export type RuleKind = 'any' | 'exact' | 'prefix'

/** What an "always allow" rule covers: every use of the tool, one exact command ("=" + command), or commands starting with it. */
export function ruleKind(rule: AllowRule): RuleKind {
  if (rule.pattern === null) return 'any'
  return rule.pattern.startsWith('=') ? 'exact' : 'prefix'
}

/** The rule in words, as the Remove button names it. */
export function describeRule(rule: AllowRule): string {
  if (rule.pattern === null) return `${rule.toolName}: any use`
  if (rule.pattern.startsWith('=')) return `${rule.toolName}: ${rule.pattern.slice(1)} (exact)`
  return `${rule.toolName}: ${rule.pattern}`
}

/** The command or pattern a rule shows in the table. */
export function rulePattern(rule: AllowRule): string {
  if (rule.pattern === null) return '*'
  return rule.pattern.startsWith('=') ? rule.pattern.slice(1) : rule.pattern
}

export const MATCHES_LABEL: Record<RuleKind, string> = {
  any: 'Any use',
  prefix: 'Commands starting with this',
  exact: 'This exact command'
}

export interface RuleGroup {
  toolName: string
  rules: AllowRule[]
}

/** The rules grouped by tool, sorted by tool name and then by rule text. `query` matches the tool name or the pattern. */
export function groupAllowRules(rules: AllowRule[], query: string, exactOnly: boolean): RuleGroup[] {
  const q = query.trim().toLowerCase()
  const groups = new Map<string, AllowRule[]>()
  for (const rule of rules) {
    if (exactOnly && ruleKind(rule) !== 'exact') continue
    if (q !== '' && !rule.toolName.toLowerCase().includes(q) && !rulePattern(rule).toLowerCase().includes(q)) continue
    const list = groups.get(rule.toolName) ?? []
    list.push(rule)
    groups.set(rule.toolName, list)
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([toolName, list]) => ({
      toolName,
      rules: [...list].sort((a, b) => rulePattern(a).localeCompare(rulePattern(b)))
    }))
}

import type { AllowRule } from '../../../shared/domain'
import { describeRule, groupAllowRules, ruleKind } from './allowRuleTable'

const rule = (id: string, toolName: string, pattern: string | null): AllowRule => ({ id, workspaceId: 'w1', toolName, pattern })

const rules = [
  rule('1', 'Bash', 'git status'),
  rule('2', 'Bash', '=pnpm install --frozen-lockfile'),
  rule('3', 'Edit', null),
  rule('4', 'Bash', 'git diff'),
  rule('5', 'Bash', '=git log -3')
]

test('ruleKind tells any use, one exact command and a prefix apart', () => {
  expect(ruleKind(rules[2]!)).toBe('any')
  expect(ruleKind(rules[1]!)).toBe('exact')
  expect(ruleKind(rules[0]!)).toBe('prefix')
})

test('describeRule words each kind of rule', () => {
  expect(describeRule(rules[2]!)).toBe('Edit: any use')
  expect(describeRule(rules[1]!)).toBe('Bash: pnpm install --frozen-lockfile (exact)')
  expect(describeRule(rules[0]!)).toBe('Bash: git status')
})

test('groups by tool name, then sorts rules by their text', () => {
  const groups = groupAllowRules(rules, '', false)
  expect(groups.map((g) => g.toolName)).toEqual(['Bash', 'Edit'])
  expect(groups[0]!.rules.map((r) => r.id)).toEqual(['4', '5', '1', '2'])
})

test('the query matches the tool name or the pattern, ignoring case and outer spaces', () => {
  expect(groupAllowRules(rules, '  EDIT ', false).map((g) => g.toolName)).toEqual(['Edit'])
  expect(groupAllowRules(rules, 'GIT', false)[0]!.rules.map((r) => r.id)).toEqual(['4', '5', '1'])
  expect(groupAllowRules(rules, 'nothing like it', false)).toEqual([])
})

test('the exact filter keeps only one-off exact commands', () => {
  const groups = groupAllowRules(rules, '', true)
  expect(groups).toHaveLength(1)
  expect(groups[0]!.rules.map((r) => r.id)).toEqual(['5', '2'])
})

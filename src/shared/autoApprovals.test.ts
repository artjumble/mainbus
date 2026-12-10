import { describe, expect, test } from 'vitest'
import { approvalRule, approvalTarget, approvedSummary } from './autoApprovals'

describe('approvals text', () => {
  test('the target is the command, else the file, else the tool', () => {
    expect(approvalTarget({ tool: 'Bash', command: 'npm test', path: null, input: null })).toBe('npm test')
    expect(approvalTarget({ tool: 'Edit', command: null, path: 'src/a.ts', input: null })).toBe('src/a.ts')
    expect(approvalTarget({ tool: 'WebFetch', command: null, path: null, input: '{"url":"x"}' })).toBe('Uses WebFetch: {"url":"x"}')
    expect(approvalTarget({ tool: 'Task', command: null, path: null, input: null })).toBe('Uses Task')
  })
  test('the rule is the check that flagged it, else that it was not a hard stop', () => {
    expect(approvalRule({ reason: 'Discards uncommitted work' })).toBe('Discards uncommitted work')
    expect(approvalRule({ reason: null })).toBe('Not a hard stop')
  })
  test('the summary pluralizes', () => {
    expect(approvedSummary(1)).toBe('Unattended approved 1 low-risk prompt in the last hour')
    expect(approvedSummary(3)).toBe('Unattended approved 3 low-risk prompts in the last hour')
  })
})

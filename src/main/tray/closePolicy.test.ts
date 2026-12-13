import { expect, test } from 'vitest'
import { closeAction } from './closePolicy'

test.each([
  ['win32', 'keep', 0, 'hide'],
  ['win32', 'keep', 1, 'hide'],
  ['win32', 'untilAgentsFinish', 0, 'quit'],
  ['win32', 'untilAgentsFinish', 1, 'hide'],
  ['win32', 'quit', 0, 'quit'],
  ['win32', 'quit', 1, 'quit'],
  ['darwin', 'keep', 0, 'hide'],
  ['darwin', 'keep', 1, 'hide'],
  ['darwin', 'untilAgentsFinish', 0, 'quit'],
  ['darwin', 'untilAgentsFinish', 1, 'hide'],
  ['darwin', 'quit', 0, 'quit'],
  ['darwin', 'quit', 1, 'quit'],
  ['linux', 'keep', 0, 'minimize'],
  ['linux', 'keep', 1, 'minimize'],
  ['linux', 'untilAgentsFinish', 0, 'quit'],
  ['linux', 'untilAgentsFinish', 1, 'minimize'],
  ['linux', 'quit', 0, 'quit'],
  ['linux', 'quit', 1, 'quit']
] as const)('%s, when closed is %s with %i agents working: %s', (platform, whenClosed, busyAgents, expected) => {
  expect(closeAction({ whenClosed, busyAgents, platform, minimized: false })).toBe(expected)
})

test.each(['keep', 'untilAgentsFinish'] as const)('on Linux, %s: a close while already minimized quits', (whenClosed) => {
  expect(closeAction({ whenClosed, busyAgents: 1, platform: 'linux', minimized: true })).toBe('quit')
})

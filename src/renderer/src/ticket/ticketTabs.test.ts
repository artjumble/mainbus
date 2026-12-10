import { defaultTab, relativeTime, replyTarget } from './ticketTabs'

describe('defaultTab', () => {
  const base = { mine: false, agentStatus: null, done: false, hasHandoff: false } as const
  test.each([
    ['not started', { ...base }, 'conversation'],
    ['working', { ...base, agentStatus: 'working' }, 'conversation'],
    ['queued', { ...base, agentStatus: 'queued' }, 'conversation'],
    ['waiting on you', { ...base, agentStatus: 'waiting_on_you' }, 'conversation'],
    ['paused', { ...base, agentStatus: 'paused' }, 'conversation'],
    ['failed', { ...base, agentStatus: 'failed' }, 'conversation'],
    ['handed off', { ...base, agentStatus: 'handed_off' }, 'outcome'],
    ['done with a hand-off', { ...base, done: true, hasHandoff: true }, 'outcome'],
    ['done with none', { ...base, done: true }, 'conversation'],
    ['yours', { ...base, mine: true }, 'outcome']
  ] as const)('%s opens on %s', (_name, state, tab) => {
    expect(defaultTab(state)).toBe(tab)
  })
})

describe('replyTarget', () => {
  const base = { canStart: false, ended: false, activeRole: 'Investigator', firstRole: 'Planner', runs: 2, resumable: false, pendingQuestion: false }
  test('not started: message the first role, which starts run 1', () => {
    expect(replyTarget({ ...base, canStart: true, runs: 0 })).toEqual({ label: 'Message the Planner', note: '(starts run 1)', sendLabel: 'Send and start' })
  })
  test('ended: reply to the first role, which starts the next run', () => {
    expect(replyTarget({ ...base, canStart: true, ended: true, runs: 2 })).toEqual({ label: 'Reply to the Planner', note: '(starts run 3)', sendLabel: 'Send' })
  })
  test('working: read when the turn ends', () => {
    expect(replyTarget(base)).toEqual({ label: 'Reply to the Investigator', note: '(read when its current turn ends)', sendLabel: 'Send' })
  })
  test('a pending question: the reply answers it', () => {
    expect(replyTarget({ ...base, pendingQuestion: true }).note).toBe('(answers its question)')
  })
  test('paused or continuable: the reply resumes the run', () => {
    expect(replyTarget({ ...base, resumable: true }).note).toBe('(resumes run 2)')
  })
  test('with no role named it says the agent', () => {
    expect(replyTarget({ ...base, activeRole: undefined }).label).toBe('Reply to the agent')
  })
})

test('relativeTime reads minutes, hours and days', () => {
  const now = Date.parse('2026-12-09T12:00:00Z')
  expect(relativeTime('2026-12-09T11:59:40Z', now)).toBe('just now')
  expect(relativeTime('2026-12-09T11:55:00Z', now)).toBe('5 min ago')
  expect(relativeTime('2026-12-09T09:00:00Z', now)).toBe('3 h ago')
  expect(relativeTime('2026-12-05T12:00:00Z', now)).toBe('4 d ago')
})

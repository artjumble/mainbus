import { describe, expect, test } from 'vitest'
import type { StoredEvent, ThreadEvent } from '../../../shared/events'
import { buildTurns, earlierFold, formatDuration, messageCount, RECENT_TURNS } from './turns'

let seq = 0
const ev = (event: ThreadEvent, at = '2026-01-01T00:00:00.000Z'): StoredEvent => ({ runId: 'r', seq: seq++, at, event })
const user = (text: string): StoredEvent => ev({ kind: 'user_message', text })
const say = (text: string): StoredEvent => ev({ kind: 'message', text })
const call = (id: string): StoredEvent => ev({ kind: 'tool_call', id, name: 'Read', input: {} })
const result = (id: string): StoredEvent => ev({ kind: 'tool_result', id, ok: true, summary: 'ok' })
const end = (at?: string): StoredEvent => ev({ kind: 'turn_end', ok: true }, at)

describe('buildTurns', () => {
  test('a turn has its opener, its work and its answer', () => {
    const { turns } = buildTurns([user('hi'), say('Let me look'), call('1'), result('1'), call('2'), result('2'), say('Done.'), end()])
    expect(turns).toHaveLength(1)
    const t = turns[0]!
    expect(t.opener.map((s) => s.event.kind)).toEqual(['user_message'])
    expect(t.work.map((s) => s.event.kind)).toEqual(['message', 'tool_call', 'tool_result', 'tool_call', 'tool_result'])
    expect(t.answer.map((s) => (s.event as { text: string }).text)).toEqual(['Done.'])
    expect(t.running).toBe(false)
  })
  test('a turn with no tool steps has no work; one without an answer after its steps keeps its last message as the answer', () => {
    const plain = buildTurns([user('a'), say('b'), end()]).turns[0]!
    expect(plain.work).toEqual([])
    const before = buildTurns([user('a'), say('first'), call('1'), result('1'), end()]).turns[0]!
    expect(before.answer).toHaveLength(1)
    expect(before.work.map((s) => s.event.kind)).toEqual(['tool_call', 'tool_result'])
  })
  test('cards and receipts stay out of the work, in order', () => {
    const { turns } = buildTurns([user('a'), call('1'), ev({ kind: 'proposal', proposalId: 'p1' }), say('ok'), end()])
    expect(turns[0]!.extras.map((s) => s.event.kind)).toEqual(['proposal'])
  })
  test('each user message starts a turn; the last one is running until its turn_end', () => {
    const { turns } = buildTurns([user('a'), say('x'), end(), user('b'), call('1')])
    expect(turns).toHaveLength(2)
    expect(turns[0]!.running).toBe(false)
    expect(turns[1]!.running).toBe(true)
  })
  test('a wake starts a turn, and hidden events are dropped', () => {
    const { turns } = buildTurns([ev({ kind: 'wake', items: ['x'] }), ev({ kind: 'usage' } as ThreadEvent), say('hi'), end()])
    expect(turns).toHaveLength(1)
    expect(turns[0]!.opener).toHaveLength(1)
  })
  test('keeps the turn key when events arrive', () => {
    const a = user('a')
    expect(buildTurns([a]).turns[0]!.key).toBe(buildTurns([a, say('x')]).turns[0]!.key)
  })
})

describe('compaction and the Earlier fold', () => {
  const conversation = (n: number): StoredEvent[] => Array.from({ length: n }, (_, i) => [user(`q${i}`), say(`a${i}`), end()]).flat()
  test('the boundary and the summary, in either order, are one compaction', () => {
    for (const order of [['boundary', 'summary'], ['summary', 'boundary']]) {
      const items = order.map((k) => ev(k === 'boundary' ? { kind: 'compacted', trigger: 'auto' } : { kind: 'compacted', summary: 'S' }))
      const { turns, compactions } = buildTurns([...conversation(3), ...items, ...conversation(1)])
      expect(compactions).toEqual([{ before: 3, summary: 'S', trigger: 'auto' }])
      expect(earlierFold(turns, compactions)).toEqual({ at: 3, summary: 'S' })
    }
  })
  test('without compaction, the turns before the last eight fold, with no summary', () => {
    const { turns, compactions } = buildTurns(conversation(RECENT_TURNS + 2))
    expect(earlierFold(turns, compactions)).toEqual({ at: 2 })
    expect(earlierFold(buildTurns(conversation(RECENT_TURNS)).turns, [])).toEqual({ at: 0 })
  })
  test('counts the person\'s messages and the replies', () => {
    const { turns } = buildTurns(conversation(3))
    expect(messageCount(turns)).toBe(6)
  })
})

test('formatDuration', () => {
  expect(formatDuration(9000)).toBe('9s')
  expect(formatDuration(65000)).toBe('1m 5s')
  expect(formatDuration(0)).toBe('1s')
})

import { makeDecision, makeTicket } from '../test-utils'
import { cardMeta, waitsOnLabel } from './cardMeta'

const blocker = (number: number, done = false): never => ({ id: `b${number}`, number, title: 'Other', done }) as never

describe('cardMeta', () => {
  test('a ticket that has not started, or is in Review or Done, says nothing more', () => {
    expect(cardMeta(makeTicket()).phrase).toBeNull()
    expect(cardMeta(makeTicket({}, { column: 'review', phase: 'ready_for_review' })).phrase).toBeNull()
    expect(cardMeta(makeTicket({}, { column: 'done', phase: 'done' })).phrase).toBeNull()
  })

  test('blocked: a lock and Waits on, with the blocked look; a done blocker does not count', () => {
    expect(cardMeta(makeTicket({ blockedBy: [blocker(3), blocker(4)] }))).toMatchObject({ phrase: 'Waits on #3 and #4', icon: 'lock', blocked: true })
    expect(cardMeta(makeTicket({ blockedBy: [blocker(3, true)] })).blocked).toBe(false)
  })

  test('Waits on caps at three tags with a +N', () => {
    expect(waitsOnLabel([1, 2, 3, 4, 5].map((number) => ({ number })))).toBe('Waits on #1, #2, #3 +2')
  })

  test("the user's own ticket reads Yours to do in the human tone", () => {
    expect(cardMeta(makeTicket({ owner: 'human' }))).toMatchObject({ phrase: 'Yours to do', tone: 'human' })
  })

  test('Needs you: the phrase follows the first decision, in the attention tone', () => {
    const needs = { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' } as const
    expect(cardMeta(makeTicket({ pendingDecisions: [makeDecision({ kind: 'permission' })] }, needs))).toMatchObject({ phrase: 'Waiting for your permission', tone: 'attention' })
    expect(cardMeta(makeTicket({}, needs)).phrase).toBe('Waiting on you')
  })

  test('failed beats Needs you; blocked beats everything but cleaning up and Won\'t do', () => {
    expect(cardMeta(makeTicket({}, { column: 'needs_you', phase: 'testing', agentStatus: 'failed' }))).toMatchObject({ phrase: 'Failed in Testing', icon: 'x' })
    expect(cardMeta(makeTicket({ blockedBy: [blocker(3)] }, { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' })).phrase).toBe('Waits on #3')
    expect(cardMeta(makeTicket({ blockedBy: [blocker(3)] }), { cleaningUp: true }).phrase).toBe('Cleaning up…')
  })

  test('working phases name the phase; freshness reads after paused and queued', () => {
    expect(cardMeta(makeTicket({}, { column: 'in_progress', phase: 'implementing', agentStatus: 'working' })).phrase).toBe('Implementing')
    const freshness = { baseBranch: 'main', base: 'main', behind: 2, conflicts: ['a.ts'] } as never
    expect(cardMeta(makeTicket({ freshness }, { column: 'review', phase: 'ready_for_review' })).phrase).toBe('Conflicts with main')
  })
})

import { ticketActions, type ActionFlags } from './ticketActions'

const base: ActionFlags = {
  mine: false,
  isDone: false,
  archived: false,
  inReview: false,
  investigate: false,
  held: false,
  canStart: false,
  ended: false,
  canContinue: false,
  paused: false,
  working: false,
  queued: false,
  waitingOnYou: false,
  settingUp: false,
  hasActiveRole: false,
  canRunSetup: false,
  canUpdate: false,
  conflicts: false,
  canMerge: false,
  canMakeTicket: false,
  emptyPanel: false,
  threadLoaded: true
}
const actions = (over: Partial<ActionFlags>): ReturnType<typeof ticketActions> => ticketActions({ ...base, ...over })

describe('ticketActions', () => {
  test('a ticket that can start: Start, Run settings…, and the rest under More with Delete… last', () => {
    expect(actions({ canStart: true, canRunSetup: true })).toEqual({
      primary: 'start',
      secondary: 'runSettings',
      more: ['rerunSetup', 'move', 'hold', 'delete']
    })
    expect(actions({ canStart: true, ended: true }).primary).toBe('startAgain')
  })

  test('the empty panel offers Start and Run settings, so the header does not', () => {
    const a = actions({ canStart: true, emptyPanel: true })
    expect([a.primary, a.secondary]).toEqual([null, null])
  })

  test('a working role: Stop is the one button; Pause, Skip, Replace… and the rest are under More, with no Delete…', () => {
    expect(actions({ working: true, hasActiveRole: true })).toEqual({
      primary: 'stop',
      secondary: null,
      more: ['pause', 'skip', 'replace', 'runSettings', 'move', 'hold']
    })
  })

  test('a queued one has no Pause', () => {
    expect(actions({ queued: true, hasActiveRole: true }).more).not.toContain('pause')
  })

  test('waiting on you has no primary; paused has Resume then Stop; Continue then Stop', () => {
    expect(actions({ waitingOnYou: true })).toMatchObject({ primary: null, secondary: 'stop' })
    expect(actions({ paused: true })).toMatchObject({ primary: 'resume', secondary: 'stop' })
    expect(actions({ canContinue: true })).toMatchObject({ primary: 'continue', secondary: 'stop' })
  })

  test('setting up: Stop, with Move, Hold and Delete… under More', () => {
    expect(actions({ settingUp: true })).toEqual({ primary: 'stop', secondary: null, more: ['move', 'hold', 'delete'] })
  })

  test('Review, change: Merge, and Update from main as the secondary only when the branch conflicts', () => {
    const review = { inReview: true, canMerge: true, canUpdate: true, canStart: true, ended: true }
    expect(actions(review)).toMatchObject({ primary: 'merge', secondary: null })
    expect(actions(review).more).toContain('updateFromMain')
    expect(actions({ ...review, conflicts: true })).toMatchObject({ primary: 'merge', secondary: 'updateFromMain' })
    expect(actions(review).more.at(-1)).toBe('delete')
  })

  test('Review, investigation: Merge, then Make a ticket from this report', () => {
    expect(actions({ inReview: true, canMerge: true, investigate: true, canMakeTicket: true })).toMatchObject({ primary: 'merge', secondary: 'makeTicket' })
  })

  test('Done: Make a ticket (when allowed) then Archive; Archive alone otherwise; Archived: Restore', () => {
    expect(actions({ isDone: true, canMakeTicket: true })).toMatchObject({ primary: 'makeTicket', secondary: 'archive' })
    expect(actions({ isDone: true })).toMatchObject({ primary: 'archive', secondary: null })
    expect(actions({ isDone: true, archived: true, canMakeTicket: true })).toEqual({ primary: 'restore', secondary: 'makeTicket', more: ['delete'] })
  })

  test("the user's own ticket has no button, and More has Move to…, Hold and Delete…; Unhold when held", () => {
    expect(actions({ mine: true })).toEqual({ primary: null, secondary: null, more: ['move', 'hold', 'delete'] })
    expect(actions({ mine: true, held: true }).more).toContain('unhold')
  })
})

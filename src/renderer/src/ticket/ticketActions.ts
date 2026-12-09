/** The buttons and More-menu items of the ticket page, one set per state (the table in docs/design/REDESIGN-SPEC.md). */
export type ActionId =
  | 'start'
  | 'startAgain'
  | 'stop'
  | 'pause'
  | 'resume'
  | 'continue'
  | 'merge'
  | 'updateFromMain'
  | 'makeTicket'
  | 'archive'
  | 'restore'
  | 'runSettings'
  | 'rerunSetup'
  | 'skip'
  | 'replace'
  | 'move'
  | 'hold'
  | 'unhold'
  | 'delete'

export interface ActionFlags {
  /** The user's own ticket: no agent works on it. */
  mine: boolean
  isDone: boolean
  archived: boolean
  inReview: boolean
  investigate: boolean
  held: boolean
  canStart: boolean
  /** The latest run ended, so Start reads Start again. */
  ended: boolean
  canContinue: boolean
  paused: boolean
  working: boolean
  queued: boolean
  waitingOnYou: boolean
  settingUp: boolean
  /** A role is active, so Skip and Replace make sense. */
  hasActiveRole: boolean
  canRunSetup: boolean
  canUpdate: boolean
  conflicts: boolean
  canMerge: boolean
  canMakeTicket: boolean
  /** The panel in place of an empty thread offers Start and Run settings, so the header doesn't. */
  emptyPanel: boolean
  /** The thread has loaded: before it has, Start and Run settings stay hidden. */
  threadLoaded: boolean
}

export interface Actions {
  primary: ActionId | null
  secondary: ActionId | null
  more: ActionId[]
}

/** Drops the ids that don't apply. */
function present(ids: Array<ActionId | false | null>): ActionId[] {
  return ids.filter((id): id is ActionId => id !== false && id !== null)
}

/** One primary action and at most one secondary for the state; everything else goes under More, Delete last. */
export function ticketActions(f: ActionFlags): Actions {
  const holdItem: ActionId = f.held ? 'unhold' : 'hold'
  if (f.mine) return { primary: null, secondary: null, more: present(['move', !f.isDone && holdItem, 'delete']) }

  if (f.archived) {
    return { primary: 'restore', secondary: f.canMakeTicket ? 'makeTicket' : null, more: ['delete'] }
  }
  if (f.isDone) {
    const first = present([f.canMakeTicket && 'makeTicket', 'archive'])
    return { primary: first[0] ?? null, secondary: first[1] ?? null, more: present([f.threadLoaded && 'runSettings', 'move', 'delete']) }
  }

  const live = f.working || f.queued || f.waitingOnYou || f.paused || f.canContinue
  if (f.settingUp) return { primary: 'stop', secondary: null, more: present(['move', holdItem, 'delete']) }
  if (live) {
    const duringRun = present([
      f.working && 'pause',
      f.hasActiveRole && 'skip',
      f.hasActiveRole && 'replace',
      f.canUpdate && 'updateFromMain',
      f.threadLoaded && 'runSettings',
      'move',
      holdItem
    ])
    if (f.paused) return { primary: 'resume', secondary: 'stop', more: duringRun }
    if (f.canContinue) return { primary: 'continue', secondary: 'stop', more: duringRun }
    if (f.waitingOnYou) return { primary: null, secondary: 'stop', more: duringRun }
    return { primary: 'stop', secondary: null, more: duringRun }
  }

  const start: ActionId = f.ended ? 'startAgain' : 'start'
  if (f.inReview && f.canMerge) {
    const secondary: ActionId | null = f.investigate ? (f.canMakeTicket ? 'makeTicket' : null) : f.canUpdate && f.conflicts ? 'updateFromMain' : null
    return {
      primary: 'merge',
      secondary,
      more: present([
        f.canRunSetup && 'rerunSetup',
        f.canUpdate && secondary !== 'updateFromMain' && 'updateFromMain',
        f.canStart && f.threadLoaded && start,
        f.threadLoaded && 'runSettings',
        'move',
        holdItem,
        'delete'
      ])
    }
  }

  const showStart = f.canStart && f.threadLoaded && !f.emptyPanel
  // A report that can't be merged (no branch) still leads to a ticket.
  const primary: ActionId | null = showStart ? start : f.canMakeTicket ? 'makeTicket' : null
  return {
    primary,
    secondary: f.threadLoaded && !f.emptyPanel ? 'runSettings' : null,
    more: present([f.canRunSetup && 'rerunSetup', f.canUpdate && 'updateFromMain', f.canMakeTicket && primary !== 'makeTicket' && 'makeTicket', 'move', holdItem, 'delete'])
  }
}

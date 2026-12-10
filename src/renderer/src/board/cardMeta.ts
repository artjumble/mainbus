import type { Phase } from '../../../shared/domain'
import { openBlockers, blockerTag } from '../../../shared/dependencies'
import { holdLabel, waitingLabel } from '../../../shared/hold'
import { agentsMayAct } from '../../../shared/owner'
import { queuedLabel } from '../../../shared/queue'
import type { BoardTicket } from '../store'

const PHASE_LABELS: Partial<Record<Phase, string>> = {
  not_started: 'Not started',
  implementing: 'Implementing',
  reviewing: 'Reviewing',
  waiting_on_you: 'Waiting on you',
  ready_for_review: 'Ready for review',
  done: 'Done'
}

/** "Not started" for the MVP phases, title case for any other (planning, testing). */
export function phaseLabel(phase: Phase): string {
  return (
    PHASE_LABELS[phase] ??
    phase
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
  )
}

export type MetaTone = 'attention' | 'human' | 'muted' | 'default'

/** What a card says about its ticket's state after `#id · Kind`: at most one phrase. */
export interface CardMeta {
  /** Null when the card says nothing more (a ticket that hasn't started, one in Review, or one that is Done). */
  phrase: string | null
  tone: MetaTone
  icon?: 'lock' | 'x' | 'loader'
  /** Blocked by an open ticket: the card is drawn with a dashed border and a darker fill. */
  blocked: boolean
}

/** "Waits on #39", "Waits on #39, #40 and #41", then "Waits on #39, #40, #41 +2". */
export function waitsOnLabel(open: Array<{ number: number; wontDo?: boolean }>): string {
  const tags = open.map(blockerTag)
  if (tags.length <= 3) return `Waits on ${tags.length <= 1 ? tags.join('') : `${tags.slice(0, -1).join(', ')} and ${tags[tags.length - 1]}`}`
  return `Waits on ${tags.slice(0, 3).join(', ')} +${tags.length - 3}`
}

/** "Waiting for your permission", "Planner asking you", or "Waiting on you": from the first pending decision. */
function needsYouPhrase(ticket: BoardTicket): string {
  const first = ticket.pendingDecisions[0]
  if (first?.kind === 'permission') return 'Waiting for your permission'
  if (first?.kind === 'question') {
    const role = ticket.lineup.find((r) => r.active)?.name
    return role ? `${role} asking you` : 'Waiting on you'
  }
  return 'Waiting on you'
}

/** The one state phrase a board card shows, by priority (the first that applies wins). */
export function cardMeta(ticket: BoardTicket, { cleaningUp = false, now = new Date() }: { cleaningUp?: boolean; now?: Date } = {}): CardMeta {
  const { state } = ticket
  const done = ticket.manualColumn === 'done' || state.column === 'done'
  const open = done ? [] : openBlockers(ticket.blockedBy)
  const blocked = open.length > 0
  if (cleaningUp) return { phrase: 'Cleaning up…', tone: 'muted', icon: 'loader', blocked: false }
  if (ticket.outcome !== null) return { phrase: "Won't do", tone: 'muted', blocked: false }
  if (done) return { phrase: null, tone: 'muted', blocked: false }
  if (blocked) return { phrase: waitsOnLabel(open), tone: 'muted', icon: 'lock', blocked }
  if (!agentsMayAct(ticket)) return { phrase: 'Yours to do', tone: 'human', blocked }
  if (state.deferredUntil !== null) return { phrase: waitingLabel(state.deferredUntil, now), tone: 'muted', blocked }
  if (state.agentStatus === 'failed') return { phrase: `Failed in ${phaseLabel(state.phase)}`, tone: 'default', icon: 'x', blocked }
  if (state.column === 'needs_you') return { phrase: needsYouPhrase(ticket), tone: 'attention', blocked }
  if (ticket.stuck) return { phrase: 'Looks stuck', tone: 'attention', blocked }
  if (ticket.hold) return { phrase: holdLabel(ticket.hold, now), tone: 'muted', blocked }
  if (state.pausedByUser || state.pausedByLimit) return { phrase: 'Paused', tone: 'muted', blocked }
  if (state.agentStatus === 'queued') return { phrase: queuedLabel(state.queuePosition), tone: 'muted', blocked }
  if (state.settingUp) return { phrase: 'Setting up…', tone: 'muted', icon: 'loader', blocked }
  const f = ticket.freshness
  if (f && f.behind > 0) return { phrase: f.conflicts.length > 0 ? `Conflicts with ${f.baseBranch}` : `Behind ${f.baseBranch}`, tone: 'default', blocked }
  if (state.phase === 'planning' || state.phase === 'implementing' || state.phase === 'testing' || state.phase === 'reviewing') {
    return { phrase: phaseLabel(state.phase), tone: 'default', blocked }
  }
  return { phrase: null, tone: 'default', blocked }
}

import type { AgentStatus } from '../../../shared/domain'

export type TicketTab = 'outcome' | 'conversation' | 'brief' | 'usage'

export const TAB_LABELS: Record<TicketTab, string> = {
  outcome: 'Outcome',
  conversation: 'Conversation',
  brief: 'Brief',
  usage: 'Usage and time'
}

/**
 * The tab a ticket opens on: Outcome once the last role has handed off (and for a ticket the user owns, whose Outcome
 * holds its checklist), Conversation in every other state (not started, working, queued, waiting on you, paused, failed).
 */
export function defaultTab(s: { mine: boolean; agentStatus: AgentStatus | null; done: boolean; hasHandoff: boolean }): TicketTab {
  if (s.mine) return 'outcome'
  if (s.agentStatus === 'handed_off') return 'outcome'
  if (s.done && s.hasHandoff) return 'outcome'
  return 'conversation'
}

export interface ReplyTarget {
  /** Who receives it: "Reply to the Investigator". */
  label: string
  /** What happens: "(starts run 3)". */
  note: string
  sendLabel: string
}

/** Who a message from the reply box goes to and what it does, from the ticket's state. `runs` is how many ticket runs there have been. */
export function replyTarget(s: {
  /** The ticket can be started (again): not started, or its last run ended. */
  canStart: boolean
  /** Its latest run ended (handed off or failed). */
  ended: boolean
  /** The role of the active run, when one is open. */
  activeRole: string | undefined
  /** The first role of the lineup, the one a new run starts with. */
  firstRole: string | undefined
  runs: number
  /** The run is paused (by the user or the usage limit), or can be continued. */
  resumable: boolean
  /** A question to the user is open on the run. */
  pendingQuestion: boolean
}): ReplyTarget {
  if (s.canStart) {
    const role = s.firstRole ?? 'agent'
    return s.ended
      ? { label: `Reply to the ${role}`, note: `(starts run ${s.runs + 1})`, sendLabel: 'Send' }
      : { label: `Message the ${role}`, note: `(starts run ${s.runs + 1})`, sendLabel: 'Send and start' }
  }
  const role = s.activeRole ?? 'agent'
  const label = `Reply to the ${role}`
  if (s.resumable) return { label, note: `(resumes run ${Math.max(s.runs, 1)})`, sendLabel: 'Send' }
  if (s.pendingQuestion) return { label, note: '(answers its question)', sendLabel: 'Send' }
  return { label, note: '(read when its current turn ends)', sendLabel: 'Send' }
}

/** "just now", "5 min ago", "2 h ago", "3 d ago". */
export function relativeTime(at: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - new Date(at).getTime()) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

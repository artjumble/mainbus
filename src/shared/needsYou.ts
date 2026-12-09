import type { PermissionRequestParts } from './domain'

/**
 * What the user can do with an item of the Needs you inbox, and the existing command each one runs:
 * - `allow_once`, `always_allow`, `deny` and `option` → `decision.answer(decisionId, …, via)`
 * - `later` → `decision.defer(decisionId, until)`
 * - `reply` → `agent.send(ticketId, text)`, which settles the question as a message
 * - `send_it` → `proposal.confirm(proposalId)`; `edit_first` → `proposal.confirm(proposalId, { message })`
 * - `ignore` → `proposal.reject(proposalId)`
 */
export type NeedsYouAction = 'allow_once' | 'always_allow' | 'deny' | 'option' | 'reply' | 'later' | 'send_it' | 'edit_first' | 'ignore'

interface ItemBase {
  /** The decision's or the proposal's id. */
  id: string
  workspaceId: string
  ticketId: string
  number: number
  title: string
  /** The role of the agent that is blocked. */
  role: string
  /** When the agent got blocked (ISO); the age is computed from it. */
  createdAt: string
  actions: NeedsYouAction[]
}

export interface PermissionItem extends ItemBase {
  kind: 'permission'
  decisionId: string
  question: string
  request: PermissionRequestParts | null
}

export interface QuestionItem extends ItemBase {
  kind: 'question'
  decisionId: string
  question: string
  options: string[]
  recommended: number | null
}

/** A suggestion from the orchestrator for an agent that is stuck (a redirect proposal). */
export interface StuckItem extends ItemBase {
  kind: 'stuck'
  proposalId: string
  episodeId: string
  agentRunId: string
  /** What the detector saw, one line each. */
  evidence: string[]
  /** Why the orchestrator suggests the message. */
  reason: string | null
  /** The suggested message. */
  message: string
}

/** One thing an agent is blocked on. Ready for review, failures and notices are not items. */
export type NeedsYouItem = PermissionItem | QuestionItem | StuckItem

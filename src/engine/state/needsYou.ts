import type { BoardTicket } from '../../shared/api'
import type { NeedsYouAction, NeedsYouItem } from '../../shared/needsYou'
import { agentsMayAct } from '../../shared/owner'
import type { Proposal, RedirectPayload } from '../../shared/proposals'

export interface NeedsYouInput {
  /** The workspace's tickets as the board shows them. */
  tickets: BoardTicket[]
  /** The pending redirect proposals (any workspace: they are matched to the tickets by id). */
  redirects: Proposal[]
  /** The name of the role of an agent run, or null when unknown. */
  roleOfRun(agentRunId: string): string | null
}

/**
 * The workspace's Needs you inbox: what its agents are blocked on, oldest first. Permission prompts and questions of
 * a ticket whose agent waits on the user, and the orchestrator's suggestions for agents that are still stuck.
 * Deferred decisions, failures, review and the user's own tickets are not in it.
 */
export function needsYouItems({ tickets, redirects, roleOfRun }: NeedsYouInput): NeedsYouItem[] {
  const items: NeedsYouItem[] = []
  const byId = new Map(tickets.map((t) => [t.id, t]))

  for (const t of tickets) {
    if (!agentsMayAct(t) || t.state.agentStatus !== 'waiting_on_you') continue
    for (const d of t.pendingDecisions) {
      const base = {
        id: d.id,
        decisionId: d.id,
        workspaceId: t.workspaceId,
        ticketId: t.id,
        number: t.number,
        title: t.title,
        role: roleOfRun(d.agentRunId) ?? d.request?.role ?? 'Agent',
        createdAt: d.createdAt,
        question: d.question
      }
      if (d.kind === 'permission') {
        const actions: NeedsYouAction[] = ['allow_once', ...(d.allowAlways ? (['always_allow'] as const) : []), 'deny', 'later']
        items.push({ ...base, kind: 'permission', request: d.request, actions })
      } else {
        const actions: NeedsYouAction[] = [...(d.options.length > 0 ? (['option'] as const) : []), 'reply', 'later']
        items.push({ ...base, kind: 'question', options: d.options, recommended: d.recommended, actions })
      }
    }
  }

  for (const p of redirects) {
    if (p.kind !== 'redirect' || p.status !== 'pending') continue
    const payload = p.payload as RedirectPayload
    const t = byId.get(payload.ticketId)
    if (!t || !agentsMayAct(t)) continue
    // Stale: the episode closed, a newer one opened, or it was redirected already.
    if (!t.stuck || t.stuck.id !== payload.episodeId || t.stuck.redirectedAt !== null) continue
    items.push({
      kind: 'stuck',
      id: p.id,
      proposalId: p.id,
      episodeId: payload.episodeId,
      agentRunId: payload.agentRunId,
      workspaceId: t.workspaceId,
      ticketId: t.id,
      number: t.number,
      title: t.title,
      role: payload.role,
      createdAt: p.createdAt,
      evidence: t.stuck.evidence,
      reason: p.evidence,
      message: payload.message,
      actions: ['send_it', 'edit_first', 'ignore']
    })
  }

  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number || a.id.localeCompare(b.id))
}

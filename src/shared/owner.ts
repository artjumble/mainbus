import type { Column, Ticket } from './domain'

/** Whether agents may act on the ticket (start a role, queue a review, wake the orchestrator about it). False for the user's own tickets. */
export function agentsMayAct(ticket: Pick<Ticket, 'owner'>): boolean {
  return ticket.owner === 'agent'
}

/** The one wording every refusal to act on a human-owned ticket uses. */
export function yoursText(number: number): string {
  return `#${number} is yours; the user has to hand it to agents first`
}

const AGENT_LANES: readonly Column[] = ['backlog', 'ready', 'done']
const ALL_LANES: readonly Column[] = ['backlog', 'ready', 'in_progress', 'review', 'done']

/**
 * The lanes the user may put the ticket in by hand. A human-owned ticket may be in any lane the board has (no agent is behind
 * In progress or Review; Needs you holds agents' requests only, and has no lane); an agent's ticket takes only Backlog, Ready and Done, because its other lanes
 * come from its runs.
 */
export function lanesFor(ticket: Pick<Ticket, 'owner'>): readonly Column[] {
  return agentsMayAct(ticket) ? AGENT_LANES : ALL_LANES
}

/** Whether a drop on this lane is accepted: `lanesFor`, plus In progress for an agent's ticket (which proposes a start). */
export function canDropOn(ticket: Pick<Ticket, 'owner'>, column: Column): boolean {
  return lanesFor(ticket).includes(column) || (agentsMayAct(ticket) && column === 'in_progress')
}

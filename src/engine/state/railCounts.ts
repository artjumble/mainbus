import type { BoardTicket } from '../../shared/api'
import { agentsMayAct } from '../../shared/owner'

/**
 * What the workspace rail shows for one workspace, from its tickets' stored state.  * `active` is true while an agent works or waits for a slot. While restart `recovering`, an agent paused only because its
 * process is gone (not by the user, not by a usage limit) counts too: recovery is about to resume it.
 * The fleet counts are of agents: `working` work, `waiting` wait on you, `idle` are open but paused or queued.
 */
export function railCounts(
  allTickets: BoardTicket[],
  recovering: boolean
): { active: boolean; working: number; waiting: number; idle: number } {
  const tickets = allTickets.filter(agentsMayAct)
  const active = tickets.some(({ state }) => {
    if (state.agentStatus === 'working' || state.agentStatus === 'queued') return true
    return (
      recovering &&
      state.agentStatus === 'paused' &&
      state.canContinue &&
      !state.pausedByLimit &&
      !state.pausedByUser
    )
  })
  const count = (status: string): number => tickets.filter((t) => t.state.agentStatus === status).length
  return { active, working: count('working'), waiting: count('waiting_on_you'), idle: count('paused') + count('queued') }
}

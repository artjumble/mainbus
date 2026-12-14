import { ticketTime, workspaceTimeReport, type TicketTime, type TimedTicket,type WorkspaceTimeReport } from '../../shared/timeBreakdown'
import type { Repos } from '../store'

export type TimeRepos = Pick<Repos, 'runs' | 'decisions' | 'tickets'> & Partial<Pick<Repos, 'workspaces'>>

export interface TimeReportRange {
  last?: number
  since?: string
  until?: string
}

/** The most tickets a Last N report covers; a date range has no maximum. */
export const TIME_REPORT_MAX = 50
export const TIME_REPORT_DEFAULT = 10
/** The most ticket ids one `workspace.ticketTimes` call takes. */
export const TIME_REPORT_BATCH_MAX = 50

/** Where one ticket's time went, from its stored events and decisions. Read-only. */
export async function ticketTimeFor(repos: TimeRepos, ticketId: string, now = Date.now()): Promise<TicketTime> {
  const runs = await repos.runs.listForTicket(ticketId)
  const events = (await Promise.all(runs.map((run) => repos.runs.events(run.id)))).flat()
  const ticketRunIds = [...new Set(runs.map((r) => r.ticketRunId))]
  const ticketRuns = await Promise.all(ticketRunIds.map((id) => repos.runs.ticketRun(id)))
  return ticketTime({ runs, events, decisions: await repos.decisions.forTicket(ticketId), ticketRuns, now })
}

/**
 * The ids of the workspace's tickets that reached Review, newest first: the newest `last` (10 by default, at most 50), or
 * every ticket in a day range.
 */
export async function reachedTicketIds(repos: TimeRepos, workspaceId: string, range: TimeReportRange = {}): Promise<string[]> {
  const dated = range.since !== undefined || range.until !== undefined
  const reached = await repos.runs.reachedReview(
    workspaceId,
    dated ? { ...(range.since ? { since: range.since } : {}), ...(range.until ? { until: range.until } : {}) } : { limit: Math.min(TIME_REPORT_MAX, Math.max(1, Math.floor(range.last ?? TIME_REPORT_DEFAULT))) }
  )
  // A ticket closed as Won't do stays in here when it reached Review: that time was spent, and dropping a ticket must not rewrite
  // past medians or usage. One that never reached Review isn't in `reached`, so Won't do leaves it out anyway.
  return reached.map((r) => r.ticketId)
}

/**
 * Each ticket's time, in the order of `ticketIds`. Unknown tickets and those of other workspaces are left out. The database
 * is synchronous, so this yields to the event loop between tickets: a long list must not freeze the app.
 */
export async function timedTickets(repos: TimeRepos, workspaceId: string, ticketIds: string[], now = Date.now()): Promise<TimedTicket[]> {
  const workspaceName = (await repos.workspaces?.get(workspaceId))?.name
  const timed: TimedTicket[] = []
  for (const [i, ticketId] of ticketIds.entries()) {
    if (i > 0) await new Promise<void>((resolve) => setImmediate(resolve))
    // A ticket can be deleted while a report loads: it is left out rather than failing the report.
    const ticket = await repos.tickets.get(ticketId).catch((err: unknown) => {
      if (err instanceof Error && err.message.startsWith('Ticket not found')) return null
      throw err
    })
    if (!ticket || ticket.workspaceId !== workspaceId) continue
    timed.push({ ticketId, number: ticket.number, title: ticket.title, workspaceId, ...(workspaceName !== undefined ? { workspaceName } : {}), time: await ticketTimeFor(repos, ticketId, now) })
  }
  return timed
}

/** The time report over the workspace's tickets that reached Review: the newest `last` (10 by default, at most 50), or every ticket in a day range. */
export async function workspaceTimeFor(repos: TimeRepos, workspaceId: string, range: TimeReportRange = {}, now = Date.now()): Promise<WorkspaceTimeReport> {
  return workspaceTimeReport(await timedTickets(repos, workspaceId, await reachedTicketIds(repos, workspaceId, range), now))
}

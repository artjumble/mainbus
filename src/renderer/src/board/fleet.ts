import type { WorkspaceSummary } from '../../../shared/api'

/** The board header's fleet text: agents across every workspace, working and idle (open but paused or queued). */
export function fleetCounts(workspaces: WorkspaceSummary[]): { working: number; idle: number } {
  const sum = (pick: (w: WorkspaceSummary) => number): number => workspaces.reduce((total, w) => total + pick(w), 0)
  return { working: sum((w) => w.working), idle: sum((w) => w.idle) }
}

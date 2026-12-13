import type { WhenClosed } from '../../shared/domain'

/**
 * What closing the window does. `quit` quits, and so does `untilAgentsFinish` when no agent is working. Otherwise the
 * app keeps running: hidden (to the tray, or the Dock on macOS), except on Linux where the tray may be invisible (stock
 * GNOME has none), so the window is minimized and stays in the taskbar. On Linux a close that arrives while the window
 * is already minimized (Quit or Close from the dock or taskbar) quits, so a user without a tray can still end the app.
 * Quitting later, once the agents have finished, is the tray controller's job.
 */
export function closeAction(o: {
  whenClosed: WhenClosed
  busyAgents: number
  platform?: NodeJS.Platform
  minimized?: boolean
}): 'hide' | 'minimize' | 'quit' {
  if (o.whenClosed === 'quit' || (o.whenClosed === 'untilAgentsFinish' && o.busyAgents <= 0)) return 'quit'
  if (o.platform !== 'linux') return 'hide'
  return o.minimized ? 'quit' : 'minimize'
}

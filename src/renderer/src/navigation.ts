import type { AppNavigation } from '../../shared/api'
import { invoke, onNavigate } from './api'
import { showError } from './notify'
import { useMainbus } from './store'

/** Shows what the main process asked for: a ticket, or the board's Needs you inbox, in the right workspace. */
export async function navigateTo(nav: AppNavigation): Promise<void> {
  if (nav.to === 'appSettings') {
    useMainbus.getState().openSettings('appearance')
    return
  }
  const store = useMainbus.getState()
  if (nav.workspaceId && nav.workspaceId !== store.workspace?.id) {
    await invoke('workspace.focus', nav.workspaceId)
    // Reloading clears the open ticket when the workspace changes, so the ticket opens only after it.
    await useMainbus.getState().reloadFocused()
  }
  // What a notification opens is not "from Finished tickets": closing it goes to the board.
  useMainbus.getState().closeFinished()
  useMainbus.getState().closeInsights()
  useMainbus.getState().closeApprovals()
  if (nav.to === 'ticket') {
    useMainbus.getState().openTicket(nav.ticketId)
    return
  }
  useMainbus.getState().closeTicket()
  // The board shows on the next render; then the inbox is brought into view and takes focus.
  requestAnimationFrame(() => {
    const inbox = document.getElementById('needs-you-inbox')
    inbox?.scrollIntoView?.({ block: 'nearest' })
    inbox?.focus({ preventScroll: true })
  })
}

/** Follows the main process's requests (toast and tray clicks); returns the unsubscribe function. */
export function startNavigation(): () => void {
  return onNavigate((nav) => {
    navigateTo(nav).catch((err: unknown) => showError(err, 'Could not open that'))
  })
}

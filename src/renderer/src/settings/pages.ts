/** The pages of the Settings window, in menu order: the Mainbus ones first, then the ones for the focused workspace. */
export const MAINBUS_PAGES = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'orchestrator', label: 'Orchestrator' },
  { id: 'agents', label: 'Agents' },
  { id: 'voice', label: 'Voice input' },
  { id: 'ticketFolders', label: 'Ticket folders' },
  { id: 'windowTray', label: 'Window and tray' }
] as const

export const WORKSPACE_PAGES = [
  { id: 'general', label: 'General' },
  { id: 'lineup', label: 'Lineup' },
  { id: 'setup', label: 'Setup and tests' },
  { id: 'permissions', label: 'Permissions' }
] as const

/** Until Insights (8b) lands, usage, cost and where the time goes stay reachable here. */
export const USAGE_PAGE = { id: 'usage', label: 'Usage and time' } as const

export type SettingsPage =
  | (typeof MAINBUS_PAGES)[number]['id']
  | (typeof WORKSPACE_PAGES)[number]['id']
  | typeof USAGE_PAGE.id

export function isWorkspacePage(page: SettingsPage): boolean {
  return WORKSPACE_PAGES.some((p) => p.id === page)
}

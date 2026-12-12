/** The pages of the Settings window, in menu order: the Mainbus ones first, then the ones for the focused workspace. */
export const MAINBUS_PAGES = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'orchestrator', label: 'Orchestrator' },
  { id: 'agents', label: 'Agents' },
  { id: 'voice', label: 'Voice input' },
  { id: 'ticketFolders', label: 'Ticket folders' },
  { id: 'windowTray', label: 'Window and tray' },
  { id: 'updates', label: 'Updates' },
  { id: 'developer', label: 'Developer' }
] as const

export const WORKSPACE_PAGES = [
  { id: 'general', label: 'General' },
  { id: 'lineup', label: 'Lineup' },
  { id: 'setup', label: 'Setup and tests' },
  { id: 'permissions', label: 'Permissions' }
] as const

/** The nav and page title: the Setup page holds the base branch tests only while Developer features are on. */
export function pageLabel(p: { id: SettingsPage; label: string }, developer: boolean): string {
  return p.id === 'setup' && !developer ? 'Setup' : p.label
}

export type SettingsPage = (typeof MAINBUS_PAGES)[number]['id'] | (typeof WORKSPACE_PAGES)[number]['id']

export function isWorkspacePage(page: SettingsPage): boolean {
  return WORKSPACE_PAGES.some((p) => p.id === page)
}

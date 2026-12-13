import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke } from '../api'
import { useMainbus } from '../store'
import { expectNoAxeViolations, makeLineup, renderWithMantine, workspace } from '../test-utils'
import { workspaceTimeReport } from '../../../shared/timeBreakdown'
import { SettingsWindow } from './SettingsWindow'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(() => () => {}), openFolder: vi.fn(), isSetupRequired: () => false }))
vi.mock('../notify', () => ({ showError: vi.fn(), errorMessage: (e: unknown) => String(e) }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

beforeEach(() => {
  mockInvoke.mockReset()
  useMainbus.setState(initial, true)
  useMainbus.setState({ workspace, workspaces: [] })
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    switch (command) {
      case 'settings.get':
        return { maxAgents: 3, whenClosed: 'untilAgentsFinish', theme: 'light', orchestratorWebAccess: true, ticketFoldersLocation: null }
      case 'settings.setWhenClosed':
        return { maxAgents: 3, whenClosed: args[0], theme: 'light', orchestratorWebAccess: true }
      case 'lineup.get':
        return makeLineup()
      case 'allowRules.list':
        return [{ id: '1', workspaceId: 'w1', toolName: 'Bash', pattern: 'git status' }]
      case 'agents.launcher':
        return null
      case 'workspace.baseTests':
        return { summary: null, results: [], runs: 0, running: null, waitingForAgents: false }
      case 'workspace.branches':
        return { baseBranch: 'main', branches: [{ name: 'main', onRemote: true }], defaultBranch: 'main', hasRemote: true, baseOnRemote: true }
      case 'orchestrator.usage':
        return null
      case 'workspace.timeReport':
        return workspaceTimeReport([])
      default:
        return undefined
    }
  })
})

const menu = (): HTMLElement => screen.getByRole('navigation', { name: 'Settings sections' })
const pageLinks = (): string[] => within(menu()).getAllByRole('button').map((b) => b.textContent!).filter((t) => !t.includes('moved to Insights'))

test('is closed until opened, and is one dialog named Settings', async () => {
  renderWithMantine(<SettingsWindow />)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  useMainbus.getState().openSettings()
  expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
})

test('the menu has the Mainbus pages, then the workspace pages, with Agents after Orchestrator', async () => {
  useMainbus.getState().openSettings('appearance')
  renderWithMantine(<SettingsWindow />)
  await screen.findByRole('dialog', { name: 'Settings' })
  expect(pageLinks()).toEqual([
    'Appearance',
    'Orchestrator',
    'Agents',
    'Voice input',
    'Ticket folders',
    'Window and tray',
    'Updates',
    'Developer',
    'General',
    'Lineup',
    'Setup',
    'Permissions'
  ])
  expect(within(menu()).getByText('Mainbus')).toBeInTheDocument()
  expect(within(menu()).getByText(`This workspace · ${workspace.name}`)).toBeInTheDocument()
  expect(within(menu()).getByRole('button', { name: 'Appearance' })).toHaveAttribute('aria-current', 'page')
})

test('with no workspace open the This workspace pages are not offered', async () => {
  useMainbus.setState({ workspace: null })
  useMainbus.getState().openSettings('general')
  renderWithMantine(<SettingsWindow />)
  await screen.findByRole('dialog', { name: 'Settings' })
  expect(pageLinks()).toEqual(['Appearance', 'Orchestrator', 'Agents', 'Voice input', 'Ticket folders', 'Window and tray', 'Updates', 'Developer'])
  expect(screen.getByRole('heading', { level: 2, name: 'Appearance' })).toBeInTheDocument()
})

test('opens on the page asked for, and switching pages shows the page and says whom it applies to', async () => {
  useMainbus.getState().openSettings('permissions')
  renderWithMantine(<SettingsWindow />)
  expect(await screen.findByRole('heading', { level: 2, name: 'Permissions' })).toBeInTheDocument()
  expect(await screen.findByText('Bash · 1')).toBeInTheDocument()
  expect(screen.getByText(new RegExp(`Applies to the ${workspace.name} workspace only`))).toBeInTheDocument()

  await userEvent.click(within(menu()).getByRole('button', { name: 'Voice input' }))
  expect(screen.getByRole('heading', { level: 2, name: 'Voice input' })).toBeInTheDocument()
  expect(screen.getByText(/Applies to every workspace/)).toBeInTheDocument()
  expect(useMainbus.getState().settingsPage).toBe('voice')
})

test('Agents running at once and Connect agents are on Agents; When I close the window is on Window and tray, not General', async () => {
  useMainbus.getState().openSettings('agents')
  renderWithMantine(<SettingsWindow />)
  expect(await screen.findByRole('textbox', { name: 'Agents running at once' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Connect agents' })).toBeInTheDocument()

  await userEvent.click(within(menu()).getByRole('button', { name: 'Window and tray' }))
  expect(await screen.findByRole('radio', { name: 'Quit Mainbus' })).toBeInTheDocument()

  await userEvent.click(within(menu()).getByRole('button', { name: 'General' }))
  await screen.findByRole('textbox', { name: 'Unattended: tickets at once' })
  expect(screen.queryByRole('radio', { name: 'Quit Mainbus' })).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Agents running at once' })).not.toBeInTheDocument()
})

test('Saved appears after a change saves, and clears on the next page', async () => {
  useMainbus.getState().openSettings('windowTray')
  renderWithMantine(<SettingsWindow />)
  await screen.findByRole('radio', { name: 'Quit Mainbus' })
  expect(screen.queryByText('Saved')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('radio', { name: 'Quit Mainbus' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Saved')

  await userEvent.click(within(menu()).getByRole('button', { name: 'Appearance' }))
  await vi.waitFor(() => expect(screen.queryByText('Saved')).not.toBeInTheDocument())
})

test('no page has a Save button', async () => {
  useMainbus.getState().openSettings('appearance')
  renderWithMantine(<SettingsWindow />)
  await screen.findByRole('dialog', { name: 'Settings' })
  for (const name of pageLinks()) {
    await userEvent.click(within(menu()).getByRole('button', { name }))
    await screen.findByRole('heading', { level: 2, name })
    expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument()
  }
})

test('has no Usage and time page; a link at the bottom of the menu opens Insights instead', async () => {
  useMainbus.getState().openSettings('appearance')
  renderWithMantine(<SettingsWindow />)
  await screen.findByRole('dialog', { name: 'Settings' })
  expect(pageLinks()).not.toContain('Usage and time')
  await userEvent.click(within(menu()).getByRole('button', { name: 'Usage and time moved to Insights' }))
  expect(useMainbus.getState().settingsPage).toBeNull()
  expect(useMainbus.getState().insightsOpen).toBe(true)
})

test('Escape closes the window', async () => {
  useMainbus.getState().openSettings('appearance')
  renderWithMantine(<SettingsWindow />)
  await screen.findByRole('dialog', { name: 'Settings' })
  await userEvent.keyboard('{Escape}')
  await vi.waitFor(() => expect(useMainbus.getState().settingsPage).toBeNull())
})

test('has no axe violations', async () => {
  useMainbus.getState().openSettings('general')
  renderWithMantine(<SettingsWindow />)
  await screen.findByRole('textbox', { name: 'Unattended: tickets at once' })
  await expectNoAxeViolations(document.body)
})

test('Developer features off: Setup has no Base branch tests; on: the page is Setup and tests and has them', async () => {
  useMainbus.getState().openSettings('setup')
  renderWithMantine(<SettingsWindow />)
  expect(await screen.findByRole('heading', { level: 2, name: 'Setup' })).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Base branch tests' })).not.toBeInTheDocument()

  useMainbus.setState({ developerFeatures: true })
  expect(await screen.findByRole('heading', { level: 2, name: 'Setup and tests' })).toBeInTheDocument()
  expect(within(menu()).getByRole('button', { name: 'Setup and tests' })).toBeInTheDocument()
  expect(await screen.findByRole('region', { name: 'Base branch tests' })).toBeInTheDocument()
})

test('the Developer switch is off by default and saves through settings.setDeveloperFeatures', async () => {
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'settings.get') return { developerFeatures: false, developerFeaturesFromEnv: false }
    if (command === 'settings.setDeveloperFeatures') return { developerFeatures: args[0], developerFeaturesFromEnv: false }
    return undefined
  })
  useMainbus.getState().openSettings('developer')
  renderWithMantine(<SettingsWindow />)
  const sw = await screen.findByRole('switch', { name: /^Developer features/ })
  await vi.waitFor(() => expect(sw).toBeEnabled())
  expect(sw).not.toBeChecked()
  expect(screen.getByText('For working on Mainbus itself: base branch tests and build instructions.')).toBeInTheDocument()
  await userEvent.click(sw)
  expect(mockInvoke).toHaveBeenCalledWith('settings.setDeveloperFeatures', true)
  await vi.waitFor(() => expect(sw).toBeChecked())
})

test('the Developer switch is on and disabled, with a note, when MAINBUS_DEVELOPER sets it', async () => {
  mockInvoke.mockImplementation(async (command: string) => (command === 'settings.get' ? { developerFeatures: true, developerFeaturesFromEnv: true } : undefined))
  useMainbus.getState().openSettings('developer')
  renderWithMantine(<SettingsWindow />)
  const sw = await screen.findByRole('switch', { name: /^Developer features/ })
  await vi.waitFor(() => expect(sw).toBeChecked())
  expect(sw).toBeDisabled()
  expect(screen.getByText('On because MAINBUS_DEVELOPER=1 is set.')).toBeInTheDocument()
})

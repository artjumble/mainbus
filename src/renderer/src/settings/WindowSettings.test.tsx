import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { WhenClosed } from '../../../shared/domain'
import { invoke } from '../api'
import { expectNoAxeViolations, renderWithMantine } from '../test-utils'
import { WindowSettings } from './WindowSettings'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))
vi.mock('../notify', () => ({ showError: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>

let storedClose: WhenClosed

beforeEach(() => {
  mockInvoke.mockReset()
  storedClose = 'untilAgentsFinish'
  const settings = () => ({ maxAgents: 3, whenClosed: storedClose, orchestratorWebAccess: true, theme: 'light' })
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'settings.get') return settings()
    if (command === 'settings.setWhenClosed') {
      storedClose = args[0] as WhenClosed
      return settings()
    }
    return undefined
  })
})

const UNTIL = 'Keep running until agents finish, then quit'

test('offers three choices with a description each, keep running until agents finish by default, and each saves', async () => {
  renderWithMantine(<WindowSettings opened />)
  const until = await screen.findByRole('radio', { name: UNTIL })
  await vi.waitFor(() => expect(until).toBeChecked())
  expect(screen.getAllByRole('radio')).toHaveLength(3)
  expect(until).toHaveAccessibleDescription(/once no agent is working/)
  const keep = screen.getByRole('radio', { name: 'Keep Mainbus running in the tray' })
  const quit = screen.getByRole('radio', { name: 'Quit Mainbus' })
  expect(keep).toHaveAccessibleDescription('Agents and unattended mode carry on. Quit from the tray icon.')
  expect(quit).toHaveAccessibleDescription(/pick up again/)

  for (const [radio, value] of [[keep, 'keep'], [quit, 'quit'], [until, 'untilAgentsFinish']] as const) {
    await userEvent.click(radio)
    await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('settings.setWhenClosed', value))
    await vi.waitFor(() => expect(radio).toBeChecked())
    expect(storedClose).toBe(value)
  }
})

test.each([
  ['linux', 'Keep Mainbus running, minimized'],
  ['darwin', 'Keep Mainbus running in the Dock']
])('on %s the keep-running choice reads "%s"', async (os, label) => {
  const win = window as unknown as { mainbus?: { platform: string } }
  win.mainbus = { platform: os }
  try {
    renderWithMantine(<WindowSettings opened />)
    expect(await screen.findByRole('radio', { name: label })).toBeInTheDocument()
  } finally {
    delete win.mainbus
  }
})

test('has no axe violations', async () => {
  renderWithMantine(<WindowSettings opened />)
  await screen.findByRole('radio', { name: 'Quit Mainbus' })
  await expectNoAxeViolations()
})

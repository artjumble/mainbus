import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke } from '../api'
import { expectNoAxeViolations, renderWithMantine } from '../test-utils'
import { WindowSettings } from './WindowSettings'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))
vi.mock('../notify', () => ({ showError: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>

let storedClose: 'tray' | 'quit'

beforeEach(() => {
  mockInvoke.mockReset()
  storedClose = 'tray'
  const settings = () => ({ maxAgents: 3, whenClosed: storedClose, orchestratorWebAccess: true, theme: 'light' })
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'settings.get') return settings()
    if (command === 'settings.setWhenClosed') {
      storedClose = args[0] as 'tray' | 'quit'
      return settings()
    }
    return undefined
  })
})

test('closing the window keeps running in the tray by default, and Always quit saves', async () => {
  renderWithMantine(<WindowSettings opened />)
  const tray = await screen.findByRole('radio', { name: 'Keep running in the tray while agents work' })
  await vi.waitFor(() => expect(tray).toBeChecked())
  await userEvent.click(screen.getByRole('radio', { name: 'Always quit' }))
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('settings.setWhenClosed', 'quit'))
  expect(storedClose).toBe('quit')
  expect(screen.getByRole('radio', { name: 'Always quit' })).toBeChecked()
})

test('on Linux the keep-running choice says the window is minimized', async () => {
  const win = window as unknown as { mainbus?: { platform: string } }
  win.mainbus = { platform: 'linux' }
  try {
    renderWithMantine(<WindowSettings opened />)
    expect(await screen.findByRole('radio', { name: 'Keep running, minimized, while agents work' })).toBeInTheDocument()
  } finally {
    delete win.mainbus
  }
})

test('on macOS the keep-running choice says the Dock', async () => {
  const win = window as unknown as { mainbus?: { platform: string } }
  win.mainbus = { platform: 'darwin' }
  try {
    renderWithMantine(<WindowSettings opened />)
    expect(await screen.findByRole('radio', { name: 'Keep running in the Dock' })).toBeInTheDocument()
  } finally {
    delete win.mainbus
  }
})

test('has no axe violations', async () => {
  renderWithMantine(<WindowSettings opened />)
  await screen.findByRole('radio', { name: 'Always quit' })
  await expectNoAxeViolations()
})

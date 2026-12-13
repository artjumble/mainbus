import { act, screen } from '@testing-library/react'
import { invoke } from '../api'
import { showError } from '../notify'
import { useMainbus } from '../store'
import { renderWithMantine } from '../test-utils'
import { ConnectAgents } from './ConnectAgents'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(() => () => {}), openFolder: vi.fn() }))
vi.mock('../notify', () => ({ showError: vi.fn(), errorMessage: (e: unknown) => String(e) }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

function launcher(extra: Record<string, unknown> = {}): unknown {
  return { kind: 'stable', exists: false, env: {}, program: ['C:\\x\\mainbus.cmd'], ...extra }
}

beforeEach(() => {
  mockInvoke.mockReset()
  useMainbus.setState(initial, true)
})

test('a missing launcher with Developer features off shows only "Not available.", no build commands or setup lines', async () => {
  mockInvoke.mockResolvedValue(launcher())
  renderWithMantine(<ConnectAgents opened />)
  await screen.findByRole('region', { name: 'Connect agents' })
  await act(async () => {})
  expect(await screen.findByText('Not available.')).toBeInTheDocument()
  expect(screen.queryByText("The launcher isn't there yet")).not.toBeInTheDocument()
  expect(screen.queryByText(/build:stable|build-stable|pnpm build/)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Copy/ })).not.toBeInTheDocument()
})

test('a missing launcher with Developer features on shows the alert and the setup lines', async () => {
  useMainbus.setState({ developerFeatures: true })
  mockInvoke.mockResolvedValue(launcher())
  renderWithMantine(<ConnectAgents opened />)
  expect(await screen.findByText("The launcher isn't there yet")).toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: /^Copy/ }).length).toBeGreaterThan(0)
})

test('the reach-the-board alert shows with the setting off or on', async () => {
  mockInvoke.mockResolvedValue(launcher({ intakeError: 'the pipe is taken' }))
  const { unmount } = renderWithMantine(<ConnectAgents opened />)
  expect(await screen.findByText("Agents can't reach this board")).toBeInTheDocument()
  expect(screen.queryByText("The launcher isn't there yet")).not.toBeInTheDocument()
  unmount()
  useMainbus.setState({ developerFeatures: true })
  renderWithMantine(<ConnectAgents opened />)
  expect(await screen.findByText("Agents can't reach this board")).toBeInTheDocument()
})

const app = (extra: Record<string, unknown> = {}): unknown =>
  launcher({ kind: 'app', program: ['/Users/jo/.local/bin/mainbus'], onPath: true, ...extra })
const setUp = { name: 'Set up the mainbus command' }

test('an app without its command offers to set it up, then shows the setup lines', async () => {
  mockInvoke.mockImplementation(async (command: string) => app({ exists: command === 'agents.installCommand' }))
  renderWithMantine(<ConnectAgents opened />)
  const button = await screen.findByRole('button', setUp)
  expect(screen.queryByText('Not available.')).not.toBeInTheDocument()
  expect(screen.queryByText(/build:stable|pnpm build/)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Copy/ })).not.toBeInTheDocument()
  await act(async () => button.click())
  expect(mockInvoke).toHaveBeenCalledWith('agents.installCommand')
  expect(screen.getAllByRole('button', { name: /^Copy/ }).length).toBeGreaterThan(0)
  expect(screen.queryByRole('button', setUp)).not.toBeInTheDocument()
  expect(screen.queryByText("~/.local/bin isn't on your PATH")).not.toBeInTheDocument()
})

test('a failed setup shows the error and keeps the button', async () => {
  const error = new Error('already exists')
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'agents.installCommand') throw error
    return app()
  })
  renderWithMantine(<ConnectAgents opened />)
  const button = await screen.findByRole('button', setUp)
  await act(async () => button.click())
  expect(showError).toHaveBeenCalledWith(error, 'Could not set up the mainbus command')
  expect(screen.getByRole('button', setUp)).toBeEnabled()
})

test('an app whose command is off PATH shows the line to add', async () => {
  mockInvoke.mockResolvedValue(app({ exists: true, onPath: false }))
  renderWithMantine(<ConnectAgents opened />)
  expect(await screen.findByText("~/.local/bin isn't on your PATH")).toBeInTheDocument()
  expect(screen.getByText('export PATH="$HOME/.local/bin:$PATH"')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Copy the PATH line' })).toBeInTheDocument()
})

test('an existing launcher shows its setup lines with the setting off', async () => {
  mockInvoke.mockResolvedValue(launcher({ exists: true }))
  renderWithMantine(<ConnectAgents opened />)
  expect((await screen.findAllByRole('button', { name: /^Copy/ })).length).toBeGreaterThan(0)
  expect(screen.queryByText("The launcher isn't there yet")).not.toBeInTheDocument()
})

test('an npm install shows the mainbus mcp lines and how to get the command', async () => {
  const install = 'npm i -g @artjumble/mainbus@0.1.0'
  mockInvoke.mockResolvedValue(launcher({ kind: 'npm', program: ['mainbus'], exists: true, install }))
  renderWithMantine(<ConnectAgents opened />)
  expect(await screen.findByText(install)).toBeInTheDocument()
  expect(screen.getByText(/claude mcp add --scope user mainbus -- .*mainbus mcp$/)).toBeInTheDocument()
})

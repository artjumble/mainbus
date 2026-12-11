import { act, screen } from '@testing-library/react'
import { invoke } from '../api'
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

test('an existing launcher shows its setup lines with the setting off', async () => {
  mockInvoke.mockResolvedValue(launcher({ exists: true }))
  renderWithMantine(<ConnectAgents opened />)
  expect((await screen.findAllByRole('button', { name: /^Copy/ })).length).toBeGreaterThan(0)
  expect(screen.queryByText("The launcher isn't there yet")).not.toBeInTheDocument()
})

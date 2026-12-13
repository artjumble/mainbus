import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke } from '../api'
import { expectNoAxeViolations, renderWithMantine } from '../test-utils'
import { AgentsSettings } from './AgentsSettings'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))
vi.mock('../notify', () => ({ showError: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>

let stored: number

beforeEach(() => {
  mockInvoke.mockReset()
  stored = 3
  const settings = () => ({ maxAgents: stored, whenClosed: 'untilAgentsFinish', orchestratorWebAccess: true, theme: 'light' })
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'settings.get') return settings()
    if (command === 'settings.setMaxAgents') {
      stored = args[0] as number
      return settings()
    }
    if (command === 'agents.launcher') return null
    return undefined
  })
})

const field = (): Promise<HTMLElement> => screen.findByRole('textbox', { name: 'Agents running at once' })

test('shows the number of agents allowed at once, three by default, then Connect agents', async () => {
  renderWithMantine(<AgentsSettings opened />)
  const input = await field()
  await vi.waitFor(() => expect(input).toHaveValue('3'))
  expect(screen.getByRole('region', { name: 'Connect agents' })).toBeInTheDocument()
  expect(input.compareDocumentPosition(screen.getByRole('region', { name: 'Connect agents' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('changing it saves the new number', async () => {
  renderWithMantine(<AgentsSettings opened />)
  const input = await field()
  await vi.waitFor(() => expect(input).toBeEnabled())
  await userEvent.clear(input)
  expect(mockInvoke).not.toHaveBeenCalledWith('settings.setMaxAgents', expect.anything())
  await userEvent.type(input, '5')
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('settings.setMaxAgents', 5))
  expect(stored).toBe(5)
})

test('a number above ten is not accepted', async () => {
  renderWithMantine(<AgentsSettings opened />)
  const input = await field()
  await vi.waitFor(() => expect(input).toBeEnabled())
  await userEvent.clear(input)
  await userEvent.type(input, '11')
  expect(mockInvoke).not.toHaveBeenCalledWith('settings.setMaxAgents', 11)
  expect(stored).not.toBe(11)
})

test('the description does not claim the limit is for one workspace', async () => {
  renderWithMantine(<AgentsSettings opened />)
  await field()
  expect(screen.getByRole('textbox', { name: 'Agents running at once' }).getAttribute('aria-describedby')).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/in this workspace/)
})

test('has no axe violations', async () => {
  renderWithMantine(<AgentsSettings opened />)
  await field()
  await expectNoAxeViolations()
})

import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { LoginState } from '../../shared/domain'
import { invoke } from './api'
import { LoginBanner } from './LoginBanner'
import { useMainbus } from './store'
import { expectNoAxeViolations, renderWithMantine } from './test-utils'

vi.mock('./api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

beforeEach(() => {
  useMainbus.setState(initial, true)
  mockInvoke.mockReset()
})

function show(login: LoginState): void {
  useMainbus.setState({ login })
  renderWithMantine(<LoginBanner />)
}

test('shows nothing while the login works, in a status region that stays mounted', () => {
  show({ kind: 'ok' })
  expect(screen.getByRole('status', { name: 'Claude login' })).toBeEmptyDOMElement()
})

test('when expired it names both ways to sign in, and the button checks the login', async () => {
  mockInvoke.mockResolvedValue({ kind: 'ok' })
  show({ kind: 'expired', since: '2026-11-02T09:00:00.000Z', paused: 2, nextCheckAt: null })
  const region = screen.getByRole('status', { name: 'Claude login' })
  expect(region).toHaveTextContent('claude auth login')
  expect(region).toHaveTextContent('claude setup-token')
  expect(region).toHaveTextContent('2 agents paused')
  await userEvent.click(screen.getByRole('button', { name: "I've signed in" }))
  expect(mockInvoke).toHaveBeenCalledWith('login.recheck')
  await expectNoAxeViolations(document.body)
})

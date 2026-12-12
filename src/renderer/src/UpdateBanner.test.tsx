import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke } from './api'
import { useMainbus } from './store'
import { expectNoAxeViolations, renderWithMantine } from './test-utils'
import { UpdateBanner } from './UpdateBanner'

vi.mock('./api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

beforeEach(() => {
  useMainbus.setState(initial, true)
  mockInvoke.mockReset()
})

const show = (): void => {
  useMainbus.setState({ update: { npmInstall: true, available: { current: '0.1.0', latest: '0.2.0' } } })
  renderWithMantine(<UpdateBanner />)
}

test('shows nothing without a newer version', () => {
  renderWithMantine(<UpdateBanner />)
  expect(screen.getByRole('status', { name: 'Update' })).toBeEmptyDOMElement()
})

test('names both versions and both npm commands', async () => {
  show()
  expect(screen.getByRole('status', { name: 'Update' })).toHaveTextContent(
    'Mainbus 0.2.0 is available (you have 0.1.0). Update with npm i -g @artjumble/mainbus@latest, or run npx @artjumble/mainbus@latest.'
  )
  await expectNoAxeViolations()
})

test('dismiss hides it for that version', async () => {
  mockInvoke.mockResolvedValue({ npmInstall: true, available: null })
  show()
  await userEvent.click(screen.getByRole('button', { name: 'Dismiss the update notice' }))
  expect(mockInvoke).toHaveBeenCalledWith('update.dismiss', '0.2.0')
  expect(screen.getByRole('status', { name: 'Update' })).toBeEmptyDOMElement()
})

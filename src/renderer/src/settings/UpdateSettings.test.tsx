import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke } from '../api'
import { expectNoAxeViolations, renderWithMantine } from '../test-utils'
import { UpdateSettings } from './UpdateSettings'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>

function answer(npmInstall: boolean): void {
  mockInvoke.mockImplementation(async (command: string, on?: boolean) => {
    if (command === 'update.get') return { npmInstall, available: null }
    if (command === 'settings.get') return { updateNotice: true }
    if (command === 'settings.setUpdateNotice') return { updateNotice: on }
    throw new Error(`unexpected ${command}`)
  })
}

beforeEach(() => {
  mockInvoke.mockReset()
})

test('an npm install can turn the notice off', async () => {
  answer(true)
  renderWithMantine(<UpdateSettings opened />)
  const toggle = await screen.findByRole('switch', { name: /^Tell me when a new version is out/ })
  expect(toggle).toBeChecked()
  await userEvent.click(toggle)
  expect(mockInvoke).toHaveBeenCalledWith('settings.setUpdateNotice', false)
  expect(toggle).not.toBeChecked()
  await expectNoAxeViolations()
})

test('another install has no switch, only why', async () => {
  answer(false)
  renderWithMantine(<UpdateSettings opened />)
  expect(await screen.findByText(/wasn't installed through npm/)).toBeInTheDocument()
  expect(screen.queryByRole('switch')).not.toBeInTheDocument()
})

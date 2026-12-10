import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Switch, TextInput } from '@mantine/core'
import { renderWithMantine } from './test-utils'
import { fieldInfo, SHORT_DESCRIPTION_MAX } from './FieldLabel'

const INFO =
  "More than this wait as Queued and start first in, first out as others finish. Lowering it stops no running agent."
const SHORT = 'One line under the label.'

function renderField(): void {
  renderWithMantine(
    <>
      <TextInput {...fieldInfo('Agents running at once', INFO)} />
      <button>elsewhere</button>
    </>
  )
}

const button = (): HTMLElement => screen.getByRole('button', { name: 'About Agents running at once' })

test('the description is not shown by default, but stays the input description', () => {
  renderField()
  expect(screen.queryByRole('tooltip')).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Agents running at once' })).toHaveAccessibleDescription(INFO)
})

test('hover shows the description and leaving hides it', async () => {
  const user = userEvent.setup()
  renderField()
  await user.hover(button())
  expect(await screen.findByRole('tooltip')).toHaveTextContent(INFO)
  await user.unhover(button())
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
})

test('keyboard focus shows it, and Escape closes it', async () => {
  const user = userEvent.setup()
  renderField()
  await user.tab()
  expect(button()).toHaveFocus()
  expect(await screen.findByRole('tooltip')).toHaveTextContent(INFO)
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
})

test('a click keeps it open after the pointer leaves; clicking away closes it', async () => {
  const user = userEvent.setup()
  renderField()
  await user.click(button())
  await user.unhover(button())
  expect(await screen.findByRole('tooltip')).toHaveTextContent(INFO)
  await user.click(screen.getByRole('button', { name: 'elsewhere' }))
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
})

test('a switch is named by its label text alone too', () => {
  renderWithMantine(<Switch {...fieldInfo('Voice input', INFO)} />)
  const sw = screen.getByRole('switch', { name: 'Voice input' })
  expect(sw).toHaveAccessibleDescription(INFO)
})

test('a short description shows under the label, with no info button, and the name stays the label', () => {
  expect(SHORT.length).toBeLessThanOrEqual(SHORT_DESCRIPTION_MAX)
  expect(INFO.length).toBeGreaterThan(SHORT_DESCRIPTION_MAX)
  renderWithMantine(<TextInput {...fieldInfo('Short label', SHORT)} />)
  expect(screen.getByText(SHORT)).toBeVisible()
  expect(screen.queryByRole('button', { name: /^About / })).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Short label' })).toHaveAccessibleDescription(SHORT)
})

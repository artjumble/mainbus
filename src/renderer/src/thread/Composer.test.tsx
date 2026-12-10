import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expectNoAxeViolations, pngFile, renderWithMantine, transfer } from '../test-utils'
import { Composer } from './Composer'

const send = (): HTMLElement => screen.getByRole('button', { name: 'Send' })

test('Composer keeps Send inside the input and disables it when empty', async () => {
  renderWithMantine(<Composer onSend={async () => {}} />)
  const input = screen.getByRole('textbox')
  expect(within(input.parentElement as HTMLElement).getByRole('button', { name: 'Send' })).toBe(send())
  expect(send()).toBeDisabled()
  await userEvent.type(input, '   ')
  expect(send()).toBeDisabled()
  await userEvent.type(input, 'hello')
  expect(send()).toBeEnabled()
})

test('clicking Send sends the text and clears the box', async () => {
  const onSend = vi.fn(async () => {})
  renderWithMantine(<Composer onSend={onSend} />)
  await userEvent.type(screen.getByRole('textbox'), 'do it')
  await userEvent.click(send())
  expect(onSend).toHaveBeenCalledWith('do it')
  expect(screen.getByRole('textbox')).toHaveValue('')
})

test('Ctrl+Enter sends; plain Enter does not', async () => {
  const onSend = vi.fn(async () => {})
  renderWithMantine(<Composer onSend={onSend} />)
  await userEvent.type(screen.getByRole('textbox'), 'one{Enter}two')
  expect(onSend).not.toHaveBeenCalled()
  await userEvent.keyboard('{Control>}{Enter}{/Control}')
  expect(onSend).toHaveBeenCalledWith('one\ntwo')
})

describe('on a Mac', () => {
  beforeEach(() => vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: 'Macintosh' }))
  afterEach(() => vi.unstubAllGlobals())

  test('⌘+Enter sends; Ctrl+Enter does not', async () => {
    const onSend = vi.fn(async () => {})
    renderWithMantine(<Composer onSend={onSend} />)
    await userEvent.type(screen.getByRole('textbox'), 'one')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(onSend).not.toHaveBeenCalled()
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    expect(onSend).toHaveBeenCalledWith('one')
  })
})

test('a failed send keeps the text', async () => {
  const onSend = vi.fn(async () => {
    throw new Error('nope')
  })
  renderWithMantine(<Composer onSend={onSend} />)
  await userEvent.type(screen.getByRole('textbox'), 'keep me')
  await userEvent.click(send())
  expect(screen.getByRole('textbox')).toHaveValue('keep me')
})

test('a placeholder labels the box', () => {
  renderWithMantine(<Composer onSend={async () => {}} placeholder="First message (starts the lineup)" />)
  expect(screen.getByPlaceholderText('First message (starts the lineup)')).toBeInTheDocument()
})

test('with enterSends, Enter sends and clears the box', async () => {
  const onSend = vi.fn(async () => {})
  renderWithMantine(<Composer onSend={onSend} enterSends />)
  await userEvent.type(screen.getByRole('textbox'), 'hello{Enter}')
  expect(onSend).toHaveBeenCalledWith('hello')
  expect(screen.getByRole('textbox')).toHaveValue('')
})

test('with enterSends, Shift+Enter starts a new line and does not send', async () => {
  const onSend = vi.fn(async () => {})
  renderWithMantine(<Composer onSend={onSend} enterSends />)
  await userEvent.type(screen.getByRole('textbox'), 'one{Shift>}{Enter}{/Shift}two')
  expect(onSend).not.toHaveBeenCalled()
  expect(screen.getByRole('textbox')).toHaveValue('one\ntwo')
  await userEvent.keyboard('{Enter}')
  expect(onSend).toHaveBeenCalledWith('one\ntwo')
})

test('with enterSends, Enter on blank text sends nothing', async () => {
  const onSend = vi.fn(async () => {})
  renderWithMantine(<Composer onSend={onSend} enterSends />)
  await userEvent.type(screen.getByRole('textbox'), '   {Enter}')
  expect(onSend).not.toHaveBeenCalled()
})

test('while working, the button is Stop, typing goes on, and Enter does not send', async () => {
  const onSend = vi.fn(async () => {})
  const onStop = vi.fn(async () => {})
  renderWithMantine(<Composer onSend={onSend} enterSends working onStop={onStop} />)
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
  const stop = screen.getByRole('button', { name: 'Stop' })
  expect(stop).toBeEnabled()

  await userEvent.type(screen.getByRole('textbox'), 'next{Enter}')
  expect(onSend).not.toHaveBeenCalled()
  expect(screen.getByRole('textbox')).toHaveValue('next')

  await userEvent.click(stop)
  expect(onStop).toHaveBeenCalledTimes(1)
})

test('a prefill fills the box, focuses it with the caret at the end, and reports once', () => {
  const onPrefilled = vi.fn()
  const { rerender } = renderWithMantine(
    <Composer onSend={async () => {}} prefill={{ text: 'Draft tickets for ', n: 1 }} onPrefilled={onPrefilled} />
  )
  const box = screen.getByRole('textbox') as HTMLTextAreaElement
  expect(box).toHaveValue('Draft tickets for ')
  expect(box).toHaveFocus()
  expect(box.selectionStart).toBe('Draft tickets for '.length)
  expect(onPrefilled).toHaveBeenCalledTimes(1)

  // A re-render with the same ask does not apply it again; a new ask does.
  rerender(<Composer onSend={async () => {}} prefill={{ text: 'Draft tickets for ', n: 1 }} onPrefilled={onPrefilled} />)
  expect(onPrefilled).toHaveBeenCalledTimes(1)
  rerender(<Composer onSend={async () => {}} prefill={{ text: 'Again ', n: 2 }} onPrefilled={onPrefilled} />)
  expect(box).toHaveValue('Again ')
  expect(onPrefilled).toHaveBeenCalledTimes(2)
})

test('the composer, empty, with text and while working, has no axe violations', async () => {
  const { rerender } = renderWithMantine(<Composer onSend={async () => {}} placeholder="Message" />)
  await expectNoAxeViolations()
  await userEvent.type(screen.getByRole('textbox'), 'hello')
  await expectNoAxeViolations()
  rerender(<Composer onSend={async () => {}} placeholder="Message" working onStop={async () => {}} />)
  await expectNoAxeViolations()
})

test('a label is shown above the box and names it; the button can read differently', () => {
  renderWithMantine(<Composer onSend={async () => {}} label="Message the Implementer" placeholder="Steer it" sendLabel="Send and start" />)
  expect(screen.getByLabelText('Message the Implementer')).toHaveAttribute('placeholder', 'Steer it')
  expect(screen.getByRole('button', { name: 'Send and start' })).toBeInTheDocument()
})

test('an image pasted or dropped into the box is attached, and text pasted with it still goes in', () => {
  const onAttach = vi.fn()
  renderWithMantine(<Composer onSend={async () => {}} onAttach={onAttach} />)
  const box = screen.getByRole('textbox')

  const pasted = fireEvent.paste(box, { clipboardData: transfer([pngFile('a.png')]) })
  expect(onAttach).toHaveBeenLastCalledWith([expect.objectContaining({ name: 'a.png' })])
  // Nothing for the box to take: the paste is handled.
  expect(pasted).toBe(false)

  expect(fireEvent.paste(box, { clipboardData: transfer([pngFile('b.png')], 'caption') })).toBe(true)
  expect(onAttach).toHaveBeenLastCalledWith([expect.objectContaining({ name: 'b.png' })])

  fireEvent.drop(box, { dataTransfer: transfer([pngFile('c.png')]) })
  expect(onAttach).toHaveBeenLastCalledWith([expect.objectContaining({ name: 'c.png' })])

  onAttach.mockClear()
  expect(fireEvent.paste(box, { clipboardData: transfer([], 'plain text') })).toBe(true)
  expect(onAttach).not.toHaveBeenCalled()
})

test('with sendWhileWorking, Stop and Send are both there while working, and Enter sends', async () => {
  const onSend = vi.fn(async () => {})
  const onStop = vi.fn(async () => {})
  renderWithMantine(<Composer onSend={onSend} enterSends working onStop={onStop} sendWhileWorking />)
  expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled()
  expect(send()).toBeDisabled()
  await userEvent.type(screen.getByRole('textbox'), 'next one{Enter}')
  expect(onSend).toHaveBeenCalledWith('next one')
  expect(screen.getByRole('textbox')).toHaveValue('')
  await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(onStop).toHaveBeenCalled()
})

test('with sendWhileWorking, the composer has no axe violations', async () => {
  const { container } = renderWithMantine(<Composer onSend={async () => {}} working onStop={async () => {}} sendWhileWorking label="Message" />)
  await expectNoAxeViolations(container)
})

test('a label note follows the label, and the accessible name is both', () => {
  renderWithMantine(<Composer onSend={async () => {}} label="Reply to the Investigator" labelNote="(starts run 3)" />)
  expect(screen.getByRole('textbox', { name: 'Reply to the Investigator (starts run 3)' })).toBeInTheDocument()
})

test('ariaLabel names a box with no visible label, and focusRequest focuses it', () => {
  const { rerender } = renderWithMantine(<Composer onSend={async () => {}} placeholder="Ask (Ctrl+J)" ariaLabel="Message the orchestrator" focusRequest={0} />)
  const box = screen.getByRole('textbox', { name: 'Message the orchestrator' })
  expect(box).not.toHaveFocus()
  rerender(<Composer onSend={async () => {}} placeholder="Ask (Ctrl+J)" ariaLabel="Message the orchestrator" focusRequest={1} />)
  expect(box).toHaveFocus()
})

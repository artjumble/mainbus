import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke } from '../api'
import { useMainbus } from '../store'
import { expectNoAxeViolations, PNG_BYTES, pngFile, renderWithMantine, svgFile, transfer } from '../test-utils'
import { NewTicketModal } from './NewTicketModal'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn(), isSetupRequired: () => false }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

beforeEach(() => {
  useMainbus.setState(initial, true)
  mockInvoke.mockReset()
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'board.get') return { tickets: [] }
    if (command === 'preset.list' || command === 'lineup.get') return []
    return {}
  })
})

/** Puts text in a field with one paste event instead of one per key, so a loaded machine has far less to get through. */
async function fill(field: HTMLElement, text: string): Promise<void> {
  await userEvent.click(field)
  await userEvent.paste(text)
}

const create = (): HTMLElement => screen.getByRole('button', { name: 'Create' })

test('NewTicketModal requires title and "In your words"', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  expect(create()).toBeDisabled()
  await fill(screen.getByLabelText(/Title/), 'Add dark mode')
  expect(create()).toBeDisabled()
  await fill(screen.getByLabelText(/In your words/), 'I want it')
  expect(create()).toBeEnabled()
  await userEvent.clear(screen.getByLabelText(/Title/))
  expect(create()).toBeDisabled()
})

test('whitespace alone does not satisfy a required field', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  await fill(screen.getByLabelText(/Title/), '   ')
  await fill(screen.getByLabelText(/In your words/), '  ')
  expect(create()).toBeDisabled()
})

test('Create sends the intent unchanged and one criterion per non-blank line', async () => {
  const onClose = vi.fn()
  renderWithMantine(<NewTicketModal opened onClose={onClose} />)
  await fill(screen.getByLabelText(/Title/), 'Add dark mode')
  await fill(screen.getByLabelText(/In your words/), '  Make it dark.\nReally dark.  ')
  await fill(screen.getByLabelText(/Acceptance criteria/), 'Toggle exists\n\n  Persists after restart  \n')
  await userEvent.click(create())

  await vi.waitFor(() =>
    expect(mockInvoke).toHaveBeenCalledWith('ticket.create', {
      title: 'Add dark mode',
      intent: '  Make it dark.\nReally dark.  ',
      spec: '',
      criteria: ['Toggle exists', 'Persists after restart'],
      labels: [],
      column: 'backlog',
      kind: 'change'
    })
  )
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
})

test('the Column select defaults to Backlog; choosing Ready creates the ticket in Ready', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  await userEvent.click(screen.getByRole('button', { name: 'More options' }))
  expect(screen.getByLabelText('Column')).toHaveValue('backlog')
  await fill(screen.getByLabelText(/Title/), 'T')
  await fill(screen.getByLabelText(/In your words/), 'W')
  await userEvent.selectOptions(screen.getByLabelText('Column'), 'Ready')
  await userEvent.click(create())
  await vi.waitFor(() =>
    expect(mockInvoke).toHaveBeenCalledWith('ticket.create', expect.objectContaining({ column: 'ready' }))
  )
})

test('Labels are comma separated, and no start-when-ready is sent', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  await fill(screen.getByLabelText(/Title/), 'T')
  await fill(screen.getByLabelText(/In your words/), 'W')
  await fill(screen.getByLabelText('Labels'), 'csv, export, ')
  await userEvent.click(create())
  await vi.waitFor(() =>
    expect(mockInvoke).toHaveBeenCalledWith('ticket.create', expect.objectContaining({ labels: ['csv', 'export'], column: 'backlog' }))
  )
  expect(mockInvoke.mock.calls.find(([c]) => c === 'ticket.create')![1]).not.toHaveProperty('startWhenReady')
  expect(mockInvoke).not.toHaveBeenCalledWith('agent.start', expect.anything(), expect.anything())
})

test('the fields have placeholders saying what goes in them', () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  expect(screen.getByPlaceholderText('What needs doing')).toBeInTheDocument()
  expect(screen.getByPlaceholderText('Context the agent will need')).toBeInTheDocument()
  expect(screen.getByPlaceholderText("How you'll know it's done")).toBeInTheDocument()
})

test('a failed create keeps the dialog open and shows the message', async () => {
  const onClose = vi.fn()
  mockInvoke.mockRejectedValue(new Error('Open a workspace first'))
  renderWithMantine(<NewTicketModal opened onClose={onClose} />)
  await fill(screen.getByLabelText(/Title/), 'T')
  await fill(screen.getByLabelText(/In your words/), 'W')
  await userEvent.click(create())
  expect(await screen.findByText('Open a workspace first')).toBeInTheDocument()
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByLabelText(/Title/)).toHaveValue('T')
})

test('the Kind choice defaults to Change and sends Investigate when picked', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  expect(screen.getByRole('radio', { name: /^Change/ })).toBeChecked()
  await userEvent.click(screen.getByRole('radio', { name: /^Investigate/ }))
  await fill(screen.getByLabelText(/Title/), 'Why is login slow')
  await fill(screen.getByLabelText(/In your words/), 'Find out')
  await userEvent.click(create())
  expect(mockInvoke).toHaveBeenCalledWith('ticket.create', expect.objectContaining({ kind: 'investigate' }))
})

test('the open modal has no axe violations, empty or filled in', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  await expectNoAxeViolations()
  await fill(screen.getByLabelText(/Title/), 'Add dark mode')
  await expectNoAxeViolations()
  await userEvent.click(screen.getByRole('button', { name: 'More options' }))
  await expectNoAxeViolations()
})

test('images picked, dropped or pasted are shown and saved with the ticket on Create; a refused one is not', async () => {
  const onClose = vi.fn()
  const { baseElement } = renderWithMantine(<NewTicketModal opened onClose={onClose} />)
  await fill(screen.getByLabelText(/Title/), 'Fix the header')
  await fill(screen.getByLabelText(/In your words/), 'Like the picture')
  await userEvent.click(screen.getByRole('button', { name: 'More options' }))

  const input = baseElement.querySelector('input[type="file"]') as HTMLInputElement
  await userEvent.upload(input, pngFile('picked.png'))
  await screen.findByRole('img', { name: 'picked.png' })
  fireEvent.drop(baseElement.querySelector('[data-drop-zone]')!, { dataTransfer: transfer([pngFile('dropped.png')]) })
  await screen.findByRole('img', { name: 'dropped.png' })
  // A screenshot pasted while typing in a field: it comes without a name.
  fireEvent.paste(screen.getByLabelText(/Spec/), { clipboardData: transfer([pngFile('')]) })
  await screen.findByRole('img', { name: 'pasted-image.png' })
  await userEvent.upload(input, svgFile(), { applyAccept: false })
  expect(await screen.findByText(/can carry script/)).toBeInTheDocument()
  expect(screen.queryByRole('img', { name: 'logo.svg' })).toBeNull()
  expect(screen.getByRole('img', { name: 'picked.png' }).getAttribute('src')).toMatch(/^data:image\/png;base64,/)

  await userEvent.click(screen.getByRole('button', { name: 'Remove dropped.png' }))
  await userEvent.click(create())
  expect(mockInvoke).toHaveBeenCalledWith(
    'ticket.create',
    expect.objectContaining({
      title: 'Fix the header',
      attachments: [
        { name: 'picked.png', bytes: PNG_BYTES },
        { name: 'pasted-image.png', bytes: PNG_BYTES }
      ]
    })
  )
  expect(onClose).toHaveBeenCalled()
})

test('the Owner choice defaults to Agents and sends no owner', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  expect(screen.getByRole('radio', { name: /^Agents/ })).toBeChecked()
  await fill(screen.getByLabelText(/Title/), 'Check on a Mac')
  await fill(screen.getByLabelText(/In your words/), 'Try it')
  await userEvent.click(create())
  expect(mockInvoke.mock.calls.find(([c]) => c === 'ticket.create')![1]).not.toHaveProperty('owner')
})

test('Me sends owner human, hides Create and start and keeps the kind', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  expect(screen.getByRole('button', { name: 'Create and start' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('radio', { name: /^Me/ }))
  expect(screen.queryByRole('button', { name: 'Create and start' })).not.toBeInTheDocument()
  await fill(screen.getByLabelText(/Title/), 'Check on a Mac')
  await fill(screen.getByLabelText(/In your words/), 'Try it')
  await userEvent.click(create())
  const sent = mockInvoke.mock.calls.find(([c]) => c === 'ticket.create')![1]
  expect(sent).toMatchObject({ owner: 'human', kind: 'change' })
  expect(sent).not.toHaveProperty('startWhenReady')
  expect(sent).not.toHaveProperty('preset')
})

test('Me hides the Preset choice', async () => {
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'preset.list') return [{ id: 'a', workspaceId: 'w', name: 'Docs', settings: { excludedRoleIds: [], roles: {}, extraInstructions: null, roleNames: {} } }]
    if (command === 'lineup.get') return []
    return {}
  })
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  expect(await screen.findByLabelText('Preset')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('radio', { name: /^Me/ }))
  expect(screen.queryByLabelText('Preset')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Run preset/ })).not.toBeInTheDocument()
})

const openMore = (): Promise<void> => userEvent.click(screen.getByRole('button', { name: 'More options' }))

test('the title names the workspace', () => {
  useMainbus.setState({ workspace: { id: 'w', name: 'shop' } as never })
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  expect(screen.getByText('New ticket in shop')).toBeInTheDocument()
})

test('each switch shows help for the selected option only', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  expect(screen.getByText(/Agents work it through the lineup/)).toBeInTheDocument()
  expect(screen.queryByText(/A task you do yourself/)).not.toBeInTheDocument()
  expect(screen.getByText(/change code on the ticket's own branch/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('radio', { name: /^Me/ }))
  await userEvent.click(screen.getByRole('radio', { name: /^Investigate/ }))
  expect(screen.getByText(/A task you do yourself/)).toBeInTheDocument()
  expect(screen.queryByText(/Agents work it through the lineup/)).not.toBeInTheDocument()
  expect(screen.getByText(/writes a report; changes no code/)).toBeInTheDocument()
  expect(screen.queryByText(/change code on the ticket's own branch/)).not.toBeInTheDocument()
})

test('More options starts collapsed with chips; a chip opens it and focuses its field', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  const toggle = screen.getByRole('button', { name: 'More options' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByRole('button', { name: 'Column: Backlog' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Labels' }))
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await vi.waitFor(() => expect(screen.getByLabelText('Labels')).toHaveFocus())
})

function endMoreTransition(): void {
  const more = document.getElementById('new-ticket-more')!
  const ev = new Event('transitionend', { bubbles: true })
  Object.defineProperty(ev, 'propertyName', { value: 'height' })
  fireEvent(more, ev)
}

// Puts back the spies on Element.prototype.scrollIntoView.
afterEach(() => {
  vi.restoreAllMocks()
})

test('when More options finishes opening, a focused field inside it is scrolled into view', async () => {
  const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView')
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  await userEvent.click(screen.getByRole('button', { name: 'Labels' }))
  await vi.waitFor(() => expect(screen.getByLabelText('Labels')).toHaveFocus())
  // jsdom measures every height as 0, so Mantine's Collapse also reports the end of the opening by itself, a couple of
  // frames after the click. On a loaded machine that lands before this point, so only count the event fired below.
  scrollIntoView.mockClear()
  endMoreTransition()
  expect(scrollIntoView).toHaveBeenCalledTimes(1)
  expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByLabelText('Labels'))
})

test('when More options finishes opening, a focused field outside it is left alone', async () => {
  const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView')
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  await openMore()
  screen.getByLabelText(/Title/).focus()
  endMoreTransition()
  expect(scrollIntoView).not.toHaveBeenCalled()
})

test('chips show the values set in More options', async () => {
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  await openMore()
  await fill(screen.getByLabelText(/Acceptance criteria/), 'a\nb')
  await userEvent.selectOptions(screen.getByLabelText('Column'), 'Ready')
  await fill(screen.getByLabelText('Labels'), 'x, y')
  await userEvent.upload(document.querySelector('input[type="file"]') as HTMLInputElement, pngFile('p.png'))
  await screen.findByRole('img', { name: 'p.png' })
  await openMore()
  expect(screen.getByRole('button', { name: 'Acceptance criteria: 2' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Column: Ready' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Labels: x, y' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Images: 1' })).toBeInTheDocument()
})

test('Blocked by shows the chosen ticket numbers on its chip', async () => {
  useMainbus.setState({ tickets: [{ id: 't1', number: 7, title: 'Base', manualColumn: 'backlog' } as never] })
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  await openMore()
  await userEvent.click(await screen.findByRole('combobox', { name: /Blocked by/ }))
  await userEvent.click(await screen.findByRole('option', { name: /#7 Base/ }))
  await openMore()
  expect(screen.getByRole('button', { name: 'Blocked by #7' })).toBeInTheDocument()
})

async function readyToCreate(): Promise<void> {
  await fill(screen.getByLabelText(/Title/), 'T')
  await fill(screen.getByLabelText(/In your words/), 'W')
}

test('Create and start creates the ticket, starts it, and closes', async () => {
  const onClose = vi.fn()
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'preset.list' || command === 'lineup.get') return []
    if (command === 'ticket.create') return { id: 'new1', number: 5 }
    return {}
  })
  renderWithMantine(<NewTicketModal opened onClose={onClose} />)
  await readyToCreate()
  await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('agent.start', 'new1', undefined))
  expect(onClose).toHaveBeenCalled()
})

test('Create and start with an open blocker asks first; Cancel creates nothing, Start anyway starts', async () => {
  useMainbus.setState({ tickets: [{ id: 't1', number: 7, title: 'Base', manualColumn: 'backlog' } as never] })
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'preset.list' || command === 'lineup.get') return []
    if (command === 'ticket.create') return { id: 'new1', number: 5 }
    return {}
  })
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  await readyToCreate()
  await openMore()
  await userEvent.click(await screen.findByRole('combobox', { name: /Blocked by/ }))
  await userEvent.click(await screen.findByRole('option', { name: /#7 Base/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
  expect(await screen.findByText(/Start anyway\?/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(mockInvoke).not.toHaveBeenCalledWith('ticket.create', expect.anything())
  await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Start anyway' }))
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('agent.start', 'new1', { startAnyway: true }))
})

test('a failed start after a good create closes the dialog and says the ticket was created', async () => {
  const onClose = vi.fn()
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'preset.list' || command === 'lineup.get') return []
    if (command === 'ticket.create') return { id: 'new1', number: 5 }
    if (command === 'agent.start') throw new Error('No slot')
    return {}
  })
  renderWithMantine(<NewTicketModal opened onClose={onClose} />)
  await readyToCreate()
  await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
  expect(await screen.findByText('Created #5, but could not start it')).toBeInTheDocument()
  expect(onClose).toHaveBeenCalled()
})

test("Create and start asks about a Won't do blocker before creating anything", async () => {
  useMainbus.setState({ tickets: [{ id: 't1', number: 7, title: 'Dropped', manualColumn: 'done', outcome: { kind: 'wont_do', reason: null, at: '2026-01-01' } } as never] })
  renderWithMantine(<NewTicketModal opened onClose={() => {}} />)
  await readyToCreate()
  await openMore()
  await userEvent.click(await screen.findByRole('combobox', { name: /Blocked by/ }))
  await userEvent.click(await screen.findByRole('option', { name: /#7 Dropped/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Create and start' }))
  expect(await screen.findByText(/won't do/)).toBeInTheDocument()
  expect(mockInvoke).not.toHaveBeenCalledWith('ticket.create', expect.anything())
})

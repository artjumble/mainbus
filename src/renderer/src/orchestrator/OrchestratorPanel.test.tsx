import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactElement } from 'react'
import { TICKET_LOOKUP_MAX, type EngineEvent } from '../../../shared/api'
import type { OrchestratorThread, StoredEvent, ThreadEvent } from '../../../shared/events'
import { latestOfEachFamily, orchestratorModelState } from '../../../shared/orchestratorModel'
import type { Proposal } from '../../../shared/proposals'
import { invoke, onEngineEvent } from '../api'
import { useMainbus, type BoardTicket } from '../store'
import {
  expectNoAxeViolations,
  makeDecision,
  makeTicket,
  PNG_BYTES,
  pngFile,
  renderWithMantine,
  svgFile,
  transfer,
  workspace
} from '../test-utils'
import { EMPTY_TEXT, OrchestratorPanel } from './OrchestratorPanel'
import { resetFileCache, resetLookupCache, tableMeasure } from './OrchestratorText'
import { readPanelOpen, writePanelOpen } from './panelState'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), isSetupRequired: () => false }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()
let emit: (e: EngineEvent) => void

let seq = 0
const ev = (event: ThreadEvent): StoredEvent => ({ runId: 'o1', seq: ++seq, at: '2026-11-01T10:00:00.000Z', event })

const NO_QUEUE: OrchestratorThread['queue'] = { items: [], held: null }

function history(
  events: StoredEvent[] = [],
  status: OrchestratorThread['status'] = 'idle',
  proposals: Proposal[] = [],
  queue: OrchestratorThread['queue'] = NO_QUEUE
): void {
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'orchestrator.get') {
      return {
        status,
        runs: [{ id: 'o1', startedAt: '', endedAt: null, endReason: null }],
        events,
        proposals,
        edits: [], reorders: [],
        queue
      } satisfies OrchestratorThread
    }
    return undefined
  })
}

function proposal(over: Partial<Proposal> = {}): Proposal {
  return {
    id: 'p1',
    workspaceId: 'ws',
    orchestratorRunId: 'o1',
    kind: 'create_tickets',
    origin: 'orchestrator',
    payload: { intent: 'Add login', tickets: [{ title: 'Login', spec: 'A form', criteria: [], labels: [] }], column: 'backlog' },
    evidence: null,
    status: 'pending',
    result: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    decidedAt: null,
    ...over
  }
}

/** The panel as App holds it: open or collapsed, remembered. */
function Panel(): ReactElement {
  const [open, setOpen] = useState(readPanelOpen)
  return (
    <OrchestratorPanel
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        writePanelOpen(o)
      }}
    />
  )
}

beforeEach(() => {
  resetLookupCache()
  resetFileCache()
  useMainbus.setState(initial, true)
  mockInvoke.mockReset()
  localStorage.clear()
  // The thread and the model line each listen.
  const listeners = new Set<(e: EngineEvent) => void>()
  emit = (e) => listeners.forEach((l) => l(e))
  vi.mocked(onEngineEvent).mockImplementation((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  })
})

test('an empty thread invites the first message', async () => {
  history()
  renderWithMantine(<Panel />)
  expect(await screen.findByText(EMPTY_TEXT)).toBeInTheDocument()
  expect(EMPTY_TEXT).toBe("Ask me to draft tickets, or about what's happening on the board.")
})

test('the header says which workspace is focused, and the panel no longer carries the fleet line', async () => {
  history()
  useMainbus.setState({
    workspace,
    workspaces: [
      { ...workspace, active: true, needsYou: 1, working: 2, waiting: 2, idle: 0 },
      { ...workspace, id: 'w2', name: 'other', active: true, needsYou: 0, working: 1, waiting: 0, idle: 3 }
    ]
  })
  renderWithMantine(<Panel />)
  await screen.findByText(EMPTY_TEXT)
  expect(screen.getByText(`Focus: ${workspace.name}`)).toBeInTheDocument()
  expect(screen.queryByText(/All workspaces/)).toBeNull()
  expect(screen.queryByText(/Fleet:/)).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Message the orchestrator' })).toHaveAttribute(
    'placeholder',
    'Ask for status, create tickets, start or stop agents (Ctrl+J)'
  )
})

test('the header shows the model and effort of the next turn quietly, follows a change, and shows the notice of a fallback', async () => {
  const offered = latestOfEachFamily([
    { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' },
    { value: 'claude-fable-5-2', resolvedModel: 'claude-fable-5-2', displayName: 'Fable 5.2' },
    { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5' }
  ])
  history()
  const thread = mockInvoke.getMockImplementation() as (command: string, ...args: unknown[]) => Promise<unknown>
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) =>
    command === 'orchestrator.model' ? orchestratorModelState({ family: 'opus', effort: 'medium' }, offered, true) : thread(command, ...args)
  )
  renderWithMantine(<Panel />)
  expect(await screen.findByText('Opus 5.5 · Medium effort')).toBeInTheDocument()

  act(() => emit({ type: 'orchestrator.model', state: orchestratorModelState({ family: 'sonnet', effort: 'high' }, offered, true) }))
  expect(screen.getByText('Sonnet 5.5 · High effort')).toBeInTheDocument()

  const withoutFable = offered.filter((o) => o.family !== 'fable')
  act(() => emit({ type: 'orchestrator.model', state: orchestratorModelState({ family: 'fable', effort: 'max' }, withoutFable, true) }))
  expect(screen.getByText('Opus 5.5 · Max effort')).toBeInTheDocument()
  expect(screen.getByText("Fable isn't offered by your claude, so the orchestrator uses Opus 5.5.")).toBeInTheDocument()
})

test('it collapses to a strip with the needs-you count, expands on click, and remembers which it was', async () => {
  history()
  // Counted across workspaces, whichever one is on the board.
  useMainbus.setState({
    workspaces: [
      { ...workspace, active: false, needsYou: 1, working: 0, waiting: 0, idle: 0 },
      { ...workspace, id: 'w2', name: 'other', active: true, needsYou: 1, working: 0, waiting: 0, idle: 0 }
    ]
  })
  const { unmount } = renderWithMantine(<Panel />)
  await screen.findByText(EMPTY_TEXT)

  await userEvent.click(screen.getByRole('button', { name: 'Collapse orchestrator panel' }))
  const strip = screen.getByRole('button', { name: 'Open orchestrator (2 need you)' })
  expect(strip).toHaveTextContent('2')
  expect(screen.queryByText(EMPTY_TEXT)).not.toBeInTheDocument()
  expect(readPanelOpen()).toBe(false)

  // A restart starts collapsed.
  unmount()
  renderWithMantine(<Panel />)
  await userEvent.click(screen.getByRole('button', { name: 'Open orchestrator (2 need you)' }))
  expect(await screen.findByText(EMPTY_TEXT)).toBeInTheDocument()
  expect(readPanelOpen()).toBe(true)
})

test('sending passes the text to the orchestrator', async () => {
  history()
  renderWithMantine(<Panel />)
  await screen.findByText(EMPTY_TEXT)
  await userEvent.type(screen.getByRole('textbox', { name: 'Message the orchestrator' }), 'hi{Enter}')
  expect(mockInvoke).toHaveBeenCalledWith('orchestrator.send', 'hi')
  expect(screen.getByRole('textbox', { name: 'Message the orchestrator' })).toHaveValue('')
})

test('a failed send keeps the text and says why', async () => {
  history()
  renderWithMantine(<Panel />)
  await screen.findByText(EMPTY_TEXT)
  mockInvoke.mockRejectedValueOnce(new Error('No workspace'))
  await userEvent.type(screen.getByRole('textbox', { name: 'Message the orchestrator' }), 'hi{Enter}')
  expect(await screen.findByText('Could not send')).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Message the orchestrator' })).toHaveValue('hi')
})

test('while a turn runs, a Working line shows and Stop interrupts it', async () => {
  history()
  renderWithMantine(<Panel />)
  await screen.findByText(EMPTY_TEXT)
  expect(screen.queryByText('Working…')).not.toBeInTheDocument()

  act(() => emit({ type: 'orchestrator.status', status: 'working' }))
  expect(screen.getByText('Working…')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(mockInvoke).toHaveBeenCalledWith('orchestrator.stop')

  act(() => emit({ type: 'orchestrator.status', status: 'idle' }))
  expect(screen.queryByText('Working…')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument()
})

test('a status that arrives while the history loads is applied after it', async () => {
  let answer: (t: OrchestratorThread) => void = () => {}
  mockInvoke.mockImplementation(
    (command: string) => (command === 'orchestrator.get' ? new Promise((r) => (answer = r)) : Promise.resolve(undefined))
  )
  renderWithMantine(<Panel />)
  act(() => emit({ type: 'orchestrator.status', status: 'working' }))
  await act(async () => answer({ status: 'idle', runs: [], events: [], proposals: [], edits: [], reorders: [], queue: NO_QUEUE }))
  expect(screen.getByText('Working…')).toBeInTheDocument()
})

test('a proposal shows as its card where it was proposed, and follows its changes', async () => {
  history([ev({ kind: 'user_message', text: 'Add login' }), ev({ kind: 'proposal', proposalId: 'p1' })], 'idle', [proposal()])
  renderWithMantine(<Panel />)
  const card = await screen.findByRole('group', { name: 'Proposal: Create 1 ticket in Backlog' })
  expect(card).toHaveTextContent('Login')

  act(() =>
    emit({
      type: 'proposal.changed',
      proposal: proposal({ status: 'confirmed', result: { tickets: [{ id: 't1', number: 4, title: 'Login' }], column: 'backlog' } })
    })
  )
  expect(screen.queryByRole('group', { name: /^Proposal:/ })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Open #4 Login' })).toBeInTheDocument()
})

test('a proposal event that arrives before its proposal shows a loader until it does', async () => {
  history([ev({ kind: 'user_message', text: 'Add login' })])
  renderWithMantine(<Panel />)
  await screen.findByText('Add login')
  act(() => emit({ type: 'orchestrator.appended', event: ev({ kind: 'proposal', proposalId: 'p1' }) }))
  expect(screen.getByLabelText('Loading the proposal')).toBeInTheDocument()
  act(() => emit({ type: 'proposal.changed', proposal: proposal() }))
  expect(screen.queryByLabelText('Loading the proposal')).not.toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'Proposal: Create 1 ticket in Backlog' })).toBeInTheDocument()
})

test('the thread shows messages as markdown, a thinking stub, summarised tools, notices and errors', async () => {
  history([
    ev({ kind: 'user_message', text: 'What is on the board?' }),
    ev({ kind: 'thinking', text: null }),
    ev({ kind: 'tool_call', id: 'c1', name: 'mcp__mainbus__list_tickets', input: {} }),
    ev({ kind: 'tool_result', id: 'c1', ok: true, summary: '3 tickets' }),
    ev({ kind: 'message', text: 'There are **three** tickets.' }),
    ev({ kind: 'notice', text: 'The last session could not be resumed, so this is a fresh one.' }),
    ev({ kind: 'error', message: 'The orchestrator stopped unexpectedly' })
  ])
  renderWithMantine(<Panel />)
  expect(await screen.findByText('What is on the board?')).toBeInTheDocument()
  expect(screen.getByText('three').tagName).toBe('STRONG')
  // One label for the turn, and one folded row for its work.
  expect(document.querySelectorAll('[data-role-tag]')).toHaveLength(1)
  const work = screen.getByRole('button', { name: /Work.* looked at the board/ })
  expect(work).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(work)
  expect(await screen.findByText('Thought')).toBeInTheDocument()
  expect(screen.getByText('Looked at the board (list_tickets)')).toBeInTheDocument()
  expect(screen.getByText('The last session could not be resumed, so this is a fresh one.')).toBeInTheDocument()
  expect(screen.getByText('The orchestrator stopped unexpectedly')).toBeInTheDocument()
  expect(screen.queryByText(EMPTY_TEXT)).not.toBeInTheDocument()
})

test('live events are added to the thread, from a session it had not seen', async () => {
  history()
  renderWithMantine(<Panel />)
  await screen.findByText(EMPTY_TEXT)
  act(() =>
    emit({
      type: 'orchestrator.appended',
      event: { runId: 'o2', seq: 1, at: '2026-11-01T10:00:00.000Z', event: { kind: 'message', text: 'Hello *there*' } }
    })
  )
  expect(screen.getByText('there').tagName).toBe('EM')
  expect(screen.getByText('ORCHESTRATOR')).toBeInTheDocument()
})

test('a revealed proposal is scrolled into view once, as its card arrives', async () => {
  const scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView
  history([ev({ kind: 'proposal', proposalId: 'p1', from: 'drag' })], 'idle', [proposal()])
  renderWithMantine(<OrchestratorPanel open onOpenChange={() => {}} />)
  await screen.findByRole('group', { name: /Proposal:/ })
  expect(scrollIntoView).not.toHaveBeenCalled()

  act(() => useMainbus.getState().revealProposal('p1'))
  await vi.waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1))
  // Other renders don't scroll again; a second reveal does.
  act(() => emit({ type: 'orchestrator.status', status: 'working' }))
  expect(scrollIntoView).toHaveBeenCalledTimes(1)
  act(() => useMainbus.getState().revealProposal('p1'))
  await vi.waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2))
})

describe('the Needs you pointer', () => {
  const pending = makeDecision({ id: 'q', question: 'Which database?' })
  const waitingTicket = (): BoardTicket =>
    makeTicket({ title: 'Login', pendingDecisions: [pending] }, { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' })
  const summary = (needsYou: number, id = workspace.id) => ({ id, name: 'W', repoPath: '/r', needsYou, working: 0, waiting: needsYou, idle: 0 }) as never

  test('shows no decision cards, whatever waits, and no pointer while the user is on the board', async () => {
    history()
    useMainbus.setState({ tickets: [waitingTicket()], workspace, workspaces: [summary(1)] })
    renderWithMantine(<Panel />)
    await screen.findByRole('button', { name: 'Collapse orchestrator panel' })
    expect(screen.queryByRole('region', { name: 'Waiting on you' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Allow once' })).not.toBeInTheDocument()
    expect(screen.queryByText('Which database?')).not.toBeInTheDocument()
    expect(screen.queryByText(/waiting in Needs you/)).not.toBeInTheDocument()
  })

  test('with a ticket open it is one line with the same count as the rail, and a click goes to the board', async () => {
    history()
    useMainbus.setState({ tickets: [waitingTicket()], workspace, workspaces: [summary(2)], currentTicketId: 't-open' })
    renderWithMantine(<Panel />)
    expect(await screen.findByText(/2 waiting in Needs you/)).toBeInTheDocument()
    mockInvoke.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'answer them there' }))
    await vi.waitFor(() => expect(useMainbus.getState().currentTicketId).toBeNull())
  })

  test('with items in a workspace that is not focused it shows on the board too, and focuses that workspace', async () => {
    history()
    useMainbus.setState({ workspace, workspaces: [summary(0), summary(1, 'other')] })
    renderWithMantine(<Panel />)
    expect(await screen.findByText(/1 waiting in Needs you/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'answer them there' }))
    await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('workspace.focus', 'other'))
  })

  test('has no axe violations', async () => {
    history()
    useMainbus.setState({ workspace, workspaces: [summary(3)], currentTicketId: 't-open' })
    renderWithMantine(<Panel />)
    await screen.findByText(/3 waiting in Needs you/)
    await expectNoAxeViolations()
  })
})

describe('accessibility', () => {
  test('the open panel, empty, working and with a thread and a proposal, has no axe violations', async () => {
    history([ev({ kind: 'user_message', text: 'Add login' }), ev({ kind: 'message', text: 'Drafting.' }), ev({ kind: 'proposal', proposalId: 'p1' })], 'idle', [proposal()])
    renderWithMantine(<Panel />)
    await screen.findByRole('group', { name: 'Proposal: Create 1 ticket in Backlog' })
    await expectNoAxeViolations()
    act(() => emit({ type: 'orchestrator.status', status: 'working' }))
    expect(screen.getByText('Working…')).toBeInTheDocument()
    await expectNoAxeViolations()
  })

  test('the Working line sits in a status region that is there before it, so it is announced', async () => {
    history()
    renderWithMantine(<Panel />)
    await screen.findByText(EMPTY_TEXT)
    const region = screen.getByRole('status')
    expect(region).toBeEmptyDOMElement()
    act(() => emit({ type: 'orchestrator.status', status: 'working' }))
    expect(within(screen.getByRole('status')).getByText('Working…')).toBeInTheDocument()
    expect(screen.getByRole('status')).toBe(region)
  })

  test('the collapsed strip has no axe violations', async () => {
    history()
    useMainbus.setState({ workspaces: [{ ...workspace, active: true, needsYou: 2, working: 0, waiting: 0, idle: 0 }] })
    renderWithMantine(<Panel />)
    await userEvent.click(await screen.findByRole('button', { name: 'Collapse orchestrator panel' }))
    await expectNoAxeViolations()
  })
})

describe('images in a message', () => {
  const box = () => screen.getByRole('textbox', { name: 'Message the orchestrator' })
  const toSend = () => screen.queryByRole('group', { name: 'Images to send' })

  test('pasted, dropped or picked, they show above the box and go with the message; text pasted with one still goes in', async () => {
    history()
    const { baseElement } = renderWithMantine(<Panel />)
    await screen.findByText(EMPTY_TEXT)

    fireEvent.paste(box(), { clipboardData: transfer([pngFile('')]) })
    await screen.findByRole('img', { name: 'pasted-image.png' })
    fireEvent.drop(box(), { dataTransfer: transfer([pngFile('dropped.png')]) })
    await screen.findByRole('img', { name: 'dropped.png' })
    await userEvent.upload(baseElement.querySelector('input[type="file"]') as HTMLInputElement, pngFile('picked.png'))
    await screen.findByRole('img', { name: 'picked.png' })
    // A paste with a caption: the image is added, and the browser puts the text in the box.
    expect(fireEvent.paste(box(), { clipboardData: transfer([pngFile('captioned.png')], 'see this') })).toBe(true)
    await screen.findByRole('img', { name: 'captioned.png' })
    expect(within(toSend()!).getAllByRole('img')).toHaveLength(4)

    await userEvent.type(box(), 'make a ticket for this bug{Enter}')
    expect(mockInvoke).toHaveBeenCalledWith('orchestrator.send', 'make a ticket for this bug', [
      { name: 'pasted-image.png', bytes: PNG_BYTES },
      { name: 'dropped.png', bytes: PNG_BYTES },
      { name: 'picked.png', bytes: PNG_BYTES },
      { name: 'captioned.png', bytes: PNG_BYTES }
    ])
    // Sent: the box and the images are cleared.
    await vi.waitFor(() => expect(toSend()).toBeNull())
    expect(box()).toHaveValue('')
  })

  test('one can be removed before sending, and a message can be images only', async () => {
    history()
    renderWithMantine(<Panel />)
    await screen.findByText(EMPTY_TEXT)
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()

    fireEvent.drop(box(), { dataTransfer: transfer([pngFile('a.png'), pngFile('b.png')]) })
    await screen.findByRole('img', { name: 'b.png' })
    await userEvent.click(screen.getByRole('button', { name: 'Remove a.png' }))
    expect(screen.queryByRole('img', { name: 'a.png' })).toBeNull()

    // No text needed with an image.
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(mockInvoke).toHaveBeenCalledWith('orchestrator.send', '', [{ name: 'b.png', bytes: PNG_BYTES }])
  })

  test('a refused file shows the same plain reason as a ticket attachment, and at most 5 go with a message', async () => {
    history()
    renderWithMantine(<Panel />)
    await screen.findByText(EMPTY_TEXT)
    fireEvent.drop(box(), { dataTransfer: transfer([svgFile()]) })
    expect(await screen.findByText("logo.svg is an SVG or other markup file: it can carry script, so it can't be attached.")).toBeInTheDocument()
    expect(toSend()).toBeNull()

    fireEvent.drop(box(), { dataTransfer: transfer(['1', '2', '3', '4', '5', '6'].map((n) => pngFile(`${n}.png`))) })
    expect(await screen.findByText('A message can have at most 5 images; remove one first.')).toBeInTheDocument()
    await screen.findByRole('img', { name: '5.png' })
    expect(within(toSend()!).getAllByRole('img')).toHaveLength(5)
    expect(screen.queryByRole('img', { name: '6.png' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Add images' })).toBeDisabled()
  })

  test('a failed send keeps the images', async () => {
    history()
    renderWithMantine(<Panel />)
    await screen.findByText(EMPTY_TEXT)
    fireEvent.drop(box(), { dataTransfer: transfer([pngFile('keep.png')]) })
    await screen.findByRole('img', { name: 'keep.png' })
    mockInvoke.mockRejectedValueOnce(new Error('The orchestrator is still working'))
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('Could not send')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'keep.png' })).toBeInTheDocument()
  })

  test("sent images show as thumbnails in the user's message, fetched by id, and a click enlarges one", async () => {
    const events = [
      ev({ kind: 'user_message', text: 'make a ticket for this bug', images: [{ id: 'img-1', filename: 'bug.png' }] }),
      // Images only: no text below them.
      ev({ kind: 'user_message', text: '', images: [{ id: 'img-2', filename: 'only.png' }] })
    ]
    mockInvoke.mockImplementation(async (command: string, id?: string) => {
      if (command === 'orchestrator.get') {
        return { status: 'idle', runs: [{ id: 'o1', startedAt: '', endedAt: null, endReason: null }], events, proposals: [], edits: [], reorders: [], queue: NO_QUEUE } satisfies OrchestratorThread
      }
      if (command === 'orchestrator.image') return `data:image/png;base64,${id}`
      return undefined
    })
    renderWithMantine(<Panel />)
    const sent = await screen.findAllByRole('group', { name: 'Images sent' })
    expect(sent).toHaveLength(2)
    const bug = await within(sent[0]!).findByRole('img', { name: 'bug.png' })
    expect(bug).toHaveAttribute('src', 'data:image/png;base64,img-1')
    expect(mockInvoke).toHaveBeenCalledWith('orchestrator.image', 'img-1')
    expect(screen.getByText('make a ticket for this bug')).toBeInTheDocument()
    // Sent ones can't be removed.
    expect(screen.queryByRole('button', { name: 'Remove bug.png' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Preview bug.png' }))
    const dialog = await screen.findByRole('dialog', { name: 'bug.png' })
    expect(within(dialog).getByRole('img', { name: 'bug.png' })).toHaveAttribute('src', 'data:image/png;base64,img-1')
  })

  test('the input with images has no axe violations', async () => {
    history()
    renderWithMantine(<Panel />)
    await screen.findByText(EMPTY_TEXT)
    fireEvent.drop(box(), { dataTransfer: transfer([pngFile('a.png')]) })
    await screen.findByRole('img', { name: 'a.png' })
    await expectNoAxeViolations()
  })
})

test('a workspace picked with @ is sent with the message, as an id', async () => {
  history()
  useMainbus.setState({
    workspaces: [
      { id: 'w1', name: 'mainbus', repoPath: 'C:\repos\mainbus' },
      { id: 'w2', name: 'hunter', repoPath: 'C:\repos\hunter' }
    ] as never
  })
  renderWithMantine(<Panel />)
  await screen.findByText(EMPTY_TEXT)
  const box = screen.getByRole('textbox', { name: 'Message the orchestrator' })
  await userEvent.type(box, 'ticket in @hu')
  await userEvent.click(await screen.findByRole('option', { name: /hunter/ }))
  await userEvent.type(box, 'for X{Enter}')
  expect(mockInvoke).toHaveBeenCalledWith('orchestrator.send', 'ticket in @hunter for X', undefined, ['w2'])
})

describe('queued messages', () => {
  const queued = (id: string, text: string, images: { id: string; filename: string }[] = []) => ({
    id,
    text,
    images,
    mentions: [],
    queuedAt: '2026-11-01T10:00:00.000Z'
  })
  const TWO = { items: [queued('q1', 'Second thing'), queued('q2', 'Third thing')], held: null }

  test('sending while it works queues the message, with Stop still there', async () => {
    history([], 'working')
    renderWithMantine(<Panel />)
    await screen.findByText('Working…')
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Message the orchestrator' }), 'one more{Enter}')
    expect(mockInvoke).toHaveBeenCalledWith('orchestrator.send', 'one more')
  })

  test('each queued message shows as a pending bubble with its place, in order', async () => {
    history([ev({ kind: 'user_message', text: 'First' })], 'working', [], TWO)
    renderWithMantine(<Panel />)
    const list = await screen.findByRole('list', { name: 'Queued messages' })
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('Queued · 1st')
    expect(items[0]).toHaveTextContent('Second thing')
    expect(items[1]).toHaveTextContent('Queued · 2nd')
    expect(items[1]).toHaveTextContent('Third thing')
  })

  test('follows the queue as it changes, and shows the images of a queued message', async () => {
    mockInvoke.mockImplementation(async (command: string, id?: string) => {
      if (command === 'orchestrator.get') {
        return { status: 'working', runs: [], events: [], proposals: [], edits: [], reorders: [], queue: NO_QUEUE } satisfies OrchestratorThread
      }
      if (command === 'orchestrator.image') return `data:image/png;base64,${id}`
      return undefined
    })
    renderWithMantine(<Panel />)
    await screen.findByText('Working…')
    expect(screen.queryByRole('list', { name: 'Queued messages' })).not.toBeInTheDocument()

    act(() => emit({ type: 'orchestrator.queue', queue: { items: [queued('q1', 'See this', [{ id: 'img-1', filename: 'a.png' }])], held: null } }))
    const list = screen.getByRole('list', { name: 'Queued messages' })
    expect(await within(list).findByRole('group', { name: 'Images sent' })).toBeInTheDocument()
    act(() => emit({ type: 'orchestrator.queue', queue: NO_QUEUE }))
    expect(screen.queryByRole('list', { name: 'Queued messages' })).not.toBeInTheDocument()
  })

  test('Remove and Send now act on that message, with names that say which', async () => {
    history([], 'working', [], TWO)
    renderWithMantine(<Panel />)
    await screen.findByRole('list', { name: 'Queued messages' })
    await userEvent.click(screen.getByRole('button', { name: 'Remove queued message 2' }))
    expect(mockInvoke).toHaveBeenCalledWith('orchestrator.removeQueued', 'q2')
    await userEvent.click(screen.getByRole('button', { name: 'Send queued message 1 now' }))
    expect(mockInvoke).toHaveBeenCalledWith('orchestrator.sendQueuedNow', 'q1')
  })

  test('Edit opens the words, Save sends the new ones, Cancel and Escape leave it as it was', async () => {
    history([], 'working', [], TWO)
    renderWithMantine(<Panel />)
    await screen.findByRole('list', { name: 'Queued messages' })

    await userEvent.click(screen.getByRole('button', { name: 'Edit queued message 1' }))
    const box = screen.getByRole('textbox', { name: 'Edit queued message 1' })
    expect(box).toHaveValue('Second thing')
    await userEvent.clear(box)
    await userEvent.type(box, 'Changed')
    await userEvent.click(screen.getByRole('button', { name: 'Save queued message 1' }))
    expect(mockInvoke).toHaveBeenCalledWith('orchestrator.editQueued', 'q1', 'Changed')
    expect(screen.queryByRole('textbox', { name: 'Edit queued message 1' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Edit queued message 2' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Edit queued message 2' }), ' more{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Edit queued message 2' })).not.toBeInTheDocument()
    expect(mockInvoke).not.toHaveBeenCalledWith('orchestrator.editQueued', 'q2', expect.anything())

    await userEvent.click(screen.getByRole('button', { name: 'Edit queued message 2' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel editing queued message 2' }))
    expect(screen.getByText('Third thing')).toBeInTheDocument()
  })

  test('a refused edit is reported and the editor stays open', async () => {
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'orchestrator.get') {
        return { status: 'working', runs: [], events: [], proposals: [], edits: [], reorders: [], queue: TWO } satisfies OrchestratorThread
      }
      if (command === 'orchestrator.editQueued') throw new Error('That message was already sent')
      return undefined
    })
    renderWithMantine(<Panel />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit queued message 1' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Edit queued message 1' }), '!')
    await userEvent.click(screen.getByRole('button', { name: 'Save queued message 1' }))
    expect(await screen.findByText('Could not change the message')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Edit queued message 1' })).toHaveValue('Second thing!')
  })

  test('a held queue says why it was not sent', async () => {
    const note = "Not sent: the orchestrator's turn failed. Send one now to send them, or remove them."
    history([], 'failed', [], { ...TWO, held: note })
    renderWithMantine(<Panel />)
    expect(await screen.findByText(note)).toBeInTheDocument()
  })

  test('the queue sits in a polite live region, and has no axe violations', async () => {
    history([], 'working', [], TWO)
    const { container } = renderWithMantine(<Panel />)
    const list = await screen.findByRole('list', { name: 'Queued messages' })
    expect(list.closest('[aria-live="polite"]')).not.toBeNull()
    await expectNoAxeViolations(container)
  })
})

test('quick prompts send through the same path as the box, and are gone when the panel is collapsed', async () => {
  history()
  renderWithMantine(<Panel />)
  await screen.findByText(EMPTY_TEXT)
  await userEvent.click(screen.getByRole('button', { name: 'What needs me?' }))
  expect(mockInvoke).toHaveBeenCalledWith('orchestrator.send', 'What needs me right now?')
  expect(screen.getByRole('button', { name: 'Status everywhere' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Collapse orchestrator panel' }))
  expect(screen.queryByRole('button', { name: 'What needs me?' })).toBeNull()
})

test('on a ticket the quick prompts name it', async () => {
  history()
  const t = { id: 't9', number: 9, report: '# Findings' } as unknown as BoardTicket
  useMainbus.setState({ tickets: [t], currentTicketId: 't9' })
  renderWithMantine(<Panel />)
  await userEvent.click(await screen.findByRole('button', { name: 'Summarize this report' }))
  expect(mockInvoke).toHaveBeenCalledWith('orchestrator.send', 'Summarize the report of #9')
})

test('Add images explains pasting and dropping in its tooltip, not in a line of text', async () => {
  history()
  renderWithMantine(<Panel />)
  const button = await screen.findByRole('button', { name: 'Add images' })
  expect(button).toHaveAttribute('title', expect.stringContaining('paste or drop'))
  expect(screen.queryByText(/or paste or drop/)).toBeNull()
})

test('each turn has one label and one folded work row; a long answer shows in full', async () => {
  const long = Array.from({ length: 20 }, (_, i) => `Line ${i}`).join('\n\n')
  history([
    ev({ kind: 'user_message', text: 'Look around' }),
    ev({ kind: 'tool_call', id: 'a', name: 'Read', input: { file_path: 'a.ts' } }),
    ev({ kind: 'tool_result', id: 'a', ok: true, summary: 'ok' }),
    ev({ kind: 'tool_call', id: 'b', name: 'Grep', input: { pattern: 'foo' } }),
    ev({ kind: 'tool_result', id: 'b', ok: true, summary: 'ok' }),
    ev({ kind: 'message', text: long }),
    ev({ kind: 'turn_end', ok: true })
  ])
  renderWithMantine(<Panel />)
  const work = await screen.findByRole('button', { name: /Worked .* · read 1 file, searched the code/ })
  expect(document.querySelectorAll('[data-role-tag]')).toHaveLength(1)
  expect(document.querySelectorAll('[data-event="work_row"]')).toHaveLength(1)
  await userEvent.click(work)
  expect(await screen.findByText('Read a.ts')).toBeInTheDocument()
  expect(screen.queryByText('"file_path"', { exact: false })).toBeNull()
  await userEvent.click(screen.getAllByRole('button', { name: 'Details' })[0]!)
  expect(await screen.findByText(/file_path/)).toBeInTheDocument()

  expect(screen.getByText('Line 0')).toBeVisible()
  expect(screen.getByText('Line 19')).toBeVisible()
  expect(document.querySelector('[data-clamped]')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Show full answer' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Show less' })).toBeNull()
})

describe('Earlier', () => {
  let base = 0
  const turns = (n: number): StoredEvent[] => {
    const from = base
    base += n
    return Array.from({ length: n }, (_, i) => [ev({ kind: 'user_message', text: `Question ${from + i}` }), ev({ kind: 'message', text: `Answer ${from + i}` }), ev({ kind: 'turn_end', ok: true })]).flat()
  }
  beforeEach(() => {
    base = 0
  })

  test('with the session\'s compaction, older messages fold to its summary; Show all reveals them', async () => {
    history([...turns(2), ev({ kind: 'compacted', trigger: 'auto' }), ev({ kind: 'compacted', summary: 'We talked about login.' }), ...turns(1)])
    renderWithMantine(<Panel />)
    const row = await screen.findByRole('button', { name: 'Earlier: 4 messages · summarized' })
    expect(screen.queryByText('Question 0')).toBeNull()
    await userEvent.click(row)
    expect(screen.getByText('We talked about login.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show all 4 messages' }))
    expect(screen.getByText('Question 0')).toBeInTheDocument()
  })

  test('without one, only the turns before the last eight fold, and say nothing of a summary', async () => {
    history(turns(10))
    renderWithMantine(<Panel />)
    const row = await screen.findByRole('button', { name: 'Earlier: 4 messages' })
    expect(screen.queryByText('Question 1')).toBeNull()
    expect(screen.getByText('Question 2')).toBeInTheDocument()
    await userEvent.click(row)
    expect(screen.getByText('Question 1')).toBeInTheDocument()
  })

  test('a pending proposal in the fold keeps it open', async () => {
    history([ev({ kind: 'user_message', text: 'Old' }), ev({ kind: 'proposal', proposalId: 'p1' }), ev({ kind: 'turn_end', ok: true }), ...turns(8)], 'idle', [proposal()])
    renderWithMantine(<Panel />)
    expect(await screen.findByRole('group', { name: 'Proposal: Create 1 ticket in Backlog' })).toBeInTheDocument()
  })
})

test('a #number in an answer links to the ticket in its workspace, and a PR number stays text', async () => {
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'ticket.lookup') return (args[0] as { workspaceId: string; number: number }[]).map((r) => ({ ...r, id: `t${r.number}`, title: `Ticket ${r.number}` }))
    if (command === 'orchestrator.get') {
      return { status: 'idle', runs: [], events: [ev({ kind: 'user_message', text: 'x' }), ev({ kind: 'message', text: 'See #12, and PR #217.' }), ev({ kind: 'turn_end', ok: true })], proposals: [], edits: [], reorders: [], queue: NO_QUEUE }
    }
    return undefined
  })
  useMainbus.setState({ workspace })
  renderWithMantine(<Panel />)
  const link = await screen.findByRole('button', { name: '#12' })
  expect(link).toHaveAttribute('title', 'Ticket 12')
  expect(screen.queryByRole('button', { name: '#217' })).toBeNull()
  expect(screen.getByText(/PR #217/)).toBeInTheDocument()
  await userEvent.click(link)
  expect(mockInvoke).toHaveBeenCalledWith('ticket.lookup', [{ workspaceId: workspace.id, number: 12 }])
})

test('more #numbers than one lookup takes all become links, each looked up once', async () => {
  type Ref = { workspaceId: string; number: number }
  const numbers = Array.from({ length: 130 }, (_, i) => i + 1)
  const text = numbers.map((n) => `#${n}`).join(', ')
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'ticket.lookup') {
      const refs = args[0] as Ref[]
      // As the engine does: a call over the cap fails as a whole.
      if (refs.length > TICKET_LOOKUP_MAX) throw new Error('too_big')
      return refs.map((r) => ({ ...r, id: `t${r.number}`, title: `Ticket ${r.number}` }))
    }
    if (command === 'orchestrator.get') {
      return { status: 'idle', runs: [], events: [ev({ kind: 'user_message', text: 'x' }), ev({ kind: 'message', text }), ev({ kind: 'message', text: `Again: ${text}` }), ev({ kind: 'turn_end', ok: true })], proposals: [], edits: [], reorders: [], queue: NO_QUEUE }
    }
    return undefined
  })
  useMainbus.setState({ workspace })
  const { container } = renderWithMantine(<Panel />)
  await waitFor(() => expect(container.ownerDocument.querySelectorAll('[data-ticket-ref]')).toHaveLength(2 * numbers.length))
  const calls = mockInvoke.mock.calls.filter(([command]) => command === 'ticket.lookup').map((c) => c[1] as Ref[])
  expect(calls.every((refs) => refs.length <= TICKET_LOOKUP_MAX)).toBe(true)
  expect(calls.flat().map((r) => r.number).sort((a, b) => a - b)).toEqual(numbers)
})

test('a file path in code becomes a chip that opens it, or shows it in its folder', async () => {
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'files.resolve') return [{ input: args[0], path: 'C:\\repo\\notes.md', isImage: false, canOpen: true }]
    if (command === 'orchestrator.get') {
      return { status: 'idle', runs: [], events: [ev({ kind: 'user_message', text: 'x' }), ev({ kind: 'message', text: 'Wrote `docs/notes.md` and ran `pnpm test`.' }), ev({ kind: 'turn_end', ok: true })], proposals: [], edits: [], reorders: [], queue: NO_QUEUE }
    }
    return undefined
  })
  useMainbus.setState({ workspace })
  renderWithMantine(<Panel />)
  const chip = await screen.findByRole('button', { name: 'Open C:\\repo\\notes.md' })
  expect(chip).toHaveTextContent('notes.md')
  expect(screen.getByText('pnpm test').tagName).toBe('CODE')
  await userEvent.click(chip)
  expect(mockInvoke).toHaveBeenCalledWith('files.open', 'C:\\repo\\notes.md')
  await userEvent.click(screen.getByRole('button', { name: 'Show in folder notes.md' }))
  expect(mockInvoke).toHaveBeenCalledWith('files.reveal', 'C:\\repo\\notes.md')
})

test('a table wider than the panel is clipped and opens wide', async () => {
  const spy = vi.spyOn(tableMeasure, 'isWide').mockReturnValue(true)
  try {
    history([ev({ kind: 'user_message', text: 'x' }), ev({ kind: 'message', text: '| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |' }), ev({ kind: 'turn_end', ok: true })])
    renderWithMantine(<Panel />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open wide' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('table')).toBeInTheDocument()
  } finally {
    spy.mockRestore()
  }
})

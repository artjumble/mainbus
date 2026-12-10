import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { EngineEvent } from '../../../shared/api'
import type { Decision, RoleStatus, StripRole, TicketState } from '../../../shared/domain'
import type { StoredEvent, ThreadRun } from '../../../shared/events'
import { invoke, onEngineEvent } from '../api'
import { useMainbus } from '../store'
import { DISCOVERED, chooseFromMore, expectNoAxeViolations, makeDecision, makeEvent, makeLineup, makeTicket, openMore, optionLabels, renderWithMantine, workspace } from '../test-utils'
import { TicketView } from './TicketView'

vi.mock('../api', () => ({
  invoke: vi.fn(),
  onEngineEvent: vi.fn(),
  isSetupRequired: () => false
}))
const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

let emit: (e: EngineEvent) => void = () => {}
let thread: { events: StoredEvent[]; decisions: Decision[]; runs: ThreadRun[] } = { events: [], decisions: [], runs: [] }
/** The run of the live events these tests emit. */
const run: ThreadRun = { id: 'r1', ticketRunId: 'tr1', role: 'Implementer' }

/** The default lineup's strip, with `active` (by id) open in `status` and the roles before it handed off. */
function strip(active: string | null, status: RoleStatus = 'working'): StripRole[] {
  const ids = makeLineup().map((r) => r.id)
  const at = active === null ? -1 : ids.indexOf(active)
  return makeLineup().map((r, i) => ({
    id: r.id,
    name: r.name,
    status: i === at ? status : i < at ? 'handed_off' : 'not_started',
    active: i === at,
    replacements: 0
  }))
}

function show(state: Partial<TicketState>, lineup?: StripRole[]): ReturnType<typeof makeTicket> {
  const ticket = makeTicket({ title: 'Add dark mode', number: 12, ...(lineup ? { lineup } : {}) }, state)
  useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
  return ticket
}

beforeEach(() => {
  useMainbus.setState(initial, true)
  mockInvoke.mockReset()
  thread = { events: [], decisions: [], runs: [] }
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'thread.get') return thread
    if (command === 'board.get') return { tickets: useMainbus.getState().tickets }
    return undefined
  })
  vi.mocked(onEngineEvent).mockImplementation((listener) => {
    emit = listener
    return () => {}
  })
})

test('the header shows number, title, phase and source, and links back to the board', async () => {
  show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
  renderWithMantine(<TicketView />)
  // The meta line: status, then number, kind and run settings.
  expect(screen.getByText(/^#12 · Change/)).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Add dark mode' })).toBeInTheDocument()
  expect(screen.getByText('Implementing')).toBeInTheDocument()
  expect(screen.queryByText('Source: Local')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '← mainbus board' }))
  expect(useMainbus.getState().currentTicketId).toBeNull()
})

test('TicketView controls follow state: working shows Stop', async () => {
  const ticket = show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
  renderWithMantine(<TicketView />)
  await userEvent.click(await screen.findByRole('button', { name: 'Stop' }))
  expect(mockInvoke).toHaveBeenCalledWith('agent.stop', ticket.id)
  expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument()
})

test('TicketView controls follow state: canContinue shows Continue, and Stop so a paused run can be abandoned', async () => {
  const ticket = show({ phase: 'implementing', agentStatus: 'paused', column: 'in_progress', canContinue: true })
  renderWithMantine(<TicketView />)
  await userEvent.click(await screen.findByRole('button', { name: 'Continue' }))
  expect(mockInvoke).toHaveBeenCalledWith('agent.continue', ticket.id)
  await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(mockInvoke).toHaveBeenCalledWith('agent.stop', ticket.id)
  expect(screen.queryByRole('button', { name: /^Start/ })).not.toBeInTheDocument()
})

describe('Pause, Resume and Skip to next role', () => {
  /** The Paused chip in the header, not the lineup strip's "Paused" for the role. */
  const CHIP = { selector: '[data-badge-label]' }

  test('a working role can be paused or skipped; a paused one resumed, skipped or stopped, and Continue is not offered', async () => {
    const working = show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' }, strip('i'))
    const { unmount } = renderWithMantine(<TicketView />)
    expect(screen.queryByText('Paused', CHIP)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument()
    await openMore()
    expect(await screen.findByRole('menuitem', { name: /^Skip to / })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await chooseFromMore('Pause')
    expect(mockInvoke).toHaveBeenCalledWith('agent.pause', working.id)
    unmount()

    const paused = show(
      { phase: 'implementing', agentStatus: 'paused', column: 'in_progress', pausedByUser: true },
      strip('i', 'paused')
    )
    renderWithMantine(<TicketView />)
    // The header carries the Paused chip beside the phase.
    expect(screen.getByText('Paused', CHIP)).toBeInTheDocument()
    expect(screen.getByText('Implementing')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
    await openMore()
    expect(await screen.findByRole('menuitem', { name: /^Skip to / })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(mockInvoke).toHaveBeenCalledWith('agent.resume', paused.id)
  })

  test('a pause by the usage limit shows the reason and offers Resume, not Continue', async () => {
    const ticket = show(
      { phase: 'implementing', agentStatus: 'paused', column: 'in_progress', pausedByLimit: true, summary: 'Usage limit; resumes at 14:00' },
      strip('i', 'paused')
    )
    renderWithMantine(<TicketView />)
    expect(screen.getByText('Usage limit; resumes at 14:00')).toBeInTheDocument()
    expect(screen.getByText('Paused', CHIP)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(mockInvoke).toHaveBeenCalledWith('agent.resume', ticket.id)
  })

  test('a paused agent nobody paused on purpose offers Continue, not Resume', async () => {
    show({ phase: 'implementing', agentStatus: 'paused', column: 'in_progress', canContinue: true }, strip('i', 'paused'))
    renderWithMantine(<TicketView />)
    expect(await screen.findByRole('button', { name: 'Continue' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument()
    expect(screen.queryByText('Paused', CHIP)).not.toBeInTheDocument()
  })

  test('Skip asks first, naming the next role, and skips only once confirmed', async () => {
    const ticket = makeTicket(
      { title: 'Add dark mode', number: 12, lineup: strip('p'), skipTo: 'Implementer' },
      { phase: 'planning', agentStatus: 'working', column: 'in_progress' }
    )
    useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
    renderWithMantine(<TicketView />)

    await chooseFromMore(/^Skip to /)
    const dialog = await screen.findByRole('dialog', { name: 'Skip to next role' })
    expect(within(dialog).getByText('Skip the Planner? Its work so far is summarized for the Implementer.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(mockInvoke).not.toHaveBeenCalledWith('agent.skip', ticket.id)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await chooseFromMore(/^Skip to /)
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Skip' }))
    expect(mockInvoke).toHaveBeenCalledWith('agent.skip', ticket.id)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  test('on the last role, Skip says the ticket goes to Review', async () => {
    show({ phase: 'reviewing', agentStatus: 'working', column: 'in_progress' }, strip('r'))
    renderWithMantine(<TicketView />)
    await chooseFromMore(/^Skip to /)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Skip the Reviewer? Its work so far is summarized and the ticket goes to Review.')).toBeInTheDocument()
  })

  test('a refused skip is reported and the dialog stays open', async () => {
    show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' }, strip('i'))
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'thread.get') return thread
      if (command === 'agent.skip') throw new Error('No agent is working on this ticket')
      return undefined
    })
    renderWithMantine(<TicketView />)
    await chooseFromMore(/^Skip to /)
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Skip' }))
    expect(await screen.findByText('No agent is working on this ticket')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('none of them show without an open run', () => {
    show({ column: 'ready' })
    renderWithMantine(<TicketView />)
    for (const name of ['Pause', 'Resume', /^Skip to /]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })
})

test('with no run, Start and a first-message composer show; the first send starts then sends', async () => {
  const ticket = show({ column: 'ready' })
  renderWithMantine(<TicketView />)
  expect(await screen.findByRole('button', { name: 'Start' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Run settings…' })).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: /^Message the .* \(starts run 1\)$/ })).toBeInTheDocument()
  await userEvent.type(screen.getByLabelText(/^Message the .* \(starts run 1\)$/), 'Begin with the header')
  await userEvent.click(screen.getByRole('button', { name: /^Send/ }))
  const calls = mockInvoke.mock.calls.map((c) => c.slice(0, 3)).filter(([cmd]) => String(cmd).startsWith('agent.'))
  expect(calls).toEqual([
    ['agent.start', ticket.id],
    ['agent.send', ticket.id, 'Begin with the header']
  ])
})

test('Start alone starts the agent', async () => {
  const ticket = show({ column: 'ready' })
  renderWithMantine(<TicketView />)
  await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
  expect(mockInvoke).toHaveBeenCalledWith('agent.start', ticket.id)
})

test('while an agent exists the composer sends a message to it', async () => {
  const ticket = show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' }, strip('i'))
  renderWithMantine(<TicketView />)
  await userEvent.type(await screen.findByLabelText(/^Reply to the Implementer/), 'Use tabs')
  await userEvent.click(screen.getByRole('button', { name: /^Send/ }))
  expect(mockInvoke).toHaveBeenCalledWith('agent.send', ticket.id, 'Use tabs')
  expect(mockInvoke).not.toHaveBeenCalledWith('agent.start', ticket.id)
})

test('a failed command is reported', async () => {
  show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'thread.get') return thread
    throw new Error('The engine said no')
  })
  renderWithMantine(<TicketView />)
  await userEvent.click(await screen.findByRole('button', { name: 'Stop' }))
  expect(await screen.findByText('The engine said no')).toBeInTheDocument()
})

test('the thread loads, then follows live events: partials are replaced by the final message', async () => {
  const ticket = show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
  thread = { events: [makeEvent({ kind: 'user_message', text: 'Earlier words' })], decisions: [], runs: [run] }
  renderWithMantine(<TicketView />)
  expect(await screen.findByText('Earlier words')).toBeInTheDocument()

  const partial = (text: string): StoredEvent => makeEvent({ kind: 'message', text, partial: true }, { seq: 0 })
  act(() => emit({ type: 'thread.appended', workspaceId: ticket.workspaceId, ticketId: ticket.id, event: partial('Working on'), run }))
  expect(screen.getByText('Working on')).toBeInTheDocument()
  act(() => emit({ type: 'thread.appended', workspaceId: ticket.workspaceId, ticketId: ticket.id, event: partial('Working on it'), run }))
  act(() => emit({ type: 'thread.appended', workspaceId: ticket.workspaceId, ticketId: ticket.id, event: makeEvent({ kind: 'message', text: 'Working on it now.' }), run }))
  expect(screen.getByText('Working on it now.')).toBeInTheDocument()
  expect(screen.queryByText('Working on it')).not.toBeInTheDocument()

  // Another ticket's events are ignored.
  act(() => emit({ type: 'thread.appended', workspaceId: ticket.workspaceId, ticketId: 'other', event: makeEvent({ kind: 'message', text: 'Not mine' }), run }))
  expect(screen.queryByText('Not mine')).not.toBeInTheDocument()
})

test('a decision card appears from the thread and updates when decision.changed arrives', async () => {
  const ticket = show({ phase: 'waiting_on_you', agentStatus: 'waiting_on_you', column: 'needs_you' })
  const decision = makeDecision({ ticketId: ticket.id })
  thread = { events: [makeEvent({ kind: 'decision', decisionId: decision.id })], decisions: [decision], runs: [run] }
  renderWithMantine(<TicketView />)
  expect(await screen.findByText('Which database?')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Answer' })).toBeInTheDocument()

  act(() =>
    emit({
      type: 'decision.changed',
      workspaceId: ticket.workspaceId,
      decision: { ...decision, status: 'answered', answer: { kind: 'option', index: 0 }, answeredAt: '2026-10-30T10:05:00.000Z' }
    })
  )
  expect(screen.getByText('✓ Answered: SQLite')).toBeInTheDocument()
})

test('a decision announced live shows its card', async () => {
  const ticket = show({ phase: 'waiting_on_you', agentStatus: 'waiting_on_you', column: 'needs_you' })
  renderWithMantine(<TicketView />)
  await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('thread.get', ticket.id))
  const decision = makeDecision({ ticketId: ticket.id, id: 'live', question: 'Live question?' })
  act(() => emit({ type: 'thread.appended', workspaceId: ticket.workspaceId, ticketId: ticket.id, event: makeEvent({ kind: 'decision', decisionId: 'live' }), run }))
  act(() => emit({ type: 'decision.changed', workspaceId: ticket.workspaceId, decision }))
  expect(await screen.findByText('Live question?')).toBeInTheDocument()
})

test('events that arrive while the thread loads are not lost', async () => {
  const ticket = show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
  let release: (t: typeof thread) => void = () => {}
  mockInvoke.mockImplementation(
    (command: string) => (command === 'thread.get' ? new Promise((r) => (release = r)) : Promise.resolve(undefined))
  )
  renderWithMantine(<TicketView />)
  const early = makeEvent({ kind: 'message', text: 'Arrived early' })
  act(() => emit({ type: 'thread.appended', workspaceId: ticket.workspaceId, ticketId: ticket.id, event: early, run }))
  await act(async () => release({ events: [early, makeEvent({ kind: 'message', text: 'From storage' })], decisions: [], runs: [run] }))
  expect(screen.getAllByText('Arrived early')).toHaveLength(1)
  expect(screen.getByText('From storage')).toBeInTheDocument()
})

test('opened from the approvals log it starts on Conversation, and links back to the log', async () => {
  show({ phase: 'ready_for_review', agentStatus: 'handed_off', column: 'review' })
  useMainbus.setState({ approvalsOpen: true, openedTab: 'conversation' })
  renderWithMantine(<TicketView />)
  expect(screen.getByRole('tab', { name: /^Conversation/ })).toHaveAttribute('aria-selected', 'true')
  await userEvent.click(screen.getByRole('button', { name: '← Approved by Unattended' }))
  expect(useMainbus.getState()).toMatchObject({ currentTicketId: null, approvalsOpen: true })
})

test('a missing ticket offers the way back', async () => {
  useMainbus.setState({ workspace, tickets: [], currentTicketId: 'gone' })
  renderWithMantine(<TicketView />)
  expect(screen.getByText('This ticket is no longer on the board.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '← mainbus board' }))
  expect(useMainbus.getState().currentTicketId).toBeNull()
})

const agentCalls = (): unknown[][] =>
  mockInvoke.mock.calls.map((c) => c.slice(0, 3)).filter(([cmd]) => String(cmd).startsWith('agent.'))

test.each(['failed', 'handed_off'] as const)('after a %s run, Start again and a new-run composer show', async (agentStatus) => {
  const ticket = show({ column: agentStatus === 'failed' ? 'needs_you' : 'review', phase: 'implementing', agentStatus })
  renderWithMantine(<TicketView />)
  expect(await screen.findByRole('button', { name: 'Start again' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument()
  await userEvent.type(screen.getByLabelText(/^Reply to the .* \(starts run \d+\)$/), 'Try again')
  await userEvent.click(screen.getByRole('button', { name: /^Send/ }))
  expect(agentCalls()).toEqual([
    ['agent.start', ticket.id],
    ['agent.send', ticket.id, 'Try again']
  ])
})

test('Start again starts a new run', async () => {
  const ticket = show({ column: 'review', phase: 'ready_for_review', agentStatus: 'handed_off' })
  renderWithMantine(<TicketView />)
  await userEvent.click(await screen.findByRole('button', { name: 'Start again' }))
  expect(mockInvoke).toHaveBeenCalledWith('agent.start', ticket.id)
})

test('while the board is moving the ticket, it stays as it was and cannot be started', async () => {
  const ticket = show({ column: 'review', phase: 'ready_for_review', agentStatus: 'handed_off' })
  useMainbus.setState({ pendingMoves: { [ticket.id]: 'done' } })
  renderWithMantine(<TicketView />)
  expect(await screen.findByRole('button', { name: 'Start again' })).toBeDisabled()
  expect(screen.getByText('Ready for review')).toBeInTheDocument()
  await userEvent.type(screen.getByLabelText(/^Reply to the .* \(starts run \d+\)$/), 'Try again')
  await userEvent.click(screen.getByRole('button', { name: /^Send/ }))
  expect(agentCalls()).toEqual([])
  expect(screen.getByLabelText(/^Reply to the .* \(starts run \d+\)$/)).toHaveValue('Try again')
})

test('a done ticket shows neither Start nor a composer', async () => {
  show({ column: 'done', phase: 'done' })
  renderWithMantine(<TicketView />)
  expect(await screen.findByText('This ticket is done.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Start/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: /message/i })).not.toBeInTheDocument()
})

test('a retry after a failed send does not start the agent twice', async () => {
  const ticket = show({ column: 'ready' })
  let sends = 0
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'thread.get') return thread
    if (command === 'agent.send' && ++sends === 1) throw new Error('not delivered')
    return undefined
  })
  renderWithMantine(<TicketView />)
  await userEvent.type(await screen.findByLabelText(/^Message the .* \(starts run 1\)$/), 'Go')
  await userEvent.click(screen.getByRole('button', { name: /^Send/ }))
  expect(await screen.findByText('not delivered')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /^Send/ }))
  await waitFor(() => expect(sends).toBe(2))
  expect(agentCalls().filter(([cmd]) => cmd === 'agent.start')).toEqual([['agent.start', ticket.id]])
})

test('Start and the first-message send share one busy flag, so the agent starts once', async () => {
  const ticket = show({ column: 'ready' })
  let finishStart: () => void = () => {}
  mockInvoke.mockImplementation((command: string) => {
    if (command === 'thread.get') return Promise.resolve(thread)
    if (command === 'agent.start') return new Promise<void>((r) => (finishStart = r))
    return Promise.resolve(undefined)
  })
  renderWithMantine(<TicketView />)
  const box = await screen.findByLabelText(/^Message the .* \(starts run 1\)$/)
  await userEvent.click(screen.getByRole('button', { name: 'Start' }))
  expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled()
  await userEvent.type(box, 'Hello')
  await userEvent.click(screen.getByRole('button', { name: /^Send/ }))
  finishStart()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled())
  expect(agentCalls().filter(([cmd]) => cmd === 'agent.start')).toEqual([['agent.start', ticket.id]])
  expect(agentCalls().filter(([cmd]) => cmd === 'agent.send')).toEqual([])
})

test('the header links to the pull request once there is one', () => {
  const ticket = makeTicket({ title: 'Add dark mode', pr: { url: 'https://github.com/o/r/pull/3', number: 3 } }, { column: 'review' })
  useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
  renderWithMantine(<TicketView />)
  expect(screen.getByRole('link', { name: 'PR #3' })).toHaveAttribute('href', 'https://github.com/o/r/pull/3')
})

test("a PR failure shows the reason in Review, and Retry runs it again", async () => {
  const ticket = makeTicket({ prError: 'the repository has no origin remote' }, {
    column: 'review',
    phase: 'ready_for_review',
    agentStatus: 'handed_off'
  })
  useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
  renderWithMantine(<TicketView />)
  expect(screen.getByText("Couldn't open a PR: the repository has no origin remote")).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(mockInvoke).toHaveBeenCalledWith('ticket.openPr', ticket.id)
})

test('a report that could not be saved to the repo says why in Review, keeps the report, and "Save report to repo" retries it', async () => {
  const ticket = makeTicket(
    { kind: 'investigate', report: '# Findings', reportFile: 'docs/investigations/x.md', reportFileError: 'git commit failed: no identity.' },
    { column: 'review', phase: 'ready_for_review', agentStatus: 'handed_off' }
  )
  useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
  renderWithMantine(<TicketView />)
  expect(
    screen.getByText("Couldn't save the report to the repo: git commit failed: no identity. The report is kept on the ticket.")
  ).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Save report to repo' }))
  expect(mockInvoke).toHaveBeenCalledWith('ticket.saveReport', ticket.id)
})

test('a refused "Save report to repo" says why, and the notice is gone outside Review', async () => {
  const ticket = makeTicket({ kind: 'investigate', report: '# R', reportFileError: 'disk full' }, { column: 'review', agentStatus: 'handed_off' })
  useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'thread.get') return thread
    if (command === 'ticket.saveReport') throw new Error('Turn on "Save investigation reports in the repo" in the workspace settings first')
    return undefined
  })
  const { unmount } = renderWithMantine(<TicketView />)
  await userEvent.click(screen.getByRole('button', { name: 'Save report to repo' }))
  expect(await screen.findByText(/Turn on "Save investigation reports in the repo"/)).toBeInTheDocument()
  unmount()

  useMainbus.setState({ tickets: [{ ...ticket, state: { ...ticket.state, column: 'done', phase: 'done' } }] })
  renderWithMantine(<TicketView />)
  expect(screen.queryByRole('button', { name: 'Save report to repo' })).not.toBeInTheDocument()
})

test('a refused Retry says why', async () => {
  const ticket = makeTicket({ prError: 'gh is not signed in' }, { column: 'review', agentStatus: 'handed_off' })
  useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'thread.get') return thread
    if (command === 'ticket.openPr') throw new Error('Only a ticket in Review can be pushed')
    return undefined
  })
  renderWithMantine(<TicketView />)
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Only a ticket in Review can be pushed')).toBeInTheDocument()
})

test('the lineup strip shows the run’s roles in order with their status, the active one current', () => {
  show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' }, strip('i'))
  renderWithMantine(<TicketView />)
  const items = within(screen.getByRole('list', { name: 'Lineup' })).getAllByRole('listitem')
  expect(items.map((li) => li.textContent)).toEqual(['Planner✓ Handed off', 'Implementer• Working', 'Reviewer○ Not started'])
  expect(items.map((li) => li.getAttribute('aria-current'))).toEqual([null, 'step', null])
})

test('the composer and the controls name the active role', async () => {
  show({ phase: 'reviewing', agentStatus: 'waiting_on_you', column: 'needs_you' }, strip('r', 'waiting_on_you'))
  renderWithMantine(<TicketView />)
  expect(await screen.findByLabelText(/^Reply to the Reviewer/)).toBeInTheDocument()
  const lineup = screen.getByRole('list', { name: 'Lineup' })
  expect(within(lineup).getByText('Waiting on you')).toBeInTheDocument()
})

test('with no active role the controls row names none', async () => {
  show({ column: 'ready' }, strip(null))
  renderWithMantine(<TicketView />)
  await screen.findByRole('button', { name: 'Start' })
  const lineup = screen.getByRole('list', { name: 'Lineup' })
  expect(within(lineup).getAllByText('Not started')).toHaveLength(3)
  expect(within(lineup).queryByRole('listitem', { current: 'step' })).not.toBeInTheDocument()
  // Only the strip and the summary's lineup name the roles; nothing names an active one.
  expect(screen.getAllByText('Implementer')).toHaveLength(2)
  expect(screen.getByRole('textbox', { name: /^Message the .* \(starts run 1\)$/ })).toBeInTheDocument()
})

describe('Run settings', () => {
  beforeEach(() => {
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'thread.get') return thread
      if (command === 'lineup.get') return makeLineup()
      if (command === 'preset.list') return []
      return undefined
    })
  })

  const setCalls = (): unknown[][] => mockInvoke.mock.calls.filter(([cmd]) => cmd === 'ticket.setRunSettings').map((c) => c.slice(0, 3))
  const openDialog = async (viaMore = false): Promise<HTMLElement> => {
    if (viaMore) await chooseFromMore('Run settings…')
    else await userEvent.click(await screen.findByRole('button', { name: 'Run settings…' }))
    return screen.findByRole('dialog', { name: 'Run settings' })
  }

  const SAVED = {
    excludedRoleIds: ['p'],
    roles: { i: { model: 'opus', effort: 'high' as const } },
    extraInstructions: 'Use the limiter.',
    roleNames: { p: 'Planner', i: 'Implementer' }
  }

  test('fills from the lineup defaults, and has Save, Reset to defaults and Cancel but no Start or save checkbox', async () => {
    show({ column: 'ready' })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    const roles = await within(dialog).findByRole('group', { name: 'Lineup for this ticket' })
    expect(within(roles).getAllByRole('checkbox')).toHaveLength(3)
    for (const name of ['1. Planner', '2. Implementer', '3. Reviewer']) expect(within(dialog).getByRole('checkbox', { name })).toBeChecked()
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled()
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeEnabled()
    // Nothing is saved, so there is nothing to reset.
    expect(within(dialog).getByRole('button', { name: 'Reset to defaults' })).toBeDisabled()
    expect(within(dialog).queryByRole('button', { name: /^Start/ })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('checkbox', { name: /Save as/ })).not.toBeInTheDocument()
  })

  test('fills from the saved settings', async () => {
    const ticket = makeTicket({ number: 12, runSettings: SAVED }, { column: 'ready' })
    useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    expect(await within(dialog).findByRole('checkbox', { name: '1. Planner' })).not.toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: '2. Implementer' })).toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: /Models and effort per role/ }))
    expect(await within(dialog).findByRole('combobox', { name: 'Model for Implementer' })).toHaveValue('opus')
    expect(within(dialog).getByRole('combobox', { name: 'Effort for Implementer' })).toHaveValue('high')
    expect(within(dialog).getByRole('textbox', { name: 'Extra instructions for this agent' })).toHaveValue('Use the limiter.')
    expect(within(dialog).getByRole('button', { name: 'Reset to defaults' })).toBeEnabled()
  })

  test("Save keeps only what differs from the defaults, starts nothing and closes", async () => {
    const [planner, implementer, reviewer] = makeLineup()
    const lineup = [planner!, { ...implementer!, model: 'claude-custom', effort: 'max' as const }, reviewer!]
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'thread.get') return thread
      if (command === 'lineup.get') return lineup
      if (command === 'preset.list') return []
      return undefined
    })
    const ticket = show({ column: 'backlog' })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    await userEvent.click(await within(dialog).findByRole('button', { name: /Models and effort per role/ }))
    const model = async (name: string) => within(dialog).findByRole('combobox', { name: `Model for ${name}` })
    const effort = (name: string) => within(dialog).getByRole('combobox', { name: `Effort for ${name}` })
    expect(await model('Planner')).toHaveValue('opus')
    expect(effort('Planner')).toHaveValue('high')
    // A role's own model shows even when it isn't one of the offered ones.
    expect(await model('Implementer')).toHaveValue('claude-custom')
    expect(effort('Implementer')).toHaveValue('max')
    expect(optionLabels(await model('Reviewer'))).toEqual(['Opus', 'Sonnet', 'Haiku'])

    await userEvent.selectOptions(await model('Planner'), 'Haiku')
    await userEvent.selectOptions(effort('Reviewer'), 'Low')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: '2. Implementer' }))
    expect(await model('Implementer')).toBeDisabled()
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Extra instructions for this agent' }), 'Keep it small.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(setCalls()).toEqual([
      [
        'ticket.setRunSettings',
        ticket.id,
        { excludedRoleIds: ['i'], roles: { p: { model: 'haiku' }, r: { effort: 'low' } }, extraInstructions: 'Keep it small.' }
      ]
    ])
    expect(agentCalls()).toEqual([])
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  test("offers Fable with its version when the user's claude has it, and saves the Implementer on it", async () => {
    useMainbus.getState().setModelOptions(DISCOVERED)
    try {
      const ticket = show({ column: 'backlog' })
      renderWithMantine(<TicketView />)
      const dialog = await openDialog()
      await userEvent.click(await within(dialog).findByRole('button', { name: /Models and effort per role/ }))
      const model = await within(dialog).findByRole('combobox', { name: 'Model for Implementer' })
      expect(optionLabels(model)).toEqual(['Fable 5.2', 'Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5'])
      await userEvent.selectOptions(model, 'Fable 5.2')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      expect(setCalls()).toEqual([
        ['ticket.setRunSettings', ticket.id, { excludedRoleIds: [], roles: { i: { model: 'claude-fable-5-2' } }, extraInstructions: '' }]
      ])
    } finally {
      useMainbus.getState().setModelOptions([])
    }
  })

  test('Reset to defaults clears the saved settings and closes', async () => {
    const ticket = makeTicket({ number: 12, runSettings: SAVED }, { column: 'ready' })
    useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    await within(dialog).findByRole('checkbox', { name: '1. Planner' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reset to defaults' }))
    expect(setCalls()).toEqual([['ticket.setRunSettings', ticket.id, null]])
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  test('the last ticked role stays ticked; Cancel and Esc change nothing', async () => {
    show({ column: 'review', phase: 'ready_for_review', agentStatus: 'handed_off' })
    renderWithMantine(<TicketView />)
    // It sits next to Start again.
    expect(await screen.findByRole('button', { name: 'Start again' })).toBeInTheDocument()
    const dialog = await openDialog()
    for (const name of ['1. Planner', '2. Implementer', '3. Reviewer']) {
      await userEvent.click(await within(dialog).findByRole('checkbox', { name }))
    }
    expect(within(dialog).getByRole('checkbox', { name: '3. Reviewer' })).toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: '3. Reviewer' })).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await openDialog()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(setCalls()).toEqual([])
    expect(agentCalls()).toEqual([])
  })

  test('a refused save is shown and keeps the dialog open', async () => {
    show({ column: 'ready' })
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'thread.get') return thread
      if (command === 'lineup.get') return makeLineup()
      if (command === 'preset.list') return []
      if (command === 'ticket.setRunSettings') throw new Error("Run settings can't be changed while a run is open")
      return undefined
    })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    await within(dialog).findByRole('checkbox', { name: '1. Planner' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText("Run settings can't be changed while a run is open")).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Run settings' })).toBeInTheDocument()
  })

  test.each([
    ['a run is working', { phase: 'implementing', agentStatus: 'working', column: 'in_progress' } as Partial<TicketState>],
    ['a Ready ticket is queued', { column: 'ready', phase: 'not_started', agentStatus: 'queued' } as Partial<TicketState>]
  ])('is read-only while %s: the saved settings, disabled, with only Close', async (_name, state) => {
    const ticket = makeTicket({ number: 12, runSettings: SAVED, lineup: strip('i') }, state)
    useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog(true)
    expect(await within(dialog).findByRole('checkbox', { name: '1. Planner' })).not.toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: '1. Planner' })).toBeDisabled()
    expect(within(dialog).getByRole('checkbox', { name: '2. Implementer' })).toBeDisabled()
    expect(within(dialog).getByRole('textbox', { name: 'Extra instructions for this agent' })).toBeDisabled()
    expect(within(dialog).getByText("Can't be changed while a run is open.")).toBeInTheDocument()
    for (const name of ['Save', 'Cancel', 'Reset to defaults']) expect(within(dialog).queryByRole('button', { name })).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(setCalls()).toEqual([])
  })

  test('the lineup changes that dropped saved settings show in the dialog', async () => {
    const ticket = makeTicket(
      { number: 12, runSettings: SAVED, runSettingsNotices: ['Tester is no longer in the lineup, so its saved setting was dropped.'] },
      { column: 'backlog' }
    )
    useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    expect(within(dialog).getByText('The lineup changed since these were saved')).toBeInTheDocument()
    expect(within(dialog).getByText('Tester is no longer in the lineup, so its saved setting was dropped.')).toBeInTheDocument()
  })

  test("the ticket's left column has no Run settings section", async () => {
    show({ column: 'ready' })
    renderWithMantine(<TicketView />)
    await screen.findByRole('button', { name: 'Run settings…' })
    expect(screen.queryByRole('region', { name: 'Run settings' })).not.toBeInTheDocument()
  })
})

test('a PR failure is not shown once the ticket has left Review', () => {
  const ticket = makeTicket({ prError: 'old failure' }, { column: 'in_progress', agentStatus: 'working' })
  useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
  renderWithMantine(<TicketView />)
  expect(screen.queryByText(/Couldn't open a PR/)).not.toBeInTheDocument()
})

describe('Replace…', () => {
  test('is offered for the active role at any time, and opens the replace card in the orchestrator panel', async () => {
    const ticket = show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' }, strip('i'))
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'thread.get') return thread
      if (command === 'ticket.proposeReplace') return { id: 'p9', kind: 'replace', status: 'pending' }
      return undefined
    })
    renderWithMantine(<TicketView />)
    // No stuck chip, no episode: the button is there anyway.
    expect(screen.queryByText(/stuck/i)).not.toBeInTheDocument()
    await chooseFromMore('Replace…')
    expect(mockInvoke).toHaveBeenCalledWith('ticket.proposeReplace', ticket.id)
    await waitFor(() => expect(useMainbus.getState().revealedProposal).toMatchObject({ id: 'p9' }))
  })

  test('is offered to a paused role as well, and not without an open run', async () => {
    show({ phase: 'implementing', agentStatus: 'paused', column: 'in_progress', pausedByUser: true }, strip('i', 'paused'))
    const { unmount } = renderWithMantine(<TicketView />)
    await openMore()
    expect(await screen.findByRole('menuitem', { name: 'Replace…' })).toBeInTheDocument()
    unmount()

    show({ phase: 'not_started', agentStatus: null, column: 'ready' })
    renderWithMantine(<TicketView />)
    await openMore()
    expect(screen.queryByRole('menuitem', { name: 'Replace…' })).not.toBeInTheDocument()
  })

  test('a refusal is shown and nothing is revealed', async () => {
    show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' }, strip('i'))
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'thread.get') return thread
      if (command === 'ticket.proposeReplace') throw new Error('#12 has no active role to replace')
      return undefined
    })
    renderWithMantine(<TicketView />)
    await chooseFromMore('Replace…')
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('ticket.proposeReplace', expect.any(String)))
    expect(useMainbus.getState().revealedProposal).toBeNull()
  })
})

describe('View previous run', () => {
  const OLD: ThreadRun = { id: 'old', ticketRunId: 'tr1', role: 'Implementer' }
  const NEW: ThreadRun = { id: 'new', ticketRunId: 'tr1', role: 'Implementer' }

  async function openReplaced(): Promise<void> {
    show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
    thread = {
      events: [
        makeEvent({ kind: 'message', text: 'The old agent looped.' }, { runId: 'old' }),
        makeEvent({ kind: 'replaced', role: 'Implementer', summary: 'It tried X.', source: 'summary' }, { runId: 'old' }),
        makeEvent({ kind: 'message', text: 'The new agent starts afresh.' }, { runId: 'new' })
      ],
      decisions: [],
      runs: [OLD, NEW]
    }
    renderWithMantine(<TicketView />)
    expect(await screen.findByText('The new agent starts afresh.')).toBeInTheDocument()
    // The thread's link comes after the Activity's in the page.
    await userEvent.click(screen.getAllByRole('button', { name: 'View previous run' }).at(-1)!)
  }

  test('opens the old run read-only: its events only, with no composer and no controls, and a way back', async () => {
    await openReplaced()
    const view = screen.getByRole('region', { name: 'Previous run of the Implementer' })
    expect(within(view).getByText('Previous run of the Implementer · read-only')).toBeInTheDocument()
    expect(within(view).getByText('The old agent looped.')).toBeInTheDocument()
    expect(screen.queryByText('The new agent starts afresh.')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /^Reply to the/ })).not.toBeInTheDocument()
    for (const name of ['Stop', 'Pause', 'Replace…', 'Send']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(within(view).queryByRole('button', { name: 'View previous run' })).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Lineup' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '← Back to the live thread' }))
    expect(screen.getByText('The new agent starts afresh.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Previous run of the Implementer' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /^Reply to the/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  })

  test('the Activity link to the previous run opens it too', async () => {
    await openReplaced()
    await userEvent.click(screen.getByRole('button', { name: '← Back to the live thread' }))
    // The Activity is on the Usage and time tab; its link goes back to the Conversation tab with the run open.
    await userEvent.click(screen.getByRole('tab', { name: /^Usage and time/ }))
    const activity = screen.getByRole('region', { name: 'Activity' })
    await userEvent.click(within(activity).getByRole('button', { name: 'View previous run' }))
    expect(screen.getByRole('region', { name: 'Previous run of the Implementer' })).toBeInTheDocument()
  })
})

describe('accessibility', () => {
  test('a ticket with no run, with the Run settings dialog open, has no axe violations', async () => {
    show({ column: 'ready' })
    mockInvoke.mockImplementation(async (command: string) => (command === 'lineup.get' ? makeLineup() : command === 'thread.get' ? thread : command === 'preset.list' ? [] : undefined))
    renderWithMantine(<TicketView />)
    await userEvent.click(await screen.findByRole('button', { name: 'Run settings…' }))
    await screen.findByRole('dialog', { name: 'Run settings' })
    await expectNoAxeViolations()
  })

  test('a running ticket with a thread and the Skip modal open has no axe violations', async () => {
    const ticket = makeTicket(
      { title: 'Add dark mode', number: 12, lineup: strip('p'), skipTo: 'Implementer' },
      { phase: 'planning', agentStatus: 'working', column: 'in_progress' }
    )
    useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
    thread = {
      events: [makeEvent({ kind: 'user_message', text: 'Begin' }), makeEvent({ kind: 'message', text: 'On it.' })],
      decisions: [],
      runs: [run]
    }
    renderWithMantine(<TicketView />)
    await screen.findByText('On it.')
    await expectNoAxeViolations()
    await chooseFromMore(/^Skip to /)
    await screen.findByRole('dialog', { name: 'Skip to next role' })
    await expectNoAxeViolations()
  })

  test('a waiting ticket with a pending question and a permission has no axe violations', async () => {
    const ticket = show({ column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' })
    const q = makeDecision({ id: 'dq', ticketId: ticket.id })
    const p = makeDecision({ id: 'dp', ticketId: ticket.id, kind: 'permission', question: 'Run npm test?', options: [] })
    thread = {
      events: [makeEvent({ kind: 'decision', decisionId: 'dq' }), makeEvent({ kind: 'decision', decisionId: 'dp' })],
      decisions: [q, p],
      runs: [run]
    }
    renderWithMantine(<TicketView />)
    await screen.findByText('Run npm test?')
    await expectNoAxeViolations()
  })
})

describe('wireframe pass', () => {
  test('the header has Stop as its one button, and Pause, Skip (naming where it goes) and Replace… under More', async () => {
    const ticket = show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' }, strip('i'))
    renderWithMantine(<TicketView />)
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeInTheDocument()
    expect(screen.queryByText(/Controls apply to/)).not.toBeInTheDocument()
    await openMore()
    const items = (await screen.findAllByRole('menuitem')).map((i) => i.getAttribute('aria-label') ?? i.textContent)
    const order = ['Pause', `Skip to ${ticket.skipTo ?? 'next role'}`, 'Replace…', 'Run settings…', 'Move to…'].map((n) => items.indexOf(n))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(items).not.toContain('Delete…')
  })

  test('a working role has a live line from its latest tool call, and the composer is labelled', async () => {
    const ticket = show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' }, strip('i'))
    thread = {
      events: [makeEvent({ kind: 'tool_call', id: 'c1', name: 'Edit', input: { file_path: 'src/export.ts' } }, { runId: 'r1' })],
      decisions: [],
      runs: [run]
    }
    renderWithMantine(<TicketView />)
    const live = await screen.findByText('Implementer is editing src/export.ts')
    expect(live.closest('[role="status"]')).not.toBeNull()
    expect(screen.getByLabelText(/^Reply to the Implementer/)).toHaveAttribute('placeholder', 'Steer it, answer a question, add context')
    expect(ticket.id).toBeTruthy()
  })

  test('a ticket nobody has worked says so, with Start and Run settings…, and its composer says Send and start', async () => {
    show({ column: 'ready', phase: 'not_started', agentStatus: null })
    renderWithMantine(<TicketView />)
    expect(await screen.findByText('Nobody is working on this yet')).toBeInTheDocument()
    expect(screen.getByText(/^Starting runs the mainbus lineup: Planner → Implementer → Reviewer\./)).toBeInTheDocument()
    expect(screen.getByText('Past runs on this ticket appear in the activity timeline.')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Start' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Run settings…' })).toHaveLength(1)
    expect(screen.getByLabelText(/^Message the .* \(starts run 1\)$/)).toHaveAttribute('placeholder', 'Optional instructions for the lineup')
    expect(screen.getByRole('button', { name: 'Send and start' })).toBeInTheDocument()
  })
})

describe('Run setup again', () => {
  const withCommand = { ...workspace, setupCommand: 'npm ci' }

  function showWithFolder(state: Partial<TicketState>, overrides: Record<string, unknown> = {}): ReturnType<typeof makeTicket> {
    const ticket = makeTicket({ title: 'Add dark mode', number: 12, worktreePath: 'C:/wt/12', ...overrides }, state)
    useMainbus.setState({ workspace: withCommand, tickets: [ticket], currentTicketId: ticket.id })
    return ticket
  }

  test('is offered on a ticket with a folder while no role works, and runs the setup for the ticket', async () => {
    const ticket = showWithFolder({ phase: 'not_started', agentStatus: null, column: 'ready' })
    renderWithMantine(<TicketView />)
    await chooseFromMore(/^Re-run setup \(npm ci\)/)
    expect(mockInvoke).toHaveBeenCalledWith('ticket.runSetup', ticket.id)
  })

  test('is not offered while a role works, without a command, without a folder, or in Done', async () => {
    showWithFolder({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
    const { unmount } = renderWithMantine(<TicketView />)
    await screen.findByRole('button', { name: 'Stop' })
    await openMore()
    expect(screen.queryByRole('menuitem', { name: /^Re-run setup/ })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    unmount()

    showWithFolder({ phase: 'not_started', agentStatus: null, column: 'ready' }, { worktreePath: null })
    const second = renderWithMantine(<TicketView />)
    await screen.findByRole('button', { name: 'Start' })
    await openMore()
    expect(screen.queryByRole('menuitem', { name: /^Re-run setup/ })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    second.unmount()

    const ticket = makeTicket({ worktreePath: 'C:/wt/12' }, { phase: 'not_started', agentStatus: null, column: 'ready' })
    useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
    const third = renderWithMantine(<TicketView />)
    await screen.findByRole('button', { name: 'Start' })
    await openMore()
    expect(screen.queryByRole('menuitem', { name: /^Re-run setup/ })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    third.unmount()

    showWithFolder({ phase: 'done', agentStatus: null, column: 'done' })
    renderWithMantine(<TicketView />)
    await screen.findByText('This ticket is done.')
    await openMore()
    expect(screen.queryByRole('menuitem', { name: /^Re-run setup/ })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
  })

  test('while setup runs the header says Setting up…, Run setup again is gone, and Stop is there to end it', async () => {
    const ticket = showWithFolder({ phase: 'not_started', agentStatus: null, column: 'ready', settingUp: true })
    renderWithMantine(<TicketView />)
    expect(await screen.findByText('Setting up…')).toBeInTheDocument()
    await openMore()
    expect(screen.queryByRole('menuitem', { name: /^Re-run setup/ })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(mockInvoke).toHaveBeenCalledWith('agent.stop', ticket.id)
  })
})

test('a done ticket says it is read-only, and its Run settings dialog cannot save; other columns say nothing of it', async () => {
  show({ column: 'ready' })
  const { unmount } = renderWithMantine(<TicketView />)
  await screen.findByRole('button', { name: 'Run settings…' })
  expect(screen.queryByText(/Done tickets are read-only/)).not.toBeInTheDocument()
  unmount()

  show({ column: 'done', phase: 'done' })
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'thread.get') return thread
    if (command === 'lineup.get') return makeLineup()
    if (command === 'preset.list') return []
    return undefined
  })
  renderWithMantine(<TicketView />)
  expect(await screen.findByText('Done tickets are read-only. Move it back to Ready to change it.')).toBeInTheDocument()
  await chooseFromMore('Run settings…')
  const dialog = await screen.findByRole('dialog', { name: 'Run settings' })
  await within(dialog).findByText(/Untick a role/)
  expect(within(dialog).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
})

describe('Merge into main', () => {
  test('a ticket in Review with a branch has it, and it opens the dialog with the plan from the engine', async () => {
    const ticket = makeTicket({ title: 'Add dark mode', number: 12, branch: 'mainbus/12-add-dark-mode' }, { column: 'review', phase: 'ready_for_review', agentStatus: 'handed_off' })
    useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'thread.get') return thread
      if (command === 'ticket.mergePreview') {
        return { ok: true, plan: { kind: 'local', base: 'main', branch: 'mainbus/12-add-dark-mode', head: 'a', how: 'fast_forward', commits: 1, checkout: '/r', currentBranch: 'main', message: null } }
      }
      return undefined
    })
    renderWithMantine(<TicketView />)
    await userEvent.click(await screen.findByRole('button', { name: 'Merge into main' }))
    expect(await screen.findByText(/Fast-forwards main to mainbus\/12-add-dark-mode \(1 commit\)/)).toBeInTheDocument()
    expect(mockInvoke).toHaveBeenCalledWith('ticket.mergePreview', ticket.id)
  })

  test.each([
    ['in progress', { column: 'in_progress', phase: 'implementing', agentStatus: 'working' }, 'mainbus/12-x'],
    ['in Review with no branch', { column: 'review', phase: 'ready_for_review', agentStatus: 'handed_off' }, null],
    ['Done', { column: 'done', phase: 'done' }, 'mainbus/12-x']
  ] as const)('a ticket %s has no Merge', async (_name, state, branch) => {
    const ticket = makeTicket({ title: 'Add dark mode', number: 12, branch }, state as Partial<TicketState>)
    useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
    renderWithMantine(<TicketView />)
    await screen.findByRole('heading', { name: 'Add dark mode' })
    expect(screen.queryByRole('button', { name: 'Merge into main' })).not.toBeInTheDocument()
  })
})

describe('a human-owned ticket', () => {
  function showMine(column: 'ready' | 'done' = 'ready'): ReturnType<typeof makeTicket> {
    const ticket = makeTicket(
      {
        title: 'Write the post',
        number: 12,
        owner: 'human',
        criteria: [
          { position: 0, text: 'Draft', checked: false },
          { position: 1, text: 'Proof', checked: false }
        ]
      },
      { column, phase: column === 'done' ? 'done' : 'not_started', agentStatus: null }
    )
    useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
    return ticket
  }

  test('shows the You badge, the panel with its checklist, and no way to start an agent', async () => {
    const ticket = showMine()
    const { container } = renderWithMantine(<TicketView />)
    expect(await screen.findByRole('heading', { name: 'This ticket is yours' })).toBeInTheDocument()
    expect(container.querySelector('[data-you-badge]')).not.toBeNull()
    expect(screen.getByText(/No agent will start on it/)).toBeInTheDocument()
    for (const name of ['Start', 'Start again', 'Run settings…', 'Send and start']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(container.querySelector('[data-nobody-working]')).toBeNull()
    expect(screen.getByText(/No agent works on this ticket/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Draft' }))
    expect(mockInvoke).toHaveBeenCalledWith('ticket.update', ticket.id, {
      criteria: [
        { position: 0, text: 'Draft', checked: true },
        { position: 1, text: 'Proof', checked: false }
      ]
    })
    // Once: the side pane doesn't repeat the criteria.
    expect(screen.getAllByRole('checkbox', { name: 'Draft' })).toHaveLength(1)
  })

  test('Ask the orchestrator about this ticket prefills the panel with a reference and starts nothing', async () => {
    const ticket = showMine()
    renderWithMantine(<TicketView />)
    mockInvoke.mockClear()
    await userEvent.click(await screen.findByRole('button', { name: 'Ask the orchestrator about this ticket' }))
    expect(useMainbus.getState().orchestratorPrefill?.text).toBe(`About #${ticket.number}: `)
    expect(mockInvoke).not.toHaveBeenCalled()
  })

  test('Mark done moves it to Done', async () => {
    const ticket = showMine()
    const move = vi.fn().mockResolvedValue('moved')
    useMainbus.setState({ moveTicket: move })
    renderWithMantine(<TicketView />)
    await userEvent.click(await screen.findByRole('button', { name: 'Mark done' }))
    expect(move).toHaveBeenCalledWith(ticket.id, 'done')
  })

  test('Hand to agents asks first; Cancel changes nothing and Hand to agents calls setOwner', async () => {
    const ticket = showMine()
    renderWithMantine(<TicketView />)
    await userEvent.click(await screen.findByRole('button', { name: 'Hand to agents' }))
    const dialog = await screen.findByRole('dialog', { name: 'Hand #12 to agents?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(mockInvoke).not.toHaveBeenCalledWith('ticket.setOwner', expect.anything(), expect.anything())

    await userEvent.click(screen.getByRole('button', { name: 'Hand to agents' }))
    const again = await screen.findByRole('dialog', { name: 'Hand #12 to agents?' })
    await userEvent.click(within(again).getByRole('button', { name: 'Hand to agents' }))
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('ticket.setOwner', ticket.id, 'agent'))
  })

  test('in Done there are no action buttons and the checklist is read-only', async () => {
    showMine('done')
    renderWithMantine(<TicketView />)
    expect(await screen.findByRole('heading', { name: 'This ticket is yours' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark done' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hand to agents' })).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Draft' })).toBeDisabled()
  })

  test('an agent ticket still shows Nobody is working on this yet', async () => {
    show({ column: 'ready', phase: 'not_started', agentStatus: null })
    renderWithMantine(<TicketView />)
    expect(await screen.findByText('Nobody is working on this yet')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'This ticket is yours' })).not.toBeInTheDocument()
  })
})

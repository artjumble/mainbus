import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Decision, TicketState } from '../../../shared/domain'
import type { StoredEvent, ThreadRun } from '../../../shared/events'
import { invoke, onEngineEvent } from '../api'
import { useMainbus } from '../store'
import { expectNoAxeViolations, makeEvent, makeLineup, makeTicket, renderWithMantine, workspace } from '../test-utils'
import { TicketView } from './TicketView'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), isSetupRequired: () => false }))
const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

const RUN_1: ThreadRun = { id: 'r1', ticketRunId: 'tr1', role: 'Investigator' }
const RUN_2: ThreadRun = { id: 'r2', ticketRunId: 'tr2', role: 'Investigator' }
let thread: { events: StoredEvent[]; decisions: Decision[]; runs: ThreadRun[] }

function show(over: Record<string, unknown>, state: Partial<TicketState>): ReturnType<typeof makeTicket> {
  const ticket = makeTicket({ title: 'Add dark mode', number: 12, ...over }, state)
  useMainbus.setState({ workspace, tickets: [ticket], currentTicketId: ticket.id })
  return ticket
}

beforeEach(() => {
  useMainbus.setState(initial, true)
  mockInvoke.mockReset()
  thread = { events: [], decisions: [], runs: [] }
  mockInvoke.mockImplementation(async (command: string) => (command === 'thread.get' ? thread : undefined))
  vi.mocked(onEngineEvent).mockImplementation(() => () => {})
})

const tab = (name: RegExp | string) => screen.findByRole('tab', { name })

describe('the tabs', () => {
  test('there are four, and Conversation is the default while a run is working', async () => {
    show({}, { phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
    renderWithMantine(<TicketView />)
    expect(await tab(/^Outcome/)).toHaveAttribute('aria-selected', 'false')
    expect(await tab(/^Conversation/)).toHaveAttribute('aria-selected', 'true')
    expect(await tab('Brief')).toBeInTheDocument()
    expect(await tab(/^Usage and time/)).toBeInTheDocument()
    expect(screen.getAllByRole('tab')).toHaveLength(4)
  })

  test('Outcome is the default once the last role has handed off, with the hand-off and verdict tags', async () => {
    show(
      {
        criteria: [
          { position: 1, text: 'The toggle works', checked: false, verdict: { verdict: 'met', reason: 'Tested by hand' } },
          { position: 2, text: 'Contrast is kept', checked: false },
          { position: 3, text: 'No flicker', checked: false, verdict: { verdict: 'partly', reason: 'Flickers once' } }
        ]
      },
      { phase: 'ready_for_review', agentStatus: 'handed_off', column: 'review' }
    )
    thread = {
      events: [makeEvent({ kind: 'handoff', summary: 'Everything is done.', outcome: 'done' }, { runId: 'r1' })],
      decisions: [],
      runs: [RUN_1]
    }
    renderWithMantine(<TicketView />)
    expect(await tab(/^Outcome/)).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('region', { name: 'Hand-off from the Investigator' })).toHaveTextContent('Everything is done.')
    const criteria = screen.getByRole('region', { name: 'Acceptance criteria' })
    expect(within(criteria).getByText('Met')).toBeInTheDocument()
    expect(within(criteria).getByText('Partly')).toBeInTheDocument()
    expect(within(criteria).getByText('Not checked')).toBeInTheDocument()
    expect(within(criteria).getByText(/Flickers once/)).toBeInTheDocument()
    // The meta line names who handed off.
    expect(screen.getByText(/Investigator handed off/)).toBeInTheDocument()
    await expectNoAxeViolations()
  })

  test('the person can pick a tab, and it stays', async () => {
    show({}, { phase: 'ready_for_review', agentStatus: 'handed_off', column: 'review' })
    renderWithMantine(<TicketView />)
    await userEvent.click(await tab('Brief'))
    expect(screen.getByRole('tab', { name: 'Brief' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('region', { name: 'Your words' })).toBeInTheDocument()
    // The Brief has its own full content, so the summary column is gone.
    expect(screen.queryByRole('separator', { name: 'Resize ticket summary' })).not.toBeInTheDocument()
    await expectNoAxeViolations()
  })

  test('the tab labels carry the number of runs', async () => {
    show({}, { phase: 'ready_for_review', agentStatus: 'handed_off', column: 'review' })
    thread = { events: [makeEvent({ kind: 'message', text: 'a' }, { runId: 'r1' }), makeEvent({ kind: 'message', text: 'b' }, { runId: 'r2' })], decisions: [], runs: [RUN_1, RUN_2] }
    renderWithMantine(<TicketView />)
    expect(await tab(/^Conversation.*\(2 runs\)$/)).toBeInTheDocument()
  })

  test('Usage and time opens its sections', async () => {
    show({}, { phase: 'ready_for_review', agentStatus: 'handed_off', column: 'review' })
    thread = { events: [makeEvent({ kind: 'message', text: 'a' }, { runId: 'r1' })], decisions: [], runs: [RUN_1] }
    renderWithMantine(<TicketView />)
    await userEvent.click(await tab(/^Usage and time/))
    expect(within(screen.getByRole('region', { name: 'Usage' })).getByRole('button', { name: 'Hide' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Activity' })).toBeInTheDocument()
  })

  test('the summary beside Outcome opens the Brief on Show all', async () => {
    show({ spec: 'The spec text' }, { phase: 'ready_for_review', agentStatus: 'handed_off', column: 'review' })
    renderWithMantine(<TicketView />)
    const spec = await screen.findByRole('region', { name: 'Spec' })
    await userEvent.click(within(spec).getByRole('button', { name: 'Edit' }))
    expect(await screen.findByRole('textbox', { name: 'Spec' })).toHaveValue('The spec text')
  })
})

describe('the reply box', () => {
  const label = (): HTMLElement => screen.getByRole('textbox', { name: /^(Reply|Message)/ })

  test('names the first role and run 1 before anything has started', async () => {
    show({ lineup: makeLineup().map((r, i) => ({ id: r.id, name: r.name, status: 'not_started' as const, active: false, replacements: 0, ...(i < 0 ? {} : {}) })) }, { column: 'ready' })
    renderWithMantine(<TicketView />)
    expect(await screen.findByRole('textbox', { name: /^Message the .* \(starts run 1\)$/ })).toBeInTheDocument()
  })

  test('says it starts the next run after a hand-off', async () => {
    show({}, { phase: 'ready_for_review', agentStatus: 'handed_off', column: 'review' })
    thread = { events: [makeEvent({ kind: 'message', text: 'a' }, { runId: 'r1' })], decisions: [], runs: [RUN_1] }
    renderWithMantine(<TicketView />)
    expect(await screen.findByRole('textbox', { name: /^Reply to the .* \(starts run 2\)$/ })).toBeInTheDocument()
    expect(label()).toBeInTheDocument()
  })

  test('keeps its draft when the tab changes, and is hidden on Brief', async () => {
    show({}, { phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
    renderWithMantine(<TicketView />)
    const box = await screen.findByRole('textbox', { name: /^Reply to the/ })
    await userEvent.type(box, 'draft text')
    await userEvent.click(await tab('Brief'))
    expect(screen.queryByRole('textbox', { name: /^Reply to the/ })).not.toBeInTheDocument()
    await userEvent.click(await tab(/^Conversation/))
    expect(await screen.findByRole('textbox', { name: /^Reply to the/ })).toHaveValue('draft text')
  })
})

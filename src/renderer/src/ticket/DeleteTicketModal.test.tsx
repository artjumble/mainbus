import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke, onEngineEvent } from '../api'
import { Board } from '../board/Board'
import { TicketCard } from '../board/TicketCard'
import { useMainbus } from '../store'
import type { TicketState } from '../../../shared/domain'
import { expectNoAxeViolations, makeTicket, renderWithMantine, workspace } from '../test-utils'
import { TicketView } from './TicketView'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn(), isSetupRequired: () => false }))
const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

let wontDoAnswer: { outcome: 'moved' | 'dirty' | 'asked'; stopped: boolean }

beforeEach(() => {
  useMainbus.setState(initial, true)
  mockInvoke.mockReset()
  wontDoAnswer = { outcome: 'moved', stopped: false }
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'thread.get') return { events: [], decisions: [], runs: [] }
    if (command === 'board.get') return { tickets: useMainbus.getState().tickets }
    if (command === 'ticket.wontDo') return wontDoAnswer
    if (command === 'workspace.branches') return []
    return undefined
  })
  vi.mocked(onEngineEvent).mockImplementation(() => () => {})
})

const wontDoCalls = (): unknown[][] => mockInvoke.mock.calls.filter(([c]) => c === 'ticket.wontDo')

function show(state: Partial<TicketState>, extra: Parameters<typeof makeTicket>[0] = {}): ReturnType<typeof makeTicket> {
  const ticket = makeTicket({ title: 'Add dark mode', number: 131, ...extra }, state)
  useMainbus.setState({ workspace, workspaceLoaded: true, tickets: [ticket], currentTicketId: ticket.id })
  return ticket
}

async function openDialog(): Promise<HTMLElement> {
  await userEvent.click(await screen.findByRole('button', { name: 'Delete…' }))
  return screen.findByRole('dialog', { name: 'Delete #131?' })
}

describe('Delete… in the ticket view', () => {
  test('is there for an agent ticket in any lane, and for Done and human tickets', async () => {
    for (const [state, extra] of [
      [{ column: 'backlog' }, {}],
      [{ column: 'done', phase: 'done' }, {}],
      [{ column: 'review', phase: 'ready_for_review' }, { owner: 'human' }]
    ] as const) {
      useMainbus.setState(initial, true)
      show(state as Partial<TicketState>, extra as never)
      const { unmount } = renderWithMantine(<TicketView />)
      expect(await screen.findByRole('button', { name: 'Delete…' })).toBeInTheDocument()
      unmount()
    }
  })

  test('opens a dialog whose main action is Move to Done as Won\'t do, with Cancel focused', async () => {
    show({ column: 'backlog' })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus())
    expect(within(dialog).getByRole('button', { name: "Move to Done as Won't do" })).toBeInTheDocument()
    expect(within(dialog).getByRole('textbox', { name: /Reason/ })).toBeInTheDocument()
    expect(wontDoCalls()).toEqual([])
  })

  test('Cancel changes nothing and focus returns to Delete…', async () => {
    show({ column: 'backlog' })
    renderWithMantine(<TicketView />)
    await openDialog()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(wontDoCalls()).toEqual([])
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete…' })).toHaveFocus())
  })

  test('sends the reason, announces it, and closes', async () => {
    show({ column: 'backlog' })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Superseded')
    await userEvent.click(within(dialog).getByRole('button', { name: "Move to Done as Won't do" }))
    await waitFor(() => expect(wontDoCalls()).toEqual([['ticket.wontDo', expect.any(String), { reason: 'Superseded' }]]))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(useMainbus.getState().announcement?.text).toBe("Closed #131 Add dark mode as Won't do")
  })

  test('the branch and pull request are said to be left alone, with a link', async () => {
    show({ column: 'review', phase: 'ready_for_review' }, { branch: 'mainbus/131-x', pr: { url: 'https://example.com/pr/9', number: 9 } })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    expect(dialog).toHaveTextContent('mainbus/131-x and its pull request PR #9 are left as they are.')
    expect(within(dialog).getByRole('link', { name: 'PR #9' })).toHaveAttribute('href', 'https://example.com/pr/9')
  })

  test('a running ticket says what stopping does, and sends stopRun', async () => {
    show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    expect(dialog).toHaveTextContent(/#131 is running \(.+\)\. Closing it stops its agent; the work so far stays on its branch\./)
    await userEvent.click(within(dialog).getByRole('button', { name: "Stop and move to Done as Won't do" }))
    await waitFor(() => expect(wontDoCalls()).toEqual([['ticket.wontDo', expect.any(String), { stopRun: true }]]))
  })

  test('uncommitted work keeps the dialog open with an alert', async () => {
    wontDoAnswer = { outcome: 'dirty', stopped: false }
    show({ column: 'backlog' })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: "Move to Done as Won't do" }))
    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent(/uncommitted changes/)
    // No agent is running on a Backlog ticket, so nothing is said about stopping one.
    expect(alert).not.toHaveTextContent(/agent/)
  })

  test('uncommitted work on a running ticket says its agent was not stopped', async () => {
    wontDoAnswer = { outcome: 'dirty', stopped: false }
    show({ phase: 'implementing', agentStatus: 'working', column: 'in_progress' })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: "Stop and move to Done as Won't do" }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/its agent was not stopped/)
  })

  test("a finished Done ticket's dependents are said to be blocked again, not still blocked", async () => {
    const done = show({ column: 'done', phase: 'done' }, { manualColumn: 'done' })
    const dependent = makeTicket({
      title: 'Wait for it',
      number: 140,
      blockedBy: [{ id: done.id, number: 131, title: 'Add dark mode', done: true, wontDo: false, archived: false }]
    })
    useMainbus.setState({ tickets: [done, dependent] })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    expect(dialog).toHaveTextContent('can start now, but will be blocked by it again')
    expect(dialog).not.toHaveTextContent('stays blocked')
  })

  test("'asked' closes the dialog and announces that the folder's question comes first", async () => {
    wontDoAnswer = { outcome: 'asked', stopped: false }
    show({ column: 'review', phase: 'ready_for_review' })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: "Move to Done as Won't do" }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(useMainbus.getState().announcement?.text).toBe("#131 needs your answer about its folder first; it will close as Won't do when you answer")
  })

  test('after closing, focus returns to Delete… in the ticket view', async () => {
    show({ column: 'backlog' })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    await userEvent.click(within(dialog).getByRole('button', { name: "Move to Done as Won't do" }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete…' })).toHaveFocus())
  })

  test('Update reason announces it, and a cleared reason sends none', async () => {
    show(
      { column: 'done', phase: 'done' },
      { outcome: { kind: 'wont_do', reason: 'Old reason', at: '2026-11-30T10:00:00.000Z' }, doneAt: '2026-11-30T10:00:00.000Z' }
    )
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    await userEvent.clear(within(dialog).getByRole('textbox', { name: /Reason/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update reason' }))
    await waitFor(() => expect(wontDoCalls()).toEqual([['ticket.wontDo', expect.any(String), {}]]))
    expect(useMainbus.getState().announcement?.text).toBe('Updated the reason for #131 Add dark mode')
  })

  test('tickets it blocks are listed, stay blocked by default, and are released only when the box is ticked', async () => {
    const blocker = show({ column: 'backlog' })
    const dependent = makeTicket({
      title: 'Wait for it',
      number: 140,
      blockedBy: [{ id: blocker.id, number: 131, title: 'Add dark mode', done: false, wontDo: false, archived: false }]
    })
    useMainbus.setState({ tickets: [blocker, dependent] })
    renderWithMantine(<TicketView />)
    const dialog = await openDialog()
    expect(within(dialog).getByRole('list', { name: 'Tickets blocked by #131' })).toHaveTextContent('#140 Wait for it')
    const box = within(dialog).getByRole('checkbox', { name: 'Remove #131 as its blocker' })
    expect(box).not.toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: "Move to Done as Won't do" }))
    await waitFor(() => expect(wontDoCalls()).toEqual([['ticket.wontDo', blocker.id, {}]]))

    mockInvoke.mockClear()
    const again = await openDialog()
    await userEvent.click(within(again).getByRole('checkbox', { name: 'Remove #131 as its blocker' }))
    await userEvent.click(within(again).getByRole('button', { name: "Move to Done as Won't do" }))
    await waitFor(() => expect(wontDoCalls()).toEqual([['ticket.wontDo', blocker.id, { releaseDependents: true }]]))
  })

  test("an already Won't do ticket shows the reason, the badge and Update reason", async () => {
    show(
      { column: 'done', phase: 'done' },
      { outcome: { kind: 'wont_do', reason: 'Not worth it', at: '2026-11-30T10:00:00.000Z' }, doneAt: '2026-11-30T10:00:00.000Z' }
    )
    renderWithMantine(<TicketView />)
    expect(await screen.findByText("Won't do", { selector: '[data-wont-do-badge] span:last-child' })).toBeInTheDocument()
    expect(screen.getAllByText('Not worth it').length).toBeGreaterThan(0)
    expect(screen.getByText("This ticket was closed as Won't do.")).toBeInTheDocument()
    const dialog = await openDialog()
    expect(within(dialog).getByRole('textbox', { name: /Reason/ })).toHaveValue('Not worth it')
    expect(within(dialog).getByRole('button', { name: 'Update reason' })).toBeInTheDocument()
  })

  test('has no axe violations while open', async () => {
    show({ column: 'backlog' })
    const { baseElement } = renderWithMantine(<TicketView />)
    await openDialog()
    await expectNoAxeViolations(baseElement)
  })
})

describe("the Won't do badge", () => {
  test("replaces the Done chip on a card, names the ticket as won't do, and shows the reason as text", () => {
    const ticket = makeTicket(
      { title: 'Old idea', outcome: { kind: 'wont_do', reason: 'Not needed any more', at: '2026-11-30T10:00:00.000Z' } },
      { column: 'done', phase: 'done' }
    )
    renderWithMantine(<TicketCard ticket={ticket} onOpen={() => {}} />)
    expect(document.querySelector('[data-wont-do-badge]')).toHaveTextContent("Won't do")
    expect(document.querySelector('[data-phase-chip]')).toBeNull()
    expect(screen.getByRole('button', { name: new RegExp(`#${ticket.number}, won't do:\\s*Old idea`) })).toBeInTheDocument()
    expect(screen.getByText('Not needed any more')).toBeInTheDocument()
  })

  test('a finished Done ticket still shows Done', () => {
    const ticket = makeTicket({ title: 'Shipped' }, { column: 'done', phase: 'done' })
    renderWithMantine(<TicketCard ticket={ticket} onOpen={() => {}} />)
    expect(document.querySelector('[data-phase-chip]')).toHaveTextContent('Done')
    expect(document.querySelector('[data-wont-do-badge]')).toBeNull()
  })
})

describe('Delete… on the board', () => {
  test('is in the menu of a normal card, and opens the dialog', async () => {
    const ticket = makeTicket({ title: 'Plain', number: 7 }, { column: 'backlog' })
    useMainbus.setState({ workspace, workspaceLoaded: true, tickets: [ticket] })
    renderWithMantine(<Board />)
    fireEvent.contextMenu(screen.getByRole('button', { name: /Plain/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete #7?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Plain/ })).toHaveFocus())
  })

  test('after closing from the board, focus goes to the Done lane', async () => {
    const ticket = makeTicket({ title: 'Plain', number: 7 }, { column: 'backlog' })
    useMainbus.setState({ workspace, workspaceLoaded: true, tickets: [ticket] })
    renderWithMantine(<Board />)
    fireEvent.contextMenu(screen.getByRole('button', { name: /Plain/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete #7?' })
    await userEvent.click(within(dialog).getByRole('button', { name: "Move to Done as Won't do" }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-done-lane]')))
  })

  test('a running card has no drag handle but an actions button that holds only Delete…', async () => {
    const ticket = makeTicket({ title: 'Busy', number: 8 }, { column: 'in_progress', phase: 'implementing', agentStatus: 'working' })
    useMainbus.setState({ workspace, workspaceLoaded: true, tickets: [ticket] })
    renderWithMantine(<Board />)
    expect(screen.queryByRole('button', { name: 'Move ticket #8' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Actions for ticket #8' }))
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((i) => i.textContent)).toEqual(['Delete…'])
  })

  test('a running card opens it with Shift+F10 too', async () => {
    const ticket = makeTicket({ title: 'Busy', number: 8 }, { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' })
    useMainbus.setState({ workspace, workspaceLoaded: true, tickets: [ticket] })
    renderWithMantine(<Board />)
    screen.getByRole('button', { name: /Busy/ }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    expect(await screen.findByRole('menuitem', { name: 'Delete…' })).toBeInTheDocument()
  })
})

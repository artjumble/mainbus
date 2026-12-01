import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke, onEngineEvent } from '../api'
import { useMainbus } from '../store'
import type { TicketState } from '../../../shared/domain'
import { expectNoAxeViolations, makeTicket, renderWithMantine, workspace } from '../test-utils'
import { TicketView } from './TicketView'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn(), isSetupRequired: () => false }))
const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

const PREVIEW = {
  openRun: false,
  everRan: false,
  counts: { criteria: 2, runs: 0, decisions: 0, attachments: 1 },
  hasReport: false,
  folder: null as string | null,
  dirty: false,
  branch: null as string | null,
  pr: null,
  dependents: [] as { id: string; number: number; title: string; done: boolean; archived: boolean }[],
  draftsBlockedBy: 0,
  blocksNow: true
}
let preview = PREVIEW
let deleteAnswer: Record<string, unknown> = { outcome: 'deleted', number: 131 }

beforeEach(() => {
  useMainbus.setState(initial, true)
  mockInvoke.mockReset()
  preview = PREVIEW
  deleteAnswer = { outcome: 'deleted', number: 131 }
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'thread.get') return { events: [], decisions: [], runs: [] }
    if (command === 'board.get') return { tickets: useMainbus.getState().tickets }
    if (command === 'ticket.deletePreview') return preview
    if (command === 'ticket.delete') return deleteAnswer
    if (command === 'workspace.branches') return []
    return undefined
  })
  vi.mocked(onEngineEvent).mockImplementation(() => () => {})
})

const deleteCalls = (): unknown[][] => mockInvoke.mock.calls.filter(([c]) => c === 'ticket.delete')

function show(state: Partial<TicketState>, extra: Parameters<typeof makeTicket>[0] = {}): void {
  const ticket = makeTicket({ title: 'Add dark mode', number: 131, ...extra }, state)
  useMainbus.setState({ workspace, workspaceLoaded: true, tickets: [ticket], currentTicketId: ticket.id })
}

async function openStep2(): Promise<HTMLElement> {
  renderWithMantine(<TicketView />)
  await userEvent.click(await screen.findByRole('button', { name: 'Delete…' }))
  const first = await screen.findByRole('dialog', { name: 'Delete #131?' })
  await userEvent.click(within(first).getByRole('button', { name: 'Delete permanently instead' }))
  await screen.findByRole('dialog', { name: 'Delete #131 permanently?' })
  return screen.getByRole('dialog')
}

describe('Delete permanently instead', () => {
  test('is a secondary choice below the main action, never the default; step two opens on Cancel and lists what goes and stays', async () => {
    show({ column: 'backlog' }, { branch: 'mainbus/131-x' })
    preview = { ...PREVIEW, branch: 'mainbus/131-x' }
    const dialog = await openStep2()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus())
    expect(dialog).toHaveTextContent('2 criteria')
    expect(dialog).toHaveTextContent('1 attachment')
    expect(dialog).toHaveTextContent('Stays: its branch mainbus/131-x')
    expect(dialog).toHaveTextContent("This can't be undone.")
    expect(deleteCalls()).toEqual([])
  })

  test('the first step still opens on Cancel, with the Won\'t do action as the main one', async () => {
    show({ column: 'backlog' })
    renderWithMantine(<TicketView />)
    await userEvent.click(await screen.findByRole('button', { name: 'Delete…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete #131?' })
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus())
    expect(within(dialog).getByRole('button', { name: "Move to Done as Won't do" })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /Delete #131 permanently/ })).not.toBeInTheDocument()
  })

  test('a ticket that never ran is deleted with a plain click; it sends no typed number', async () => {
    show({ column: 'backlog' })
    const dialog = await openStep2()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete #131 permanently' }))
    await waitFor(() => expect(deleteCalls()).toEqual([['ticket.delete', expect.any(String), { releaseDependents: [] }]]))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(useMainbus.getState().announcement?.text).toBe('Deleted #131 Add dark mode')
    expect(useMainbus.getState().currentTicketId).toBeNull()
  })

  test('a ticket that has run needs its number typed; Enter does not delete', async () => {
    show({ column: 'review', phase: 'ready_for_review' })
    preview = { ...PREVIEW, everRan: true }
    const dialog = await openStep2()
    const button = within(dialog).getByRole('button', { name: 'Delete #131 permanently' })
    expect(button).toBeDisabled()
    const field = within(dialog).getByRole('textbox', { name: 'Type 131 to confirm' })
    await userEvent.type(field, '13{Enter}')
    expect(button).toBeDisabled()
    await userEvent.type(field, '1{Enter}')
    expect(deleteCalls()).toEqual([])
    expect(button).toBeEnabled()
    await userEvent.click(button)
    await waitFor(() => expect(deleteCalls()).toEqual([['ticket.delete', expect.any(String), { typedNumber: 131, releaseDependents: [] }]]))
  })

  test('with a run open there is no delete button, only the way out', async () => {
    show({ column: 'backlog' })
    preview = { ...PREVIEW, openRun: true, everRan: true }
    const dialog = await openStep2()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/has a run open/)
    expect(within(dialog).queryByRole('button', { name: /Delete #131 permanently/ })).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Back' }))
    expect(within(await screen.findByRole('dialog')).getByRole('button', { name: "Move to Done as Won't do" })).toBeInTheDocument()
  })

  test('the tickets it blocks need a choice: the box gates the button, and their ids are sent', async () => {
    show({ column: 'backlog' })
    preview = { ...PREVIEW, dependents: [{ id: 'dep-1', number: 140, title: 'Wait', done: false, archived: false }] }
    const dialog = await openStep2()
    expect(dialog).toHaveTextContent('#140 Wait')
    expect(dialog).toHaveTextContent('Ready ones may then start in unattended mode.')
    const button = within(dialog).getByRole('button', { name: 'Delete #131 permanently' })
    expect(button).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Remove #131 as its blocker' }))
    await userEvent.click(button)
    await waitFor(() => expect(deleteCalls()).toEqual([['ticket.delete', expect.any(String), { releaseDependents: ['dep-1'] }]]))
  })

  test('changed dependents read the list again and say so; nothing is deleted', async () => {
    show({ column: 'backlog' })
    const dialog = await openStep2()
    deleteAnswer = { outcome: 'dependents_changed' }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete #131 permanently' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/changed while this was open/)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('leftover files need an explicit yes', async () => {
    show({ column: 'backlog' })
    const dialog = await openStep2()
    deleteAnswer = { outcome: 'leftover', found: { files: 3, entries: [], commits: 'kept' } }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete #131 permanently' }))
    const box = await within(dialog).findByRole('checkbox', { name: 'Delete these files too' })
    expect(within(dialog).getByRole('button', { name: 'Delete #131 permanently' })).toBeDisabled()
    await userEvent.click(box)
    deleteAnswer = { outcome: 'deleted', number: 131 }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete #131 permanently' }))
    await waitFor(() => expect(deleteCalls().at(-1)).toEqual(['ticket.delete', expect.any(String), { releaseDependents: [], deleteLeftover: true }]))
  })

  test('uncommitted work asks to be discarded, and the answer is sent', async () => {
    show({ column: 'backlog' })
    const dialog = await openStep2()
    preview = { ...PREVIEW, folder: 'C:\\work\\131-x', dirty: true }
    deleteAnswer = { outcome: 'dirty' }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete #131 permanently' }))
    const box = await within(dialog).findByRole('checkbox', { name: 'Delete its uncommitted work too' })
    expect(dialog).toHaveTextContent('it has uncommitted work, which is lost')
    await userEvent.click(box)
    deleteAnswer = { outcome: 'deleted', number: 131 }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete #131 permanently' }))
    await waitFor(() => expect(deleteCalls().at(-1)).toEqual(['ticket.delete', expect.any(String), { releaseDependents: [], discardUncommitted: true }]))
  })

  test('Back returns to the first step with focus on the button that led here, and Escape closes', async () => {
    show({ column: 'backlog' })
    const dialog = await openStep2()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Back' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete permanently instead' })).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(deleteCalls()).toEqual([])
  })

  test('has no accessibility violations', async () => {
    show({ column: 'backlog' })
    preview = { ...PREVIEW, everRan: true, dependents: [{ id: 'dep-1', number: 140, title: 'Wait', done: false, archived: false }] }
    await openStep2()
    await expectNoAxeViolations(document.body)
  })
})

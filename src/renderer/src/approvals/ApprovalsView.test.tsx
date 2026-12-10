import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ApprovalTicket, AutoApproval } from '../../../shared/autoApprovals'
import { invoke } from '../api'
import { useMainbus } from '../store'
import { expectNoAxeViolations, renderWithMantine, workspace } from '../test-utils'
import { ApprovalsView } from './ApprovalsView'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(() => () => {}), isSetupRequired: () => false }))
const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

const at = (min: number): string => new Date(Date.now() - min * 60_000).toISOString()
const row = (n: number, over: Partial<AutoApproval> = {}): AutoApproval => ({
  id: `a${n}`,
  at: at(n),
  ticketId: 't1',
  number: 7,
  title: 'Add login',
  runId: 'r1',
  role: 'Implementer',
  tool: 'Bash',
  command: `npm install pkg${n}`,
  path: null,
  input: null,
  reason: null,
  ...over
})
const tickets: ApprovalTicket[] = [
  { id: 't2', number: 9, title: 'Fix cart' },
  { id: 't1', number: 7, title: 'Add login' }
]

let pages: Record<string, { approvals: AutoApproval[]; total: number }>
beforeEach(() => {
  useMainbus.setState(initial, true)
  useMainbus.setState({ workspace, approvalsOpen: true })
  mockInvoke.mockReset()
  pages = { all: { approvals: [row(1), row(2, { command: 'git reset --hard', reason: 'Discards uncommitted work with git reset --hard' })], total: 2 } }
  mockInvoke.mockImplementation(async (command: string, opts: { ticketId?: string; before?: unknown }) => {
    if (command !== 'unattended.approvals') return undefined
    const page = pages[opts.before ? 'more' : (opts.ticketId ?? 'all')] ?? { approvals: [], total: 0 }
    return { ...page, tickets }
  })
})

test('lists the approvals newest first with time, ticket, role, command and rule', async () => {
  renderWithMantine(<ApprovalsView />)
  expect(await screen.findByRole('heading', { name: 'Approved by Unattended' })).toBeInTheDocument()
  const rows = (await screen.findAllByRole('row')).slice(1)
  expect(rows).toHaveLength(2)
  expect(within(rows[0]!).getByText('1 min ago')).toBeInTheDocument()
  expect(within(rows[0]!).getByText('#7 Add login')).toBeInTheDocument()
  expect(within(rows[0]!).getByText('Implementer')).toBeInTheDocument()
  expect(within(rows[0]!).getByText('npm install pkg1')).toBeInTheDocument()
  expect(within(rows[0]!).getByText('Not a hard stop')).toBeInTheDocument()
  expect(within(rows[1]!).getByText('Discards uncommitted work with git reset --hard', { selector: 'td' })).toBeInTheDocument()
})

test('filtering by ticket asks for that ticket only', async () => {
  pages.t2 = { approvals: [row(3, { ticketId: 't2', number: 9, title: 'Fix cart' })], total: 1 }
  renderWithMantine(<ApprovalsView />)
  await screen.findAllByRole('row')
  await userEvent.click(screen.getByRole('combobox', { name: 'Ticket' }))
  await userEvent.click(await screen.findByRole('option', { name: '#9 Fix cart' }))
  expect(mockInvoke).toHaveBeenCalledWith('unattended.approvals', { ticketId: 't2', limit: 50 })
  expect(await screen.findByText('npm install pkg3')).toBeInTheDocument()
  expect(screen.queryByText('npm install pkg1')).not.toBeInTheDocument()
})

test("a ticket's link opens its conversation", async () => {
  renderWithMantine(<ApprovalsView />)
  await userEvent.click((await screen.findAllByRole('button', { name: 'Open the conversation of #7 Add login' }))[0]!)
  expect(useMainbus.getState()).toMatchObject({ currentTicketId: 't1', openedTab: 'conversation', approvalsOpen: true })
})

test('Show more adds the next page', async () => {
  pages.all = { approvals: [row(1)], total: 2 }
  pages.more = { approvals: [row(2)], total: 2 }
  renderWithMantine(<ApprovalsView />)
  await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
  expect(await screen.findByText('npm install pkg2')).toBeInTheDocument()
  expect(mockInvoke).toHaveBeenCalledWith('unattended.approvals', { before: { at: pages.all.approvals[0]!.at, id: 'a1' }, limit: 50 })
  expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
})

test('says so when nothing was approved, in all and on one ticket', async () => {
  pages.all = { approvals: [], total: 0 }
  const { unmount } = renderWithMantine(<ApprovalsView />)
  expect(await screen.findByText("Unattended hasn't approved anything in this workspace yet")).toBeInTheDocument()
  unmount()
  pages = { all: { approvals: [row(1)], total: 1 }, t2: { approvals: [], total: 0 } }
  renderWithMantine(<ApprovalsView />)
  await screen.findAllByRole('row')
  await userEvent.click(screen.getByRole('combobox', { name: 'Ticket' }))
  await userEvent.click(await screen.findByRole('option', { name: '#9 Fix cart' }))
  expect(await screen.findByText('Nothing approved on this ticket')).toBeInTheDocument()
})

test('is read-only: nothing to allow, deny or remove', async () => {
  pages.all = { approvals: [row(1)], total: 2 }
  renderWithMantine(<ApprovalsView />)
  await screen.findAllByRole('row')
  const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)
  expect(names.sort()).toEqual(['Open the conversation of #7 Add login', 'Show more', '← Back to the board'].sort())
  expect(screen.queryByRole('button', { name: /allow|deny|remove|delete/i })).not.toBeInTheDocument()
})

test('Back closes the view', async () => {
  renderWithMantine(<ApprovalsView />)
  await userEvent.click(screen.getByRole('button', { name: '← Back to the board' }))
  expect(useMainbus.getState().approvalsOpen).toBe(false)
})

test('has no axe violations', async () => {
  renderWithMantine(<ApprovalsView />)
  await screen.findAllByRole('row')
  await expectNoAxeViolations()
})

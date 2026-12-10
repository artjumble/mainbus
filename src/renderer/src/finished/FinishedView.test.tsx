import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FinishedTicket } from '../../../shared/domain'
import { invoke } from '../api'
import { useMainbus } from '../store'
import { expectNoAxeViolations, makeTicket, renderWithMantine, workspace } from '../test-utils'
import { FinishedView } from './FinishedView'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

const row = (n: number, finishedAt: string, extra: Partial<FinishedTicket> = {}): FinishedTicket => ({
  id: `t${n}`,
  number: n,
  title: `Ticket ${n}`,
  labels: [],
  kind: 'change',
  outcome: null,
  owner: 'agent',
  pr: null,
  finishedAt,
  archivedAt: null,
  ...extra
})

let all: FinishedTicket[]
const listCalls = (): Record<string, unknown>[] => mockInvoke.mock.calls.filter(([c]) => c === 'finished.list').map(([, o]) => o as Record<string, unknown>)
const lastOpts = (): Record<string, unknown> => listCalls()[listCalls().length - 1]!

beforeEach(() => {
  useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, tickets: [makeTicket({ id: 'b1' }, { column: 'done' })], archivedCount: 2 }, true)
  useMainbus.getState().openFinished({ tab: 'all' })
  all = [
    row(4, '2026-11-20T12:00:00.000Z', { labels: ['perf', 'ui'], pr: { number: 12, url: 'https://example.test/pr/12' } as FinishedTicket['pr'] }),
    row(3, '2026-11-15T12:00:00.000Z', { archivedAt: '2026-12-01T12:00:00.000Z' }),
    row(2, '2026-10-15T12:00:00.000Z', { archivedAt: '2026-12-01T12:00:00.000Z' }),
    row(1, '2026-10-10T12:00:00.000Z', { outcome: { kind: 'wont_do', reason: 'Replaced', at: '2026-10-10T12:00:00.000Z' } })
  ]
  mockInvoke.mockReset()
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'finished.list') {
      const { scope = 'all', query = '', label, before, limit = 50 } = args[0] as { scope?: string; label?: string; query?: string; before?: { finishedAt: string; number: number }; limit?: number }
      const matching = all.filter(
        (t) => (scope === 'all' || (scope === 'archived') === (t.archivedAt !== null)) && (query === '' || t.title.toLowerCase().includes(query.toLowerCase())) && (label === undefined || t.labels.includes(label))
      )
      const after = before ? matching.filter((t) => t.finishedAt < before.finishedAt || (t.finishedAt === before.finishedAt && t.number < before.number)) : matching
      return { tickets: after.slice(0, limit), total: matching.length, labels: ['perf', 'ui'] }
    }
    if (command === 'ticket.unarchive') {
      const ids = args[0] as string[]
      all = all.map((t) => (ids.includes(t.id) ? { ...t, archivedAt: null } : t))
      useMainbus.setState({ archivedCount: all.filter((t) => t.archivedAt !== null).length })
      return undefined
    }
    if (command === 'board.get') return { tickets: useMainbus.getState().tickets, archived: all.filter((t) => t.archivedAt !== null).length }
    return undefined
  })
})

const titles = (): string[] => screen.getAllByRole('button', { name: /^#\d+ Ticket/ }).map((b) => b.textContent ?? '')

test('lists Done tickets newest first under "Finished in" month headings, with tag, labels, PR link and date', async () => {
  renderWithMantine(<FinishedView />)
  expect(await screen.findByRole('button', { name: '#4 Ticket 4' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 2, name: 'Finished tickets' })).toBeInTheDocument()
  expect(titles()).toEqual(['#4 Ticket 4', '#3 Ticket 3', '#2 Ticket 2', '#1 Ticket 1'])
  const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
  expect(headings).toHaveLength(2)
  expect(headings.every((h) => h!.startsWith('Finished in '))).toBe(true)
  const [first, second] = screen.getAllByRole('region')
  expect(within(first!).getByText('perf · ui')).toBeInTheDocument()
  expect(within(first!).getByRole('link', { name: 'PR #12' })).toHaveAttribute('href', 'https://example.test/pr/12')
  expect(within(first!).getByText('no PR')).toBeInTheDocument()
  expect(within(first!).getAllByText('Done')).toHaveLength(2)
  expect(within(second!).getByText("Won't do")).toBeInTheDocument()
  expect(screen.getByText('Showing 4 of 4')).toBeInTheDocument()
  expect(screen.getByText('Archived tickets still count as done for blockers and usage')).toBeInTheDocument()
  await expectNoAxeViolations(document.body)
})

test('the tabs show live counts and choose the scope', async () => {
  renderWithMantine(<FinishedView />)
  await screen.findByRole('button', { name: '#4 Ticket 4' })
  expect(screen.getByRole('tab', { name: 'On the board 1' })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'Archived 2' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('tab', { name: 'Archived 2' }))
  await vi.waitFor(() => expect(lastOpts()).toMatchObject({ scope: 'archived' }))
  expect(await screen.findAllByRole('button', { name: /^#\d+ Ticket/ })).toHaveLength(2)
  await userEvent.click(screen.getByRole('tab', { name: 'On the board 1' }))
  await vi.waitFor(() => expect(lastOpts()).toMatchObject({ scope: 'board' }))
})

test('Restore shows on archived rows only', async () => {
  renderWithMantine(<FinishedView />)
  await screen.findByRole('button', { name: '#4 Ticket 4' })
  expect(screen.getAllByRole('button', { name: /^Restore #/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Restore #3 Ticket 3', 'Restore #2 Ticket 2'])
})

test('each filter sends its option to finished.list', async () => {
  renderWithMantine(<FinishedView />)
  await screen.findByRole('button', { name: '#4 Ticket 4' })
  await userEvent.click(screen.getByRole('radio', { name: 'Mine' }))
  await vi.waitFor(() => expect(lastOpts()).toMatchObject({ owner: 'mine' }))
  await userEvent.click(screen.getByRole('button', { name: 'Outcome: any' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: "Won't do" }))
  await vi.waitFor(() => expect(lastOpts()).toMatchObject({ outcome: 'wont_do' }))
  await userEvent.click(screen.getByRole('button', { name: 'Kind: any' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Investigate' }))
  await vi.waitFor(() => expect(lastOpts()).toMatchObject({ kind: 'investigate' }))
  await userEvent.click(screen.getByRole('button', { name: 'Label: any' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'ui' }))
  await vi.waitFor(() => expect(lastOpts()).toMatchObject({ label: 'ui' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Search finished tickets' }), 'zzz')
  expect(await screen.findByText('No finished tickets match.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  await vi.waitFor(() => expect(lastOpts()).not.toHaveProperty('outcome'))
  expect(await screen.findByRole('button', { name: '#4 Ticket 4' })).toBeInTheDocument()
})

test('the Finished chip: last 7 days, and picked dates', async () => {
  renderWithMantine(<FinishedView />)
  await screen.findByRole('button', { name: '#4 Ticket 4' })
  await userEvent.click(screen.getByRole('button', { name: 'Finished: any time' }))
  await userEvent.click(await screen.findByRole('radio', { name: 'Last 7 days' }))
  await vi.waitFor(() => expect(lastOpts()).toHaveProperty('finishedFrom'))
  expect(screen.getByRole('button', { name: 'Finished: last 7 days' })).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Finished: last 7 days' }))
  await userEvent.type(await screen.findByLabelText('From'), '2026-11-01')
  await userEvent.type(screen.getByLabelText('To'), '2026-11-30')
  await userEvent.click(screen.getByRole('button', { name: 'Apply dates' }))
  await vi.waitFor(() => expect(lastOpts()).toMatchObject({ finishedFrom: new Date(2026, 10, 1).toISOString(), finishedTo: new Date(2026, 11, 1).toISOString() }))
})

test('the search box asks after typing stops, starting from the query it was opened with', async () => {
  useMainbus.getState().openFinished({ tab: 'all', query: 'Ticket 2' })
  renderWithMantine(<FinishedView />)
  expect(screen.getByRole('textbox', { name: 'Search finished tickets' })).toHaveValue('Ticket 2')
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('finished.list', { scope: 'all', query: 'Ticket 2', limit: 50 }))
  expect(await screen.findByRole('button', { name: '#2 Ticket 2' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '#3 Ticket 3' })).not.toBeInTheDocument()
})

test('the empty states differ by tab', async () => {
  all = []
  useMainbus.getState().openFinished({ tab: 'archived' })
  renderWithMantine(<FinishedView />)
  expect(await screen.findByText('Nothing is archived yet.')).toBeInTheDocument()
  await userEvent.type(screen.getByRole('textbox', { name: 'Search finished tickets' }), 'zzz')
  expect(await screen.findByText('No finished tickets match.')).toBeInTheDocument()
})

test('Show more asks for the page after the last row and adds it', async () => {
  all = Array.from({ length: 60 }, (_, i) => row(60 - i, `2026-11-15T12:00:${String(59 - i).padStart(2, '0')}.000Z`))
  renderWithMantine(<FinishedView />)
  await screen.findByRole('button', { name: '#60 Ticket 60' })
  expect(screen.getByText('Showing 50 of 60')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Show 10 more' }))
  expect(await screen.findByRole('button', { name: '#1 Ticket 1' })).toBeInTheDocument()
  expect(mockInvoke).toHaveBeenCalledWith('finished.list', { scope: 'all', before: { finishedAt: '2026-11-15T12:00:10.000Z', number: 11 }, limit: 50 })
  expect(screen.queryByRole('button', { name: /^Show \d+ more/ })).not.toBeInTheDocument()
})

test('Restore on an archived row on All keeps the row, drops the button, announces it and focuses the title', async () => {
  renderWithMantine(<FinishedView />)
  await screen.findByRole('button', { name: '#3 Ticket 3' })
  await userEvent.click(screen.getByRole('button', { name: 'Restore #3 Ticket 3' }))
  expect(mockInvoke).toHaveBeenCalledWith('ticket.unarchive', ['t3'])
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Restore #3 Ticket 3' })).not.toBeInTheDocument())
  expect(screen.getByRole('button', { name: '#3 Ticket 3' })).toBeInTheDocument()
  expect(useMainbus.getState().announcement?.text).toBe('Restored #3 Ticket 3 to the board')
  await vi.waitFor(() => expect(screen.getByRole('button', { name: '#3 Ticket 3' })).toHaveFocus())
})

test('on the Archived tab a restored row leaves and focus goes to the next row, then to the search box', async () => {
  useMainbus.getState().openFinished({ tab: 'archived' })
  renderWithMantine(<FinishedView />)
  await screen.findByRole('button', { name: '#3 Ticket 3' })
  await userEvent.click(screen.getByRole('button', { name: 'Restore #3 Ticket 3' }))
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: '#3 Ticket 3' })).not.toBeInTheDocument())
  await vi.waitFor(() => expect(screen.getByRole('button', { name: '#2 Ticket 2' })).toHaveFocus())
  await userEvent.click(screen.getByRole('button', { name: 'Restore #2 Ticket 2' }))
  await screen.findByText('Nothing is archived yet.')
  expect(screen.getByRole('textbox', { name: 'Search finished tickets' })).toHaveFocus()
})

test('the selection bar offers Restore to board only for archived rows, and restores only those', async () => {
  renderWithMantine(<FinishedView />)
  await screen.findByRole('button', { name: '#4 Ticket 4' })
  expect(screen.queryByText(/selected/)).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select #4 Ticket 4' }))
  expect(screen.getByText('1 selected')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Restore to board' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select #3 Ticket 3' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select #2 Ticket 2' }))
  expect(screen.getByText('3 selected')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Restore to board' }))
  expect(mockInvoke).toHaveBeenCalledWith('ticket.unarchive', ['t3', 't2'])
  expect(useMainbus.getState().announcement?.text).toBe('Restored 2 tickets to the board')
  await vi.waitFor(() => expect(screen.getByText('1 selected')).toBeInTheDocument())
})

test('Clear empties the selection and moves focus to the first checkbox', async () => {
  renderWithMantine(<FinishedView />)
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Select #3 Ticket 3' }))
  await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
  expect(screen.queryByText(/selected/)).not.toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'Select #4 Ticket 4' })).toHaveFocus()
})

test('opening a row opens the ticket; its tab, search and filters are kept when coming back; the back link returns to the board', async () => {
  renderWithMantine(<FinishedView />)
  await userEvent.click(await screen.findByRole('button', { name: '#2 Ticket 2' }))
  expect(useMainbus.getState()).toMatchObject({ currentTicketId: 't2', finishedOpen: true, finishedTab: 'all' })
  await userEvent.click(screen.getByRole('button', { name: /board$/ }))
  expect(useMainbus.getState().finishedOpen).toBe(false)
})

test('Archive older… opens the dialog that counts and archives Done tickets by age', async () => {
  const base = mockInvoke.getMockImplementation() as (c: string, ...a: unknown[]) => Promise<unknown>
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'archive.countOlder') return 3
    if (command === 'archive.olderThan') return { id: 'b1', workspaceId: 'w', kind: 'bulk', olderThanDays: args[0], count: 3, createdAt: '' }
    return base(command, ...args)
  })
  renderWithMantine(<FinishedView />)
  await userEvent.click(await screen.findByRole('button', { name: 'Archive older…' }))
  expect(await screen.findByText('3 Done tickets reached Done more than 14 days ago.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Archive 3 tickets' }))
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('archive.olderThan', 14))
})

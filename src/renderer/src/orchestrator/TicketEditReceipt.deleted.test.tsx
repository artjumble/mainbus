import { screen } from '@testing-library/react'
import type { TicketEdit } from '../../../shared/domain'
import type { ThreadEvent } from '../../../shared/events'
import { useMainbus } from '../store'
import { renderWithMantine } from '../test-utils'
import { PendingEditReceipt } from '../thread/Thread'
import { TicketEditReceipt } from './TicketEditReceipt'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), isSetupRequired: () => false }))
vi.mock('../navigation', () => ({ navigateTo: vi.fn(async () => {}) }))
const initial = useMainbus.getState()

const EVENT: Extract<ThreadEvent, { kind: 'ticket_edited' }> = {
  kind: 'ticket_edited',
  editId: 'e1',
  workspaceId: 'ws1',
  workspace: 'mainbus',
  ticket: { id: 't71', number: 71, title: 'Run settings' }
}
const EDIT: TicketEdit = {
  id: 'e1',
  ticketId: 't71',
  workspaceId: 'ws1',
  number: 71,
  at: '2026-11-06T10:00:00.000Z',
  fields: ['spec'],
  before: { spec: 'a' },
  after: { spec: 'b' },
  intentAdded: [],
  undoneAt: null
} as unknown as TicketEdit

beforeEach(() => useMainbus.setState(initial, true))

describe('the receipt of an edit to a deleted ticket', () => {
  test('a loaded edit keeps its text but has no link and no Undo', () => {
    useMainbus.setState({ deletedTickets: { t71: 71 } })
    renderWithMantine(<TicketEditReceipt event={EVENT} edit={EDIT} />)
    expect(screen.getByText('#71 (deleted)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '#71' })).not.toBeInTheDocument()
  })

  test('a live ticket still has Undo', () => {
    renderWithMantine(<TicketEditReceipt event={EVENT} edit={EDIT} />)
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
  })

  test('an edit that is not loaded shows a loader, or for a deleted ticket a line with no Undo', () => {
    const { unmount } = renderWithMantine(<PendingEditReceipt ticketId="t71" number={71} />)
    expect(screen.getByRole('status', { name: 'Loading the edit' })).toBeInTheDocument()
    unmount()
    useMainbus.setState({ deletedTickets: { t71: 71 } })
    renderWithMantine(<PendingEditReceipt ticketId="t71" number={71} />)
    expect(screen.getByText('Updated #71 (deleted)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })
})

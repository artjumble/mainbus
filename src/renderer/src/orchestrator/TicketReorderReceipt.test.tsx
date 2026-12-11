import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { TicketReorder } from '../../../shared/domain'
import type { ThreadEvent } from '../../../shared/events'
import { invoke } from '../api'
import { expectNoAxeViolations, renderWithMantine } from '../test-utils'
import { TicketReorderReceipt } from './TicketReorderReceipt'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), isSetupRequired: () => false }))
const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>

beforeEach(() => {
  mockInvoke.mockReset()
})

const EVENT: Extract<ThreadEvent, { kind: 'tickets_reordered' }> = {
  kind: 'tickets_reordered',
  reorderId: 'r1',
  workspaceId: 'ws1',
  workspace: 'mainbus',
  column: 'ready'
}

const REORDER: TicketReorder = {
  id: 'r1',
  workspaceId: 'ws1',
  column: 'ready',
  at: '2026-12-10T10:00:00.000Z',
  placement: 'top',
  moved: [
    { id: 't3', number: 3, title: 'Third', from: 5, to: 1 },
    { id: 't1', number: 1, title: 'First', from: 1, to: 2 }
  ],
  before: [],
  after: [],
  nextUp: { before: 2, after: 3 },
  undoneAt: null
}

const receipt = () => document.querySelector('[data-event="tickets_reordered"]')!

test('says what moved and where, and that unattended mode would now start another ticket', async () => {
  const { container } = renderWithMantine(<TicketReorderReceipt event={EVENT} reorder={REORDER} />)
  expect(receipt().textContent).toContain('Reordered Ready in mainbus: moved #3, #1 to the top')
  expect(screen.getByTestId('reorder-next-up')).toHaveTextContent('Unattended mode would now start #3 next, not #2.')
  await expectNoAxeViolations(container)
})

test('has no unattended line when the order does not change what starts next, and says so for an empty Ready', () => {
  const { rerender } = renderWithMantine(<TicketReorderReceipt event={EVENT} reorder={{ ...REORDER, nextUp: null }} />)
  expect(screen.queryByTestId('reorder-next-up')).not.toBeInTheDocument()
  rerender(<TicketReorderReceipt event={EVENT} reorder={{ ...REORDER, nextUp: { before: 2, after: null } }} />)
  expect(screen.getByTestId('reorder-next-up')).toHaveTextContent('nothing to start')
})

test('words a block placed next to a ticket, and a Backlog reorder', () => {
  renderWithMantine(<TicketReorderReceipt event={{ ...EVENT, column: 'backlog' }} reorder={{ ...REORDER, column: 'backlog', placement: { after: 4 }, nextUp: null }} />)
  expect(receipt().textContent).toContain('Reordered Backlog in mainbus: moved #3, #1 after #4')
})

test('Show changes lists each moved ticket with its old and new place', async () => {
  renderWithMantine(<TicketReorderReceipt event={EVENT} reorder={REORDER} />)
  const toggle = screen.getByRole('button', { name: 'Show changes' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText(/Third/)).not.toBeInTheDocument()
  await userEvent.click(toggle)
  const lines = Array.from((await screen.findByTestId('reorder-changes')).querySelectorAll('p')).map((p) => p.textContent)
  expect(lines).toEqual(['#3 Third: 5th → 1st', '#1 First: 1st → 2nd'])
})

test('Undo asks the engine to undo this reorder', async () => {
  mockInvoke.mockResolvedValue({ ...REORDER, undoneAt: '2026-12-10T10:01:00.000Z' })
  renderWithMantine(<TicketReorderReceipt event={EVENT} reorder={REORDER} />)
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(mockInvoke).toHaveBeenCalledWith('ticket.undoReorder', 'r1')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test("a refused Undo shows the engine's reason on the receipt", async () => {
  mockInvoke.mockRejectedValue(new Error("Error invoking remote method 'engine:invoke': Error: Can't undo: Ready's order was changed since"))
  renderWithMantine(<TicketReorderReceipt event={EVENT} reorder={REORDER} />)
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(await screen.findByRole('alert')).toHaveTextContent("Can't undo: Ready's order was changed since")
  expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
})

test('once undone it says so and has no Undo or unattended line', () => {
  renderWithMantine(<TicketReorderReceipt event={EVENT} reorder={{ ...REORDER, undoneAt: '2026-12-10T10:01:00.000Z' }} />)
  expect(receipt().textContent).toContain('Undone: reordered Ready in mainbus (was moved #3, #1 to the top)')
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  expect(screen.queryByTestId('reorder-next-up')).not.toBeInTheDocument()
})

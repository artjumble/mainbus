import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Column } from '../../../shared/domain'
import { useMainbus } from '../store'
import { makeTicket, renderWithMantine, workspace } from '../test-utils'
import { Board } from './Board'

// No dnd-kit mock here: this runs the real DndContext, sensors and draggables.
vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))

const initial = useMainbus.getState()

/** Presses on the card, moves the pointer past the drag threshold, and reports whether the card is being dragged: its preview is in the drag overlay. */
async function dragBy(title: RegExp): Promise<boolean> {
  const card = screen.getByRole('button', { name: title })
  await userEvent.pointer([
    { keys: '[MouseLeft>]', target: card, coords: { clientX: 10, clientY: 10 } },
    { target: card, coords: { clientX: 60, clientY: 60 } },
    { target: card, coords: { clientX: 120, clientY: 120 } }
  ])
  return document.querySelector('[data-drag-preview]') !== null
}

test.each([
  ['backlog', 'not_started'],
  ['review', 'ready_for_review']
] as const)('a card in %s can be picked up', async (column, phase) => {
  useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, tickets: [makeTicket({ title: 'Drag me' }, { column, phase })] }, true)
  renderWithMantine(<Board />)
  expect(await dragBy(/Drag me/)).toBe(true)
})

test.each([
  ['in_progress', 'implementing'],
  ['needs_you', 'waiting_on_you']
] as const)('a card in %s cannot be picked up by pointer', async (column, phase) => {
  const ticket = makeTicket({ title: 'Drag me' }, { column, phase })
  useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, tickets: [ticket] }, true)
  renderWithMantine(<Board />)
  expect(await dragBy(/Drag me/)).toBe(false)
})

test.each([
  ['in_progress', 'implementing'],
  ['needs_you', 'waiting_on_you']
] as const)('a card of yours in %s can be picked up by pointer', async (column, phase) => {
  const ticket = makeTicket({ title: 'Drag me', owner: 'human' }, { column, phase })
  useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, tickets: [ticket] }, true)
  renderWithMantine(<Board />)
  expect(await dragBy(/Drag me/)).toBe(true)
})

test('a card whose move the engine has not answered cannot be picked up', async () => {
  const ticket = makeTicket({ title: 'Drag me' }, { column: 'review', phase: 'ready_for_review' })
  useMainbus.setState(
    { ...initial, workspace, workspaceLoaded: true, tickets: [ticket], pendingMoves: { [ticket.id]: 'in_progress' } },
    true
  )
  renderWithMantine(<Board />)
  expect(await dragBy(/Drag me/)).toBe(false)
})

const COLUMN_IDS = ['backlog', 'ready', 'in_progress', 'review']

/**
 * jsdom has no layout: give each column (its grid cell and its lane) a rectangle, side by side, and every other
 * element none.
 */
function layOutColumns(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const labelled = this.getAttribute('aria-labelledby') ?? this.querySelector(':scope > section[aria-labelledby]')?.getAttribute('aria-labelledby') ?? null
    const at = labelled ? COLUMN_IDS.indexOf(labelled.replace('column-', '')) : -1
    if (at >= 0) return new DOMRect(at * 240, 0, 220, 600)
    // The drag overlay's box is the held card's own.
    const held = this.hasAttribute('data-drag-preview') ? this : this.querySelector(':scope > [data-drag-preview]')
    const heldId = held?.querySelector('[data-ticket-card]')?.getAttribute('data-ticket-card')
    const original = heldId ? document.querySelector<HTMLElement>(`[data-ticket-id="${heldId}"]`) : null
    if (original) return original.getBoundingClientRect()
    // A card sits in its column, 10 px from the left.
    const column = this.closest('section')?.getAttribute('aria-labelledby')
    const inColumn = column ? COLUMN_IDS.indexOf(column.replace('column-', '')) : -1
    return inColumn >= 0 ? new DOMRect(inColumn * 240 + 10, 50, 200, 80) : new DOMRect(0, 0, 0, 0)
  })
}

/**
 * Resolves once a click on the page reaches its target. dnd-kit's pointer sensor, when it lets go of a drag, keeps a
 * document-level listener that swallows clicks for 50 ms more. An earlier test's drag (dragBy holds the mouse down)
 * is let go of by the Escape of the next test, so a click in the test after it can be swallowed.
 */
async function untilClicksReachPage(): Promise<void> {
  await vi.waitFor(() => {
    let reached = false
    const probe = (): void => void (reached = true)
    document.addEventListener('click', probe)
    document.body.click()
    document.removeEventListener('click', probe)
    expect(reached).toBe(true)
  })
}

describe('moving a card by keyboard', () => {
  // jsdom has no scrollIntoView, which dnd-kit calls when a keyboard drag starts.
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => vi.restoreAllMocks())

  const handle = (n: number): HTMLElement => screen.getByRole('button', { name: `Move ticket #${n}` })
  const announced = (): string => document.body.querySelector('[id^="DndLiveRegion-"]')?.textContent ?? ''

  function show(): ReturnType<typeof makeTicket> {
    const ticket = makeTicket({ title: 'Drag me' }, { column: 'backlog' })
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [ticket] }, true)
    return ticket
  }

  test('Space on the handle picks the card up and announces it, and Escape cancels, announced', async () => {
    const ticket = show()
    renderWithMantine(<Board />)
    handle(ticket.number).focus()
    await userEvent.keyboard(' ')
    await vi.waitFor(() => expect(announced()).toBe(`Picked up ticket #${ticket.number} Drag me.`))
    await userEvent.keyboard('{Escape}')
    await vi.waitFor(() => expect(announced()).toMatch(/canceled; it stays where it was/))
  })

  test.each([['in_progress'], ['needs_you']] as const)('a card in %s has no handle and Space picks nothing up', async (column) => {
    const ticket = makeTicket({ title: 'Drag me' }, { column })
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [ticket] }, true)
    renderWithMantine(<Board />)
    expect(screen.queryByRole('button', { name: `Move ticket #${ticket.number}` })).not.toBeInTheDocument()
    expect(document.body.querySelector('[aria-roledescription="draggable"]')).toBeNull()
    screen.getByRole('button', { name: /Drag me/ }).focus()
    await userEvent.keyboard(' ')
    expect(announced()).toBe('')
  })

  test('Enter on the title opens the ticket and does not pick the card up', async () => {
    const ticket = show()
    renderWithMantine(<Board />)
    screen.getByRole('button', { name: /Drag me/ }).focus()
    await untilClicksReachPage()
    await userEvent.keyboard('{Enter}')
    expect(useMainbus.getState().currentTicketId).toBe(ticket.id)
    expect(announced()).toBe('')
  })

  test('the handle has the name Move ticket #N, which does not carry the title', () => {
    const ticket = show()
    renderWithMantine(<Board />)
    expect(handle(ticket.number).getAttribute('aria-label')).not.toMatch(/Drag me/)
  })

  test('Space, Arrow Right, Space moves the card to the next column that takes drops', async () => {
    const ticket = show()
    const move = vi.fn().mockResolvedValue('moved')
    useMainbus.setState({ moveTicket: move })
    layOutColumns()
    renderWithMantine(<Board />)
    handle(ticket.number).focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(announced()).toMatch(/is over Ready/))
    await userEvent.keyboard(' ')
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(ticket.id, 'ready'))
    expect(announced()).toMatch(/moved to position 1 of 1 in Ready/)
  })

  /** Picks the user's own card up in Backlog and carries it `steps` lanes to the right. */
  async function carryYours(steps: number, column: Column = 'backlog'): Promise<{ ticket: ReturnType<typeof makeTicket>; move: ReturnType<typeof vi.fn>; proposeStart: ReturnType<typeof vi.fn> }> {
    const ticket = makeTicket({ title: 'Drag me', owner: 'human' }, { column })
    const move = vi.fn().mockResolvedValue('moved')
    const proposeStart = vi.fn()
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [ticket], proposeStart, moveTicket: move }, true)
    layOutColumns()
    renderWithMantine(<Board />)
    handle(ticket.number).focus()
    await userEvent.keyboard(' ')
    if (steps > 0) await userEvent.keyboard('{ArrowRight}'.repeat(steps))
    return { ticket, move, proposeStart }
  }

  test('a card of yours dropped on In progress moves there and proposes nothing', async () => {
    const { ticket, move, proposeStart } = await carryYours(2)
    await vi.waitFor(() => expect(announced()).toMatch(/is over In progress./))
    expect(announced()).not.toMatch(/proposes/)
    await userEvent.keyboard(' ')
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(ticket.id, 'in_progress'))
    expect(proposeStart).not.toHaveBeenCalled()
  })

  test('a card of yours is carried to Review and dropped there', async () => {
    const { ticket, move } = await carryYours(3)
    await vi.waitFor(() => expect(announced()).toMatch(/is over Review/))
    await userEvent.keyboard(' ')
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(ticket.id, 'review'))
  })

  test('a card of yours goes from Review to In progress by Arrow Left', async () => {
    const { ticket, move } = await carryYours(0, 'review')
    await userEvent.keyboard('{ArrowLeft}')
    await vi.waitFor(() => expect(announced()).toMatch(/is over In progress/))
    await userEvent.keyboard(' ')
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(ticket.id, 'in_progress'))
  })

  test('an agent card carried right skips Review', async () => {
    const ticket = makeTicket({ title: 'Drag me' }, { column: 'in_progress', phase: 'implementing', agentStatus: 'working' })
    const other = makeTicket({ title: 'Other' }, { column: 'ready' })
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [ticket, other] }, true)
    layOutColumns()
    renderWithMantine(<Board />)
    handle(other.number).focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(announced()).toMatch(/is over In progress/))
    await userEvent.keyboard('{ArrowRight}')
    expect(announced()).not.toMatch(/Review/)
  })

  test('a card of yours in In progress can be picked up by keyboard and carried out', async () => {
    const ticket = makeTicket({ title: 'Drag me', owner: 'human' }, { column: 'in_progress' })
    const move = vi.fn().mockResolvedValue('moved')
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [ticket], moveTicket: move }, true)
    layOutColumns()
    renderWithMantine(<Board />)
    handle(ticket.number).focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowLeft}')
    await vi.waitFor(() => expect(announced()).toMatch(/is over Ready/))
    await userEvent.keyboard(' ')
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(ticket.id, 'ready'))
  })

  test('the card menu of a ticket of yours offers every other lane, and no Move to In progress…', async () => {
    const ticket = makeTicket({ title: 'Mine', owner: 'human' }, { column: 'ready' })
    const other = makeTicket({ title: 'Theirs' }, { column: 'ready' })
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [ticket, other] }, true)
    renderWithMantine(<Board />)
    fireEvent.contextMenu(screen.getByRole('button', { name: /Mine/ }))
    for (const lane of ['Backlog', 'In progress', 'Review', 'Done']) {
      expect(await screen.findByRole('menuitem', { name: `Move to ${lane}` })).toBeInTheDocument()
    }
    expect(screen.queryByRole('menuitem', { name: 'Move to In progress…' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Move to Needs you' })).not.toBeInTheDocument()
  })

  test('the card menu of an agent ticket still offers Backlog, Done and the proposal, and no Needs you or Review', async () => {
    const other = makeTicket({ title: 'Theirs' }, { column: 'ready' })
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [other] }, true)
    renderWithMantine(<Board />)
    fireEvent.contextMenu(screen.getByRole('button', { name: /Theirs/ }))
    expect(await screen.findByRole('menuitem', { name: 'Move to Backlog' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Move to Done' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Move to In progress…' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Move to Needs you' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Move to Review' })).not.toBeInTheDocument()
  })

  test('the lane a card is over is highlighted, over its fill, and goes back to the fill after', async () => {
    const ticket = show()
    layOutColumns()
    renderWithMantine(<Board />)
    const ready = screen.getByRole('region', { name: 'Ready' })
    expect(ready.style.background).toContain('--mainbus-surface-sunken')
    handle(ticket.number).focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}')
    await vi.waitFor(() => expect(ready.style.background).toContain('--mantine-color-working-0'))
    await userEvent.keyboard('{Escape}')
    await vi.waitFor(() => expect(ready.style.background).toContain('--mainbus-surface-sunken'))
  })

  test('the board clips sideways, before, during and after a carry, so a card carried past its edge grows no scrollbar', async () => {
    const ticket = show()
    layOutColumns()
    renderWithMantine(<Board />)
    const board = screen.getByRole('region', { name: 'Ready' }).parentElement!.parentElement!
    expect(board.style.overflowX).toBe('clip')
    handle(ticket.number).focus()
    await userEvent.keyboard(' ')
    expect(board.style.overflowX).toBe('clip')
    await userEvent.keyboard('{Escape}')
    expect(board.style.overflowX).toBe('clip')
  })

  test('Arrow Right skips the columns that take no drops', async () => {
    const ticket = show()
    layOutColumns()
    renderWithMantine(<Board />)
    handle(ticket.number).focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    await vi.waitFor(() => expect(announced()).toMatch(/is over In progress, which proposes starting it/))
  })

})

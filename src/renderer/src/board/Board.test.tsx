import type { DragEndEvent } from '@dnd-kit/core'
import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke } from '../api'
import { useMainbus } from '../store'
import { expectNoAxeViolations, makeTicket, renderWithMantine, workspace } from '../test-utils'
import type { NeedsYouItem } from '../../../shared/needsYou'
import { Board, gridStyle } from './Board'

// Capture the drag handler so a test can call it the way dnd-kit would.
let onDragEnd: (e: DragEndEvent) => void = () => {}
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    DndContext: (props: { onDragEnd?: (e: DragEndEvent) => void; children?: React.ReactNode }) => {
      onDragEnd = props.onDragEnd ?? (() => {})
      return <>{props.children}</>
    },
    // There is no DndContext to monitor or to hold an overlay here.
    useDndMonitor: () => undefined,
    DragOverlay: () => null
  }
})
vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
/** The commands sent so far, not counting the header's read of the branches (it runs whenever a board shows). */
const calls = (): unknown[][] => mockInvoke.mock.calls.filter(([command]) => command !== 'workspace.branches')
const initial = useMainbus.getState()

function drag(id: string, overId: string | null): void {
  const event = { active: { id }, over: overId === null ? null : { id: overId } } as unknown as DragEndEvent
  act(() => onDragEnd(event))
}

beforeEach(() => {
  mockInvoke.mockReset()
  mockInvoke.mockResolvedValue({ tickets: [] })
})

function showBoard(...tickets: ReturnType<typeof makeTicket>[]): void {
  useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, tickets }, true)
}

test('Board renders four lanes in order with counts, and no Needs you or Done lane', () => {
  showBoard(
    makeTicket({}, { column: 'backlog' }),
    makeTicket({}, { column: 'backlog' }),
    makeTicket({}, { column: 'ready' }),
    makeTicket({}, { column: 'review', phase: 'ready_for_review' })
  )
  renderWithMantine(<Board />)

  const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
  expect(headings).toEqual(['Backlog', 'Ready', 'In progress', 'Review'])

  const counts = ['Backlog', 'Ready', 'In progress', 'Review'].map((name) =>
    within(screen.getByRole('region', { name })).getByTestId('column-count').textContent
  )
  expect(counts).toEqual(['2', '1', '0', '1'])
})

test('clicking a card opens that ticket', async () => {
  const ticket = makeTicket({ title: 'Open me' })
  showBoard(ticket)
  renderWithMantine(<Board />)
  await userEvent.click(screen.getByRole('button', { name: /Open me/ }))
  expect(useMainbus.getState().currentTicketId).toBe(ticket.id)
})

test.each(['in_progress', 'needs_you'] as const)('a %s card still opens on click, has no drag handle, only a Delete… menu, and a drop of it moves nothing', async (column) => {
  const ticket = makeTicket({ title: 'Open me' }, { column })
  showBoard(ticket)
  renderWithMantine(<Board />)
  expect(screen.queryByRole('button', { name: `Move ticket #${ticket.number}` })).not.toBeInTheDocument()
  drag(ticket.id, 'ready')
  drag(ticket.id, 'done')
  expect(calls()).toEqual([])
  const title = screen.getByRole('button', { name: /Open me/ })
  fireEvent.contextMenu(title)
  // Leaving these lanes stops the agent, so the menu holds no moves: only Delete….
  expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Delete…'])
  await userEvent.keyboard('{Escape}')
  await userEvent.click(title)
  expect(useMainbus.getState().currentTicketId).toBe(ticket.id)
})

test('dragging a card from Backlog to Ready calls ticket.move', async () => {
  const ticket = makeTicket({}, { column: 'backlog' })
  showBoard(ticket)
  renderWithMantine(<Board />)
  drag(ticket.id, 'ready')
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('ticket.move', ticket.id, 'ready'))
})

test('a drop on a column that takes no manual drops, or on nothing, moves nothing', () => {
  const ticket = makeTicket({}, { column: 'backlog' })
  showBoard(ticket)
  renderWithMantine(<Board />)
  drag(ticket.id, 'needs_you')
  drag(ticket.id, 'review')
  drag(ticket.id, null)
  drag(ticket.id, 'backlog') // already there
  expect(calls()).toEqual([])
})

test.each(['backlog', 'ready'] as const)('dragging a %s card into In progress proposes a start and leaves the card where it is', async (column) => {
  const ticket = makeTicket({}, { column })
  showBoard(ticket)
  mockInvoke.mockResolvedValue({ id: 'p1' })
  renderWithMantine(<Board />)
  drag(ticket.id, 'in_progress')
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('ticket.proposeStart', ticket.id))
  expect(mockInvoke).not.toHaveBeenCalledWith('ticket.move', expect.anything(), expect.anything())
  await vi.waitFor(() => expect(useMainbus.getState().revealedProposal).toEqual({ id: 'p1', n: 1 }))
  expect(useMainbus.getState().pendingMoves).toEqual({})
  expect(within(screen.getByRole('region', { name: column === 'backlog' ? 'Backlog' : 'Ready' })).getByRole('button', { name: /^Ticket/ })).toBeInTheDocument()
  expect(within(screen.getByRole('region', { name: 'In progress' })).getByTestId('column-count').textContent).toBe('0')
})

test.each(['review', 'needs_you', 'in_progress'] as const)('dragging a %s card into In progress does nothing', (column) => {
  const ticket = makeTicket({}, column === 'review' ? { column, phase: 'ready_for_review' } : { column })
  showBoard(ticket)
  renderWithMantine(<Board />)
  drag(ticket.id, 'in_progress')
  expect(calls()).toEqual([])
})

test('an engine refusal of the start proposal shows a notification', async () => {
  const ticket = makeTicket({}, { column: 'backlog' })
  showBoard(ticket)
  mockInvoke.mockRejectedValue(new Error('ticket: #1 is already running'))
  renderWithMantine(<Board />)
  drag(ticket.id, 'in_progress')
  expect(await screen.findByText(/already running/)).toBeInTheDocument()
  expect(useMainbus.getState().revealedProposal).toBeNull()
})

test('moving a ticket with uncommitted work to Done shows a notification', async () => {
  const ticket = makeTicket({}, { column: 'review', phase: 'ready_for_review' })
  showBoard(ticket)
  mockInvoke.mockResolvedValue('dirty')
  renderWithMantine(<Board />)
  drag(ticket.id, 'done')
  expect(
    await screen.findByText(
      'This ticket has uncommitted changes in its folder. Ask the Implementer to commit them first.'
    )
  ).toBeInTheDocument()
  // Nothing moved: the card is still in Review.
  expect(within(screen.getByRole('region', { name: 'Review' })).getByText(ticket.title)).toBeInTheDocument()
  // The Done link counts nothing yet.
  expect(screen.queryByText(/^Done \d+ · Archive/)).not.toBeInTheDocument()
})

test('moving a ticket whose folder needs a decision to Done tells the user to answer it', async () => {
  const ticket = makeTicket({}, { column: 'review', phase: 'ready_for_review' })
  showBoard(ticket)
  mockInvoke.mockResolvedValue('asked')
  renderWithMantine(<Board />)
  drag(ticket.id, 'done')
  expect(
    await screen.findByText("This ticket's folder is no longer a git worktree. Open the ticket to decide whether to delete it.")
  ).toBeInTheDocument()
  expect(within(screen.getByRole('region', { name: 'Review' })).getByText(ticket.title)).toBeInTheDocument()
})

test('a rejected move shows the engine message', async () => {
  const ticket = makeTicket({}, { column: 'backlog' })
  showBoard(ticket)
  mockInvoke.mockRejectedValue(new Error("Error invoking remote method 'engine:invoke': Error: ticket has an open run"))
  renderWithMantine(<Board />)
  drag(ticket.id, 'ready')
  expect(await screen.findByText('ticket has an open run')).toBeInTheDocument()
})

test('a successful move refreshes the board', async () => {
  const ticket = makeTicket({}, { column: 'backlog' })
  showBoard(ticket)
  mockInvoke.mockImplementation(async (command: string) => (command === 'ticket.move' ? 'moved' : { tickets: [] }))
  renderWithMantine(<Board />)
  drag(ticket.id, 'ready')
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('board.get'))
})

describe('a move shows at once', () => {
  /** A `ticket.move` that answers only when the test says so, like a worktree removal that takes seconds. */
  function slowMove(board: () => ReturnType<typeof makeTicket>[]): {
    settle: (answer: 'moved' | 'dirty' | Error) => Promise<void>
  } {
    let answer: (value: 'moved' | 'dirty' | Error) => void = () => {}
    const pending = new Promise<'moved' | 'dirty' | Error>((resolve) => {
      answer = resolve
    })
    mockInvoke.mockImplementation(async (command: string) => {
      if (command !== 'ticket.move') return { tickets: board() }
      const value = await pending
      if (value instanceof Error) throw value
      return value
    })
    return {
      settle: async (value) => {
        await act(async () => {
          answer(value)
          await pending
        })
      }
    }
  }

  const column = (name: string): HTMLElement => screen.getByRole('region', { name })

  const doneLink = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-done-link]')

  /** Moves a card to Done from its menu: Done is no lane, so this is the only way. */
  async function moveToDone(title: RegExp): Promise<void> {
    screen.getByRole('button', { name: title }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move to Done' }))
  }

  test('a Review card moved to Done leaves its lane at once and counts in the Done link, cleaning up, before the engine answers', async () => {
    const ticket = makeTicket({ title: 'Ship me' }, { column: 'review', phase: 'ready_for_review' })
    let engineBoard = [ticket]
    showBoard(ticket)
    const move = slowMove(() => engineBoard)
    renderWithMantine(<Board />)

    await moveToDone(/Ship me/)
    expect(within(column('Review')).queryByText('Ship me')).not.toBeInTheDocument()
    expect(doneLink()).toHaveTextContent('Done 1 · Archive 0')
    expect(screen.getByTestId('done-working')).toHaveTextContent('Cleaning up')

    // A refresh while the engine still says Review (a board.changed, say) does not put the card back.
    await act(() => useMainbus.getState().refreshBoard())
    expect(within(column('Review')).queryByText('Ship me')).not.toBeInTheDocument()

    // Once the engine moved it, the board agrees and the marker goes.
    engineBoard = [{ ...ticket, manualColumn: 'done', state: { ...ticket.state, column: 'done', phase: 'done' } }]
    await move.settle('moved')
    await vi.waitFor(() => expect(screen.queryByTestId('done-working')).not.toBeInTheDocument())
    expect(doneLink()).toHaveTextContent('Done 1 · Archive 0')
    expect(useMainbus.getState().pendingMoves).toEqual({})
  })

  test('a card being moved cannot be moved again until the engine answers', async () => {
    const ticket = makeTicket({ title: 'Ship me' }, { column: 'review', phase: 'ready_for_review' })
    showBoard(ticket)
    slowMove(() => [ticket])
    renderWithMantine(<Board />)

    drag(ticket.id, 'done')
    drag(ticket.id, 'backlog')
    expect(calls()).toHaveLength(1)
  })

  test('a dirty worktree sends the card back to Review with the notice', async () => {
    const ticket = makeTicket({ title: 'Ship me' }, { column: 'review', phase: 'ready_for_review' })
    showBoard(ticket)
    const move = slowMove(() => [ticket])
    renderWithMantine(<Board />)

    drag(ticket.id, 'done')
    expect(doneLink()).toHaveTextContent('Done 1')
    await move.settle('dirty')
    expect(await screen.findByText("Can't move this ticket yet")).toBeInTheDocument()
    expect(within(column('Review')).getByText('Ship me')).toBeInTheDocument()
    expect(doneLink()).toBeNull()
  })

  test('a refused move sends the card back with the engine message', async () => {
    const ticket = makeTicket({ title: 'Ship me' }, { column: 'review', phase: 'ready_for_review' })
    showBoard(ticket)
    const move = slowMove(() => [ticket])
    renderWithMantine(<Board />)

    drag(ticket.id, 'done')
    expect(doneLink()).toHaveTextContent('Done 1')
    await move.settle(new Error("Error invoking remote method 'engine:invoke': Error: The agent is still working on this ticket; stop it first"))
    expect(await screen.findByText('The agent is still working on this ticket; stop it first')).toBeInTheDocument()
    expect(within(column('Review')).getByText('Ship me')).toBeInTheDocument()
    expect(doneLink()).toBeNull()
  })

  test.each([
    ['backlog', 'Backlog', 'ready', 'Ready'],
    ['ready', 'Ready', 'backlog', 'Backlog']
  ] as const)('a move from %s to %s shows at once too, without the cleanup marker', async (from, fromTitle, to, toTitle) => {
    const ticket = makeTicket({ title: 'Plan me' }, { column: from })
    showBoard(ticket)
    slowMove(() => [ticket])
    renderWithMantine(<Board />)

    drag(ticket.id, to)
    expect(within(column(toTitle)).getByText('Plan me')).toBeInTheDocument()
    expect(within(column(fromTitle)).queryByText('Plan me')).not.toBeInTheDocument()
    expect(screen.queryByText('Cleaning up…')).not.toBeInTheDocument()
  })

  test('the card menu moves optimistically too', async () => {
    const ticket = makeTicket({ title: 'Menu me' }, { column: 'review', phase: 'ready_for_review' })
    showBoard(ticket)
    slowMove(() => [ticket])
    renderWithMantine(<Board />)
    await moveToDone(/Menu me/)
    expect(doneLink()).toHaveTextContent('Done 1 · Archive 0')
    expect(screen.getByTestId('done-working')).toBeInTheDocument()
    expect(document.activeElement).toBe(doneLink())
  })
})

describe('moving a card without dragging', () => {
  test('a Backlog card menu offers Move to In progress…, which proposes a start', async () => {
    const ticket = makeTicket({ title: 'Menu me' }, { column: 'backlog' })
    showBoard(ticket)
    mockInvoke.mockResolvedValue({ id: 'p1' })
    renderWithMantine(<Board />)
    screen.getByRole('button', { name: /Menu me/ }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move to In progress…' }))
    await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('ticket.proposeStart', ticket.id))
    expect(mockInvoke).not.toHaveBeenCalledWith('ticket.move', expect.anything(), expect.anything())
  })

  test('Shift+F10 on a focused card opens a menu, and Done moves the ticket', async () => {
    const ticket = makeTicket({ title: 'Menu me' }, { column: 'review', phase: 'ready_for_review' })
    showBoard(ticket)
    mockInvoke.mockImplementation(async (command: string) => (command === 'ticket.move' ? 'moved' : { tickets: [ticket] }))
    renderWithMantine(<Board />)
    screen.getByRole('button', { name: /Menu me/ }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move to Done' }))
    await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('ticket.move', ticket.id, 'done'))
  })

  test.each([['Escape', '{Escape}'], ['choosing an item', null]])('focus goes back to the card after the menu closes by %s', async (_how, key) => {
    const ticket = makeTicket({ title: 'Menu me' })
    showBoard(ticket)
    mockInvoke.mockImplementation(async (command: string) => (command === 'ticket.move' ? 'moved' : { tickets: [ticket] }))
    renderWithMantine(<Board />)
    const title = screen.getByRole('button', { name: /Menu me/ })
    title.focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    const item = await screen.findByRole('menuitem', { name: 'Move to Ready' })
    if (key) await userEvent.keyboard(key)
    else await userEvent.click(item)
    // The card may have moved column, which makes it a new element.
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /Menu me/ })).toHaveFocus())
  })

  test('the context-menu key and a right-click open it too', async () => {
    const ticket = makeTicket({ title: 'Menu me' })
    showBoard(ticket)
    renderWithMantine(<Board />)
    const card = screen.getByRole('button', { name: /Menu me/ })
    card.focus()
    await userEvent.keyboard('{ContextMenu}')
    expect(await screen.findByRole('menuitem', { name: 'Move to Ready' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await vi.waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Move to Ready' })).not.toBeInTheDocument())
    await userEvent.pointer({ keys: '[MouseRight]', target: card })
    expect(await screen.findByRole('menuitem', { name: 'Move to Ready' })).toBeInTheDocument()
  })

  test('the menu offers Backlog, Ready and Done, minus where the card already is', async () => {
    showBoard(makeTicket({ title: 'Menu me' }, { column: 'ready' }))
    renderWithMantine(<Board />)
    screen.getByRole('button', { name: /Menu me/ }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    expect(await screen.findByRole('menuitem', { name: 'Move to Backlog' })).toBeEnabled()
    expect(screen.getByRole('menuitem', { name: 'Move to Done' })).toBeEnabled()
    expect(screen.getByRole('menuitem', { name: 'Move to Ready' })).toBeDisabled()
  })

  test('a plain click still opens the ticket and does not open the menu', async () => {
    const ticket = makeTicket({ title: 'Menu me' })
    showBoard(ticket)
    renderWithMantine(<Board />)
    await userEvent.click(screen.getByRole('button', { name: /Menu me/ }))
    expect(useMainbus.getState().currentTicketId).toBe(ticket.id)
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument()
  })
})

test('the header has no settings button: the rail opens the Settings window', () => {
  showBoard()
  renderWithMantine(<Board />)
  expect(screen.queryByRole('button', { name: 'Workspace settings' })).not.toBeInTheDocument()
})

function searchBox(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Search tickets' })
}

describe('search', () => {
  test.each([
    ['MacIntel', 'Search tickets (⌘K)'],
    ['Win32', 'Search tickets (Ctrl+K)']
  ])('the hint on %s is %s', (platform, hint) => {
    vi.stubGlobal('navigator', { platform, userAgent: platform })
    try {
      showBoard(makeTicket({ number: 1, title: 'A' }, { column: 'backlog' }))
      renderWithMantine(<Board />)
      expect(searchBox()).toHaveAttribute('placeholder', hint)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  function showSearchable(): void {
    const login = makeTicket(
      { number: 12, title: 'Fix login', labels: ['auth'], intent: [{ text: 'Users cannot sign in', at: '2026-10-30T00:00:00.000Z' }] },
      { column: 'backlog' }
    )
    const docs = makeTicket(
      { number: 34, title: 'Add docs', labels: ['writing'], intent: [{ text: 'Explain the setup', at: '2026-10-30T00:00:00.000Z' }] },
      { column: 'ready' }
    )
    showBoard(login, docs)
  }

  test('columns keep their order and empty ones say No matches; the count follows the filter', async () => {
    showSearchable()
    renderWithMantine(<Board />)
    await userEvent.type(searchBox(), 'docs')
    expect(screen.getByRole('button', { name: /Add docs/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Fix login/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Backlog',
      'Ready',
      'In progress',
      'Review'
    ])
    expect(within(screen.getByRole('region', { name: 'Backlog' })).getByText('No matches')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Backlog' })).getByTestId('column-count')).toHaveTextContent('0')
    expect(within(screen.getByRole('region', { name: 'Ready' })).getByTestId('column-count')).toHaveTextContent('1')
    expect(screen.getAllByText('No matches')).toHaveLength(3)
  })

  test('the clear button and Escape reset the filter', async () => {
    showSearchable()
    renderWithMantine(<Board />)
    await userEvent.type(searchBox(), 'docs')
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(searchBox()).toHaveValue('')
    expect(screen.getByRole('button', { name: /Fix login/ })).toBeInTheDocument()

    await userEvent.type(searchBox(), 'docs{Escape}')
    expect(searchBox()).toHaveValue('')
    expect(screen.queryByText('No matches')).not.toBeInTheDocument()
  })

  test('Ctrl+K and / focus the box when no input has focus, and / is not typed into it', async () => {
    showSearchable()
    renderWithMantine(<Board />)
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(searchBox()).toHaveFocus()
    searchBox().blur()
    await userEvent.keyboard('/')
    expect(searchBox()).toHaveFocus()
    expect(searchBox()).toHaveValue('')
  })

  test('/ does not steal focus from another input', async () => {
    showSearchable()
    renderWithMantine(
      <>
        <Board />
        <textarea aria-label="Other" />
      </>
    )
    await userEvent.click(screen.getByRole('textbox', { name: 'Other' }))
    await userEvent.keyboard('a/b')
    expect(screen.getByRole('textbox', { name: 'Other' })).toHaveValue('a/b')
    expect(searchBox()).not.toHaveFocus()
  })

  test('the filter resets when the focused workspace changes', async () => {
    showSearchable()
    useMainbus.setState({ search: 'docs' })
    mockInvoke.mockImplementation(async (command: string) => {
      if (command === 'workspace.get') return { ...workspace, id: 'other' }
      if (command === 'board.get') return { tickets: [] }
      return { on: false, status: { kind: 'off' } }
    })
    await act(() => useMainbus.getState().reloadFocused())
    expect(useMainbus.getState().search).toBe('')
  })
})

describe('the Mine / Agents\' / All filter', () => {
  beforeEach(() => localStorage.clear())
  function showMixed(): void {
    showBoard(
      makeTicket({ number: 1, title: 'Mine one', owner: 'human' }, { column: 'backlog' }),
      makeTicket({ number: 2, title: 'Agent one' }, { column: 'backlog' }),
      makeTicket({ number: 3, title: 'Agent two' }, { column: 'ready' })
    )
  }
  const option = (name: string): HTMLElement => screen.getByRole('radio', { name })
  const shown = (): string => screen.getByTestId('filter-announcer').textContent ?? ''

  test('each option narrows the board and the count is announced', async () => {
    showMixed()
    renderWithMantine(<Board />)
    expect(shown()).toBe('')
    await userEvent.click(option('Mine'))
    expect(screen.getByRole('button', { name: /Mine one/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Agent one/ })).not.toBeInTheDocument()
    expect(shown()).toBe('Showing 1 of 3 tickets')
    await userEvent.click(option("Agents'"))
    expect(screen.queryByRole('button', { name: /Mine one/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Agent two/ })).toBeInTheDocument()
    expect(shown()).toBe('Showing 2 of 3 tickets')
    await userEvent.click(option('All'))
    expect(screen.getByRole('button', { name: /Mine one/ })).toBeInTheDocument()
    expect(shown()).toBe('')
  })

  test('it is operable with the arrow keys', async () => {
    showMixed()
    renderWithMantine(<Board />)
    option('All').focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(option("Agents'")).toBeChecked()
  })

  test('it is remembered for the workspace', async () => {
    showMixed()
    const first = renderWithMantine(<Board />)
    await userEvent.click(option('Mine'))
    first.unmount()
    renderWithMantine(<Board />)
    expect(option('Mine')).toBeChecked()
    expect(screen.queryByRole('button', { name: /Agent one/ })).not.toBeInTheDocument()
  })

  test('it combines with search', async () => {
    showMixed()
    renderWithMantine(<Board />)
    await userEvent.click(option("Agents'"))
    await userEvent.type(searchBox(), 'two')
    expect(screen.getByRole('button', { name: /Agent two/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Agent one/ })).not.toBeInTheDocument()
    expect(shown()).toBe('Showing 1 of 3 tickets')
    await userEvent.clear(searchBox())
    await userEvent.type(searchBox(), 'Mine')
    expect(screen.queryByRole('button', { name: /Mine one/ })).not.toBeInTheDocument()
    expect(shown()).toBe('Showing 0 of 3 tickets')
  })

  test('has no axe violations', async () => {
    showMixed()
    renderWithMantine(<Board />)
    await expectNoAxeViolations()
  })
})

describe('lanes', () => {
  const lanes = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-lane]')]

  /** jsdom has no layout: what makes every lane the same height is the layout's styles, checked here; the e2e measures it. */
  function expectEqualHeight(board: HTMLElement): void {
    expect(board.style.display).toBe('grid')
    expect(board.style.alignItems).toBe('stretch')
    // One row as tall as the board area under the header; the board neither grows with its cards nor shrinks below a floor.
    expect(board.style.flex).toBe('1 1 0px')
    expect(board.style.gridTemplateRows).toBe('minmax(0, 1fr)')
    expect(board.style.minHeight).toBe('240px')
    expect(board.parentElement!.style.flex).toBe('1 1 0px')
  }

  test('every lane fills the board in a cell of its own, and its list scrolls on its own below the title', () => {
    showBoard(makeTicket({}, { column: 'backlog' }), makeTicket({}, { column: 'review', phase: 'ready_for_review' }))
    useMainbus.setState({ archivedCount: 1 })
    renderWithMantine(<Board />)
    expect(lanes().map((l) => l.getAttribute('aria-labelledby'))).toEqual([
      'column-backlog',
      'column-ready',
      'column-in_progress',
      'column-review'
    ])
    expectEqualHeight(lanes()[0].parentElement!.parentElement!)
    for (const lane of lanes()) {
      expect(lane.style.display).toBe('flex')
      expect(lane.style.flexDirection).toBe('column')
      expect(lane.style.flex).toBe('1 1 0px')
      const scrollers = lane.querySelectorAll<HTMLElement>('[data-lane-scroll]')
      expect(scrollers).toHaveLength(1)
      expect(scrollers[0]!.style.overflowY).toBe('auto')
      // The title row is outside the scroller, so it stays at the top.
      expect(scrollers[0]!).not.toContainElement(within(lane).getByRole('heading', { level: 3 }))
    }
    const review = screen.getByRole('region', { name: 'Review' })
    expect(review.querySelector('[data-lane-scroll]')).toContainElement(within(review).getByRole('button', { name: /Done/ }))
  })

  test('an empty lane is a 120 px track with its hint, the others share the rest', () => {
    showBoard(makeTicket({}, { column: 'backlog' }), makeTicket({}, { column: 'review', phase: 'ready_for_review' }))
    renderWithMantine(<Board />)
    const tracks = lanes()[0].parentElement!.parentElement!.style.gridTemplateColumns
    expect(tracks).toBe('minmax(180px, 1fr) 120px 120px minmax(180px, 1fr)')
    expect(within(screen.getByRole('region', { name: 'Ready' })).getByText('Drop a ticket here to queue it')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'In progress' })).getByText('Drop a ticket here to start it')).toBeInTheDocument()
    expect(gridStyle({ backlog: 1, ready: 0, in_progress: 0, review: 1 }).gridTemplateColumns).toBe(tracks)
  })

  test('lane titles are sentence case at 15 px bold, not uppercase', () => {
    showBoard(makeTicket({}, { column: 'backlog' }))
    renderWithMantine(<Board />)
    for (const name of ['Backlog', 'In progress']) {
      const h = within(screen.getByRole('region', { name })).getByRole('heading', { level: 3 })
      expect(h.style.textTransform).toBe('')
      expect(h.style.fontSize).toContain('0.9375rem')
      expect(h.style.fontWeight).toBe('700')
    }
  })

  test('lanes have no outline and square corners, a fill of their own, while cards keep their border and shadow', () => {
    showBoard(
      makeTicket({ title: 'Plain' }, { column: 'backlog' }),
      makeTicket({ title: 'Waiting' }, { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' })
    )
    renderWithMantine(<Board />)
    for (const lane of lanes()) {
      expect(lane).not.toHaveAttribute('data-with-border')
      expect(lane.style.border).toBe('')
      expect(lane.style.borderTop).toBe('')
      expect(lane.style.borderBottom).toBe('')
      expect(lane.style.getPropertyValue('--paper-radius')).toMatch(/^0(px|rem)?$/)
    }
    const fill = (name: string): string => screen.getByRole('region', { name }).style.background
    for (const name of ['Backlog', 'Ready', 'In progress', 'Review']) expect(fill(name)).toContain('--mainbus-surface-sunken')

    const card = (title: string): HTMLElement => screen.getByRole('button', { name: title }).closest<HTMLElement>('[data-ticket-card]')!
    for (const title of ['Plain', 'Waiting']) {
      expect(card(title)).toHaveAttribute('data-with-border')
      expect(card(title).style.getPropertyValue('--paper-shadow')).not.toBe('')
    }
    expect(card('Plain').style.border).toContain('--mainbus-color-card-border')
    expect(card('Waiting').style.border).toContain('--mainbus-attention-border')
  })

  test("the empty board's placeholder lanes are equal height too, with the lanes' look, and the message lies over them", () => {
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [] }, true)
    renderWithMantine(<Board />)
    expect(lanes()).toHaveLength(4)
    expectEqualHeight(lanes()[0].parentElement!)
    for (const lane of lanes()) {
      expect(lane).not.toHaveAttribute('data-with-border')
      expect(lane.style.border).toBe('')
    }
    expect(screen.getByText(/No tickets in .* yet/).closest('[data-board-empty]')).toHaveAttribute('data-with-border')
  })

  test("the empty board has the real board's fills and, with no counts, its full tracks", () => {
    showBoard(makeTicket({}, { column: 'backlog' }))
    const real = renderWithMantine(<Board />)
    const realFills = lanes().map((l) => l.style.background)
    real.unmount()

    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [] }, true)
    renderWithMantine(<Board />)
    const empty = lanes()
    expect(empty[0].parentElement!.style.gridTemplateColumns).toBe(gridStyle().gridTemplateColumns)
    expect(empty.map((l) => l.style.background)).toEqual(realFills)
  })
})

describe('empty states', () => {
  test('a workspace with no tickets shows No tickets yet with both actions and no header New ticket', async () => {
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [] }, true)
    renderWithMantine(<Board />)
    expect(screen.getByText(/No tickets in .* yet/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'New ticket' })).toHaveLength(1)
    expect(screen.queryByRole('textbox', { name: 'Search tickets' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Ask orchestrator to draft tickets' }))
    expect(useMainbus.getState().orchestratorPrefill?.text).toBe('Draft tickets for ')

    await userEvent.click(screen.getByRole('button', { name: 'New ticket' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  test('the empty state waits for the first board read', () => {
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, tickets: [] }, true)
    renderWithMantine(<Board />)
    expect(screen.queryByText(/No tickets in .* yet/)).not.toBeInTheDocument()
  })

  test('an empty column has a hint of its own', () => {
    showBoard(makeTicket({}, { column: 'backlog' }))
    renderWithMantine(<Board />)
    expect(within(screen.getByRole('region', { name: 'Review' })).getByText('Finished work waits here for you')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Backlog' })).queryByText('New tickets land here')).not.toBeInTheDocument()
  })
})

describe('Done: no lane, a link, and search', () => {
  const shipped = (title: string, number?: number): ReturnType<typeof makeTicket> =>
    makeTicket({ title, ...(number ? { number } : {}) }, { column: 'done', phase: 'done' })
  const doneLink = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-done-link]')

  test('there is no Done lane and no Done card on the board', () => {
    showBoard(shipped('Old work'), makeTicket({ title: 'Fresh' }, { column: 'backlog' }))
    renderWithMantine(<Board />)
    expect(screen.queryByRole('region', { name: 'Done' })).not.toBeInTheDocument()
    expect(screen.queryByText('Old work')).not.toBeInTheDocument()
  })

  test('Review ends with Done N · Archive N, which opens Finished tickets', async () => {
    showBoard(shipped('Old work'), shipped('Older work'), makeTicket({ title: 'Look' }, { column: 'review', phase: 'ready_for_review' }))
    useMainbus.setState({ archivedCount: 3 })
    renderWithMantine(<Board />)
    expect(within(screen.getByRole('region', { name: 'Review' })).getByRole('button', { name: 'Done 2 · Archive 3' })).toBe(doneLink())
    await userEvent.click(doneLink()!)
    expect(useMainbus.getState()).toMatchObject({ finishedOpen: true, finishedQuery: '', finishedTab: 'board' })
  })

  test('the link counts every Done ticket whatever the filters, and is gone when both counts are 0', () => {
    showBoard(shipped('Old work'))
    const { unmount } = renderWithMantine(<Board />)
    act(() => useMainbus.getState().setSearch('nothing like it'))
    expect(doneLink()).toHaveTextContent('Done 1 · Archive 0')
    unmount()
    act(() => useMainbus.getState().setSearch(''))
    showBoard(makeTicket({}, { column: 'backlog' }))
    renderWithMantine(<Board />)
    expect(doneLink()).toBeNull()
  })

  test('a search offers the Done tickets it matches as links, three at most', async () => {
    showBoard(shipped('Login one', 1), shipped('Login two', 2), shipped('Login three', 3), shipped('Login four', 4), makeTicket({ title: 'Other' }, { column: 'backlog' }))
    renderWithMantine(<Board />)
    expect(screen.queryByTestId('done-hint')).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Search tickets' }), 'Login')
    const hint = screen.getByTestId('done-hint')
    expect(hint).toHaveTextContent('Done: #1 Login one, #2 Login two, #3 Login three and 1 more')
    await userEvent.click(within(hint).getByRole('button', { name: '#2 Login two' }))
    expect(useMainbus.getState().currentTicketId).toBe(useMainbus.getState().tickets.find((t) => t.number === 2)!.id)
  })

  test('Enter on a #N search that names exactly one Done ticket opens it; typing alone does not', async () => {
    const old = shipped('Old work', 12)
    showBoard(old, makeTicket({ title: 'Other' }, { column: 'backlog' }))
    renderWithMantine(<Board />)
    const box = screen.getByRole('textbox', { name: 'Search tickets' })
    await userEvent.type(box, '#12')
    expect(useMainbus.getState().currentTicketId).toBeNull()
    await userEvent.type(box, '{Enter}')
    expect(useMainbus.getState().currentTicketId).toBe(old.id)
  })

  test('has no axe violations', async () => {
    showBoard(shipped('Old work'), makeTicket({}, { column: 'backlog' }))
    useMainbus.setState({ archivedCount: 1 })
    renderWithMantine(<Board />)
    await expectNoAxeViolations()
  })
})

describe('Backlog shows five cards, then Show N more', () => {
  const seven = (): ReturnType<typeof makeTicket>[] =>
    Array.from({ length: 7 }, (_, i) => makeTicket({ number: i + 1, title: `Card ${i + 1}` }, { column: 'backlog' }))
  const backlog = (): HTMLElement => screen.getByRole('region', { name: 'Backlog' })

  test('shows the first five, toggles to all and back, and counts all seven', async () => {
    showBoard(...seven())
    renderWithMantine(<Board />)
    expect(within(backlog()).getAllByRole('button', { name: /^Card \d/ })).toHaveLength(5)
    expect(within(backlog()).getByTestId('column-count')).toHaveTextContent('7')
    await userEvent.click(within(backlog()).getByRole('button', { name: 'Show 2 more' }))
    expect(within(backlog()).getAllByRole('button', { name: /^Card \d/ })).toHaveLength(7)
    await userEvent.click(within(backlog()).getByRole('button', { name: 'Show fewer' }))
    expect(within(backlog()).getAllByRole('button', { name: /^Card \d/ })).toHaveLength(5)
  })

  test('five cards or fewer have no link; a search shows every match', async () => {
    showBoard(...seven().slice(0, 5))
    const { unmount } = renderWithMantine(<Board />)
    expect(screen.queryByRole('button', { name: /^Show / })).not.toBeInTheDocument()
    unmount()
    showBoard(...seven())
    renderWithMantine(<Board />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Search tickets' }), 'Card')
    expect(within(backlog()).getAllByRole('button', { name: /^Card \d/ })).toHaveLength(7)
    expect(screen.queryByRole('button', { name: /^Show / })).not.toBeInTheDocument()
  })

  test('a card dropped below the fifth shown Backlog card goes above the sixth, not to the very bottom', () => {
    const cards = seven()
    const incoming = makeTicket({ number: 9, title: 'Incoming' }, { column: 'ready' })
    showBoard(...cards, incoming)
    mockInvoke.mockResolvedValue('moved')
    renderWithMantine(<Board />)
    const event = {
      active: { id: incoming.id, rect: { current: { translated: { top: 100000, height: 10 } } } },
      over: { id: 'backlog' }
    } as unknown as DragEndEvent
    act(() => onDragEnd(event))
    expect(mockInvoke).toHaveBeenCalledWith('ticket.move', incoming.id, 'backlog', cards[5]!.id)
  })

  test('moving a card into Backlog from its menu opens the lane so the card shows', async () => {
    const cards = seven()
    const mine = makeTicket({ number: 8, title: 'Arrives' }, { column: 'ready' })
    showBoard(...cards, mine)
    mockInvoke.mockImplementation(async (command: string) => (command === 'ticket.move' ? 'moved' : { tickets: [...cards, { ...mine, manualColumn: 'backlog', state: { ...mine.state, column: 'backlog' } }] }))
    renderWithMantine(<Board />)
    screen.getByRole('button', { name: /Arrives/ }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move to Backlog' }))
    await vi.waitFor(() => expect(within(screen.getByRole('region', { name: 'Backlog', hidden: true })).getByText('Arrives')).toBeInTheDocument())
  })
})

describe('the header rows', () => {
  test('row 1 has the name, path, fleet text, Unattended and New ticket; row 2 the search then All / Mine / Agents\'', () => {
    useMainbus.setState({
      ...initial,
      workspace,
      workspaceLoaded: true,
      tickets: [makeTicket({}, { column: 'backlog' })],
      workspaces: [
        { ...workspace, active: true, needsYou: 1, working: 2, waiting: 2, idle: 0 },
        { ...workspace, id: 'w2', name: 'other', active: true, needsYou: 0, working: 1, waiting: 0, idle: 3 }
      ]
    }, true)
    renderWithMantine(<Board />)
    const main = screen.getByTestId('board-header-main')
    const filters = screen.getByTestId('board-filter-row')
    expect(main.compareDocumentPosition(filters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(main).getByRole('heading', { level: 2, name: workspace.name })).toBeInTheDocument()
    expect(within(main).getByText(workspace.repoPath)).toBeInTheDocument()
    expect(within(main).getByText('3 working · 3 idle')).toHaveAttribute('data-fleet')
    expect(within(main).getByRole('switch', { name: 'Unattended' })).toBeInTheDocument()
    expect(within(main).getByRole('button', { name: 'New ticket' })).toBeInTheDocument()
    expect(within(filters).getByRole('textbox', { name: 'Search tickets' })).toBeInTheDocument()
    const labels = within(filters).getAllByRole('radio').map((r) => r.getAttribute('value'))
    expect(labels).toEqual(['all', 'mine', 'agents'])
    expect(screen.queryByText(/local tickets|just added/)).not.toBeInTheDocument()
  })
})

describe('no Needs you lane; the inbox above the lanes', () => {
  const board = (): HTMLElement => screen.getByRole('region', { name: 'In progress' }).parentElement!.parentElement!
  const waiting = (title: string): ReturnType<typeof makeTicket> =>
    makeTicket({ title }, { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' })
  const item = (n: number): NeedsYouItem => ({
    kind: 'question',
    id: `d${n}`,
    decisionId: `d${n}`,
    workspaceId: 'w1',
    ticketId: `t${n}`,
    number: n,
    title: 'Which database?',
    role: 'Planner',
    createdAt: new Date().toISOString(),
    actions: ['option', 'reply', 'later'],
    question: 'Which one?',
    options: ['SQLite'],
    recommended: 0
  })

  const realMatchMedia = window.matchMedia
  afterEach(() => {
    window.matchMedia = realMatchMedia
  })

  test('a ticket waiting on an agent request shows in In progress, and nothing is a Needs you lane', () => {
    const backlog = makeTicket({}, { column: 'backlog' })
    showBoard(backlog, waiting('Which database?'))
    renderWithMantine(<Board />)
    expect(screen.queryByRole('heading', { level: 3, name: 'Needs you' })).not.toBeInTheDocument()
    const inProgress = screen.getByRole('region', { name: 'In progress' })
    expect(within(inProgress).getByText('Which database?')).toBeInTheDocument()
    expect(within(inProgress).getByTestId('column-count')).toHaveTextContent('1')
    expect(board().style.gridTemplateColumns).toBe(gridStyle({ backlog: 1, ready: 0, in_progress: 1, review: 0 }).gridTemplateColumns)
  })

  test('a stored Needs you lane on a ticket of the user shows in In progress too, and a move into it shows there', () => {
    const mine = makeTicket({ title: 'Mine', owner: 'human' }, { column: 'needs_you', phase: 'not_started', agentStatus: null })
    showBoard(mine)
    renderWithMantine(<Board />)
    expect(within(screen.getByRole('region', { name: 'In progress' })).getByText('Mine')).toBeInTheDocument()
    act(() => useMainbus.setState({ pendingMoves: { [mine.id]: 'needs_you' } }))
    expect(within(screen.getByRole('region', { name: 'In progress' })).getByText('Mine')).toBeInTheDocument()
  })

  test('a card waiting on the user has no Answer button: the inbox answers', () => {
    showBoard(waiting('Which database?'))
    renderWithMantine(<Board />)
    expect(screen.queryByRole('button', { name: 'Answer' })).not.toBeInTheDocument()
  })

  test('the inbox shows its cards with the count while items wait, and one quiet line when none do', () => {
    showBoard(makeTicket({}, { column: 'backlog' }))
    useMainbus.setState({ needsYou: [item(1), item(2)] })
    const { unmount } = renderWithMantine(<Board />)
    expect(screen.getByRole('heading', { level: 3, name: 'Needs you · 2' })).toBeInTheDocument()
    unmount()
    useMainbus.setState({ needsYou: [] })
    renderWithMantine(<Board />)
    expect(screen.getByText('Nothing needs you')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 3, name: /Needs you/ })).not.toBeInTheDocument()
  })

  test.each([
    [false, /grid-template-columns 150ms/],
    [true, /^none$/]
  ])('with reduced motion %s, the width change is %s', (reduce, transition) => {
    window.matchMedia = ((query: string) => ({
      matches: reduce && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null
    })) as unknown as typeof window.matchMedia
    showBoard(makeTicket({}, { column: 'backlog' }))
    renderWithMantine(<Board />)
    expect(board().style.transition).toMatch(transition)
  })

  test('has no axe violations with the inbox full or empty', async () => {
    const backlog = makeTicket({}, { column: 'backlog' })
    showBoard(backlog)
    renderWithMantine(<Board />)
    await expectNoAxeViolations()
    act(() => useMainbus.setState({ tickets: [backlog, waiting('Which database?')], needsYou: [item(1)] }))
    await expectNoAxeViolations()
  })
})

describe('accessibility', () => {
  test('a board with cards in every column has no axe violations', async () => {
    showBoard(
      makeTicket({}, { column: 'backlog' }),
      makeTicket({}, { column: 'ready' }),
      makeTicket({}, { column: 'in_progress', phase: 'implementing', agentStatus: 'working' }),
      makeTicket({}, { column: 'review', phase: 'ready_for_review' }),
      makeTicket({}, { column: 'done', phase: 'done' })
    )
    renderWithMantine(<Board />)
    await expectNoAxeViolations()
  })

  test('the empty board, no matches and the New ticket modal have no axe violations', async () => {
    useMainbus.setState({ ...initial, workspace, workspaceLoaded: true, boardLoaded: true, tickets: [] }, true)
    const { unmount } = renderWithMantine(<Board />)
    await expectNoAxeViolations()
    await userEvent.click(screen.getAllByRole('button', { name: 'New ticket' })[0]!)
    await expectNoAxeViolations()
    unmount()

    showBoard(makeTicket({ title: 'Alpha' }))
    renderWithMantine(<Board />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Search tickets' }), 'zzz')
    expect(screen.getAllByText('No matches').length).toBeGreaterThan(0)
    await expectNoAxeViolations()
  })

  test('the card menu has no axe violations', async () => {
    showBoard(makeTicket({ title: 'Alpha' }))
    renderWithMantine(<Board />)
    await userEvent.click(screen.getByRole('button', { name: /Alpha/ }), { pointerEventsCheck: 0 })
    screen.getByRole('button', { name: /Alpha/ }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await screen.findByRole('menuitem', { name: 'Move to Ready' })
    await expectNoAxeViolations()
  })
})

describe('Merge… in the card menu', () => {
  test('a Review card with a branch offers Merge…, which opens the dialog', async () => {
    const ticket = makeTicket({ title: 'Merge me', branch: 'mainbus/4-merge-me' }, { column: 'review', phase: 'ready_for_review' })
    showBoard(ticket)
    mockInvoke.mockImplementation(async (command: string) =>
      command === 'ticket.mergePreview'
        ? { ok: false, reason: 'Your checkout (/repo) has uncommitted changes: a.txt', suggest: 'commit_or_stash' }
        : { tickets: [ticket] }
    )
    renderWithMantine(<Board />)
    screen.getByRole('button', { name: /Merge me/ }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Merge…' }))
    await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('ticket.mergePreview', ticket.id))
    expect(await screen.findByText(/has uncommitted changes: a\.txt/)).toBeInTheDocument()
  })

  test('only a Review card with a branch has it', async () => {
    const backlog = makeTicket({ title: 'Not yet', branch: 'mainbus/5-not-yet' }, { column: 'backlog' })
    showBoard(backlog)
    mockInvoke.mockResolvedValue({ tickets: [backlog] })
    renderWithMantine(<Board />)
    screen.getByRole('button', { name: /Not yet/ }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await screen.findByRole('menuitem', { name: 'Move to Ready' })
    expect(screen.queryByRole('menuitem', { name: 'Merge…' })).not.toBeInTheDocument()
  })
})

test("the header warns when the base branch isn't on origin", async () => {
  mockInvoke.mockImplementation(async (command: string) =>
    command === 'workspace.branches'
      ? { baseBranch: 'fm/x', branches: [], defaultBranch: 'main', hasRemote: true, baseOnRemote: false }
      : { tickets: [] }
  )
  showBoard(makeTicket({}, { column: 'backlog' }))
  renderWithMantine(<Board />)
  expect(await screen.findByText("Pull requests will fail: fm/x isn't on origin")).toBeInTheDocument()
})

test('the header has no warning when the base is on origin', async () => {
  mockInvoke.mockImplementation(async (command: string) =>
    command === 'workspace.branches'
      ? { baseBranch: 'main', branches: [], defaultBranch: 'main', hasRemote: true, baseOnRemote: true }
      : { tickets: [] }
  )
  showBoard(makeTicket({}, { column: 'backlog' }))
  renderWithMantine(<Board />)
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('workspace.branches', workspace.id))
  expect(screen.queryByText(/Pull requests will fail/)).not.toBeInTheDocument()
})

describe('the header and the column titles stay in sight', () => {
  test('the header is sticky at the top, on the page ground, above the lanes', () => {
    showBoard(makeTicket({}, { column: 'backlog' }))
    renderWithMantine(<Board />)
    const header = screen.getByTestId('board-header')
    expect(header.style.position).toBe('sticky')
    expect(header.style.top).toBe('0px')
    expect(header.style.background).toContain('--mantine-color-body')
    expect(within(header).getByRole('textbox', { name: 'Search tickets' })).toBeInTheDocument()
    expect(within(header).getByRole('button', { name: 'New ticket' })).toBeInTheDocument()
  })

  test('each column title row stays above its lane\'s own scroller, on the lane fill', () => {
    showBoard(makeTicket({}, { column: 'backlog' }))
    renderWithMantine(<Board />)
    for (const name of ['Backlog', 'Ready', 'In progress', 'Review']) {
      const region = screen.getByRole('region', { name })
      let title: HTMLElement | null = within(region).getByRole('heading', { level: 3 })
      while (title && title.style.background === '') title = title.parentElement
      expect(title).not.toBeNull()
      expect(title!.style.position).not.toBe('sticky')
      expect(title!.style.background).toContain('--mainbus-surface-sunken')
      expect(title).toContainElement(within(region).getByTestId('column-count'))
      expect(region.querySelector('[data-lane-scroll]')).not.toContainElement(title)
    }
  })

  test('the columns do not scroll sideways themselves, and keep their smallest width', () => {
    const style = gridStyle()
    expect(style.overflowX).toBe('clip')
    expect(String(style.minWidth)).toContain('180px')
  })

  test('a card scrolled into view stops a little inside its lane\'s list', () => {
    showBoard(makeTicket({ title: 'Scrolled to' }, { column: 'backlog' }))
    renderWithMantine(<Board />)
    const title = screen.getByRole('button', { name: /Scrolled to/ })
    // The title is what gets focus, and takes the wrapper's margin through a variable.
    expect(title.style.scrollMarginTop).toContain('--card-scroll-margin')
    const card = title.closest<HTMLElement>('[data-ticket-id]')!
    expect(card.style.scrollMarginTop).toBe('var(--mantine-spacing-xs)')
    expect(card.style.scrollMarginBottom).toBe('var(--mantine-spacing-xs)')
    expect(card.style.getPropertyValue('--card-scroll-margin')).not.toContain('--board-header-h')
  })
})

describe('the archive on the board', () => {
  let archivedMatches: { tickets: { id: string; number: number; title: string }[]; total: number }

  beforeEach(() => {
    archivedMatches = { tickets: [], total: 0 }
    mockInvoke.mockImplementation(async (command: string) => (command === 'finished.list' ? archivedMatches : { tickets: useMainbus.getState().tickets, archived: 0 }))
  })

  test('a search says how many archived tickets match, and the link opens Finished tickets on the Archived tab with that search', async () => {
    showBoard(makeTicket({ title: 'Login page' }, { column: 'backlog' }))
    useMainbus.setState({ archivedCount: 5 })
    archivedMatches = { tickets: [{ id: 'x', number: 4, title: 'Old login' }], total: 2 }
    renderWithMantine(<Board />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Search tickets' }), 'login')
    const link = await screen.findByRole('button', { name: '2 more in Finished tickets' })
    expect(mockInvoke).toHaveBeenCalledWith('finished.list', { scope: 'archived', query: 'login', limit: 1 })
    expect(screen.getByTestId('archive-hint')).toHaveAttribute('role', 'status')
    await userEvent.click(link)
    expect(useMainbus.getState()).toMatchObject({ finishedOpen: true, finishedTab: 'archived', finishedQuery: 'login' })
  })

  test('no hint when nothing archived matches, or when nothing is archived at all', async () => {
    showBoard(makeTicket({ title: 'Login page' }, { column: 'backlog' }))
    renderWithMantine(<Board />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Search tickets' }), 'login')
    // Past the debounce: a read, if there were going to be one, has been sent.
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(mockInvoke).not.toHaveBeenCalledWith('finished.list', expect.anything())
    expect(screen.getByTestId('archive-hint')).toBeEmptyDOMElement()
  })

  test('searching #N for an archived ticket offers to open it, and Enter opens it; typing alone never does', async () => {
    showBoard(makeTicket({ title: 'Something else' }, { column: 'backlog' }))
    useMainbus.setState({ archivedCount: 5 })
    archivedMatches = { tickets: [{ id: 'arch-12', number: 12, title: 'Old login' }], total: 1 }
    renderWithMantine(<Board />)
    const box = screen.getByRole('textbox', { name: 'Search tickets' })
    await userEvent.type(box, '#12')
    expect(await screen.findByText(/#12 Old login is archived\./)).toBeInTheDocument()
    expect(useMainbus.getState().currentTicketId).toBeNull()
    await userEvent.type(box, '{Enter}')
    expect(useMainbus.getState().currentTicketId).toBe('arch-12')
  })

  test('the Open it link opens the archived ticket too', async () => {
    showBoard(makeTicket({ title: 'Something else' }, { column: 'backlog' }))
    useMainbus.setState({ archivedCount: 5 })
    archivedMatches = { tickets: [{ id: 'arch-12', number: 12, title: 'Old login' }], total: 1 }
    renderWithMantine(<Board />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Search tickets' }), '#12')
    await userEvent.click(await screen.findByRole('button', { name: 'Open it' }))
    expect(useMainbus.getState().currentTicketId).toBe('arch-12')
  })
})

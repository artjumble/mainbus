import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type CollisionDetection,
  type Over,
  type DragEndEvent
} from '@dnd-kit/core'
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Menu,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Title,
  VisuallyHidden
} from '@mantine/core'
import { useDebouncedValue, useHotkeys, useReducedMotion } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type KeyboardEventHandler,
  type ReactElement,
  type ReactNode
} from 'react'
import { baseBranchWarning } from '../../../shared/baseBranch'
import { boardLane, compareRank, isRanked } from '../../../shared/boardOrder'
import { agentsMayAct, canDropOn, lanesFor } from '../../../shared/owner'
import type { Column, FinishedTicket } from '../../../shared/domain'
import { invoke } from '../api'
import { useWorkspaceBranches } from '../workspace/useWorkspaceBranches'
import { showError } from '../notify'
import { shortcut } from '../platform'
import { useMainbus, type BoardTicket, type ManualColumn } from '../store'
import { fleetCounts } from "./fleet"
import targets from '../targets.module.css'
import { NeedsYouInbox } from './inbox/NeedsYouInbox'
import { NewTicketModal } from './NewTicketModal'
import { MergeModal } from '../ticket/MergeModal'
import { DeleteTicketModal } from '../ticket/DeleteTicketModal'
import { ArchiveNotice } from '../archive/ArchiveNotice'
import { LaneAutoScroll } from './laneScroll'
import { cardRects, laneOf, makeCoordinates, slotIn } from './reorder'
import { matchesSearch } from './search'
import { matchesOwner, OWNER_FILTERS, readOwnerFilter, writeOwnerFilter, type OwnerFilter } from './ownerFilter'
import { TicketCard } from './TicketCard'
import { UnattendedSwitch } from './UnattendedSwitch'

/** The lanes the board shows. Done has none: its tickets are reached by search, #links and the Done link. */
const LANES: { id: Column; title: string }[] = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'ready', title: 'Ready' },
  { id: 'in_progress', title: 'In progress' },
  { id: 'review', title: 'Review' }
]

/** Every column a card can be moved to, including Done, which only the menu and search reach. */
const MOVE_TARGETS: { id: Column; title: string }[] = [...LANES, { id: 'done', title: 'Done' }]

/** What an empty lane says, while nothing is searched. */
const EMPTY_HINTS: Partial<Record<Column, string>> = {
  backlog: 'New tickets land here',
  ready: 'Drop a ticket here to queue it',
  in_progress: 'Drop a ticket here to start it',
  review: 'Finished work waits here for you'
}

/** How many Backlog cards show before "Show N more". */
export const BACKLOG_SHOWN = 5

/**
 * The lanes a card takes by hand: Backlog, Ready and Done for an agent's ticket (its other lanes follow its runs; In
 * progress takes a drop too, but proposes a start), and every lane for the user's own.
 */
const menuLanes = (ticket: BoardTicket): { id: Column; title: string }[] => MOVE_TARGETS.filter((c) => lanesFor(ticket).includes(c.id))

/** An agent's ticket in In progress (or waiting on the user, which the board shows there too) has a running agent: it takes the ticket view's confirmed move. The user's own has none. */
const isLocked = (ticket: BoardTicket): boolean =>
  agentsMayAct(ticket) && (ticket.state.column === 'in_progress' || ticket.state.column === 'needs_you')

/**
 * Over which lane a dragged card is: the accepted lane under the pointer first (a card is wider than a narrow, empty
 * lane, and would overlap its neighbours as much as the lane it is over), else the one under the card's centre, then
 * the largest overlap. Which lanes accept the card depends on its owner.
 */
const collisionDetection: CollisionDetection = (args) => {
  const yours = args.active.data.current?.yours === true
  const owner = { owner: yours ? ('human' as const) : ('agent' as const) }
  const accepted = args.droppableContainers.filter((c) => canDropOn(owner, String(c.id) as Column))
  const r = args.collisionRect
  const at = args.pointerCoordinates ?? { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  const under = accepted.find((c) => {
    const d = args.droppableRects.get(c.id)
    return d !== undefined && at.x >= d.left && at.x <= d.right && at.y >= d.top && at.y <= d.bottom
  })
  if (under) return [{ id: under.id, data: { droppableContainer: under, value: 1 } }]
  return rectIntersection({ ...args, droppableContainers: accepted })
}

/** What "Ask orchestrator to draft tickets" puts in the orchestrator's message box. */
export const DRAFT_PREFILL = 'Draft tickets for '

/** An empty lane's track; the others share the rest. */
const EMPTY_TRACK = '120px'
const FULL_TRACK = 'minmax(180px, 1fr)'

/** The height of a column's title row. */
const TITLE_H = '2.5rem'
/** The least height of the lanes: a shorter window scrolls the page instead of squashing them. */
const LANES_MIN_H = '240px'

/**
 * A column's title row. It stays at the top of the lane while the lane's list scrolls under it (the list is a
 * scroller of its own). It takes the lane's padding so it spans the lane edge to edge.
 */
function laneTitle(fill: string): CSSProperties {
  const xs = 'var(--mantine-spacing-xs)'
  return {
    flex: 'none',
    background: fill,
    margin: `calc(-1 * ${xs}) calc(-1 * ${xs}) 0`,
    // Every title row starts its text at the same height: the first line sits at the top.
    padding: `calc(${xs} + 1px) calc(${xs} + 4px) 0`,
    height: TITLE_H,
    boxSizing: 'border-box'
  }
}

/**
 * The board's grid: every lane is the same height, filling the board area. An empty lane (`counts` of 0) is a narrow
 * track with a hint; the others share the rest. No counts means every lane is full.
 */
export function gridStyle(counts?: Partial<Record<Column, number>>): CSSProperties {
  const empty = LANES.map((c) => counts !== undefined && (counts[c.id] ?? 0) === 0)
  const emptyCount = empty.filter(Boolean).length
  return {
    display: 'grid',
    gridTemplateColumns: empty.map((e) => (e ? EMPTY_TRACK : FULL_TRACK)).join(' '),
    gap: 'var(--mantine-spacing-sm)',
    // The columns don't scroll sideways themselves. When they don't fit, the board area scrolls: the grid keeps its
    // smallest width.
    overflowX: 'clip',
    overflowY: 'clip',
    minWidth: `calc(${emptyCount} * ${EMPTY_TRACK} + ${LANES.length - emptyCount} * 180px + ${LANES.length - 1} * var(--mantine-spacing-sm))`,
    // The grid fills the height left under the header, and its one row is that tall: every lane is the same height,
    // and each lane's list scrolls inside it.
    flex: '1 1 0px',
    gridTemplateRows: 'minmax(0, 1fr)',
    minHeight: LANES_MIN_H,
    alignItems: 'stretch',
    // The containing block of the columns' visually hidden text, so it scrolls with the board, not the page.
    position: 'relative'
  } as CSSProperties
}

/** A lane is a fill a step away from the ground, with no outline and square corners, unlike the cards on it. */
const LANE = 'var(--mainbus-surface-sunken)'

/** A lane's fill: the working tint under a card being dragged over a lane, else the lane colour. */
const laneFill = (isOver = false): string => (isOver ? 'working.0' : LANE)

/** A lane's fill as a CSS value, for the sticky title that has to match it. */
const laneCss = (isOver = false): string => (isOver ? 'var(--mantine-color-working-0)' : LANE)

/**
 * The lanes of a board with no tickets, drawn from the same tracks and fills as the real one but inert:
 * no drop targets, no cards.
 */
function PlaceholderLanes(): ReactElement {
  return (
    <Box aria-hidden style={{ ...gridStyle(), overflowX: 'hidden', minWidth: 0 }}>
      {LANES.map((c) => (
        <Paper key={c.id} component="section" data-lane radius={0} bg={laneFill()} p="xs">
          <Group justify="space-between" align="center" wrap="nowrap" style={laneTitle(laneCss())}>
            <LaneTitle id={`empty-${c.id}`}>{c.title}</LaneTitle>
            <Text size="xs" c="dimmed" data-testid="column-count">
              0
            </Text>
          </Group>
        </Paper>
      ))}
    </Box>
  )
}

/** A lane's heading: sentence case, 15 px bold. */
function LaneTitle({ id, children }: { id: string; children: ReactNode }): ReactElement {
  return (
    <Title order={3} fz={15} fw={700} id={id}>
      {children}
    </Title>
  )
}

/**
 * What the archive holds for the board's search: how many archived tickets match, and the one a `#N` search names.
 * Read a moment after typing stops; null when nothing is searched or nothing is archived.
 */
function useArchiveHint(search: string, archivedCount: number): { total: number; exact: FinishedTicket | null } | null {
  const [debounced] = useDebouncedValue(search.trim(), 250)
  const [hint, setHint] = useState<{ query: string; total: number; exact: FinishedTicket | null } | null>(null)
  useEffect(() => {
    if (debounced === '' || archivedCount === 0) {
      setHint(null)
      return
    }
    let stale = false
    invoke('finished.list', { scope: 'archived', query: debounced, limit: 1 })
      .then((r) => {
        if (stale) return
        const exact = /^#\d+$/.test(debounced) && r.total === 1 ? (r.tickets[0] ?? null) : null
        setHint({ query: debounced, total: r.total, exact })
      })
      .catch(() => {
        if (!stale) setHint(null)
      })
    return () => {
      stale = true
    }
  }, [debounced, archivedCount])
  // A stale answer must not show for words no longer in the box.
  return hint !== null && hint.query === search.trim() ? hint : null
}

/** Where a card held over Backlog or Ready would land. */
interface DropAt {
  column: Column
  /** The card it goes above; null for the bottom. */
  before: string | null
  position: number
  total: number
}

const noop = (): void => undefined
const NO_IDS: string[] = []
const NO_TICKETS: BoardTicket[] = []

const columnTitle = (id: unknown): string => MOVE_TARGETS.find((c) => c.id === id)?.title ?? String(id)

const SCREEN_READER_INSTRUCTIONS = {
  draggable:
    'To move this ticket, press Space, then the Left or Right arrow key to choose a column, and in the first two columns the Up or Down arrow key to choose its place, then Space again to drop it. Press Escape to cancel.'
}

const ASKED_MESSAGE =
  "This ticket's folder is no longer a git worktree. Open the ticket to decide whether to delete it."

const DIRTY_MESSAGE = 'This ticket has uncommitted changes in its folder. Ask the Implementer to commit them first.'

export function Board(): ReactElement {
  const workspace = useMainbus((s) => s.workspace)
  const settingsOpen = useMainbus((s) => s.settingsPage !== null)
  const branches = useWorkspaceBranches(workspace?.id, workspace?.baseBranch, settingsOpen)
  const baseWarning = branches ? baseBranchWarning(branches) : null
  const tickets = useMainbus((s) => s.tickets)
  const openTicket = useMainbus((s) => s.openTicket)
  const pendingMoves = useMainbus((s) => s.pendingMoves)
  const pendingRanks = useMainbus((s) => s.pendingRanks)
  const move = useMainbus((s) => s.moveTicket)
  const reorder = useMainbus((s) => s.reorderTicket)
  const proposeStart = useMainbus((s) => s.proposeStart)
  const empty = useMainbus((s) => s.boardLoaded && s.tickets.length === 0)
  const search = useMainbus((s) => s.search)
  const setSearch = useMainbus((s) => s.setSearch)
  const recentlyChanged = useMainbus((s) => s.recentlyChanged)
  const askOrchestrator = useMainbus((s) => s.askOrchestrator)
  const archivedCount = useMainbus((s) => s.archivedCount)
  const openFinished = useMainbus((s) => s.openFinished)
  const archiveHint = useArchiveHint(search, archivedCount)
  const workspaces = useMainbus((s) => s.workspaces)
  const fleet = fleetCounts(workspaces)
  const [creating, setCreating] = useState(false)
  // The ticket in Review whose Merge… dialog is open.
  const [mergeTarget, setMergeTarget] = useState<BoardTicket | null>(null)
  // The card Delete… was chosen on: the dialog is held here, by id, so it outlives the card moving lanes.
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null)
  const deleteTarget = deleteTargetId === null ? null : (tickets.find((t) => t.id === deleteTargetId) ?? null)
  const setDeleteTarget = useCallback((t: BoardTicket): void => setDeleteTargetId(t.id), [])
  const [ownerFilter, setOwnerFilterState] = useState<OwnerFilter>(() => readOwnerFilter(workspace?.id))
  // Backlog shows its first few cards until "Show N more"; another workspace starts collapsed again.
  const [backlogExpanded, setBacklogExpanded] = useState(false)
  const [filterWorkspaceId, setFilterWorkspaceId] = useState(workspace?.id)
  // Another workspace has its own remembered filter.
  if (filterWorkspaceId !== workspace?.id) {
    setFilterWorkspaceId(workspace?.id)
    setOwnerFilterState(readOwnerFilter(workspace?.id))
    setBacklogExpanded(false)
  }
  const setOwnerFilter = (f: OwnerFilter): void => {
    setOwnerFilterState(f)
    writeOwnerFilter(workspace?.id, f)
  }
  // Reordering is off while anything narrows the board.
  const filtering = search.trim() !== '' || ownerFilter !== 'all'
  const filteringRef = useRef(filtering)
  filteringRef.current = filtering
  const coordinateGetter = useMemo(() => makeCoordinates(() => filteringRef.current), [])
  // A small drag distance keeps a plain click on a card a click.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter })
  )
  // What a screen reader hears after a menu action; the drag has dnd-kit's own live region.
  const [status, setStatus] = useState('')

  /**
   * Shows the card in the target column at once and asks the engine to move it; the engine refuses moves it
   * can't make (an open run, uncommitted work), and the card then goes back. One move per card at a time.
   */
  const moveTicket = useCallback(
    async (ticket: BoardTicket, target: Column, before: string | null = null): Promise<void> => {
      if (ticket.id in useMainbus.getState().pendingMoves || ticket.state.column === target) return
      // A card that lands at the bottom of Backlog must not hide behind "Show N more".
      if (target === 'backlog') setBacklogExpanded(true)
      try {
        const result = before === null ? await move(ticket.id, target) : await move(ticket.id, target, before)
        if (result === 'dirty') {
          notifications.show({ color: 'needs', title: "Can't move this ticket yet", message: DIRTY_MESSAGE })
        } else if (result === 'asked') {
          notifications.show({ color: 'needs', title: 'Mainbus needs your answer first', message: ASKED_MESSAGE })
        }
      } catch (err) {
        showError(err, "Can't move this ticket")
      }
    },
    [move]
  )

  /**
   * Dragging a Backlog or Ready card into In progress doesn't move it: it proposes starting it, in the
   * orchestrator panel. The card stays where it is until the proposal is confirmed.
   */
  const onPropose = useCallback(
    async (ticket: BoardTicket): Promise<void> => {
      const column = ticket.state.column
      if (column !== 'backlog' && column !== 'ready') return
      if (!agentsMayAct(ticket)) return
      try {
        await proposeStart(ticket.id)
      } catch (err) {
        showError(err, "Can't start this ticket")
      }
    },
    [proposeStart]
  )

  // Stable props and per-column arrays, so a refresh re-renders only the cards that changed.
  const onMove = useCallback((t: BoardTicket, to: Column) => void moveTicket(t, to), [moveTicket])
  // Backlog and Ready in the user's order (a pending rank shows a card in its new place at once); the rest as the engine sends them.
  const inColumn = useMemo(() => {
    const out = new Map<Column, BoardTicket[]>(MOVE_TARGETS.map((c) => [c.id, []]))
    for (const t of tickets) out.get(boardLane(pendingMoves[t.id] ?? t.state.column))?.push(t)
    for (const [id, list] of out) {
      if (isRanked(id)) list.sort((a, b) => compareRank({ rank: pendingRanks[a.id] ?? a.rank, number: a.number }, { rank: pendingRanks[b.id] ?? b.rank, number: b.number }))
    }
    return out
  }, [tickets, pendingMoves, pendingRanks])
  const byColumn = useMemo(
    () =>
      new Map(
        MOVE_TARGETS.map((c) => [
          c.id,
          (inColumn.get(c.id) ?? []).filter((t) => matchesOwner(t, ownerFilter) && matchesSearch(t, search))
        ])
      ),
    [inColumn, search, ownerFilter]
  )
  const shownCount = useMemo(() => LANES.reduce((n, c) => n + (byColumn.get(c.id)?.length ?? 0), 0), [byColumn])
  // Said to screen readers whenever a filter or search narrows the board; empty (nothing to say) otherwise.
  const filterStatus =
    filtering ? `Showing ${shownCount} of ${tickets.length - (inColumn.get('done')?.length ?? 0)} tickets` : ''
  // The whole order of each column, search or not, which the menu's positions and the announcements count in.
  const orderIds = useMemo(() => new Map(MOVE_TARGETS.map((c) => [c.id, (inColumn.get(c.id) ?? []).map((t) => t.id)])), [inColumn])
  const orderRef = useRef(orderIds)
  orderRef.current = orderIds
  // Backlog shows only its first cards: a drop below the last shown one goes above the first hidden one.
  const backlogCollapsed = !filtering && !backlogExpanded && (orderIds.get('backlog')?.length ?? 0) > BACKLOG_SHOWN
  const backlogCollapsedRef = useRef(backlogCollapsed)
  backlogCollapsedRef.current = backlogCollapsed
  const doneTickets = inColumn.get('done') ?? NO_TICKETS
  const doneMatches = byColumn.get('done') ?? NO_TICKETS

  /** Moves a card within its column from its menu, and says where it went. */
  const onReorder = useCallback(
    async (ticket: BoardTicket, before: string | null, position: number): Promise<void> => {
      const column = ticket.state.column
      try {
        // A card moved past the shown ones keeps Backlog open, so it stays in sight.
        if (column === 'backlog' && position > BACKLOG_SHOWN) setBacklogExpanded(true)
        await reorder(ticket.id, before)
        const total = orderRef.current.get(column)?.length ?? position
        setStatus(`#${ticket.number} moved to position ${position} of ${total} in ${columnTitle(column)}.`)
      } catch (err) {
        showError(err, "Can't reorder this ticket")
      }
    },
    [reorder]
  )
  const [drop, setDrop] = useState<DropAt | null>(null)
  const reducedMotion = useReducedMotion()
  // The empty state's New ticket button is gone once the first ticket exists, so focus can have nowhere to return to
  // after the dialog closes: once the dialog is gone and focus is on nothing, send it to the header's button.
  const closeNewTicket = useCallback((): void => {
    setCreating(false)
    const settle = (tries: number): void => {
      if (document.querySelector('[role="dialog"]') && tries > 0) {
        setTimeout(() => settle(tries - 1), 50)
        return
      }
      setTimeout(() => {
        const active = document.activeElement
        if (!active || active === document.body) newTicketRef.current?.focus()
      }, 50)
    }
    setTimeout(() => settle(20), 50)
  }, [])
  const searchRef = useRef<HTMLInputElement>(null)
  const newTicketRef = useRef<HTMLButtonElement>(null)
  const focusSearch = (): void => searchRef.current?.focus()
  useHotkeys([
    ['mod+K', focusSearch],
    ['/', focusSearch]
  ])

  /**
   * Where a card held over `over` would land: in Backlog or Ready, above which card (null for the bottom) and at what
   * position of how many (the card itself counted, as it will be after the drop). null over any other column.
   * While a search is on the order can't be changed: a card from another column goes to the bottom.
   */
  const dropFor = useCallback((active: Active, over: Over | null): DropAt | null => {
    if (!over) return null
    const column = String(over.id) as Column
    if (!isRanked(column)) return null
    const ids = orderRef.current.get(column) ?? []
    const own = ids.indexOf(String(active.id))
    const total = own >= 0 ? ids.length : ids.length + 1
    if (filteringRef.current) return { column, before: null, position: own >= 0 ? own + 1 : total, total }
    const rects = cardRects(laneOf(column), String(active.id))
    const moved = active.rect?.current?.translated
    const slot = moved ? slotIn(moved.top + moved.height / 2, rects) : rects.length
    const hidden = column === 'backlog' && backlogCollapsedRef.current && slot >= rects.length ? (ids[BACKLOG_SHOWN] ?? null) : null
    return { column, before: rects[slot]?.id ?? hidden, position: slot + 1, total }
  }, [])

  const moved = useRef(false)
  const lastSpot = useRef('')
  const announcements = useMemo<Announcements>(() => {
    const name = (id: unknown): string => {
      const t = tickets.find((x) => x.id === id)
      return t ? `ticket #${t.number} ${t.title}` : 'ticket'
    }
    const yoursOf = (id: unknown): boolean => {
      const t = tickets.find((x) => x.id === id)
      return !!t && !agentsMayAct(t)
    }
    // In progress proposes a start only for an agent's card; the user's own is simply moved there.
    const where = (id: unknown, activeId: unknown): string => {
      const title = columnTitle(id)
      return id === 'in_progress' && !yoursOf(activeId) ? `${title}, which proposes starting it` : title
    }
    const spot = (active: Active, over: Over): string | undefined => {
      const at = dropFor(active, over)
      if (!at) return undefined
      return filteringRef.current && orderRef.current.get(at.column)?.includes(String(active.id))
        ? undefined
        : `position ${at.position} of ${at.total}`
    }
    return {
      onDragStart: ({ active }) => {
        moved.current = false
        const column = tickets.find((t) => t.id === active.id)?.state.column
        lastSpot.current = `${column}:${(orderRef.current.get(column as Column) ?? []).indexOf(String(active.id)) + 1}`
        return `Picked up ${name(active.id)}.`
      },
      onDragOver: ({ active, over }) => {
        if (!over) return `${name(active.id)} is not over a column.`
        // dnd-kit reports the column the card started in right after the pick-up; that would drown "Picked up".
        if (tickets.find((t) => t.id === active.id)?.state.column === over.id && !moved.current) return undefined
        moved.current = true
        const at = spot(active, over)
        if (at) lastSpot.current = `${over.id}:${at}`
        return `${name(active.id)} is over ${where(over.id, active.id)}${at ? `, ${at}` : ''}.`
      },
      // Inside a column, only a new place is worth saying.
      onDragMove: ({ active, over }) => {
        if (!over) return undefined
        const at = spot(active, over)
        if (!at || lastSpot.current === `${over.id}:${at}`) return undefined
        lastSpot.current = `${over.id}:${at}`
        moved.current = true
        return `${name(active.id)} is over ${where(over.id, active.id)}, ${at}.`
      },
      onDragEnd: ({ active, over }) => {
        if (!over) return `${name(active.id)} was dropped outside a column and stays where it was.`
        if (over.id === 'in_progress' && !yoursOf(active.id)) {
          return `${name(active.id)} was dropped on In progress: the orchestrator panel proposes starting it.`
        }
        const t = tickets.find((x) => x.id === active.id)
        const at = dropFor(active, over)
        if (at && t) {
          if (t.state.column === at.column && filteringRef.current) {
            return `Reordering is off while a search is on; #${t.number} stays where it was.`
          }
          return `#${t.number} moved to position ${at.position} of ${at.total} in ${columnTitle(at.column)}.`
        }
        return `${name(active.id)} was dropped on ${columnTitle(over.id)}.`
      },
      onDragCancel: ({ active }) => `Moving ${name(active.id)} was canceled; it stays where it was.`
    }
  }, [tickets, dropFor])

  const onDragSpot = useCallback(
    ({ active, over }: { active: Active; over: Over | null }): void => {
      const at = over && !(filteringRef.current && orderRef.current.get(String(over.id) as Column)?.includes(String(active.id))) ? dropFor(active, over) : null
      setDrop((prev) => (prev?.column === at?.column && prev?.before === at?.before ? prev : at && { column: at.column, before: at.before, position: at.position, total: at.total }))
    },
    [dropFor]
  )

  // The columns' grid clips sideways (see gridStyle), so a card carried past the board's right edge, towards Done,
  // neither grows a scrollbar nor scrolls the board.

  // The card being dragged, shown in the drag overlay (a lane's list clips what moves inside it).
  const [activeId, setActiveId] = useState<string | null>(null)
  const activeTicket = activeId === null ? null : (tickets.find((t) => t.id === activeId) ?? null)
  // The last place a drag reported, so a lane that scrolls under a still pointer can work out the drop line again.
  const lastDrag = useRef<{ active: Active; over: Over | null } | null>(null)
  const onDragSpotTracked = useCallback(
    (e: { active: Active; over: Over | null }): void => {
      lastDrag.current = e
      onDragSpot(e)
    },
    [onDragSpot]
  )
  const onLaneScrolled = useCallback((): void => {
    if (lastDrag.current) onDragSpot(lastDrag.current)
  }, [onDragSpot])

  function onDragEnd({ active, over }: DragEndEvent): void {
    setDrop(null)
    setActiveId(null)
    lastDrag.current = null
    const target = over ? (String(over.id) as Column) : null
    const ticket = tickets.find((t) => t.id === active.id)
    if (!ticket || target === null || !over) return
    if (isLocked(ticket)) return
    const at = dropFor(active, over)
    if (lanesFor(ticket).includes(target)) {
      if (ticket.state.column !== target) void moveTicket(ticket, target, at?.before ?? null)
      else if (at && !filteringRef.current && at.position - 1 !== (orderRef.current.get(at.column) ?? []).indexOf(ticket.id)) {
        void onReorder(ticket, at.before, at.position)
      }
    } else if (target === 'in_progress' && canDropOn(ticket, 'in_progress')) void onPropose(ticket)
  }

  return (
    <Stack gap="md" px="md" pb="md" style={{ flex: '1 1 0px', minHeight: 0 }}>
      <VisuallyHidden role="status" aria-live="polite" data-testid="board-announcer">
        {status}
      </VisuallyHidden>
      <VisuallyHidden role="status" aria-live="polite" data-testid="filter-announcer">
        {filterStatus}
      </VisuallyHidden>
      {/* Stays at the top of the board area, on the page's own ground. Row 1: the workspace, the fleet, Unattended and
          New ticket. Row 2: search and the owner filter. */}
      <Stack
        gap="xs"
        data-testid="board-header"
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 5,
          background: 'var(--mantine-color-body)',
          margin: '0 calc(-1 * var(--mantine-spacing-md))',
          padding: 'var(--mantine-spacing-md) var(--mantine-spacing-md) var(--mantine-spacing-xs)'
        }}
      >
        <Group justify="space-between" align="flex-start" wrap="nowrap" data-testid="board-header-main">
          <Stack gap={0} style={{ minWidth: 0 }}>
            <Title order={2} fz={22} fw={700} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={workspace?.name ?? 'Board'}>
              {workspace?.name ?? 'Board'}
            </Title>
            {workspace && (
              <Text size="xs" c="dimmed" ff="monospace" truncate title={workspace.repoPath}>
                {workspace.repoPath}
              </Text>
            )}
            {baseWarning && (
              <Text size="xs" c="needs.7" role="status">
                {baseWarning}
              </Text>
            )}
          </Stack>
          <Group gap="md" wrap="nowrap" align="center" style={{ flexShrink: 0 }}>
            <Text size="sm" c="dimmed" data-fleet title="Agents in all workspaces" style={{ whiteSpace: 'nowrap' }}>
              {`${fleet.working} working · ${fleet.idle} idle`}
            </Text>
            <UnattendedSwitch />
            {/* The empty board offers its own New ticket button. */}
            {!empty && (
              <Button ref={newTicketRef} onClick={() => setCreating(true)}>
                New ticket
              </Button>
            )}
          </Group>
        </Group>
        {!empty && (
          <Group gap="md" align="center" data-testid="board-filter-row">
            <TextInput
              ref={searchRef}
              aria-label="Search tickets"
              placeholder={`Search tickets (${shortcut('K')})`}
              value={search}
              w={280}
              // Drawn 32 px tall inside its 44 px pointer target (see targets.module.css).
              classNames={{ wrapper: targets.compactFieldWrapper, input: targets.compactField }}
              onChange={(e) => setSearch(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setSearch('')
                // A Done or archived ticket named by number opens on Enter, not while typing: #12 comes on the way to #123.
                if (e.key === 'Enter') {
                  const number = /^#(\d+)$/.exec(search.trim())?.[1]
                  const done = number !== undefined && doneMatches.length === 1 && doneMatches[0]!.number === Number(number) ? doneMatches[0]! : null
                  if (done) {
                    e.preventDefault()
                    openTicket(done.id)
                  } else if (archiveHint?.exact) {
                    e.preventDefault()
                    openTicket(archiveHint.exact.id)
                  }
                }
              }}
              rightSection={
                search !== '' ? (
                  <CloseButton
                    size="sm"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearch('')
                      searchRef.current?.focus()
                    }}
                  />
                ) : null
              }
            />
            <SegmentedControl
              aria-label="Show tickets"
              size="md"
              // 32 px tall like the search box beside it; each option keeps a 44 px target through a transparent ::after.
              classNames={{ root: targets.compactSegmentedRoot, label: targets.compactSegmentedLabel }}
              styles={{ root: { padding: 0 } }}
              value={ownerFilter}
              onChange={(v) => setOwnerFilter(v as OwnerFilter)}
              data={OWNER_FILTERS}
            />
            <Stack gap={2} style={{ flex: '1 1 200px', minWidth: 0 }}>
              {search.trim() !== '' && doneMatches.length > 0 && (
                <Text size="xs" role="status" data-testid="done-hint">
                  Done:{' '}
                  {doneMatches.slice(0, 3).map((t, i) => (
                    <Fragment key={t.id}>
                      {i > 0 && ', '}
                      <Anchor component="button" type="button" size="xs" onClick={() => openTicket(t.id)}>
                        #{t.number} {t.title}
                      </Anchor>
                    </Fragment>
                  ))}
                  {doneMatches.length > 3 && ` and ${doneMatches.length - 3} more`}
                </Text>
              )}
              <Text size="xs" role="status" data-testid="archive-hint">
                {archiveHint?.exact ? (
                  <>
                    #{archiveHint.exact.number} {archiveHint.exact.title} is archived.{' '}
                    <Anchor component="button" type="button" size="xs" onClick={() => openTicket(archiveHint.exact!.id)}>
                      Open it
                    </Anchor>
                  </>
                ) : archiveHint && archiveHint.total > 0 ? (
                  <Anchor component="button" type="button" size="xs" onClick={() => openFinished({ tab: 'archived', query: search.trim() })}>
                    {archiveHint.total} more in Finished tickets
                  </Anchor>
                ) : null}
              </Text>
            </Stack>
          </Group>
        )}
      </Stack>

      <ArchiveNotice />

      {!empty && <NeedsYouInbox />}

      {empty ? (
        <Box pos="relative" style={{ flex: '1 1 0px', minHeight: LANES_MIN_H, display: 'flex', flexDirection: 'column' }}>
          {/* The lanes the board will have, full height, with their names: no scrolling, they share the width. */}
          <PlaceholderLanes />
          {/* The message lies over the lanes, on a surface of its own. */}
          <Center pos="absolute" inset={0} p="md">
            <Paper data-board-empty withBorder shadow="sm" radius="md" maw={460} p="md">
              <Stack align="center" gap="sm" ta="center">
                <Title order={3}>No tickets in {workspace?.name ?? 'this workspace'} yet</Title>
                <Text c="dimmed">
                  Write one yourself, or have the orchestrator read the repo and draft a starter set for you to review.
                </Text>
                <Group gap="sm" justify="center">
                  <Button onClick={() => setCreating(true)}>New ticket</Button>
                  <Button variant="default" onClick={() => askOrchestrator(DRAFT_PREFILL)}>
                    Ask orchestrator to draft tickets
                  </Button>
                </Group>
              </Stack>
            </Paper>
          </Center>
        </Box>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={collisionDetection}
          onDragEnd={onDragEnd}
          onDragStart={({ active }) => setActiveId(String(active.id))}
          onDragMove={onDragSpotTracked}
          onDragOver={onDragSpotTracked}
          onDragCancel={() => {
            setDrop(null)
            setActiveId(null)
            lastDrag.current = null
          }}
          accessibility={{ announcements, screenReaderInstructions: SCREEN_READER_INSTRUCTIONS }}
        >
          <Box
            style={{
              ...gridStyle(Object.fromEntries(LANES.map((c) => [c.id, byColumn.get(c.id)?.length ?? 0]))),
              transition: reducedMotion ? 'none' : 'grid-template-columns 150ms ease'
            }}
          >
            {LANES.map((c) => {
              const props: ColumnProps = {
                id: c.id,
                title: c.title,
                tickets: byColumn.get(c.id) ?? NO_TICKETS,
                columnIds: orderIds.get(c.id) ?? NO_IDS,
                dropBefore: drop?.column === c.id ? drop.before : undefined,
                pendingMoves,
                recentlyChanged,
                filtering,
                onOpen: openTicket,
                onMove,
                onReorder,
                onPropose,
                onMerge: setMergeTarget,
                onDelete: setDeleteTarget
              }
              return (
                <BoardColumn
                  key={c.id}
                  {...props}
                  collapsed={c.id === 'backlog' && backlogCollapsed}
                  expandable={c.id === 'backlog' && !filtering && (orderIds.get('backlog')?.length ?? 0) > BACKLOG_SHOWN}
                  onToggleMore={() => setBacklogExpanded((v) => !v)}
                  footer={
                    c.id === 'review' ? (
                      <DoneLink
                        count={doneTickets.length}
                        archived={archivedCount}
                        cleaningUp={doneTickets.some((t) => pendingMoves[t.id] === 'done')}
                        onOpen={() => openFinished()}
                      />
                    ) : undefined
                  }
                />
              )
            })}
          </Box>
          <LaneAutoScroll onScrolled={onLaneScrolled} />
          {/* The held card, above every lane: a lane's list clips what moves inside it. */}
          <DragOverlay dropAnimation={null}>
            {activeTicket && (
              <div aria-hidden inert data-drag-preview>
                <TicketCard
                  ticket={activeTicket}
                  onOpen={noop}
                  handle={
                    <ActionIcon variant="subtle" color="gray" size="xs" tabIndex={-1} style={{ cursor: 'grabbing' }}>
                      <span aria-hidden>⠿</span>
                    </ActionIcon>
                  }
                />
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}

      <NewTicketModal opened={creating} onClose={closeNewTicket} />
      {mergeTarget !== null && <MergeModal opened ticket={mergeTarget} onClose={() => setMergeTarget(null)} />}
      {deleteTarget !== null && (
        <DeleteTicketModal
          opened
          ticket={deleteTarget}
          onClose={() => {
            const id = deleteTarget.id
            setDeleteTargetId(null)
            // Cancel: back to the card's title, which opened it.
            setTimeout(() => document.querySelector<HTMLElement>(`[data-card-title="${id}"]`)?.focus(), 0)
          }}
          onClosed={() => {
            // The card moved to Done and focus with it: to the Done link.
            setTimeout(() => document.querySelector<HTMLElement>('[data-done-link]')?.focus(), 0)
          }}
        />
      )}
    </Stack>
  )
}

interface ColumnProps {
  id: Column
  title: string
  tickets: BoardTicket[]
  pendingMoves: Record<string, Column>
  recentlyChanged: Record<string, number>
  /** A search is on: an empty column says "No matches" instead of the quiet placeholder, and reordering is off. */
  filtering: boolean
  /** Every ticket of the column in its order, search or not: what a card's menu counts its place in. */
  columnIds: string[]
  /** While a card is held over this column: the card its drop line goes above (null: at the end). undefined: no line. */
  dropBefore: string | null | undefined
  onReorder: (ticket: BoardTicket, before: string | null, position: number) => void
  onOpen: (id: string) => void
  onMove: (ticket: BoardTicket, to: Column) => void
  onPropose: (ticket: BoardTicket) => void
  /** Opens Merge… for a ticket in Review. */
  onMerge: (ticket: BoardTicket) => void
  onDelete: (ticket: BoardTicket) => void
}

/** The link under Review's cards: how many tickets are Done and how many are archived. It opens Finished tickets. */
function DoneLink({ count, archived, cleaningUp, onOpen }: { count: number; archived: number; cleaningUp: boolean; onOpen: () => void }): ReactElement | null {
  if (count === 0 && archived === 0) return null
  return (
    <Group gap="xs" mt="xs" wrap="nowrap">
      <Anchor component="button" type="button" size="sm" data-done-link onClick={onOpen}>
        {`Done ${count} · Archive ${archived}`}
      </Anchor>
      {cleaningUp && (
        <span data-testid="done-working">
          <Loader size={12} aria-hidden />
          <VisuallyHidden>Cleaning up</VisuallyHidden>
        </span>
      )}
    </Group>
  )
}

const BoardColumn = memo(function BoardColumn({
  id,
  title,
  tickets,
  pendingMoves,
  recentlyChanged,
  filtering,
  columnIds,
  dropBefore,
  collapsed = false,
  expandable = false,
  onToggleMore,
  footer,
  onOpen,
  onMove,
  onReorder,
  onPropose,
  onMerge,
  onDelete
}: ColumnProps & { collapsed?: boolean; expandable?: boolean; onToggleMore?: () => void; footer?: ReactNode }): ReactElement {
  // The droppable is the lane's whole grid cell, so a drop anywhere in the lane, its title included, lands in it.
  const { setNodeRef, isOver } = useDroppable({ id })
  const headingId = `column-${id}`
  const shown = collapsed ? tickets.slice(0, BACKLOG_SHOWN) : tickets
  const xs = 'var(--mantine-spacing-xs)'
  return (
    <Box ref={setNodeRef} style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
      <Paper
        component="section"
        aria-labelledby={headingId}
        data-lane
        p="xs"
        radius={0}
        bg={laneFill(isOver)}
        style={{ flex: '1 1 0px', minHeight: 0, display: 'flex', flexDirection: 'column' }}
      >
        <Group justify="space-between" align="center" wrap="nowrap" style={laneTitle(laneCss(isOver))}>
          <LaneTitle id={headingId}>{title}</LaneTitle>
          <Text size="xs" c="dimmed" data-testid="column-count" aria-hidden>
            {tickets.length}
          </Text>
          <VisuallyHidden>{ticketCount(tickets.length)}</VisuallyHidden>
        </Group>
        {/* The lane's list scrolls on its own, under the title. The negative margins put its scrollbar at the lane's
            edge; the padding keeps the cards' focus rings from being clipped. */}
        <Box
          data-lane-scroll
          style={{
            flex: '1 1 0px',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            margin: `0 calc(-1 * ${xs}) calc(-1 * ${xs})`,
            padding: `2px ${xs} ${xs}`
          }}
        >
          <ColumnCards
            id={id}
            tickets={shown}
            pendingMoves={pendingMoves}
            recentlyChanged={recentlyChanged}
            filtering={filtering}
            columnIds={columnIds}
            dropBefore={dropBefore}
            onOpen={onOpen}
            onMove={onMove}
            onReorder={onReorder}
            onPropose={onPropose}
            onMerge={onMerge}
            onDelete={onDelete}
          />
          {expandable && (
            <Anchor component="button" type="button" size="sm" mt="xs" data-backlog-more onClick={onToggleMore}>
              {collapsed ? `Show ${tickets.length - BACKLOG_SHOWN} more` : 'Show fewer'}
            </Anchor>
          )}
          {footer}
        </Box>
      </Paper>
    </Box>
  )
})

/** The line a held card's drop lands at: between two cards, or after the last. */
function DropIndicator(): ReactElement {
  return <div aria-hidden data-testid="drop-indicator" style={{ height: 2, margin: '-1px 0', background: 'var(--mantine-color-working-6)' }} />
}

const ticketCount = (n: number): string => (n === 1 ? '1 ticket' : `${n} tickets`)

function ColumnCards({
  id,
  tickets,
  pendingMoves,
  recentlyChanged,
  filtering,
  columnIds,
  dropBefore,
  onOpen,
  onMove,
  onReorder,
  onPropose,
  onMerge,
  onDelete
}: Omit<ColumnProps, 'title'>): ReactElement {
  return (
    <Stack gap="xs">
      {tickets.length === 0 && (
        <Text size="xs" c="dimmed" ta="center" py="md">
          {filtering ? 'No matches' : (EMPTY_HINTS[id] ?? 'Nothing here')}
        </Text>
      )}
      {tickets.map((t) => (
        <Fragment key={t.id}>
          {dropBefore === t.id && <DropIndicator />}
          <DraggableTicket
            ticket={t}
            movingTo={pendingMoves[t.id] ?? null}
            changedAt={recentlyChanged[t.id]}
            columnIds={columnIds}
            filtering={filtering}
            onOpen={onOpen}
            onMove={onMove}
            onReorder={onReorder}
            onPropose={onPropose}
            onMerge={onMerge}
            onDelete={onDelete}
          />
        </Fragment>
      ))}
      {dropBefore === null && <DropIndicator />}
    </Stack>
  )
}

/**
 * Cards can be dragged, except in In progress; only drop targets are restricted. The same move is also
 * reachable without dragging: a menu opened by right-click, the context-menu key or Shift+F10 on the focused card.
 * A card being moved can't be moved again until the engine answers.
 */
interface DraggableProps {
  ticket: BoardTicket
  /** Where the card is being moved, while the engine has not answered; null otherwise. */
  movingTo: ManualColumn | null
  changedAt: number | undefined
  /** Every ticket of the card's column in order, for the menu's positions. */
  columnIds: string[]
  /** A search is on: reordering is off. */
  filtering: boolean
  onOpen: (id: string) => void
  onMove: (ticket: BoardTicket, to: ManualColumn) => void
  onReorder: (ticket: BoardTicket, before: string | null, position: number) => void
  onPropose: (ticket: BoardTicket) => void
  /** Opens Merge… for a ticket in Review. */
  onMerge: (ticket: BoardTicket) => void
  /** Opens Delete… (the dialog that closes the ticket as Won't do). */
  onDelete: (ticket: BoardTicket) => void
}

/**
 * Cards can be dragged, except in In progress; only drop targets are restricted. The same move is also
 * reachable without dragging: a menu opened by right-click, the context-menu key or Shift+F10 on the focused card.
 * A card being moved can't be moved again until the engine answers.
 */
const DraggableTicket = memo(function DraggableTicket({
  ticket,
  movingTo,
  changedAt,
  columnIds,
  filtering,
  onOpen,
  onMove,
  onReorder,
  onPropose,
  onMerge,
  onDelete
}: DraggableProps): ReactElement {
  const moving = movingTo !== null
  const ranked = isRanked(ticket.state.column)
  const index = columnIds.indexOf(ticket.id)
  const last = columnIds.length - 1
  const canReorder = ranked && !moving && !filtering && index >= 0
  /** The four menu moves: where the card goes (its place above `before`) and its new position. */
  const reorderTo = (position: number, before: string | null): void => onReorder(ticket, before, position)
  // A running ticket can't be dragged or moved from the board: leaving In progress stops its agent, so
  // it takes the ticket view's confirmed move.
  const locked = isLocked(ticket)
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: ticket.id,
    data: { yours: !agentsMayAct(ticket) },
    disabled: moving || locked
  })
  // Pointer drags start anywhere on the card; a keyboard drag only from the handle, so Enter on the title still opens.
  const { onKeyDown: dragKeyDown, ...pointerListeners } = listeners ?? {}
  const handleKeyDown = dragKeyDown as KeyboardEventHandler<HTMLButtonElement> | undefined
  const [menuOpen, setMenuOpen] = useState(false)
  // The menu's target is the whole card, which can't take focus, so Mantine can't return it: do that here.
  const opener = useRef<Element | null>(null)
  const openMenu = (): void => {
    opener.current = document.activeElement
    setMenuOpen(true)
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (moving) return
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault()
      openMenu()
    }
  }

  return (
    <Menu
      opened={menuOpen}
      // Only our own handlers open it; Menu.Target's built-in click toggle must not.
      onChange={(opened) => {
        if (opened) return
        setMenuOpen(false)
        const back = opener.current
        opener.current = null
        // A card moved to another column is a new element: find its title again. One moved to Done has none: focus
        // goes to the Done link.
        setTimeout(() => {
          const target =
            back instanceof HTMLElement && back.isConnected
              ? back
              : document.querySelector<HTMLElement>(`[data-card-title="${ticket.id}"]`)
          if (target) target.focus()
          else {
            // The card is gone: if it is in Done now (the engine may have answered already), the link is where focus goes.
            const state = useMainbus.getState()
            const done = state.pendingMoves[ticket.id] === 'done' || state.tickets.find((t) => t.id === ticket.id)?.state.column === 'done'
            if (done) {
              document.querySelector<HTMLElement>('[data-done-link]')?.focus()
              state.announce(`#${ticket.number} moved to Done.`)
            }
          }
        }, 0)
      }}
      position="bottom-start"
      withinPortal
    >
      <div
        ref={locked ? undefined : setNodeRef}
        data-ticket-id={locked ? undefined : ticket.id}
        {...(locked ? {} : pointerListeners)}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => {
          e.preventDefault()
          if (!moving) openMenu()
        }}
        style={{
          // The held card is shown in the drag overlay; this one stays as a dim placeholder.
          opacity: isDragging ? 0.4 : 1,
          position: 'relative',
          // Scrolled into view (focus, a search result), the card stops a little inside its lane's list.
          scrollMarginTop: 'var(--mantine-spacing-xs)',
          scrollMarginBottom: 'var(--mantine-spacing-xs)',
          // The card's title is what gets focus now, so it needs the same margin.
          ['--card-scroll-margin' as string]: 'var(--mantine-spacing-xs)',
          touchAction: locked ? undefined : 'none'
        }}
      >
        <TicketCard
          ticket={ticket}
          cleaningUp={movingTo === 'done'}
          changedAt={changedAt}
          onOpen={onOpen}
          handle={
            locked ? (
              // A running ticket has no drag handle; its only action is Delete…, from this button, right-click or Shift+F10.
              <Menu.Target>
                <ActionIcon
                  onClick={(e) => {
                    e.stopPropagation()
                    openMenu()
                  }}
                  variant="subtle"
                  color="gray"
                  size="xs"
                  aria-label={`Actions for ticket #${ticket.number}`}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-disabled={moving}
                >
                  <span aria-hidden>⋯</span>
                </ActionIcon>
              </Menu.Target>
            ) : (
            // The handle is the menu's target too: a button can carry the menu's ARIA, the card's div can't.
            <Menu.Target>
              <ActionIcon
                ref={setActivatorNodeRef}
                {...attributes}
                onKeyDown={handleKeyDown}
                // The card's own click opens the ticket; the handle is not that.
                onClick={(e) => e.stopPropagation()}
                variant="subtle"
                color="gray"
                size="xs"
                aria-label={`Move ticket #${ticket.number}`}
                aria-disabled={moving}
                style={{ cursor: 'grab' }}
              >
                <span aria-hidden>⠿</span>
              </ActionIcon>
            </Menu.Target>
            )
          }
        />
      </div>
      <Menu.Dropdown>
        {!locked && ranked && (
          <>
            {filtering && <Menu.Label>Clear the search to reorder</Menu.Label>}
            <Menu.Item disabled={!canReorder || index <= 0} onClick={() => reorderTo(1, columnIds[0]!)}>
              Move to top
            </Menu.Item>
            <Menu.Item disabled={!canReorder || index <= 0} onClick={() => reorderTo(index, columnIds[index - 1]!)}>
              Move up
            </Menu.Item>
            <Menu.Item disabled={!canReorder || index >= last} onClick={() => reorderTo(index + 2, columnIds[index + 2] ?? null)}>
              Move down
            </Menu.Item>
            <Menu.Item disabled={!canReorder || index >= last} onClick={() => reorderTo(last + 1, null)}>
              Move to bottom
            </Menu.Item>
            <Menu.Divider />
          </>
        )}
        {!locked && menuLanes(ticket).map((m) => (
          <Menu.Item key={m.id} disabled={moving || ticket.state.column === m.id} onClick={() => onMove(ticket, m.id)}>
            Move to {m.title}
          </Menu.Item>
        ))}
        {!locked && (ticket.state.column === 'backlog' || ticket.state.column === 'ready') && agentsMayAct(ticket) && (
          <Menu.Item disabled={moving} onClick={() => onPropose(ticket)}>
            Move to In progress…
          </Menu.Item>
        )}
        {!locked && ticket.state.column === 'review' && ticket.branch !== null && (
          <Menu.Item disabled={moving} onClick={() => onMerge(ticket)}>
            Merge…
          </Menu.Item>
        )}
        {!locked && <Menu.Divider />}
        <Menu.Item color="red" disabled={moving} onClick={() => onDelete(ticket)}>
          Delete…
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  )
})

import { create } from 'zustand'
import type { BoardTicket, OpenWorkspaceOptions, PrepareOptions, WorkspaceSummary } from '../../shared/api'
import type { ArchiveBatch, LoginState, SetupCheck, Ticket, UnattendedState, UpdateState, UsageState, Workspace } from '../../shared/domain'
import { modelOptions, setModelOptions, type ModelOption } from '../../shared/models'
import { invoke, onEngineEvent } from './api'
import type { NeedsYouItem } from '../../shared/needsYou'
import { compareRank } from '../../shared/boardOrder'
import { asOwnChange, isOwnChange } from './board/ownChanges'
import { displayRank } from './board/reorder'
import { errorMessage } from './notify'
import type { SettingsPage } from './settings/pages'
import type { TicketTab } from './ticket/ticketTabs'
import { NO_FINISHED_FILTERS, type FinishedFilters } from './finished/finishedRange'

export type { BoardTicket }

const NO_UPDATE: UpdateState = { npmInstall: false, available: null }

/** The columns a person can place a card in by hand; the rest follow the agent's work. */
export type ManualColumn = Ticket['manualColumn']

interface MainbusState {
  /** null until the first setup check answers. */
  setup: SetupCheck | null
  workspace: Workspace | null
  /** False until the first workspace lookup answers, so the screen doesn't flash "open a folder". */
  workspaceLoaded: boolean
  /** Every open workspace with its rail counts, oldest first; empty until the first read. */
  workspaces: WorkspaceSummary[]
  /** The page the Settings window shows; null while it is closed. */
  settingsPage: SettingsPage | null
  /** The page the window showed last, which it reopens on. */
  lastSettingsPage: SettingsPage
  tickets: BoardTicket[]
  /** What agents of the focused workspace wait on the user for, oldest first: the Needs you inbox's cards. */
  needsYou: NeedsYouItem[]
  /** Tickets deleted for good, by id, with their numbers: "#N (deleted)" links read it. */
  deletedTickets: Record<string, number>
  /** Developer features (base branch tests and build instructions) are on. Off until the settings are read. */
  developerFeatures: boolean
  /** False until the focused workspace's board has been read, so an empty board isn't shown as "No tickets yet" meanwhile. */
  boardLoaded: boolean
  /** Why the first load failed, shown with a Try again button; null otherwise. */
  loadError: string | null
  /** Set by clicking a card; the ticket view (Task 14) reads it. */
  currentTicketId: string | null
  /**
   * The open ticket when it isn't on the board (archived): read with `ticket.view` and kept fresh by every board
   * read. null while it loads, when the ticket is on the board, or when it can't be read.
   */
  offBoardTicket: BoardTicket | null
  /** The first read of \`offBoardTicket\` is under way. */
  offBoardLoading: boolean
  /** How many archived tickets the board leaves out. */
  archivedCount: number
  /** The newest sweep or bulk archive whose notice is still open ("Restore all archived by this"); null when none. */
  archiveNotice: ArchiveBatch | null
  /** The Finished tickets view is showing (instead of the board). */
  finishedOpen: boolean
  /** The Insights screen is showing. */
  insightsOpen: boolean
  /** The log of what Unattended approved is showing (and stays set while a ticket opened from it is). */
  approvalsOpen: boolean
  /** The tab the open ticket should start on, when something asked for one (the approvals log asks for Conversation). */
  openedTab: TicketTab | null
  /** What Unattended allowed on its own: the times of the last hour's approvals and how many there are in all. */
  approved: { recent: string[]; total: number }
  /** The Finished view's tab, kept here so coming back from a ticket finds it as it was. */
  finishedTab: FinishedTab
  /** What the Finished view's search box holds: the board's search when "N more in Finished tickets" opened it. */
  finishedQuery: string
  /** The Finished view's filters. */
  finishedFilters: FinishedFilters
  /** A sentence for screen readers (archived, restored); `n` counts them so the same one is read again. */
  announcement: { text: string; n: number } | null
  /** Unattended mode, as the engine last reported it. */
  unattended: UnattendedState
  /** Where the app stands on the usage limit, as the engine last reported it. */
  usage: UsageState
  /** Whether the Claude login works, as the engine last reported it. */
  login: LoginState
  /** The update-available notice, as the engine last reported it. */
  update: UpdateState
  /**
   * Moves the person asked for that the engine has not finished, by ticket id. The board shows these cards in
   * their target column at once; `tickets` keeps the engine's view, so refreshes meanwhile don't undo the move.
   */
  pendingMoves: Record<string, ManualColumn>
  /** The rank a card is shown at, by ticket id, while the engine has not answered a reorder or a move with a place. */
  pendingRanks: Record<string, number>
  /**
   * A proposal the panel should show: it expands if collapsed and scrolls to the card. `n` counts reveals, so
   * revealing the same proposal again shows it again.
   */
  revealedProposal: { id: string; n: number } | null
  /** What the board's search box holds; resets when the focused workspace changes. */
  search: string
  /** When Mainbus last changed a ticket's column, phase or agent status (ms), by ticket id; drives the card outline. */
  recentlyChanged: Record<string, number>
  /** Text for the orchestrator's message box: the panel expands, fills the box and focuses it. `n` counts asks. */
  orchestratorPrefill: { text: string; n: number } | null
  /** The models offered for agents' roles, as the engine read them from the user's `claude`; the aliases until then. */
  modelOptions: ModelOption[]

  setSearch(query: string): void
  openFinished(opts?: { tab?: FinishedTab; query?: string }): void
  /** Changes the Finished view's tab, search or filters while it is open. */
  setFinished(patch: { tab?: FinishedTab; query?: string; filters?: FinishedFilters }): void
  closeFinished(): void
  openInsights(): void
  openApprovals(): void
  closeApprovals(): void
  closeInsights(): void
  announce(text: string): void
  /** Keeps the offered models, here (for the selects) and in shared/models (for every label and check). */
  setModelOptions(options: ModelOption[]): void
  askOrchestrator(text: string): void
  clearOrchestratorPrefill(): void
  /** Ctrl+J: counts up each time the orchestrator's message box should take focus (opening a collapsed panel first). */
  orchestratorFocus: number
  focusOrchestrator(): void
  /** The box took the focus: forget the request, so a later remount doesn't take it again. */
  clearOrchestratorFocus(): void
  /** The first load: setup check, then workspace and board. Never rejects; a failure lands in `loadError`. */
  load(): Promise<void>
  checkSetup(): Promise<void>
  /** Opens the folder as a workspace; `options.baseBranch` chooses a new (or re-added) workspace's base branch. */
  openWorkspace(repoPath: string, options?: OpenWorkspaceOptions): Promise<void>
  /** After the user confirmed: sets git up in the folder (see `workspace.prepare`), then opens it as a workspace. */
  prepareWorkspace(repoPath: string, options: PrepareOptions): Promise<void>
  /** Reads the rail's summaries. Runs one at a time: a call made meanwhile waits and reads once more afterwards. */
  refreshWorkspaces(): Promise<void>
  /** Makes the workspace the focused one; the board shows it and an open ticket view closes. */
  focusWorkspace(id: string): Promise<void>
  /** Removes the workspace from Mainbus (never its repo); rejects with the engine's refusal. Returns the ticket folders it kept. */
  removeWorkspace(id: string): Promise<{ keptFolders: string[] }>
  /** Opens the Settings window on a page, or on the one it showed last. */
  openSettings(page?: SettingsPage): void
  closeSettings(): void
  /** Reads the board. Runs one at a time: a call made meanwhile waits and reads once more afterwards. */
  refreshBoard(): Promise<void>
  /** Re-reads the focused workspace, its board and its unattended state, after focus moved or a workspace opened or was removed. */
  reloadFocused(): Promise<void>
  openTicket(id: string, opts?: { tab?: TicketTab }): void
  closeTicket(): void
  /**
   * Asks the engine to move a ticket, showing it in the target column until the engine answers. On 'moved'
   * the board is read again before the overlay goes, so the card does not flicker back. Rejects with the
   * engine's reason when it refuses; on 'dirty' or a rejection the card returns to its real column.
   */
  /** `before` is the ticket the card is dropped above in Backlog or Ready; left out, it goes to the bottom. */
  moveTicket(id: string, to: ManualColumn, before?: string | null): Promise<'moved' | 'dirty' | 'asked'>
  /** The Move and stop dialog's move: stops the ticket's open run, then moves it. */
  moveAndStopTicket(id: string, to: ManualColumn): Promise<{ outcome: 'moved' | 'dirty' | 'asked'; stopped: boolean }>
  /** Moves a card within its column (Backlog or Ready), above the ticket `before`, or to the bottom when null. */
  reorderTicket(id: string, before: string | null): Promise<void>
  /** Switches unattended mode; rejects with the engine's reason when it can't be switched on. */
  setUnattended(on: boolean): Promise<void>
  /** Asks the engine for a start proposal for a Backlog or Ready ticket (the card dragged into In progress), then shows it. */
  proposeStart(ticketId: string): Promise<void>
  /** Asks the engine for a replace proposal for the ticket's active role (the Replace… button), then shows its card. */
  proposeReplace(ticketId: string): Promise<void>
  revealProposal(id: string): void
}

const UNATTENDED_OFF: UnattendedState = { on: false, status: { kind: 'off' } }

/** Plain-data equality (tickets are JSON from the engine). */
function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every((k) => isEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/**
 * Every board read delivers brand-new objects. Keeps the previous object for each ticket that did not change,
 * and the previous array when nothing changed, so unchanged cards do not re-render.
 */
function stabilize(previous: BoardTicket[], next: BoardTicket[]): BoardTicket[] {
  const byId = new Map(previous.map((t) => [t.id, t]))
  const merged = next.map((t) => {
    const old = byId.get(t.id)
    return old && isEqual(old, t) ? old : t
  })
  return merged.length === previous.length && merged.every((t, i) => t === previous[i]) ? previous : merged
}

/** The rank a card moved into `column` shows at until the engine answers. */
function pendingRank(
  s: { tickets: BoardTicket[]; pendingMoves: Record<string, string>; pendingRanks: Record<string, number> },
  id: string,
  column: string,
  before: string | null
): number {
  const inColumn = s.tickets
    .filter((t) => (s.pendingMoves[t.id] ?? t.state.column) === column)
    .map((t) => ({ id: t.id, rank: s.pendingRanks[t.id] ?? t.rank, number: t.number }))
    .sort(compareRank)
  return displayRank(inColumn, id, before)
}

/** How long a card's outline is kept in the store; the longest it is ever shown. */
export const RECENT_MS = 4000

/** Ids of tickets in both lists whose column, phase or agent status differ. New tickets are not changes. */
export function changedTicketIds(previous: BoardTicket[], next: BoardTicket[]): string[] {
  const byId = new Map(previous.map((t) => [t.id, t.state]))
  return next
    .filter((t) => {
      const old = byId.get(t.id)
      return (
        old !== undefined &&
        (old.column !== t.state.column || old.phase !== t.state.phase || old.agentStatus !== t.state.agentStatus)
      )
    })
    .map((t) => t.id)
}

/** Board refreshes triggered by engine events are at most this far apart. */
const BOARD_REFRESH_WINDOW_MS = 150

/**
 * Wraps a read so at most one is in flight. Asking again meanwhile shares a single trailing read (the engine
 * announces board.changed for every thread event, and reads must not pile up).
 */
function oneAtATime(read: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null
  let trailing: Promise<void> | null = null
  const next = (): Promise<void> => {
    if (!running) {
      const mine = read().finally(() => {
        running = null
      })
      running = mine
      return mine
    }
    trailing ??= running
      .catch(() => {})
      .then(() => {
        trailing = null
        return next()
      })
    return trailing
  }
  return next
}

/**
 * Keeps `offBoardTicket` right for the open ticket: read by id while it isn't among `board` (the tickets just read),
 * dropped once it is, so a ticket archived or restored from its own view follows the change.
 */
async function followOffBoardTicket(board: BoardTicket[]): Promise<void> {
  const { currentTicketId, offBoardTicket } = useMainbus.getState()
  // On the board, the board's copy is shown; refreshBoard drops the off-board one together with the new tickets.
  if (currentTicketId === null || board.some((t) => t.id === currentTicketId)) return
  // Only a first read shows a spinner; later reads of the same ticket keep what is on screen.
  if (offBoardTicket === null) useMainbus.setState({ offBoardLoading: true })
  try {
    const view = await invoke('ticket.view', currentTicketId)
    if (useMainbus.getState().currentTicketId !== currentTicketId) return
    const found = view && view.id === currentTicketId ? view : null
    const previous = useMainbus.getState().offBoardTicket
    if (found === null ? previous !== null : !previous || !isEqual(previous, found)) useMainbus.setState({ offBoardTicket: found })
  } catch {
    if (useMainbus.getState().currentTicketId === currentTicketId && offBoardTicket !== null) useMainbus.setState({ offBoardTicket: null })
  } finally {
    if (useMainbus.getState().offBoardLoading) useMainbus.setState({ offBoardLoading: false })
  }
}

/** Which Done tickets the Finished view lists: those on the board, the archived ones, or both. */
export type FinishedTab = 'board' | 'archived' | 'all'

/** The Finished view closed, with its tab, search and filters forgotten. */
const CLOSED_FINISHED = { finishedOpen: false, finishedTab: 'board' as FinishedTab, finishedQuery: '', finishedFilters: NO_FINISHED_FILTERS }

export const useMainbus = create<MainbusState>()((set, get) => ({
  setup: null,
  workspace: null,
  workspaceLoaded: false,
  workspaces: [],
  settingsPage: null,
  lastSettingsPage: 'appearance',
  tickets: [],
  needsYou: [],
  deletedTickets: {},
  developerFeatures: false,
  boardLoaded: false,
  loadError: null,
  currentTicketId: null,
  offBoardTicket: null,
  offBoardLoading: false,
  archivedCount: 0,
  archiveNotice: null,
  finishedOpen: false,
  insightsOpen: false,
  approvalsOpen: false,
  openedTab: null,
  approved: { recent: [], total: 0 },
  finishedTab: 'board',
  finishedQuery: '',
  finishedFilters: NO_FINISHED_FILTERS,
  announcement: null,
  unattended: UNATTENDED_OFF,
  usage: { kind: 'ok' },
  login: { kind: 'ok' },
  update: NO_UPDATE,
  pendingMoves: {},
  pendingRanks: {},
  revealedProposal: null,
  search: '',
  recentlyChanged: {},
  orchestratorPrefill: null,
  orchestratorFocus: 0,
  modelOptions: modelOptions(),

  setSearch: (search) => set({ search }),
  openFinished: (opts) => {
    // Opened from the Done link: the board's Done tickets, or the archive when none are left there.
    const s = get()
    const onBoard = s.tickets.filter((t) => t.state.column === 'done').length
    set({
      finishedOpen: true,
      finishedTab: opts?.tab ?? (onBoard > 0 ? 'board' : 'archived'),
      finishedQuery: opts?.query ?? '',
      finishedFilters: NO_FINISHED_FILTERS,
      insightsOpen: false,
      approvalsOpen: false
    })
  },
  setFinished: (patch) =>
    set((s) => ({
      finishedTab: patch.tab ?? s.finishedTab,
      finishedQuery: patch.query ?? s.finishedQuery,
      finishedFilters: patch.filters ?? s.finishedFilters
    })),
  openInsights: () => set({ insightsOpen: true, currentTicketId: null, offBoardTicket: null, ...CLOSED_FINISHED, approvalsOpen: false }),
  openApprovals: () => set({ approvalsOpen: true, currentTicketId: null, offBoardTicket: null, openedTab: null, insightsOpen: false, ...CLOSED_FINISHED }),
  closeApprovals: () => set({ approvalsOpen: false }),
  closeInsights: () => set({ insightsOpen: false }),
  closeFinished: () => set({ ...CLOSED_FINISHED }),
  announce: (text) => set((s) => ({ announcement: { text, n: (s.announcement?.n ?? 0) + 1 } })),
  setModelOptions: (options) => {
    setModelOptions(options)
    set({ modelOptions: modelOptions() })
  },
  askOrchestrator: (text) => set((s) => ({ orchestratorPrefill: { text, n: (s.orchestratorPrefill?.n ?? 0) + 1 } })),
  clearOrchestratorPrefill: () => set({ orchestratorPrefill: null }),
  clearOrchestratorFocus: () => set({ orchestratorFocus: 0 }),
  focusOrchestrator: () => set((s) => ({ orchestratorFocus: s.orchestratorFocus + 1 })),

  async load() {
    set({ loadError: null })
    try {
      await get().checkSetup()
    } catch (err) {
      set({ loadError: errorMessage(err) })
    }
  },

  async checkSetup() {
    const setup = await invoke('setup.check')
    set({ setup })
    if (!setup.ok) return
    const workspace = await invoke('workspace.get')
    set({ workspace, workspaceLoaded: true })
    // The rail's counts come from stored state, so they show at once.
    await get().refreshWorkspaces()
    if (workspace) await get().refreshBoard()
    set({ unattended: await invoke('unattended.get'), usage: await invoke('usage.get'), login: await invoke('login.get') })
    // Only a notice: a failed read shows none.
    set({ update: (await invoke('update.get').catch(() => null)) ?? NO_UPDATE })
    // Only the wording of links depends on it: a failed read must not stop the board from loading.
    const deleted = (await invoke('ticket.deletedIds').catch(() => [])) ?? []
    set({ deletedTickets: Object.fromEntries(deleted.map((d) => [d.id, d.number])) })
    // Only decides what is shown: a failed read leaves the developer features hidden.
    const settings = await invoke('settings.get').catch(() => null)
    set({ developerFeatures: settings?.developerFeatures === true })
  },

  async openWorkspace(repoPath, options) {
    const workspace = await invoke('workspace.open', repoPath, ...(options ? [options] : []))
    set({ workspace, workspaceLoaded: true, boardLoaded: false })
    await Promise.all([get().refreshBoard(), get().refreshWorkspaces()])
  },

  async prepareWorkspace(repoPath, options) {
    const workspace = await invoke('workspace.prepare', repoPath, options)
    set({ workspace, workspaceLoaded: true, boardLoaded: false })
    await Promise.all([get().refreshBoard(), get().refreshWorkspaces()])
  },

  refreshWorkspaces: oneAtATime(async () => {
    const workspaces = await invoke('workspace.summaries')
    if (!isEqual(workspaces, get().workspaces)) set({ workspaces })
  }),

  async focusWorkspace(id) {
    await invoke('workspace.focus', id)
    await get().reloadFocused()
  },

  async removeWorkspace(id) {
    const result = await invoke('workspace.remove', id)
    await get().reloadFocused()
    await get().refreshWorkspaces()
    return result
  },

  openSettings: (page) => set((s) => ({ settingsPage: page ?? s.lastSettingsPage, lastSettingsPage: page ?? s.lastSettingsPage })),
  closeSettings: () => set({ settingsPage: null }),

  async reloadFocused() {
    const workspace = await invoke('workspace.get')
    const changed = workspace?.id !== get().workspace?.id
    set({ workspace, workspaceLoaded: true, ...(changed ? { currentTicketId: null, offBoardTicket: null, archivedCount: 0, archiveNotice: null, ...CLOSED_FINISHED, insightsOpen: false, approvalsOpen: false, openedTab: null, approved: { recent: [], total: 0 }, tickets: [], needsYou: [], boardLoaded: false, search: '', recentlyChanged: {} } : {})
    })
    if (!workspace) return
    await get().refreshBoard()
    set({ unattended: await invoke('unattended.get') })
  },

  refreshBoard: oneAtATime(async () => {
    const { tickets, archived, archiveNotice, needsYou = [], approved } = await invoke('board.get')
    if (approved !== undefined && !isEqual(get().approved, approved)) set({ approved })
    if (!isEqual(get().needsYou, needsYou)) set({ needsYou })
    if (archived !== undefined && archived !== get().archivedCount) set({ archivedCount: archived })
    if ((archiveNotice ?? null)?.id !== get().archiveNotice?.id) set({ archiveNotice: archiveNotice ?? null })
    await followOffBoardTicket(tickets)
    const previous = get().tickets
    const stable = stabilize(previous, tickets)
    // The open ticket is on the board (again): its off-board copy goes in the same update that brings the board's.
    const backOnBoard = get().offBoardTicket !== null && stable.some((t) => t.id === get().currentTicketId)
    if (stable === previous) {
      if (!get().boardLoaded || backOnBoard) set({ boardLoaded: true, ...(backOnBoard ? { offBoardTicket: null } : {}) })
      return
    }
    // Mainbus's changes (not the person's own) get an outline for a few seconds.
    const now = Date.now()
    const changed = changedTicketIds(previous, stable).filter((id) => !isOwnChange(id, now))
    set((s) => {
      const recent = Object.fromEntries(Object.entries(s.recentlyChanged).filter(([, at]) => now - at < RECENT_MS))
      for (const id of changed) recent[id] = now
      return { tickets: stable, recentlyChanged: recent, boardLoaded: true, ...(backOnBoard ? { offBoardTicket: null } : {}) }
    })
  }),

  openTicket(id, opts) {
    // A deleted ticket has nothing to open: say so and stay where it is.
    const deleted = get().deletedTickets[id]
    if (deleted !== undefined) {
      get().announce(`#${deleted} was deleted`)
      return
    }
    set((s) => ({ currentTicketId: id, openedTab: opts?.tab ?? null, insightsOpen: false, offBoardTicket: s.offBoardTicket?.id === id ? s.offBoardTicket : null }))
    // A ticket that isn't on the board (archived) is read by id.
    if (!get().tickets.some((t) => t.id === id)) void followOffBoardTicket(get().tickets)
  },
  closeTicket: () => set({ currentTicketId: null, offBoardTicket: null, openedTab: null }),

  async moveTicket(id, to, before) {
    set((s) => ({
      pendingMoves: { ...s.pendingMoves, [id]: to },
      ...(to !== 'done' ? { pendingRanks: { ...s.pendingRanks, [id]: pendingRank(s, id, to, before ?? null) } } : {})
    }))
    try {
      return await asOwnChange(id, async () => {
        // The place goes to the engine only when there is one: a move to the bottom is the two-argument call.
        const result =
          before === undefined || before === null ? await invoke('ticket.move', id, to) : await invoke('ticket.move', id, to, before)
        if (result === 'moved') await get().refreshBoard()
        return result
      })
    } finally {
      set((s) => {
        const { [id]: _settled, ...rest } = s.pendingMoves
        const { [id]: _rank, ...ranks } = s.pendingRanks
        return { pendingMoves: rest, pendingRanks: ranks }
      })
    }
  },

  async moveAndStopTicket(id, to) {
    set((s) => ({ pendingMoves: { ...s.pendingMoves, [id]: to } }))
    try {
      return await asOwnChange(id, async () => {
        const result = await invoke('ticket.moveAndStop', id, to)
        // The run is stopped even when the folder needs a look first: the board shows it.
        await get().refreshBoard()
        return result
      })
    } finally {
      set((s) => {
        const { [id]: _settled, ...rest } = s.pendingMoves
        return { pendingMoves: rest }
      })
    }
  },

  async reorderTicket(id, before) {
    const column = get().tickets.find((t) => t.id === id)?.state.column
    if (column !== 'backlog' && column !== 'ready') throw new Error('Only Backlog and Ready can be reordered')
    set((s) => ({ pendingRanks: { ...s.pendingRanks, [id]: pendingRank(s, id, column, before) } }))
    try {
      await asOwnChange(id, async () => {
        await invoke('ticket.reorder', id, before)
        await get().refreshBoard()
      })
    } finally {
      set((s) => {
        const { [id]: _rank, ...ranks } = s.pendingRanks
        return { pendingRanks: ranks }
      })
    }
  },

  async proposeStart(ticketId) {
    const proposal = await invoke('ticket.proposeStart', ticketId)
    get().revealProposal(proposal.id)
  },

  async proposeReplace(ticketId) {
    const proposal = await invoke('ticket.proposeReplace', ticketId)
    get().revealProposal(proposal.id)
  },

  revealProposal: (id) => set((s) => ({ revealedProposal: { id, n: (s.revealedProposal?.n ?? 0) + 1 } })),

  async setUnattended(on) {
    // Every change arrives as an `unattended.changed` event, in order with the ones after it; the reply
    // could overtake those, so it is not used.
    await invoke('unattended.set', on)
  }
}))

/**
 * Loads the initial state and keeps the board fresh: `board.changed` refreshes it, at most once per 150 ms.
 * A failing initial load is kept in `loadError`. A failing refresh goes to `onError`, once, until a refresh
 * works again. Returns the unsubscribe function.
 */
export function startSync(onError: (err: unknown) => void): () => void {
  const board = throttled(() => useMainbus.getState().refreshBoard(), onError)
  const rail = throttled(() => useMainbus.getState().refreshWorkspaces(), onError)

  const off = onEngineEvent((e) => {
    if (e.type === 'unattended.changed') {
      // The board shows the focused workspace; another workspace's mode is not its business.
      if (e.workspaceId === useMainbus.getState().workspace?.id) useMainbus.setState({ unattended: e.state })
      return
    }
    if (e.type === 'ticket.deleted') {
      useMainbus.setState((s) => ({
        deletedTickets: { ...s.deletedTickets, [e.ticketId]: e.number },
        ...(s.currentTicketId === e.ticketId ? { currentTicketId: null, offBoardTicket: null } : {})
      }))
      return
    }
    if (e.type === 'workspaces.changed') {
      void useMainbus.getState().reloadFocused().catch(onError)
      return
    }
    if (e.type === 'developer.changed') {
      useMainbus.setState({ developerFeatures: e.on })
      return
    }
    if (e.type === 'login.changed') {
      useMainbus.setState({ login: e.state })
      return
    }
    if (e.type === 'update.changed') {
      useMainbus.setState({ update: e.state })
      return
    }
    if (e.type === 'usage.changed') {
      useMainbus.setState({ usage: e.state })
      return
    }
    if (e.type === 'models.changed') {
      useMainbus.getState().setModelOptions(e.options)
      return
    }
    // The rail counts every workspace.
    if (e.type === 'decision.changed') rail.request()
    // A pending redirect proposal is a Needs you item.
    if (e.type === 'proposal.changed' && e.proposal.kind === 'redirect') {
      rail.request()
      if (e.proposal.workspaceId === useMainbus.getState().workspace?.id) board.request()
    }
    if (e.type !== 'board.changed') return
    rail.request()
    // Only the focused workspace's board is on screen.
    if (e.workspaceId !== useMainbus.getState().workspace?.id) return
    board.request()
  })
  void useMainbus.getState().load()
  return () => {
    off()
    board.cancel()
    rail.cancel()
  }
}

/**
 * Runs `refresh` for requests at most once per window: a burst (every thread event announces a change) costs one
 * refresh per window: the first runs at once, the rest wait for one trailing refresh. A failing refresh goes to
 * `onError`, once, until a refresh works again.
 */
function throttled(
  refresh: () => Promise<void>,
  onError: (err: unknown) => void
): { request(): void; cancel(): void } {
  let reported = false
  let lastRefresh = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  function run(): void {
    lastRefresh = Date.now()
    refresh().then(
      () => {
        reported = false
      },
      (err: unknown) => {
        if (reported) return
        reported = true
        onError(err)
      }
    )
  }

  return {
    request() {
      if (timer) return
      const wait = lastRefresh + BOARD_REFRESH_WINDOW_MS - Date.now()
      if (wait <= 0) {
        run()
        return
      }
      timer = setTimeout(() => {
        timer = null
        run()
      }, wait)
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
    }
  }
}

import type { AppNavigation, BoardTicket, CommandArgs, CommandName, CommandResult, EngineEvent } from '../../shared/api'
import type { WhenClosed, Workspace } from '../../shared/domain'
import { LOGIN_EXPIRED_NOTIFICATION } from '../../shared/login'
import { arrivals, countActivity, snapshotOf, type Activity, type Arrival, type ColumnSnapshot } from './activity'
import { closeAction } from './closePolicy'
import { badgeDescription, badgeText, needsYouLabel, stillRunningText, toastText, tooltipText, type ToastText } from './text'
import { ToastBatcher, type Timer } from './toasts'

export interface MenuItem {
  label: string
  enabled: boolean
  action: () => void
}
/** A separator is `null`. */
export type MenuEntry = MenuItem | null

/** The tray icon, as far as the controller needs it. */
export interface TrayView {
  setDot(dot: boolean): void
  setToolTip(text: string): void
  setMenu(items: MenuEntry[]): void
  onClick(cb: () => void): void
  destroy(): void
}

export interface WindowPort {
  isVisible(): boolean
  isFocused(): boolean
  /** Restores, shows and focuses the window; opens a new one if it was destroyed. */
  show(): void
  hide(): void
  minimize(): void
  isMinimized(): boolean
  /**
   * The needs-you badge: `text` is the drawn taskbar overlay (Windows), `count` the Dock badge (macOS) and the launcher
   * count (Linux). Null text and 0 clear it.
   */
  setBadge(badge: { count: number; text: string | null; description: string }): void
  /** Something new needs the user: bounces the Dock icon once (macOS). Does nothing elsewhere. */
  requestAttention(): void
  navigate(nav: AppNavigation): void
}

export interface Notifier {
  show(n: ToastText & { onClick: () => void }): void
}

export interface Prefs {
  noticeShown(): boolean
  markNoticeShown(): void
}

export interface EngineSource {
  invoke<K extends CommandName>(command: K, ...args: CommandArgs<K>): Promise<CommandResult<K>> | CommandResult<K>
  on(listener: (e: EngineEvent) => void): () => void
}

export interface TrayDeps {
  source: EngineSource
  view: TrayView
  window: WindowPort
  notifier: Notifier
  prefs: Prefs
  quit: () => void
  /** `process.platform`, injected so tests can cover every platform. */
  platform: NodeJS.Platform
  timer: Timer
  /** How often the counts are read at most. */
  refreshMs?: number
  /** How long no agent may work before "keep running until agents finish" quits. */
  quitGraceMs?: number
  onError?: (err: unknown) => void
}

const REFRESH_MS = 250
/** Long enough for unattended mode to start its next ticket after one finishes. */
export const QUIT_GRACE_MS = 30_000

/**
 * Keeps the tray icon, its menu, the taskbar badge and the toasts in step with the boards of every workspace, and
 * decides what closing the window does. Everything outside this class is behind the small interfaces above.
 */
export class TrayController {
  private activity: Activity = { working: 0, needsYou: 0, busy: 0 }
  private snapshots = new Map<string, ColumnSnapshot>()
  private workspaces: Workspace[] = []
  private needsYouByWorkspace = new Map<string, number>()
  private reading: Promise<void> | null = null
  private again = false
  private scheduled = false
  private off: (() => void) | null = null
  private disposed = false
  /** The expired-login episode already announced (its `since`): one notification per episode. */
  private loginAnnounced: string | null = null
  /** The window was closed with "keep running until agents finish": quit once none is working. */
  private quitWhenIdle = false
  /** Cancels the pending quit's grace timer. */
  private cancelGrace: (() => void) | null = null
  private readonly batcher: ToastBatcher

  constructor(private readonly d: TrayDeps) {
    this.batcher = new ToastBatcher({
      timer: d.timer,
      // Hidden or unfocused: a window the user is looking at needs no toast.
      hidden: () => !d.window.isVisible() || !d.window.isFocused(),
      flush: (batch) => this.announce(batch)
    })
  }

  /** Reads the boards once (seeding, so nothing is announced) and follows the engine's events from then on. */
  async start(): Promise<void> {
    this.d.view.onClick(() => this.show())
    this.off = this.d.source.on((e) => {
      if (e.type === 'login.changed') {
        if (e.state.kind !== 'expired') this.loginAnnounced = null
        else if (this.loginAnnounced !== e.state.since) {
          this.loginAnnounced = e.state.since
          // Whether or not the window is focused: nothing runs until the user signs in.
          this.d.notifier.show({ ...LOGIN_EXPIRED_NOTIFICATION, onClick: () => this.show() })
        }
        return
      }
      if (
        e.type === 'board.changed' || e.type === 'decision.changed' || e.type === 'workspaces.changed' ||
        (e.type === 'proposal.changed' && e.proposal.kind === 'redirect')
      ) {
        this.schedule()
      }
    })
    this.render()
    await this.refresh()
  }

  dispose(): void {
    this.disposed = true
    this.stopWaiting()
    this.off?.()
    this.batcher.dispose()
    this.d.view.destroy()
  }

  private schedule(): void {
    if (this.scheduled || this.disposed) return
    this.scheduled = true
    this.d.timer(() => {
      this.scheduled = false
      void this.refresh()
    }, this.d.refreshMs ?? REFRESH_MS)
  }

  /** Reads every workspace's board now: one read at a time, with one more after it if events came in meanwhile. */
  refresh(): Promise<void> {
    if (this.reading) {
      this.again = true
      return this.reading
    }
    this.reading = this.read()
      .catch((err: unknown) => this.d.onError?.(err))
      .finally(() => {
        this.reading = null
        if (this.again) {
          this.again = false
          this.schedule()
        }
      })
    return this.reading
  }

  private async read(): Promise<void> {
    const workspaces = await this.d.source.invoke('workspace.list')
    const views = await Promise.all(workspaces.map((ws) => this.d.source.invoke('board.get', ws.id)))
    const boards = views.map((v) => v.tickets)
    const needsYou = views.map((v) => v.needsYou.length)
    if (this.disposed) return
    const found: Arrival[] = []
    const next = new Map<string, ColumnSnapshot>()
    workspaces.forEach((ws, i) => {
      const tickets = boards[i]!
      found.push(...arrivals(this.snapshots.get(ws.id) ?? null, tickets))
      next.set(ws.id, snapshotOf(tickets))
      this.needsYouByWorkspace.set(ws.id, needsYou[i]!)
    })
    this.snapshots = next
    this.workspaces = workspaces
    this.activity = { ...countActivity(boards), needsYou: needsYou.reduce((a, b) => a + b, 0) }
    this.render()
    this.batcher.add(found)
    this.checkIdle()
  }

  /** The window is on screen again (tray, Dock, taskbar, a notification): nothing quits until it is closed again. */
  windowShown(): void {
    this.stopWaiting()
  }

  private show(): void {
    this.windowShown()
    this.d.window.show()
  }

  private stopWaiting(): void {
    this.quitWhenIdle = false
    this.stopGrace()
  }

  private stopGrace(): void {
    this.cancelGrace?.()
    this.cancelGrace = null
  }

  /** Starts the grace period when the last agent has finished, and drops it when one starts. */
  private checkIdle(): void {
    if (!this.quitWhenIdle || this.disposed) return
    if (this.activity.busy > 0) this.stopGrace()
    else this.cancelGrace ??= this.d.timer(() => void this.graceOver(), this.d.quitGraceMs ?? QUIT_GRACE_MS)
  }

  /** The grace period passed: reads everything again, and quits only if all of it still holds. */
  private async graceOver(): Promise<void> {
    this.cancelGrace = null
    try {
      const { whenClosed, busy } = await this.closeState()
      // A run that started meanwhile keeps the wait going: the next idle read starts another grace period.
      if (!this.quitWhenIdle || this.disposed || busy > 0) return
      const away = !this.d.window.isVisible() || this.d.window.isMinimized()
      this.stopWaiting()
      if (away && whenClosed === 'untilAgentsFinish') this.d.quit()
    } catch (err) {
      this.d.onError?.(err)
    }
  }

  /** The setting and the working agents as they are now, not as last drawn. */
  private async closeState(): Promise<{ whenClosed: WhenClosed; busy: number }> {
    const workspaces = await this.d.source.invoke('workspace.list')
    const [{ whenClosed }, boards] = await Promise.all([this.d.source.invoke('settings.get'), this.boardsOf(workspaces)])
    return { whenClosed, busy: countActivity(boards).busy }
  }

  private boardsOf(workspaces: Workspace[]): Promise<BoardTicket[][]> {
    return Promise.all(workspaces.map(async (ws) => (await this.d.source.invoke('board.get', ws.id)).tickets))
  }

  private render(): void {
    const { working, needsYou } = this.activity
    this.d.view.setDot(needsYou > 0)
    this.d.view.setToolTip(tooltipText(working, needsYou))
    this.d.window.setBadge({ count: needsYou, text: badgeText(needsYou), description: badgeDescription(needsYou) })
    this.d.view.setMenu([
      { label: 'Open Mainbus', enabled: true, action: () => this.show() },
      { label: needsYouLabel(needsYou), enabled: needsYou > 0, action: () => this.openNeedsYou(null) },
      null,
      { label: 'Quit', enabled: true, action: () => this.d.quit() }
    ])
  }

  /** Shows the Needs you column of the preferred workspace if it has any such ticket, else of the first that does. */
  private openNeedsYou(preferred: string | null): void {
    const has = (id: string): boolean => (this.needsYouByWorkspace.get(id) ?? 0) > 0
    const target = preferred && has(preferred) ? preferred : (this.workspaces.find((w) => has(w.id))?.id ?? preferred)
    this.show()
    this.d.window.navigate({ to: 'needsYou', workspaceId: target })
  }

  private announce(batch: Arrival[]): void {
    const names = this.workspaces.length > 1 ? new Map(this.workspaces.map((w) => [w.id, w.name])) : null
    const text: ToastText = toastText(batch, names)
    const only = batch.length === 1 ? batch[0]! : null
    // Once per batch, and not for a ticket that is only ready for review.
    if (batch.some((a) => a.column === 'needs_you')) this.d.window.requestAttention()
    this.d.notifier.show({
      ...text,
      onClick: () => {
        if (only) {
          this.show()
          this.d.window.navigate({ to: 'ticket', workspaceId: only.workspaceId, ticketId: only.ticketId })
        } else {
          this.openNeedsYou((batch.find((a) => a.column === 'needs_you') ?? batch[0]!).workspaceId)
        }
      }
    })
  }

  /**
   * The window was asked to close: quit, or keep running (hidden, or minimized on Linux), as the setting says. With
   * "keep running until agents finish" it quits later, once none has worked for the grace period.
   */
  async handleClose(): Promise<void> {
    let choice: WhenClosed = 'quit'
    let action: 'hide' | 'minimize' | 'quit' = 'quit'
    try {
      const { whenClosed, busy } = await this.closeState()
      choice = whenClosed
      action = closeAction({ whenClosed, busyAgents: busy, platform: this.d.platform, minimized: this.d.window.isMinimized() })
    } catch (err) {
      this.d.onError?.(err)
    }
    this.stopWaiting()
    // A `quit` choice never gets past closeAction; testing it here narrows the type for the notice.
    if (action === 'quit' || choice === 'quit') {
      this.d.quit()
      return
    }
    if (action === 'minimize') this.d.window.minimize()
    else this.d.window.hide()
    this.quitWhenIdle = choice === 'untilAgentsFinish'
    // On macOS hiding on close is the convention, and the notice would raise the notification permission prompt.
    if (this.d.platform !== 'darwin' && !this.d.prefs.noticeShown()) {
      this.d.prefs.markNoticeShown()
      this.d.notifier.show({ ...stillRunningText(this.d.platform, choice), onClick: () => this.show() })
    }
    // The agents may have finished while the window was closing.
    if (this.quitWhenIdle) await this.refresh()
  }
}

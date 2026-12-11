import type { EngineEvent } from '../../shared/api'
import type { LoginState } from '../../shared/domain'
import { LOGIN_PAUSE_REASON, LOGIN_RESUME_TEXT } from '../../shared/login'
import { MAX_TIMER_MS, type Clock } from '../holds/clock'
import type { SettingsRepo } from '../store/settings'

/** How often the login is checked while it is expired. */
export const LOGIN_CHECK_MS = 5 * 60 * 1000

export interface LoginGateDeps {
  settings: Pick<SettingsRepo, 'loginExpired' | 'setLoginExpired'>
  clock: Clock
  emit: (e: EngineEvent) => void
  /** True when `claude auth status` says the login works. Never reads credentials and never shows the output. */
  check: () => Promise<boolean>
  /** How long to wait between checks (tests shorten it). */
  checkMs?: number
  runner: {
    /** Pauses the working agents (the one that failed first); the part that matters happens before it returns. */
    pauseForUsageLimit(firstRunId: string | null): void
    /** Puts the agents the pause stopped at the front of the queue, in the order they were paused, with `text` as the prompt. */
    releaseLimitPaused(text: string): Promise<void>
    limitPausedCount(): Promise<number>
  }
  /** The login works again: the orchestrator sends what it held and the wake scheduler goes on. */
  restored: () => Promise<void> | void
}

/**
 * The app-wide Claude login. When a turn fails because the login expired, every working agent is paused, nothing
 * starts, and the user is told once. The login is checked now and then (and when the user says they signed in);
 * once it works, the agents resume in the order they were paused. The state is stored, so it survives a restart.
 */
export class LoginGate {
  private expired: { since: string; statusSaw: boolean } | null = null
  private nextAt: number | null = null
  private timer: unknown = null
  private checking: Promise<boolean> | null = null
  private disposed = false

  constructor(private readonly deps: LoginGateDeps) {}

  private get checkMs(): number {
    return this.deps.checkMs ?? LOGIN_CHECK_MS
  }

  private now(): number {
    return this.deps.clock.now().getTime()
  }

  /** Reads the stored state. Before recovery, so the queue is blocked from the start. */
  async load(): Promise<void> {
    const stored = await this.deps.settings.loginExpired()
    if (stored) this.expired = { since: stored.since, statusSaw: stored.statusSaw }
  }

  /** After recovery: when stored as expired, checks at once and arms the timer. */
  async start(): Promise<void> {
    if (this.disposed || !this.expired) return
    this.arm()
    await this.periodic()
  }

  dispose(): void {
    this.disposed = true
    this.clearTimer()
  }

  isExpired(): boolean {
    return this.expired !== null
  }

  /** When the login is checked next (ms since the epoch); null when it works. */
  nextCheckAt(): number | null {
    if (!this.expired) return null
    return this.nextAt ?? this.now() + this.checkMs
  }

  /** What a paused agent's card says; empty when the login works. */
  pauseReason(): string {
    return this.expired ? LOGIN_PAUSE_REASON : ''
  }

  async state(): Promise<LoginState> {
    if (!this.expired) return { kind: 'ok' }
    const next = this.nextCheckAt()
    return {
      kind: 'expired',
      since: this.expired.since,
      paused: await this.deps.runner.limitPausedCount(),
      nextCheckAt: next === null ? null : new Date(next).toISOString()
    }
  }

  async publish(): Promise<void> {
    if (this.disposed) return
    const state = await this.state().catch(() => null)
    if (state) this.deps.emit({ type: 'login.changed', state })
  }

  /**
   * An agent or the orchestrator's turn failed on the login: the login counts as expired (once; `since` stays the same
   * while it is), and every working agent is paused.
   */
  failed(runId: string | null): void {
    if (this.disposed) return
    const first = this.expired === null
    // Set before the agents are paused: their notice reads the reason from the gate.
    if (first) {
      this.expired = { since: new Date(this.now()).toISOString(), statusSaw: false }
      this.arm()
    }
    this.deps.runner.pauseForUsageLimit(runId)
    if (!first) {
      void this.publish()
      return
    }
    void this.persist().then(() => this.publish())
    void this.periodic()
  }

  /** A turn got an answer from the API: the login works. */
  gotThrough(): void {
    if (this.expired) void this.end()
  }

  /** The user's "I've signed in": checks now. Works whatever the periodic checks saw. */
  async recheck(): Promise<LoginState> {
    if (!this.expired) return { kind: 'ok' }
    const ok = await this.runCheck()
    if (ok) await this.end()
    else await this.sawFailure()
    return this.state()
  }

  /** Runs one check; checks never overlap. */
  private runCheck(): Promise<boolean> {
    if (!this.checking) {
      this.checking = this.deps
        .check()
        .catch(() => false)
        .finally(() => {
          this.checking = null
        })
    }
    return this.checking
  }

  private async sawFailure(): Promise<void> {
    if (!this.expired || this.expired.statusSaw) return
    this.expired.statusSaw = true
    await this.persist()
  }

  /**
   * A periodic check. Success ends the outage only when a check has already seen the login fail: if `claude auth status`
   * says all is well while turns fail, only the button or a successful turn ends it (else agents would resume, fail and
   * pause again every few minutes).
   */
  private async periodic(): Promise<void> {
    if (this.disposed || !this.expired) return
    const ok = await this.runCheck()
    if (this.disposed || !this.expired) return
    if (!ok) await this.sawFailure()
    else if (this.expired.statusSaw) await this.end()
  }

  private async end(): Promise<void> {
    if (!this.expired) return
    this.expired = null
    this.nextAt = null
    this.clearTimer()
    await this.persist()
    await this.deps.runner.releaseLimitPaused(LOGIN_RESUME_TEXT)
    await Promise.resolve(this.deps.restored()).catch(() => {})
    await this.publish()
  }

  private async persist(): Promise<void> {
    const e = this.expired
    await this.deps.settings.setLoginExpired(e ? { since: e.since, statusSaw: e.statusSaw } : null).catch(() => {})
  }

  // --- timer ---

  private clearTimer(): void {
    if (this.timer !== null) this.deps.clock.clearTimeout(this.timer)
    this.timer = null
  }

  private arm(): void {
    this.clearTimer()
    if (this.disposed || !this.expired) return
    const at = this.now() + this.checkMs
    this.nextAt = at
    this.timer = this.deps.clock.setTimeout(() => void this.fire(), Math.min(MAX_TIMER_MS, this.checkMs))
  }

  private async fire(): Promise<void> {
    this.timer = null
    if (this.disposed || !this.expired) return
    this.arm()
    await this.periodic()
    await this.publish()
  }
}

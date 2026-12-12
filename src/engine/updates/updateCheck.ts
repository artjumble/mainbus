// Tells an npm install that a newer version is out. It asks the npm registry at most once a day and keeps what
// it answered; it downloads nothing and touches no files. npm is the only way to update.
import type { UpdateState } from '../../shared/domain'
import { NPM_PACKAGE } from '../../shared/npmPackage'
import { compareVersions, isSemver } from '../../shared/semver'
import { MAX_TIMER_MS, type Clock } from '../holds/clock'
import type { SettingsRepo } from '../store/settings'

export const LATEST_URL = `https://registry.npmjs.org/${NPM_PACKAGE.replace('/', '%2F')}/latest`

const DAY_MS = 24 * 60 * 60 * 1000
const TIMEOUT_MS = 10_000

export interface UpdateCheckDeps {
  settings: Pick<SettingsRepo, 'get' | 'updateCheck' | 'setUpdateCheck'>
  clock: Clock
  fetch: typeof fetch
  /** This app's version; without one nothing is checked. */
  currentVersion: string | undefined
  /** The app was unpacked by the npm launcher. */
  npmInstall: boolean
  emit: (state: UpdateState) => void
}

export class UpdateCheck {
  private timer: unknown = null
  private running: Promise<void> | null = null
  private readonly closing = new AbortController()

  constructor(private readonly deps: UpdateCheckDeps) {}

  async state(): Promise<UpdateState> {
    const { npmInstall, currentVersion: current } = this.deps
    if (!(await this.enabled())) return { npmInstall, available: null }
    const { latest, dismissed } = await this.deps.settings.updateCheck()
    const newer = latest !== null && isSemver(latest) && compareVersions(latest, current!) > 0 && latest !== dismissed
    return { npmInstall, available: newer ? { current: current!, latest } : null }
  }

  /** Checks if a day has passed, and sets the timer for the next one. Calls while it runs share it. */
  check(): Promise<void> {
    this.running ??= this.run()
      .catch((error: unknown) => console.warn(`Mainbus could not check for updates: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => (this.running = null))
    return this.running
  }

  async dismiss(version: string): Promise<UpdateState> {
    if (!isSemver(version)) throw new Error('Not a version')
    await this.deps.settings.setUpdateCheck({ dismissed: version })
    return this.publish()
  }

  /** After the setting changed: shows or hides the notice at once, and checks if one is due. */
  async settingChanged(): Promise<void> {
    await this.publish()
    void this.check()
  }

  dispose(): void {
    this.closing.abort()
    this.clearTimer()
  }

  /** A check under way writes to the database; wait for it before closing that. */
  async idle(): Promise<void> {
    await this.running
  }

  private async enabled(): Promise<boolean> {
    return this.deps.npmInstall && isSemver(this.deps.currentVersion) && (await this.deps.settings.get()).updateNotice
  }

  private async publish(): Promise<UpdateState> {
    const state = await this.state()
    this.deps.emit(state)
    return state
  }

  private async run(): Promise<void> {
    if (this.closing.signal.aborted || !(await this.enabled())) return this.clearTimer()
    const now = this.deps.clock.now().getTime()
    let checked = Date.parse((await this.deps.settings.updateCheck()).checkedAt ?? '')
    // A time in the future (the system clock was set back) counts as never checked.
    if (!(checked <= now && now - checked < DAY_MS)) {
      checked = now
      // Recorded first: at most once a day, offline too.
      await this.deps.settings.setUpdateCheck({ checkedAt: new Date(now).toISOString() })
      const latest = await this.latest()
      if (this.closing.signal.aborted) return
      if (latest !== null) {
        await this.deps.settings.setUpdateCheck({ latest })
        await this.publish()
      }
    } else {
      await this.publish()
    }
    this.schedule(checked + DAY_MS - this.deps.clock.now().getTime())
  }

  /** The newest published version, or null when the registry can't say (offline counts as that). */
  private async latest(): Promise<string | null> {
    try {
      const response = await this.deps.fetch(LATEST_URL, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(TIMEOUT_MS)])
      })
      if (!response.ok) return null
      const { version } = (await response.json()) as { version?: unknown }
      return isSemver(version) ? version : null
    } catch {
      return null
    }
  }

  private schedule(ms: number): void {
    this.clearTimer()
    if (this.closing.signal.aborted) return
    this.timer = this.deps.clock.setTimeout(() => void this.check(), Math.min(MAX_TIMER_MS, Math.max(0, ms)))
  }

  private clearTimer(): void {
    if (this.timer !== null) this.deps.clock.clearTimeout(this.timer)
    this.timer = null
  }
}

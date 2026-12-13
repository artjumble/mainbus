import path from 'node:path'
import { eq, inArray } from 'drizzle-orm'
import {
  TICKET_FOLDERS_LOCATION_MAX,
  AGENT_CAP_DEFAULT,
  AGENT_CAP_MAX,
  AGENT_CAP_MIN,
  isReviewWait,
  isThemeId,
  ORCHESTRATOR_WEB_ACCESS_DEFAULT,
  REVIEW_DONE_DEFAULT,
  REVIEW_DONE_WAIT_DEFAULT,
  REVIEW_DONE_WAIT_MAX,
  REVIEW_DONE_WAIT_MIN,
  THEME_DEFAULT,
  THEME_IDS,
  themeOf,
  WHEN_CLOSED_DEFAULT,
  isWhenClosed,
  type AppSettings,
  type Effort,
  type ThemeId,
  type ThemeScheme,
  type WhenClosed
} from '../../shared/domain'
import { DEVELOPER_FEATURES_DEFAULT } from '../../shared/developer'
import { isVoiceLanguage, isVoiceModelId, VOICE_DEFAULTS, VOICE_MICROPHONE_MAX, VOICE_MODELS, type VoiceSettings } from '../../shared/voice'
import { EFFORTS } from '../../shared/models'
import {
  isEffort,
  isOrchestratorFamily,
  ORCHESTRATOR_EFFORT_DEFAULT,
  ORCHESTRATOR_FAMILIES,
  ORCHESTRATOR_MODEL_DEFAULT,
  type OrchestratorFamily
} from '../../shared/orchestratorModel'
import type { Db } from '../db/open'
import { appSettings } from '../db/schema'

const MAX_AGENTS = 'max_agents'
const USAGE_LIMIT = 'usage_limit'
const LOGIN_EXPIRED = 'login_expired'
const WHEN_CLOSED = 'when_closed'
const ORCHESTRATOR_WEB = 'orchestrator_web'
const ORCHESTRATOR_MODEL = 'orchestrator_model'
const ORCHESTRATOR_EFFORT = 'orchestrator_effort'
const REVIEW_DONE = 'review_done'
const REVIEW_DONE_WAIT = 'review_done_wait'
const TICKET_FOLDERS_LOCATION = 'ticket_folders_location'
// A theme id. Before Match Windows was removed it could also be 'system': see migrateSystemTheme.
const DEVELOPER_FEATURES = 'developer_features'
const UPDATE_NOTICE = 'update_notice'
const UPDATE_CHECKED_AT = 'update_checked_at'
const UPDATE_LATEST = 'update_latest'
const UPDATE_DISMISSED = 'update_dismissed'
const THEME = 'theme'
const VOICE_ENABLED = 'voice_enabled'
const VOICE_MODEL = 'voice_model'
const VOICE_LANGUAGE = 'voice_language'
const VOICE_MICROPHONE = 'voice_microphone'
// The light and the dark theme the removed Match Windows setting used; read once by migrateSystemTheme, then deleted.
const LEGACY_MATCH_WINDOWS: Record<ThemeScheme, string> = { light: 'theme_light', dark: 'theme_dark' }

function isThemeOf(scheme: ThemeScheme, v: unknown): v is ThemeId {
  return isThemeId(v) && themeOf(v).scheme === scheme
}

/** The usage-limited state that is kept across a restart: when it began and when it resets (ISO; null when unknown). */
export interface StoredUsageLimit {
  since: string
  resetsAt: string | null
}

/** The expired-login state that is kept across a restart: when it began, and whether a check ever saw the login fail. */
export interface StoredLoginExpired {
  since: string
  statusSaw: boolean
}

/** What the update check keeps: when it last asked npm, the newest version npm named, and the one the user dismissed. */
export interface StoredUpdateCheck {
  checkedAt: string | null
  latest: string | null
  dismissed: string | null
}

/** True for a non-empty absolute path of a sane length (the shape; the folder itself is checked when saving through the engine). */
function validLocation(v: string): boolean {
  return v.length > 0 && v.length <= TICKET_FOLDERS_LOCATION_MAX && (path.win32.isAbsolute(v) || path.posix.isAbsolute(v))
}

/** True for a whole number the setting accepts. */
export function validAgentCap(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= AGENT_CAP_MIN && n <= AGENT_CAP_MAX
}

/** True for a number of minutes the review wait accepts: a multiple of 0.5 from 1 to 30. */
export function validReviewWait(n: unknown): n is number {
  return isReviewWait(n)
}

export interface SettingsRepo {
  get(): Promise<AppSettings>
  /** Stores the number of role agents that may run at once; rejects anything but a whole number from 1 to 10. */
  setMaxAgents(n: number): Promise<AppSettings>
  /** Stores what closing the window does; rejects anything but 'tray' or 'quit'. */
  setWhenClosed(v: WhenClosed): Promise<AppSettings>
  /** Stores whether the orchestrator may read web pages; rejects anything but a boolean. */
  setOrchestratorWebAccess(on: boolean): Promise<AppSettings>
  /** Stores the orchestrator's model family; rejects anything but 'fable', 'opus' or 'sonnet'. */
  setOrchestratorModel(family: OrchestratorFamily): Promise<AppSettings>
  /** Stores the orchestrator's effort; rejects anything but low, medium, high, xhigh or max. */
  setOrchestratorEffort(effort: Effort): Promise<AppSettings>
  /** Stores whether finished tickets are reviewed and the wait in minutes (multiples of 0.5, 1 to 30); rejects anything else. */
  setReviewDone(v: { on?: boolean; waitMinutes?: number }): Promise<AppSettings>
  /** Stores whether Developer features are on; rejects anything but a boolean. The environment variable can still turn them on. */
  setDeveloperFeatures(on: boolean): Promise<AppSettings>
  /** Stores whether an npm install says when a new version is out; rejects anything but a boolean. */
  setUpdateNotice(on: boolean): Promise<AppSettings>
  updateCheck(): Promise<StoredUpdateCheck>
  /** Stores the given parts of the update check's state. */
  setUpdateCheck(patch: { checkedAt?: string; latest?: string; dismissed?: string }): Promise<void>
  /** Stores the theme; rejects anything but a theme id. */
  setTheme(v: ThemeId): Promise<AppSettings>
  /**
   * Once, for someone who had Match Windows: replaces a stored 'system' with their stored dark theme if the system is
   * dark, else their light one (Dark or Light if they never picked), and deletes the old light and dark picks.
   * Does nothing for any other value.
   */
  migrateSystemTheme(systemDark: boolean): Promise<void>
  /** Stores the given Voice input settings; rejects a model not offered, an unknown language or a long microphone id. */
  setVoice(patch: Partial<VoiceSettings>): Promise<AppSettings>
  /** Stores where new tickets' folders go (an absolute path), or null for the data home. Shape only: see checkTicketFoldersLocation. */
  setTicketFoldersLocation(location: string | null): Promise<AppSettings>
  /** The usage limit Mainbus is in, or null when it is not limited. */
  usageLimit(): Promise<StoredUsageLimit | null>
  /** Stores the usage limit; null clears it. */
  setUsageLimit(limit: StoredUsageLimit | null): Promise<void>
  /** The expired Claude login Mainbus is waiting out, or null when the login works. */
  loginExpired(): Promise<StoredLoginExpired | null>
  /** Stores the expired login; null clears it. */
  setLoginExpired(state: StoredLoginExpired | null): Promise<void>
}

/** The saved choice. `tray`, saved before there were three choices, kept running for agents: the closest is `untilAgentsFinish`. */
function whenClosedOf(stored: string | undefined): WhenClosed {
  if (stored === 'tray') return 'untilAgentsFinish'
  return isWhenClosed(stored) ? stored : WHEN_CLOSED_DEFAULT
}

export function createSettingsRepo(db: Db, opts: { developerFromEnv?: boolean } = {}): SettingsRepo {
  const fromEnv = opts.developerFromEnv === true
  async function get(): Promise<AppSettings> {
    // One read: the runner asks for the agent cap on every start.
    const rows = await db
      .select()
      .from(appSettings)
      .where(inArray(appSettings.key, [MAX_AGENTS, WHEN_CLOSED, ORCHESTRATOR_WEB, ORCHESTRATOR_MODEL, ORCHESTRATOR_EFFORT, REVIEW_DONE, REVIEW_DONE_WAIT, TICKET_FOLDERS_LOCATION, THEME, VOICE_ENABLED, VOICE_MODEL, VOICE_LANGUAGE, VOICE_MICROPHONE, DEVELOPER_FEATURES, UPDATE_NOTICE]))
    const value = (key: string): string | undefined => rows.find((r) => r.key === key)?.value
    const stored = Number(value(MAX_AGENTS) ?? NaN)
    const theme = value(THEME)
    const model = value(ORCHESTRATOR_MODEL)
    const effort = value(ORCHESTRATOR_EFFORT)
    const voiceModel = value(VOICE_MODEL)
    const voiceLanguage = value(VOICE_LANGUAGE)
    const voiceMicrophone = value(VOICE_MICROPHONE)
    const wait = Number(value(REVIEW_DONE_WAIT) ?? NaN)
    const developerStored = value(DEVELOPER_FEATURES) === 'on' ? true : value(DEVELOPER_FEATURES) === 'off' ? false : DEVELOPER_FEATURES_DEFAULT
    return {
      maxAgents: validAgentCap(stored) ? stored : AGENT_CAP_DEFAULT,
      whenClosed: whenClosedOf(value(WHEN_CLOSED)),
      orchestratorWebAccess: value(ORCHESTRATOR_WEB) === 'off' ? false : ORCHESTRATOR_WEB_ACCESS_DEFAULT,
      orchestratorModel: isOrchestratorFamily(model) ? model : ORCHESTRATOR_MODEL_DEFAULT,
      orchestratorEffort: isEffort(effort) ? effort : ORCHESTRATOR_EFFORT_DEFAULT,
      reviewDoneTickets: value(REVIEW_DONE) === 'off' ? false : REVIEW_DONE_DEFAULT,
      reviewDoneWaitMinutes: validReviewWait(wait) ? wait : REVIEW_DONE_WAIT_DEFAULT,
      ticketFoldersLocation: ((v) => (v !== undefined && validLocation(v) ? v : null))(value(TICKET_FOLDERS_LOCATION)),
      theme: isThemeId(theme) ? theme : THEME_DEFAULT,
      developerFeatures: developerStored || fromEnv,
      developerFeaturesFromEnv: fromEnv,
      updateNotice: value(UPDATE_NOTICE) !== 'off',
      voice: {
        enabled: value(VOICE_ENABLED) === 'off' ? false : VOICE_DEFAULTS.enabled,
        model: isVoiceModelId(voiceModel) ? voiceModel : VOICE_DEFAULTS.model,
        language: isVoiceLanguage(voiceLanguage) ? voiceLanguage : VOICE_DEFAULTS.language,
        microphone: voiceMicrophone !== undefined && voiceMicrophone.length <= VOICE_MICROPHONE_MAX ? voiceMicrophone : VOICE_DEFAULTS.microphone
      }
    }
  }

  async function put(key: string, value: string): Promise<void> {
    await db.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } })
  }

  return {
    get,
    async usageLimit() {
      const [row] = await db.select().from(appSettings).where(eq(appSettings.key, USAGE_LIMIT))
      if (!row) return null
      try {
        const v = JSON.parse(row.value) as Partial<StoredUsageLimit>
        if (typeof v.since !== 'string') return null
        return { since: v.since, resetsAt: typeof v.resetsAt === 'string' ? v.resetsAt : null }
      } catch {
        return null
      }
    },
    async setUsageLimit(limit) {
      if (limit === null) {
        await db.delete(appSettings).where(eq(appSettings.key, USAGE_LIMIT))
        return
      }
      const value = JSON.stringify(limit)
      await db.insert(appSettings).values({ key: USAGE_LIMIT, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } })
    },
    async loginExpired() {
      const [row] = await db.select().from(appSettings).where(eq(appSettings.key, LOGIN_EXPIRED))
      if (!row) return null
      try {
        const v = JSON.parse(row.value) as Partial<StoredLoginExpired>
        if (typeof v.since !== 'string') return null
        return { since: v.since, statusSaw: v.statusSaw === true }
      } catch {
        return null
      }
    },
    async setLoginExpired(state) {
      if (state === null) {
        await db.delete(appSettings).where(eq(appSettings.key, LOGIN_EXPIRED))
        return
      }
      const value = JSON.stringify(state)
      await db.insert(appSettings).values({ key: LOGIN_EXPIRED, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } })
    },
    async setMaxAgents(n) {
      if (!validAgentCap(n)) throw new Error(`Agents running at once must be a whole number from ${AGENT_CAP_MIN} to ${AGENT_CAP_MAX}`)
      await db
        .insert(appSettings)
        .values({ key: MAX_AGENTS, value: String(n) })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: String(n) } })
      return get()
    },
    async setWhenClosed(v) {
      if (!isWhenClosed(v)) throw new Error("When I close the window must be 'keep', 'untilAgentsFinish' or 'quit'")
      await db
        .insert(appSettings)
        .values({ key: WHEN_CLOSED, value: v })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: v } })
      return get()
    },
    async setOrchestratorWebAccess(on) {
      if (typeof on !== 'boolean') throw new Error('Let the orchestrator read web pages must be on or off')
      await put(ORCHESTRATOR_WEB, on ? 'on' : 'off')
      return get()
    },
    async setOrchestratorModel(family) {
      if (!isOrchestratorFamily(family)) throw new Error(`The orchestrator's model must be ${ORCHESTRATOR_FAMILIES.map((f) => `'${f}'`).join(', ')}`)
      await put(ORCHESTRATOR_MODEL, family)
      return get()
    },
    async setOrchestratorEffort(effort) {
      if (!isEffort(effort)) throw new Error(`The orchestrator's effort must be ${EFFORTS.map((e) => `'${e}'`).join(', ')}`)
      await put(ORCHESTRATOR_EFFORT, effort)
      return get()
    },
    async setReviewDone({ on, waitMinutes }) {
      if (on !== undefined && typeof on !== 'boolean') throw new Error('Review finished tickets for follow-ups must be on or off')
      if (waitMinutes !== undefined && !validReviewWait(waitMinutes)) {
        throw new Error(`The wait before reviewing must be a multiple of half a minute from ${REVIEW_DONE_WAIT_MIN} to ${REVIEW_DONE_WAIT_MAX}`)
      }
      if (on !== undefined) await put(REVIEW_DONE, on ? 'on' : 'off')
      if (waitMinutes !== undefined) await put(REVIEW_DONE_WAIT, String(waitMinutes))
      return get()
    },
    async setDeveloperFeatures(on) {
      if (typeof on !== 'boolean') throw new Error('Developer features must be on or off')
      await put(DEVELOPER_FEATURES, on ? 'on' : 'off')
      return get()
    },
    async setUpdateNotice(on) {
      if (typeof on !== 'boolean') throw new Error('Tell me when a new version is out must be on or off')
      await put(UPDATE_NOTICE, on ? 'on' : 'off')
      return get()
    },
    async updateCheck() {
      const rows = await db.select().from(appSettings).where(inArray(appSettings.key, [UPDATE_CHECKED_AT, UPDATE_LATEST, UPDATE_DISMISSED]))
      const value = (key: string): string | null => rows.find((r) => r.key === key)?.value ?? null
      return { checkedAt: value(UPDATE_CHECKED_AT), latest: value(UPDATE_LATEST), dismissed: value(UPDATE_DISMISSED) }
    },
    async setUpdateCheck({ checkedAt, latest, dismissed }) {
      if (checkedAt !== undefined) await put(UPDATE_CHECKED_AT, checkedAt)
      if (latest !== undefined) await put(UPDATE_LATEST, latest)
      if (dismissed !== undefined) await put(UPDATE_DISMISSED, dismissed)
    },
    async setTheme(v) {
      if (!isThemeId(v)) throw new Error(`Theme must be ${THEME_IDS.map((id) => `'${id}'`).join(', ')}`)
      await put(THEME, v)
      return get()
    },
    async setVoice(patch) {
      if (patch.enabled !== undefined && typeof patch.enabled !== 'boolean') throw new Error('Voice input must be on or off')
      if (patch.model !== undefined && !isVoiceModelId(patch.model)) throw new Error(`The voice model must be ${VOICE_MODELS.map((m) => `'${m.id}'`).join(' or ')}`)
      if (patch.language !== undefined && !isVoiceLanguage(patch.language)) throw new Error("The voice language must be 'auto' or a language Whisper knows")
      if (patch.microphone !== undefined && (typeof patch.microphone !== 'string' || patch.microphone.length > VOICE_MICROPHONE_MAX)) {
        throw new Error(`The microphone must be a device id of at most ${VOICE_MICROPHONE_MAX} characters`)
      }
      if (patch.enabled !== undefined) await put(VOICE_ENABLED, patch.enabled ? 'on' : 'off')
      if (patch.model !== undefined) await put(VOICE_MODEL, patch.model)
      if (patch.language !== undefined) await put(VOICE_LANGUAGE, patch.language)
      if (patch.microphone !== undefined) await put(VOICE_MICROPHONE, patch.microphone)
      return get()
    },
    async setTicketFoldersLocation(location) {
      if (location === null) {
        await db.delete(appSettings).where(eq(appSettings.key, TICKET_FOLDERS_LOCATION))
        return get()
      }
      if (typeof location !== 'string' || !validLocation(location)) {
        throw new Error(`The ticket folders location must be a full path of at most ${TICKET_FOLDERS_LOCATION_MAX} characters`)
      }
      await put(TICKET_FOLDERS_LOCATION, location)
      return get()
    },
    async migrateSystemTheme(systemDark) {
      const keys = [THEME, LEGACY_MATCH_WINDOWS.light, LEGACY_MATCH_WINDOWS.dark]
      const rows = await db.select().from(appSettings).where(inArray(appSettings.key, keys))
      const value = (key: string): string | undefined => rows.find((r) => r.key === key)?.value
      if (value(THEME) === 'system') {
        const scheme: ThemeScheme = systemDark ? 'dark' : 'light'
        const picked = value(LEGACY_MATCH_WINDOWS[scheme])
        await put(THEME, isThemeOf(scheme, picked) ? picked : scheme)
      }
      if (rows.some((r) => r.key !== THEME)) {
        await db.delete(appSettings).where(inArray(appSettings.key, [LEGACY_MATCH_WINDOWS.light, LEGACY_MATCH_WINDOWS.dark]))
      }
    }
  }
}

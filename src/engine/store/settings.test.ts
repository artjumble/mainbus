import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/open'
import { appSettings } from '../db/schema'
import { VOICE_DEFAULTS } from '../../shared/voice'
import { createSettingsRepo } from './settings'
import { openTestDb } from './testDb'

let db: Db
let cleanup: () => void
beforeEach(async () => {
  ;({ db, cleanup } = await openTestDb())
})
afterEach(() => cleanup())

/** The Theme setting of a new user: Light. */
const LIGHT = 'light'
/** The orchestrator of a new user: Opus at medium effort, as before there was a setting. */
const ORCHESTRATOR = { orchestratorModel: 'opus', orchestratorEffort: 'medium', reviewDoneTickets: true, reviewDoneWaitMinutes: 2, ticketFoldersLocation: null, developerFeatures: false, developerFeaturesFromEnv: false, updateNotice: true } as const

describe('settings repo', () => {
  it('allows three agents at once until the user says otherwise', async () => {
    expect(await createSettingsRepo(db).get()).toEqual({ maxAgents: 3, whenClosed: 'untilAgentsFinish', orchestratorWebAccess: true, ...ORCHESTRATOR, theme: LIGHT, voice: VOICE_DEFAULTS })
  })

  it('stores the number of agents, and a second repo over the same database reads it', async () => {
    expect(await createSettingsRepo(db).setMaxAgents(5)).toEqual({ maxAgents: 5, whenClosed: 'untilAgentsFinish', orchestratorWebAccess: true, ...ORCHESTRATOR, theme: LIGHT, voice: VOICE_DEFAULTS })
    await createSettingsRepo(db).setMaxAgents(1)
    expect(await createSettingsRepo(db).get()).toEqual({ maxAgents: 1, whenClosed: 'untilAgentsFinish', orchestratorWebAccess: true, ...ORCHESTRATOR, theme: LIGHT, voice: VOICE_DEFAULTS })
  })

  it.each([0, 11, 2.5, -1, Number.NaN, '3' as unknown as number])('refuses %s', async (n) => {
    await expect(createSettingsRepo(db).setMaxAgents(n)).rejects.toThrow('from 1 to 10')
    expect(await createSettingsRepo(db).get()).toEqual({ maxAgents: 3, whenClosed: 'untilAgentsFinish', orchestratorWebAccess: true, ...ORCHESTRATOR, theme: LIGHT, voice: VOICE_DEFAULTS })
  })

  it('keeps the usage limit across a second repo, and clears it', async () => {
    expect(await createSettingsRepo(db).usageLimit()).toBeNull()
    await createSettingsRepo(db).setUsageLimit({ since: '2026-11-02T09:00:00.000Z', resetsAt: '2026-11-02T10:00:00.000Z' })
    expect(await createSettingsRepo(db).usageLimit()).toEqual({ since: '2026-11-02T09:00:00.000Z', resetsAt: '2026-11-02T10:00:00.000Z' })
    await createSettingsRepo(db).setUsageLimit({ since: '2026-11-02T09:00:00.000Z', resetsAt: null })
    expect(await createSettingsRepo(db).usageLimit()).toEqual({ since: '2026-11-02T09:00:00.000Z', resetsAt: null })
    await createSettingsRepo(db).setUsageLimit(null)
    expect(await createSettingsRepo(db).usageLimit()).toBeNull()
    // The agent cap is untouched.
    expect(await createSettingsRepo(db).get()).toEqual({ maxAgents: 3, whenClosed: 'untilAgentsFinish', orchestratorWebAccess: true, ...ORCHESTRATOR, theme: LIGHT, voice: VOICE_DEFAULTS })
  })

  it('keeps running until agents finish until the user says otherwise, and remembers each choice', async () => {
    expect((await createSettingsRepo(db).get()).whenClosed).toBe('untilAgentsFinish')
    for (const choice of ['keep', 'quit', 'untilAgentsFinish'] as const) {
      expect((await createSettingsRepo(db).setWhenClosed(choice)).whenClosed).toBe(choice)
      expect((await createSettingsRepo(db).get()).whenClosed).toBe(choice)
    }
  })

  it('reads a saved tray setting as keep running until agents finish', async () => {
    await db.insert(appSettings).values({ key: 'when_closed', value: 'tray' })
    expect((await createSettingsRepo(db).get()).whenClosed).toBe('untilAgentsFinish')
  })

  it.each(['tray', 'never', '', null, 1])('refuses %s as what to do on close, and an unknown stored value reads as the default', async (v) => {
    await expect(createSettingsRepo(db).setWhenClosed(v as unknown as 'keep')).rejects.toThrow("'keep', 'untilAgentsFinish' or 'quit'")
    await db.insert(appSettings).values({ key: 'when_closed', value: 'bogus' })
    expect((await createSettingsRepo(db).get()).whenClosed).toBe('untilAgentsFinish')
  })

  it('lets the orchestrator read web pages until the user says otherwise, and remembers the choice', async () => {
    expect((await createSettingsRepo(db).get()).orchestratorWebAccess).toBe(true)
    expect((await createSettingsRepo(db).setOrchestratorWebAccess(false)).orchestratorWebAccess).toBe(false)
    expect((await createSettingsRepo(db).get()).orchestratorWebAccess).toBe(false)
    expect((await createSettingsRepo(db).setOrchestratorWebAccess(true)).orchestratorWebAccess).toBe(true)
    await expect(createSettingsRepo(db).setOrchestratorWebAccess('off' as unknown as boolean)).rejects.toThrow('on or off')
  })

  it("runs the orchestrator on Opus at medium effort until the user says otherwise, and remembers each choice", async () => {
    expect(await createSettingsRepo(db).get()).toMatchObject(ORCHESTRATOR)
    expect(await createSettingsRepo(db).setOrchestratorModel('fable')).toMatchObject({ orchestratorModel: 'fable', orchestratorEffort: 'medium' })
    expect(await createSettingsRepo(db).setOrchestratorEffort('max')).toMatchObject({ orchestratorModel: 'fable', orchestratorEffort: 'max' })
    expect(await createSettingsRepo(db).get()).toMatchObject({ orchestratorModel: 'fable', orchestratorEffort: 'max' })
    await createSettingsRepo(db).setOrchestratorModel('sonnet')
    await createSettingsRepo(db).setOrchestratorEffort('xhigh')
    expect(await createSettingsRepo(db).get()).toMatchObject({ orchestratorModel: 'sonnet', orchestratorEffort: 'xhigh' })
  })

  it.each(['haiku', 'claude-opus-5-5', '', 3])("refuses %s as the orchestrator's model", async (m) => {
    await expect(createSettingsRepo(db).setOrchestratorModel(m as 'opus')).rejects.toThrow("The orchestrator's model must be 'fable', 'opus', 'sonnet'")
    expect((await createSettingsRepo(db).get()).orchestratorModel).toBe('opus')
  })

  it.each(['none', 'High', '', null])("refuses %s as the orchestrator's effort", async (e) => {
    await expect(createSettingsRepo(db).setOrchestratorEffort(e as 'high')).rejects.toThrow("The orchestrator's effort must be 'low', 'medium', 'high', 'xhigh', 'max'")
    expect((await createSettingsRepo(db).get()).orchestratorEffort).toBe('medium')
  })

  it('reads an orchestrator model or effort it does not know as the default', async () => {
    await db.insert(appSettings).values([
      { key: 'orchestrator_model', value: 'haiku' },
      { key: 'orchestrator_effort', value: 'turbo' }
    ])
    expect(await createSettingsRepo(db).get()).toMatchObject(ORCHESTRATOR)
  })

  it('draws the app in Light until the user picks, and remembers each theme', async () => {
    expect((await createSettingsRepo(db).get()).theme).toBe(LIGHT)
    expect(await createSettingsRepo(db).setTheme('dark')).toEqual({ maxAgents: 3, whenClosed: 'untilAgentsFinish', orchestratorWebAccess: true, ...ORCHESTRATOR, theme: 'dark', voice: VOICE_DEFAULTS })
    for (const theme of ['night-owl', 'light-owl', 'dark', 'light'] as const) {
      await createSettingsRepo(db).setTheme(theme)
      expect((await createSettingsRepo(db).get()).theme).toBe(theme)
    }
  })

  it.each(['auto', 'system', 'Dark', 'Night Owl', '', null, 1])('refuses %s as the theme, and an unknown stored value reads as Light', async (v) => {
    await expect(createSettingsRepo(db).setTheme(v as unknown as 'dark')).rejects.toThrow("'light', 'dark', 'night-owl', 'light-owl'")
    await db.insert(appSettings).values({ key: 'theme', value: 'bogus' })
    expect((await createSettingsRepo(db).get()).theme).toBe(LIGHT)
  })

  it('reads a stored system choice as Light until it is migrated', async () => {
    await db.insert(appSettings).values({ key: 'theme', value: 'system' })
    expect((await createSettingsRepo(db).get()).theme).toBe(LIGHT)
  })

  describe('migrating Match Windows', () => {
    const rows = async (): Promise<Record<string, string>> => Object.fromEntries((await db.select().from(appSettings)).map((r) => [r.key, r.value]))

    it.each([
      [true, 'night-owl'],
      [false, 'light-owl']
    ])('with the system dark %s, a stored system choice becomes their theme for that scheme, once, and the old picks go', async (systemDark, expected) => {
      await db.insert(appSettings).values([
        { key: 'theme', value: 'system' },
        { key: 'theme_light', value: 'light-owl' },
        { key: 'theme_dark', value: 'night-owl' }
      ])
      await createSettingsRepo(db).migrateSystemTheme(systemDark)
      expect((await createSettingsRepo(db).get()).theme).toBe(expected)
      expect(await rows()).toEqual({ theme: expected })

      // Once: the next launch, with the other scheme, changes nothing.
      await createSettingsRepo(db).migrateSystemTheme(!systemDark)
      expect((await createSettingsRepo(db).get()).theme).toBe(expected)
    })

    it('uses Light or Dark when they never picked, or the pick is unknown or of the other scheme', async () => {
      await db.insert(appSettings).values({ key: 'theme', value: 'system' })
      await createSettingsRepo(db).migrateSystemTheme(true)
      expect((await createSettingsRepo(db).get()).theme).toBe('dark')

      await db.delete(appSettings)
      await db.insert(appSettings).values([
        { key: 'theme', value: 'system' },
        { key: 'theme_light', value: 'night-owl' },
        { key: 'theme_dark', value: 'bogus' }
      ])
      await createSettingsRepo(db).migrateSystemTheme(false)
      expect((await createSettingsRepo(db).get()).theme).toBe('light')
    })

    it.each(['light', 'dark', 'night-owl', 'light-owl'] as const)('leaves %s as it is, and drops stale picks', async (theme) => {
      await db.insert(appSettings).values([
        { key: 'theme', value: theme },
        { key: 'theme_dark', value: 'night-owl' }
      ])
      await createSettingsRepo(db).migrateSystemTheme(true)
      expect(await rows()).toEqual({ theme })
    })

    it('does nothing for a new user', async () => {
      await createSettingsRepo(db).migrateSystemTheme(true)
      expect(await rows()).toEqual({})
      expect((await createSettingsRepo(db).get()).theme).toBe(LIGHT)
    })
  })

  it('accepts both ends of the range', async () => {
    await createSettingsRepo(db).setMaxAgents(10)
    expect((await createSettingsRepo(db).get()).maxAgents).toBe(10)
    await createSettingsRepo(db).setMaxAgents(1)
    expect((await createSettingsRepo(db).get()).maxAgents).toBe(1)
  })
})

describe('voice input settings', () => {
  it('is on with the base model, automatic language and the default microphone', async () => {
    expect((await createSettingsRepo(db).get()).voice).toEqual({ enabled: true, model: 'whisper-base', language: 'auto', microphone: '' })
  })

  it('stores each setting, keeps the others, and reads them back from a second repo', async () => {
    await createSettingsRepo(db).setVoice({ enabled: false })
    await createSettingsRepo(db).setVoice({ model: 'whisper-small', language: 'de' })
    const settings = await createSettingsRepo(db).setVoice({ microphone: 'device-1' })
    expect(settings.voice).toEqual({ enabled: false, model: 'whisper-small', language: 'de', microphone: 'device-1' })
    expect((await createSettingsRepo(db).get()).voice).toEqual(settings.voice)
  })

  it.each([[{ enabled: 'yes' }], [{ model: 'whisper-huge' }], [{ language: 'klingon' }], [{ microphone: 'x'.repeat(257) }]])(
    'refuses %j and changes nothing',
    async (patch) => {
      const repo = createSettingsRepo(db)
      await expect(repo.setVoice(patch as never)).rejects.toThrow()
      expect((await repo.get()).voice).toEqual(VOICE_DEFAULTS)
    }
  )
})

describe('the review of finished tickets', () => {
  it('is on with a two-minute wait until the user says otherwise', async () => {
    expect(await createSettingsRepo(db).get()).toMatchObject({ reviewDoneTickets: true, reviewDoneWaitMinutes: 2 })
  })

  it('stores the switch and the wait separately', async () => {
    expect(await createSettingsRepo(db).setReviewDone({ on: false })).toMatchObject({ reviewDoneTickets: false, reviewDoneWaitMinutes: 2 })
    expect(await createSettingsRepo(db).setReviewDone({ waitMinutes: 10 })).toMatchObject({ reviewDoneTickets: false, reviewDoneWaitMinutes: 10 })
    expect(await createSettingsRepo(db).setReviewDone({ on: true })).toMatchObject({ reviewDoneTickets: true, reviewDoneWaitMinutes: 10 })
  })

  it('stores half minutes and reads them back as decimals', async () => {
    const repo = createSettingsRepo(db)
    expect(await repo.setReviewDone({ waitMinutes: 1.5 })).toMatchObject({ reviewDoneWaitMinutes: 1.5 })
    expect((await createSettingsRepo(db).get()).reviewDoneWaitMinutes).toBe(1.5)
    expect(await repo.setReviewDone({ waitMinutes: 30 })).toMatchObject({ reviewDoneWaitMinutes: 30 })
  })

  it('rejects anything but a boolean and a multiple of half a minute from 1 to 30', async () => {
    const repo = createSettingsRepo(db)
    await expect(repo.setReviewDone({ on: 'off' as unknown as boolean })).rejects.toThrow('on or off')
    for (const bad of [0, 0.5, 1.3, 30.5, 31, Number.NaN, '5' as unknown as number]) {
      await expect(repo.setReviewDone({ waitMinutes: bad })).rejects.toThrow('multiple of half a minute from 1 to 30')
    }
    expect((await repo.get()).reviewDoneWaitMinutes).toBe(2)
  })

  it('keeps the ticket folders location: empty by default, stored, cleared with null, and shape-checked', async () => {
    const repo = createSettingsRepo(db)
    expect((await repo.get()).ticketFoldersLocation).toBeNull()
    const root = process.platform === 'win32' ? 'D:\\mb' : '/mnt/mb'
    expect((await repo.setTicketFoldersLocation(root)).ticketFoldersLocation).toBe(root)
    expect((await createSettingsRepo(db).get()).ticketFoldersLocation).toBe(root)
    for (const bad of ['', 'relative/dir', 5 as unknown as string, 'x'.repeat(1001)]) {
      await expect(repo.setTicketFoldersLocation(bad)).rejects.toThrow('full path')
    }
    expect((await repo.get()).ticketFoldersLocation).toBe(root)
    expect((await repo.setTicketFoldersLocation(null)).ticketFoldersLocation).toBeNull()
  })

  it('keeps Developer features off until they are turned on, and the environment turns them on', async () => {
    const repo = createSettingsRepo(db)
    expect(await repo.get()).toMatchObject({ developerFeatures: false, developerFeaturesFromEnv: false })
    expect(await repo.setDeveloperFeatures(true)).toMatchObject({ developerFeatures: true, developerFeaturesFromEnv: false })
    expect((await createSettingsRepo(db).get()).developerFeatures).toBe(true)
    expect((await repo.setDeveloperFeatures(false)).developerFeatures).toBe(false)
    // @ts-expect-error: not a boolean
    await expect(repo.setDeveloperFeatures('on')).rejects.toThrow('Developer features')
    const env = createSettingsRepo(db, { developerFromEnv: true })
    expect(await env.get()).toMatchObject({ developerFeatures: true, developerFeaturesFromEnv: true })
  })
})

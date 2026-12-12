import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '../../shared/domain'
import type { Db } from '../db/open'
import { FakeClock } from '../holds/clock'
import { createSettingsRepo } from '../store/settings'
import { openTestDb } from '../store/testDb'
import { LATEST_URL, UpdateCheck } from './updateCheck'

const DAY = 24 * 60 * 60 * 1000

let db: Db
let cleanup: () => void
let clock: FakeClock
let shown: UpdateState[]
let checks: UpdateCheck[]

beforeEach(async () => {
  ;({ db, cleanup } = await openTestDb())
  clock = new FakeClock(new Date('2026-12-11T09:00:00.000Z'))
  shown = []
  checks = []
})
afterEach(async () => {
  for (const c of checks) {
    c.dispose()
    await c.idle()
  }
  cleanup()
})

const registry = (version: string) => vi.fn<typeof fetch>(async () => Response.json({ name: 'mainbus', version }))

function make(fetch: typeof globalThis.fetch, over: { npmInstall?: boolean; currentVersion?: string } = {}): UpdateCheck {
  const check = new UpdateCheck({
    settings: createSettingsRepo(db),
    clock,
    fetch,
    currentVersion: '0.1.0',
    npmInstall: true,
    emit: (state) => shown.push(state),
    ...over
  })
  checks.push(check)
  return check
}

const newer = { npmInstall: true, available: { current: '0.1.0', latest: '0.2.0' } }
const none = { npmInstall: true, available: null }

describe('the update check', () => {
  it('shows a newer version from the npm registry', async () => {
    const fetch = registry('0.2.0')
    const check = make(fetch)
    await check.check()
    expect(await check.state()).toEqual(newer)
    expect(shown).toEqual([newer])
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([LATEST_URL])
  })

  it.each(['0.1.0', '0.0.9', '0.1.0-rc.1'])('shows nothing when npm has %s', async (version) => {
    const check = make(registry(version))
    await check.check()
    expect(await check.state()).toEqual(none)
  })

  it.each<[string, () => Promise<Response>]>([
    ['offline', () => Promise.reject(new TypeError('fetch failed'))],
    ['a server error', async () => new Response('no', { status: 500 })],
    ['bad JSON', async () => new Response('<html>')],
    ['no version', async () => Response.json({})]
  ])('shows nothing, and does not throw, on %s', async (_what, answer) => {
    const check = make(vi.fn<typeof fetch>(answer))
    await check.check()
    expect(await check.state()).toEqual(none)
    expect(shown).toEqual([])
  })

  it('never asks npm when the app was not installed through it', async () => {
    const fetch = registry('0.2.0')
    const check = make(fetch, { npmInstall: false })
    await check.check()
    expect(await check.state()).toEqual({ npmInstall: false, available: null })
    expect(fetch).not.toHaveBeenCalled()
    expect(clock.pending).toBe(0)
  })

  it('never asks npm while turned off, hides a shown notice, and checks again once turned on', async () => {
    const settings = createSettingsRepo(db)
    await settings.setUpdateNotice(false)
    const fetch = registry('0.2.0')
    const check = make(fetch)
    await check.check()
    expect(fetch).not.toHaveBeenCalled()

    await settings.setUpdateNotice(true)
    await check.settingChanged()
    await check.idle()
    expect(await check.state()).toEqual(newer)

    await settings.setUpdateNotice(false)
    await check.settingChanged()
    await check.idle()
    expect(shown.at(-1)).toEqual(none)
    expect(clock.pending).toBe(0)
  })

  it('asks at most once a day, across restarts and offline too', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.reject(new TypeError('offline')))
    const first = make(fetch)
    await first.check()
    first.dispose()
    await clock.advance(DAY - 1000)
    const second = make(fetch)
    await second.check()
    expect(fetch).toHaveBeenCalledTimes(1)

    await clock.advance(1000)
    await second.idle()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  })

  it('shows a version found before a restart without asking again', async () => {
    await make(registry('0.2.0')).check()
    const fetch = registry('0.2.0')
    const restarted = make(fetch)
    await restarted.check()
    expect(await restarted.state()).toEqual(newer)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps a dismissed version hidden, and shows a newer one', async () => {
    let latest = '0.2.0'
    const check = make(vi.fn<typeof fetch>(async () => Response.json({ version: latest })))
    await check.check()
    expect(await check.dismiss('0.2.0')).toEqual(none)
    expect(await check.state()).toEqual(none)
    await expect(check.dismiss('nonsense')).rejects.toThrow('Not a version')

    latest = '0.3.0'
    await clock.advance(DAY)
    await check.idle()
    await vi.waitFor(async () => expect(await check.state()).toEqual({ npmInstall: true, available: { current: '0.1.0', latest: '0.3.0' } }))
  })

  it('writes no app files, only asks npm for the version', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-update-'))
    try {
      const app = path.join(tmp, 'app')
      const files = ['current.txt', '0.1.0/Mainbus.exe', '0.1.0/.mainbus-npm.json'].map((f) => path.join(app, f))
      for (const file of files) {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, 'as installed')
      }
      const snapshot = () =>
        fs
          .readdirSync(app, { recursive: true, encoding: 'utf8' })
          .sort()
          .map((name) => {
            const stat = fs.statSync(path.join(app, name))
            return [name, stat.mtimeMs, stat.isFile() ? fs.readFileSync(path.join(app, name), 'utf8') : null]
          })
      const before = snapshot()
      const fetch = registry('0.2.0')
      const check = make(fetch)
      await check.check()
      await check.dismiss('0.2.0')
      expect(snapshot()).toEqual(before)
      expect(fetch.mock.calls.map((c) => c[0])).toEqual([LATEST_URL])
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

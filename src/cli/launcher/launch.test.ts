// The whole of `mainbus app` against a fake platform package and a temporary home; the app itself isn't started.
import type { SpawnOptions } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveHome } from '../../engine/home'
import { launchApp, spawnDetached, type SpawnDetached } from './launch'
import { appExecutable } from './platform'
import type { Preflight } from './preflight'
import { KEY, makeArchive, PLATFORM, removeTemp, sha256, tempDir, testHost } from './testApp'
import type { SetupCheck } from '../../shared/domain'

// The real check would run this machine's claude and git.
vi.mock('./preflight', () => ({
  preflightSetup: async () => ({ ok: true, claude: { ok: true, path: 'claude', version: '2' }, git: { ok: true, version: '2' } })
}))

let tmp: string
let home: string
let started: { command: string; args: string[]; options: SpawnOptions }[]
const start: SpawnDetached = async (command, args, options) => {
  started.push({ command, args, options })
}

/** An installed `mainbus` package and its platform package, as npm lays them out. */
function install({ pin = true, platformVersion = '1.2.3', withPlatform = true } = {}): void {
  const root = path.join(tmp, 'package')
  const platformDir = path.join(root, 'node_modules', '@artjumble', `mainbus-${KEY}`)
  fs.mkdirSync(platformDir, { recursive: true })
  let hash = '0'.repeat(64)
  if (withPlatform) {
    hash = sha256(makeArchive(tmp))
    fs.copyFileSync(path.join(tmp, 'app.tar.gz'), path.join(platformDir, 'app.tar.gz'))
    fs.writeFileSync(path.join(platformDir, 'package.json'), JSON.stringify({ name: `@artjumble/mainbus-${KEY}`, version: platformVersion }))
  }
  const mainbus = pin ? { sha256: { [KEY]: hash } } : undefined
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: '@artjumble/mainbus', version: '1.2.3', mainbus }))
}

beforeEach(() => {
  tmp = tempDir()
  home = path.join(tmp, 'home')
  started = []
})
afterEach(() => removeTemp(tmp))

it('unpacks the app into the data home and starts it detached', async () => {
  install()
  const env = {
    MAINBUS_HOME: 'home',
    DISPLAY: ':99',
    SystemRoot: process.env.SystemRoot,
    ELECTRON_RUN_AS_NODE: '1',
    ELECTRON_RENDERER_URL: 'http://localhost:5173',
    KEPT: 'yes'
  }
  const host = testHost(tmp, { env })

  expect(await launchApp(host, ['--x'], start)).toBe(0)
  const dir = path.join(home, 'app', '1.2.3')
  expect(started).toHaveLength(1)
  expect(started[0]!.command).toBe(path.join(dir, appExecutable(PLATFORM)))
  expect(started[0]!.args).toEqual(['--x'])
  expect(started[0]!.options.cwd).toBe(dir)
  // A relative home is made absolute, for an app that runs elsewhere.
  expect(started[0]!.options.env).toEqual({ MAINBUS_HOME: home, DISPLAY: ':99', SystemRoot: process.env.SystemRoot, KEPT: 'yes' })
  expect(fs.readFileSync(path.join(home, 'app', 'current.txt'), 'utf8')).toBe('1.2.3')
  expect(host.printed).toEqual([`Unpacking Mainbus 1.2.3 into ${dir}`])

  expect(await launchApp(host, [], start)).toBe(0)
  expect(started).toHaveLength(2)
  expect(host.printed).toHaveLength(1)
})

const claudeFine = { ok: true, path: 'claude', version: '2' } as const
const gitFine = { ok: true, version: '2' } as const
const claudeBad = (reason: 'not_found' | 'not_logged_in') => ({ ok: false, reason, detail: '' }) as const

it.each<[string, SetupCheck, string[]]>([
  ['claude is missing', { ok: false, claude: claudeBad('not_found'), git: gitFine }, ['  - Install Claude Code: https://code.claude.com/docs/en/setup']],
  ['claude is logged out', { ok: false, claude: claudeBad('not_logged_in'), git: gitFine }, ['  - Run `claude auth login` in a terminal. Mainbus never signs in for you.']],
  ['git is missing', { ok: false, claude: claudeFine, git: { ok: false, detail: 'x' } }, ['  - Install Git: https://git-scm.com/downloads, then restart Mainbus.']],
  ['nothing is missing', { ok: true, claude: claudeFine, git: gitFine }, []]
])('starts the app and prints the hints when %s', async (_what, check, hints) => {
  install()
  const host = testHost(tmp)
  const preflight: Preflight = async () => check
  expect(await launchApp(host, [], start, undefined, preflight)).toBe(0)
  expect(started).toHaveLength(1)
  expect(host.printed.slice(1)).toEqual(hints.length > 0 ? ['Before Mainbus can run agents:', ...hints] : [])
})

it('starts the app and says nothing when the setup check fails', async () => {
  install()
  const host = testHost(tmp)
  expect(await launchApp(host, [], start, undefined, async () => Promise.reject(new Error('boom')))).toBe(0)
  expect(started).toHaveLength(1)
  expect(host.printed).toHaveLength(1)
  expect(host.errors).toEqual([])
})

it('returns 2 when the app cannot be started', async () => {
  install()
  const host = testHost(tmp)
  expect(await launchApp(host, [], async () => Promise.reject(new Error('spawn EACCES')))).toBe(2)
  expect(host.errors).toEqual(['mainbus: spawn EACCES'])
})

it.each<[string, Parameters<typeof install>[0], Parameters<typeof testHost>[1], string]>([
  [
    'the platform package is missing and downloads are off',
    { withPlatform: false },
    { env: { DISPLAY: ':99', MAINBUS_NO_DOWNLOAD: '1', MAINBUS_HOME: 'home' } },
    `@artjumble/mainbus-${KEY}, the package with the app for ${KEY}, isn't installed, and MAINBUS_NO_DOWNLOAD is set`
  ],
  ['there is no pinned hash', { pin: false }, {}, `no pinned SHA-256 for ${KEY}`],
  ['the versions differ', { platformVersion: '1.0.0' }, {}, 'is version 1.0.0, but @artjumble/mainbus is 1.2.3'],
  ['the platform has no package', {}, { arch: 'ia32' }, "isn't available for"],
  ['there is no display', {}, { platform: 'linux', arch: 'x64', env: {} }, 'no display']
])('says so and unpacks nothing when %s', async (_what, installed, overrides, message) => {
  install(installed)
  const host = testHost(tmp, overrides)
  expect(await launchApp(host, [], start)).toBe(2)
  expect(host.errors.join('\n')).toContain(message)
  expect(started).toEqual([])
  expect(fs.existsSync(path.join(home, 'app'))).toBe(false)
})

it("refuses a Mainbus agent the data home of its own app, but not a temporary one", async () => {
  install()
  const env = { MAINBUS_AGENT: '1', MAINBUS_AGENT_HOME: home, DISPLAY: ':99', SystemRoot: process.env.SystemRoot }
  // Without MAINBUS_HOME the launcher would use the default home, here the one the agent's app runs on.
  const usual = resolveHome({}, 'stable', path.join(tmp, 'user'), tmp, PLATFORM).root
  for (const own of [{ ...env, MAINBUS_AGENT_HOME: usual }, { ...env, MAINBUS_HOME: home }]) {
    const host = testHost(tmp, { env: own })
    expect(await launchApp(host, [], start)).toBe(2)
    expect(host.errors.join('\n')).toContain('this is a Mainbus agent')
  }
  expect(started).toEqual([])

  const other = testHost(tmp, { env: { ...env, MAINBUS_HOME: path.join(tmp, 'other') } })
  expect(await launchApp(other, [], start)).toBe(0)
})

it('leaves the started process running on its own', async () => {
  const file = path.join(tmp, 'ran')
  const script = `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(file)}, 'ran'), 1000)`
  await spawnDetached(process.execPath, ['-e', script], { cwd: os.tmpdir() })
  expect(fs.existsSync(file)).toBe(false)
  await vi.waitFor(() => expect(fs.readFileSync(file, 'utf8')).toBe('ran'), { timeout: 20_000, interval: 100 })
}, 30_000)

it('rejects when there is nothing to start', async () => {
  await expect(spawnDetached(path.join(tmp, 'missing'), [], {})).rejects.toThrow('ENOENT')
})

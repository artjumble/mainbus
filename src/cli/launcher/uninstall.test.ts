import fs from 'node:fs'
import path from 'node:path'
import { fakeVersion, removeTemp, tempDir, testHost } from './testApp'
import { uninstallApp } from './uninstall'
import { removeTree } from './versions'

let tmp: string
let home: string
let appRoot: string
/** What isn't the app, and must survive. */
const sentinels = ['mainbus.db', 'electron/prefs', 'work/repo/file', 'bin/mainbus.cmd']

beforeEach(() => {
  tmp = tempDir()
  home = path.join(tmp, 'home')
  appRoot = path.join(home, 'app')
  for (const file of sentinels) {
    fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true })
    fs.writeFileSync(path.join(home, file), 'kept')
  }
})
afterEach(() => removeTemp(tmp))

const install = () => {
  fakeVersion(appRoot, '0.1.0')
  // Its marker is gone, as after a removal that stopped halfway.
  fakeVersion(appRoot, '0.2.0', false)
  fakeVersion(appRoot, '0.3.0.tmp-1')
  fakeVersion(appRoot, '20261122-1000-a1', false)
  fs.writeFileSync(path.join(appRoot, 'current.txt'), '0.2.0')
  fs.writeFileSync(path.join(appRoot, 'previous.txt'), '20261122-1000-a1')
}
const expectDataKept = () => {
  for (const file of sentinels) expect(fs.readFileSync(path.join(home, file), 'utf8'), file).toBe('kept')
}

it('removes the unpacked versions, and keeps stable builds and the data home', () => {
  install()
  const host = testHost(tmp)
  expect(uninstallApp(host, [])).toBe(0)
  expect(fs.readdirSync(appRoot).sort()).toEqual(['20261122-1000-a1', 'previous.txt'])
  expect(host.printed.join('\n')).toContain(`Removed ${path.join(appRoot, '0.1.0')}`)
  expect(host.printed.at(-1)).toContain('npm uninstall -g @artjumble/mainbus')
  expectDataKept()
})

it('removes the whole app folder with --purge-app', () => {
  install()
  expect(uninstallApp(testHost(tmp), ['--purge-app'])).toBe(0)
  expect(fs.existsSync(appRoot)).toBe(false)
  expectDataKept()
})

it('has nothing to do in a home without the app', () => {
  const host = testHost(tmp)
  expect(uninstallApp(host, [])).toBe(0)
  expect(uninstallApp(host, ['--purge-app'])).toBe(0)
  expect(host.printed[0]).toContain('Nothing to remove')
  expectDataKept()
})

it('rejects other arguments without removing anything', () => {
  install()
  const host = testHost(tmp)
  expect(uninstallApp(host, ['--purge'])).toBe(1)
  expect(host.errors.join('\n')).toContain('Usage: mainbus uninstall')
  expect(fs.existsSync(path.join(appRoot, '0.1.0'))).toBe(true)
})

it('says to close Mainbus when something is locked', () => {
  install()
  const host = testHost(tmp)
  const locked = path.join(appRoot, '0.2.0')
  const code = uninstallApp(host, [], (target) => {
    if (target === locked) throw new Error('EBUSY')
    removeTree(target)
  })
  expect(code).toBe(2)
  expect(host.errors.join('\n')).toContain(locked)
  expect(host.errors.at(-1)).toContain('close Mainbus')
  // current.txt still names a folder that is there, and a second run finishes the job.
  expect(fs.readFileSync(path.join(appRoot, 'current.txt'), 'utf8')).toBe('0.2.0')
  expect(uninstallApp(host, [])).toBe(0)
  expect(fs.existsSync(locked)).toBe(false)
})

it("refuses a Mainbus agent the app of its own Mainbus", () => {
  install()
  const host = testHost(tmp, { env: { MAINBUS_AGENT: '1', MAINBUS_AGENT_HOME: home, MAINBUS_HOME: home } })
  expect(uninstallApp(host, ['--purge-app'])).toBe(2)
  expect(fs.existsSync(path.join(appRoot, '0.1.0'))).toBe(true)
})

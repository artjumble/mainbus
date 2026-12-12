// The launcher as it ships: built by vite.launcher.config.ts and loaded by the package's bin, in plain Node.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { build } from 'vite'
import { KEY, removeTemp, tempDir } from './testApp'

const root = path.resolve(import.meta.dirname, '../../..')
let tmp: string
beforeEach(() => {
  tmp = tempDir()
})
afterEach(() => removeTemp(tmp))

it('builds into a launcher that the bin runs', async () => {
  const outDir = path.join(tmp, 'out')
  await build({ configFile: path.join(root, 'vite.launcher.config.ts'), root, logLevel: 'silent', build: { outDir } })

  const pkg = path.join(tmp, 'package')
  fs.mkdirSync(path.join(pkg, 'lib'), { recursive: true })
  fs.cpSync(path.join(root, 'packaging', 'npm', 'bin'), path.join(pkg, 'bin'), { recursive: true })
  fs.copyFileSync(path.join(outDir, 'launcher.cjs'), path.join(pkg, 'lib', 'launcher.js'))
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packaging', 'npm', 'package.json'), 'utf8')) as object
  const pinned = { ...manifest, mainbus: { sha256: { [KEY]: '0'.repeat(64) } } }
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify(pinned))

  // On a CI CPU without a package (an Intel Mac) the launcher stops one step earlier.
  const supported = process.arch === KEY.split('-')[1]
  const env = { ...process.env, MAINBUS_HOME: path.join(tmp, 'home'), DISPLAY: ':99', MAINBUS_NO_DOWNLOAD: '1' }
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [path.join(pkg, 'bin', 'mainbus.js'), ...args], { cwd: tmp, env, encoding: 'utf8', windowsHide: true })

  const launched = run('app')
  expect(launched.stderr).toContain(supported ? `@artjumble/mainbus-${KEY}, the package with the app` : "isn't available for")
  expect(launched.status).toBe(2)

  const uninstalled = run('uninstall')
  expect(uninstalled.stdout).toContain('Nothing to remove')
  expect(uninstalled.status).toBe(0)
}, 120_000)

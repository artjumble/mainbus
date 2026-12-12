// The npm package skeleton in packaging/npm: its manifest, what its bin runs, and what npm packs and installs.
// The CLI bundle is a fake here; e2e/intake.spec.ts runs the real one through the bin.
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SUPPORTED_PLATFORMS } from './launcher/platform'

const root = path.resolve(import.meta.dirname, '..', '..')
const pkgDir = path.join(root, 'packaging', 'npm')
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'))
const manifest = readJson(path.join(pkgDir, 'package.json'))

// Reports what it was given, the way the real bundle reads it.
const FAKE_CLI = `
let input = ''
const report = () => {
  process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), input }))
  process.exitCode = 7
}
if (process.argv[2] === 'mcp') {
  process.stdin.on('data', (chunk) => (input += chunk))
  process.stdin.on('end', report)
} else report()
`

const FAKE_LAUNCHER = `
const report = (fn) => async (args) => {
  process.stdout.write(JSON.stringify({ fn, args }))
  return 5
}
module.exports = { launch: report('launch'), uninstall: report('uninstall'), update: report('update') }
`

/** A copy of the committed package with fake bundles and license, so the tests never depend on a build. */
function stage(dir: string): string {
  const copy = path.join(dir, 'package')
  fs.mkdirSync(path.join(copy, 'cli'), { recursive: true })
  fs.copyFileSync(path.join(pkgDir, 'package.json'), path.join(copy, 'package.json'))
  fs.cpSync(path.join(pkgDir, 'bin'), path.join(copy, 'bin'), { recursive: true })
  fs.mkdirSync(path.join(copy, 'lib'))
  fs.writeFileSync(path.join(copy, 'lib', 'launcher.js'), FAKE_LAUNCHER)
  fs.writeFileSync(path.join(copy, 'cli', 'mainbus.cjs'), FAKE_CLI)
  fs.writeFileSync(path.join(copy, 'LICENSE'), 'MIT License\n')
  return copy
}

/** npm and the installed bin are .cmd files on Windows, which only a shell runs. */
function shell(command: string, args: string[], cwd: string): SpawnSyncReturns<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toLowerCase().startsWith('npm_config_')))
  const options = { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 60_000 } as const
  if (process.platform !== 'win32') return spawnSync(command, args, options)
  // A bare command name stays unquoted: quoted, npm.cmd looks for npm in the current folder instead of its own.
  const line = [path.isAbsolute(command) ? `"${command}"` : command, ...args.map((arg) => `"${arg}"`)].join(' ')
  return spawnSync(line, { ...options, shell: true })
}

let tmp: string
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-npm-'))
})
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))

it('has a manifest in step with the app, with no install scripts', () => {
  const { version } = readJson(path.join(root, 'package.json'))
  expect(manifest).toMatchObject({
    name: '@artjumble/mainbus',
    version,
    publishConfig: { access: 'public' },
    bin: { mainbus: 'bin/mainbus.js' },
    engines: { node: '>=22' },
    repository: { type: 'git', url: 'git+https://github.com/artjumble/mainbus.git' },
    files: ['bin/', 'lib/', 'cli/mainbus.cjs']
  })
  expect(Object.keys(manifest.optionalDependencies).sort()).toEqual(SUPPORTED_PLATFORMS.map((key) => `@artjumble/mainbus-${key}`).sort())
  for (const [name, wanted] of Object.entries(manifest.optionalDependencies)) {
    expect(name).toMatch(/^@artjumble\/mainbus-(win32|darwin|linux)-(x64|arm64)$/)
    expect(wanted, name).toBe(version)
  }
  expect(manifest.scripts).toBeUndefined()
  // npm runs node-gyp on install when a package has one.
  expect(fs.existsSync(path.join(pkgDir, 'binding.gyp'))).toBe(false)
})

it('sends app, uninstall, update and no arguments to the launcher, and everything else to the CLI bundle', () => {
  const copy = stage(tmp)
  const run = (args: string[], input = '') =>
    spawnSync(process.execPath, [path.join(copy, 'bin', 'mainbus.js'), ...args], {
      cwd: tmp,
      input,
      encoding: 'utf8',
      windowsHide: true
    })

  for (const args of [['ticket', 'list', '--json'], ['--help']]) {
    const result = run(args)
    expect(JSON.parse(result.stdout)).toEqual({ argv: args, input: '' })
    expect(result.status).toBe(7)
  }
  expect(JSON.parse(run(['mcp'], 'hello').stdout)).toEqual({ argv: ['mcp'], input: 'hello' })

  for (const [args, fn, passed] of [
    [[], 'launch', []],
    [['app', '--x'], 'launch', ['--x']],
    [['uninstall', '--purge-app'], 'uninstall', ['--purge-app']],
    [['update'], 'update', []]
  ] as const) {
    const result = run([...args])
    expect(JSON.parse(result.stdout)).toEqual({ fn, args: passed })
    expect(result.status).toBe(5)
  }

  fs.rmSync(path.join(copy, 'lib'), { recursive: true })
  const unbuilt = run([])
  expect(unbuilt.stderr).toContain('the launcher is missing')
  expect(unbuilt.status).toBe(2)

  fs.rmSync(path.join(copy, 'cli'), { recursive: true })
  const missing = run(['ticket', 'list'])
  expect(missing.stderr).toContain('the CLI bundle is missing')
  expect(missing.status).toBe(2)
})

it('packs only the intended files, and installs with --ignore-scripts', () => {
  const copy = stage(tmp)
  const packed = shell('npm', ['pack', '--json', '--pack-destination', tmp], copy)
  expect(packed.status, packed.stderr).toBe(0)
  const [pack] = JSON.parse(packed.stdout) as [{ filename: string; files: { path: string }[] }]
  expect(pack.files.map((f) => f.path).sort()).toEqual([
    'LICENSE',
    'bin/mainbus.js',
    'cli/mainbus.cjs',
    'lib/launcher.js',
    'package.json'
  ])

  // Offline with an empty cache: nothing asks the registry, where the platform packages don't exist yet.
  const prefix = path.join(tmp, 'prefix')
  const flags = ['--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', prefix, '--cache', path.join(tmp, 'cache')]
  const installed = shell('npm', ['install', '--global', ...flags, path.join(tmp, pack.filename)], tmp)
  expect(installed.status, installed.stderr).toBe(0)
  const modules = process.platform === 'win32' ? path.join(prefix, 'node_modules') : path.join(prefix, 'lib', 'node_modules')
  expect(fs.existsSync(path.join(modules, '@artjumble', 'mainbus', 'cli', 'mainbus.cjs'))).toBe(true)
  for (const name of Object.keys(manifest.optionalDependencies)) {
    for (const at of [modules, path.join(modules, '@artjumble', 'mainbus', 'node_modules')]) {
      expect(fs.existsSync(path.join(at, name)), name).toBe(false)
    }
  }

  const bin = process.platform === 'win32' ? path.join(prefix, 'mainbus.cmd') : path.join(prefix, 'bin', 'mainbus')
  const ran = shell(bin, ['ticket', 'list'], tmp)
  expect(JSON.parse(ran.stdout)).toEqual({ argv: ['ticket', 'list'], input: '' })
  expect(ran.status).toBe(7)
}, 180_000)

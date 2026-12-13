// The scripts that make the published npm packages (scripts/npm), on small fake apps: each platform package, the
// mainbus package with their hashes pinned, and an install of them from the local registry. The CI workflow
// npm-packages does the same with the real app and launches it.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'
import { releaseAsset } from './launcher/download'
import { tarBinary } from './launcher/extract'
import { appExecutable, SUPPORTED_PLATFORMS, type PlatformKey } from './launcher/platform'
import { removeTemp, tempDir } from './launcher/testApp'

const root = path.resolve(import.meta.dirname, '..', '..')
const pkgDir = path.join(root, 'packaging', 'npm')
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'))
const { version } = readJson(path.join(root, 'package.json'))
const sha256 = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')

const env = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toLowerCase().startsWith('npm_config_'))),
  MAINBUS_NPM_OFFLINE: '1'
})

const script = (name: string, ...args: string[]) =>
  spawnSync(process.execPath, [path.join(root, 'scripts', 'npm', name), ...args], {
    cwd: root,
    env: env(),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 90_000
  })

const osOf = (key: PlatformKey) => key.split('-')[0] as 'win32' | 'darwin' | 'linux'
const licensesIn = (key: PlatformKey) => (osOf(key) === 'darwin' ? 'Mainbus.app/Contents/Resources/' : '')

/** What electron-builder leaves: the executable and the license files where the real build puts them. */
function fakeApp(dir: string, key: PlatformKey): string {
  const source = path.join(dir, `unpacked-${key}`)
  const files = [appExecutable(osOf(key)), `${licensesIn(key)}LICENSE.electron.txt`, `${licensesIn(key)}LICENSES.chromium.html`]
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(source, file)), { recursive: true })
    fs.writeFileSync(path.join(source, file), `the ${key} app`, { mode: 0o755 })
  }
  return source
}

const makePackage = (dir: string, key: PlatformKey, source = fakeApp(dir, key)) =>
  script('platform-package.mjs', '--key', key, '--source', source, '--out', path.join(dir, 'packages', key))

let tmp: string
beforeEach(() => {
  tmp = tempDir()
})
afterEach(() => removeTemp(tmp))

it.each(SUPPORTED_PLATFORMS)('makes the %s package: the app, its hash and no scripts', (key) => {
  const made = makePackage(tmp, key)
  expect(made.status, made.stderr).toBe(0)
  const out = path.join(tmp, 'packages', key)
  const [os, cpu] = key.split('-')
  const manifest = readJson(path.join(out, 'package.json'))
  expect(manifest).toMatchObject({
    name: `@artjumble/mainbus-${key}`,
    version,
    os: [os],
    cpu: [cpu],
    files: ['app.tar.gz'],
    publishConfig: { access: 'public' },
    repository: readJson(path.join(pkgDir, 'package.json')).repository
  })
  expect(manifest.libc).toEqual(os === 'linux' ? ['glibc'] : undefined)
  expect(manifest.scripts).toBeUndefined()

  const meta = readJson(path.join(out, 'meta.json'))
  const archive = path.join(out, 'app.tar.gz')
  expect(meta.sha256).toBe(sha256(archive))
  expect(fs.readFileSync(path.join(out, 'app.tar.gz.sha256'), 'utf8')).toBe(`${meta.sha256}  app.tar.gz\n`)

  const tar = tarBinary(process.platform, process.env)
  const tarball = path.join(out, meta.tarball)
  const list = (file: string) =>
    spawnSync(tar, ['-tzf', file], { encoding: 'utf8', windowsHide: true })
      .stdout.split(/\r?\n/)
      .filter(Boolean)
      .map((entry) => entry.replace(/^\.\//, ''))
  expect(list(tarball).sort()).toEqual(['package/LICENSE', 'package/app.tar.gz', 'package/package.json'])
  const packed = spawnSync(tar, ['-xzOf', tarball, 'package/package.json'], { encoding: 'utf8', windowsHide: true })
  expect(JSON.parse(packed.stdout)).toEqual(manifest)
  expect(list(archive)).toEqual(
    expect.arrayContaining([
      appExecutable(osOf(key)),
      `${licensesIn(key)}LICENSE.electron.txt`,
      `${licensesIn(key)}LICENSES.chromium.html`
    ])
  )
}, 120_000)

it('refuses an app without its executable or license files, and an unknown platform', () => {
  const noLicense = fakeApp(tmp, 'linux-x64')
  fs.rmSync(path.join(noLicense, 'LICENSES.chromium.html'))
  const unlicensed = makePackage(tmp, 'linux-x64', noLicense)
  expect(unlicensed.stderr).toContain('the archive lacks LICENSES.chromium.html')
  expect(unlicensed.status).toBe(1)
  expect(fs.existsSync(path.join(tmp, 'packages', 'linux-x64', 'app.tar.gz'))).toBe(false)

  const wrong = makePackage(tmp, 'win32-x64', fakeApp(tmp, 'linux-x64'))
  expect(wrong.stderr).toContain('has no Mainbus.exe')
  expect(wrong.status).toBe(1)

  const unknown = script('platform-package.mjs', '--key', 'linux-arm64', '--source', noLicense)
  expect(unknown.stderr).toContain('--key must be one of')
  expect(unknown.status).toBe(1)
}, 60_000)

/** The committed package with the real launcher and a fake CLI bundle. */
async function stageLauncher(dir: string): Promise<string> {
  const outDir = path.join(dir, 'built')
  await build({ configFile: path.join(root, 'vite.launcher.config.ts'), root, logLevel: 'silent', build: { outDir } })
  const staged = path.join(dir, 'launcher')
  fs.mkdirSync(path.join(staged, 'lib'), { recursive: true })
  fs.mkdirSync(path.join(staged, 'cli'))
  fs.copyFileSync(path.join(pkgDir, 'package.json'), path.join(staged, 'package.json'))
  fs.cpSync(path.join(pkgDir, 'bin'), path.join(staged, 'bin'), { recursive: true })
  fs.copyFileSync(path.join(outDir, 'launcher.cjs'), path.join(staged, 'lib', 'launcher.js'))
  fs.writeFileSync(path.join(staged, 'cli', 'mainbus.cjs'), '')
  fs.writeFileSync(path.join(staged, 'LICENSE'), 'MIT License\n')
  return staged
}

const packLauncher = (dir: string, staged: string) =>
  script('pack-launcher.mjs', '--package', staged, '--meta', path.join(dir, 'packages'), '--out', path.join(dir, 'packages', 'mainbus'))

/** Asynchronous, unlike `script`: the registry is another process that must keep answering meanwhile. */
function shell(command: string, args: string[], extra: Record<string, string>): Promise<{ status: number | null; stderr: string }> {
  const options = { cwd: tmp, env: { ...env(), ...extra }, windowsHide: true, timeout: 90_000 }
  // npm and the installed bin are .cmd files on Windows, which only a shell runs.
  const child =
    process.platform === 'win32'
      ? spawn([path.isAbsolute(command) ? `"${command}"` : command, ...args.map((arg) => `"${arg}"`)].join(' '), { ...options, shell: true })
      : spawn(command, args, options)
  return new Promise((resolve, reject) => {
    let stderr = ''
    child.stdout.resume()
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stderr }))
  })
}

function serve(dir: string): Promise<{ url: string; server: ChildProcess }> {
  const server = spawn(process.execPath, [path.join(root, 'scripts', 'npm', 'registry.mjs'), '--dir', dir], { windowsHide: true })
  return new Promise((resolve, reject) => {
    server.stdout.setEncoding('utf8').once('data', (line: string) => resolve({ url: line.trim(), server }))
    server.once('exit', () => reject(new Error('the registry stopped')))
  })
}

const host = `${process.platform}-${process.arch}`
const supported = SUPPORTED_PLATFORMS.find((key) => key === host)

it.skipIf(!supported)('installs from a registry only this platform’s package, which the launcher unpacks', async () => {
  for (const key of SUPPORTED_PLATFORMS) {
    const made = makePackage(tmp, key)
    expect(made.status, made.stderr).toBe(0)
  }
  const packed = packLauncher(tmp, await stageLauncher(tmp))
  expect(packed.status, packed.stderr).toBe(0)
  const pinned = readJson(path.join(tmp, 'packages', 'mainbus', 'package.json')).mainbus.sha256
  expect(pinned).toEqual(
    Object.fromEntries(SUPPORTED_PLATFORMS.map((key) => [key, sha256(path.join(tmp, 'packages', key, 'app.tar.gz'))]))
  )

  const userconfig = path.join(tmp, 'npmrc')
  fs.writeFileSync(userconfig, '')
  const npm = { npm_config_userconfig: userconfig, npm_config_globalconfig: userconfig + '-global' }
  const prefix = path.join(tmp, 'prefix')
  const { url, server } = await serve(path.join(tmp, 'packages'))
  try {
    const flags = ['--global', '--no-audit', '--no-fund', '--no-update-notifier', '--registry', `${url}/`]
    const installed = await shell('npm', ['install', ...flags, '--prefix', prefix, '--cache', path.join(tmp, 'cache'), `@artjumble/mainbus@${version}`], npm)
    expect(installed.status, installed.stderr).toBe(0)
    const requested = (await (await fetch(`${url}/-/requests`)).json()) as string[]
    expect(requested.sort()).toEqual([`artjumble-mainbus-${version}.tgz`, `artjumble-mainbus-${supported}-${version}.tgz`].sort())
  } finally {
    server.kill()
  }

  const modules = process.platform === 'win32' ? path.join(prefix, 'node_modules') : path.join(prefix, 'lib', 'node_modules')
  const platforms = [modules, path.join(modules, '@artjumble', 'mainbus', 'node_modules')].flatMap((folder) => {
    const scope = path.join(folder, '@artjumble')
    return fs.existsSync(scope) ? fs.readdirSync(scope).filter((name) => name.startsWith('mainbus-')) : []
  })
  expect(platforms).toEqual([`mainbus-${supported}`])

  // The fake app can't run, so only what the launcher unpacks is checked.
  const bin = process.platform === 'win32' ? path.join(prefix, 'mainbus.cmd') : path.join(prefix, 'bin', 'mainbus')
  const home = path.join(tmp, 'home')
  const launched = await shell(bin, ['app'], { ...npm, MAINBUS_HOME: home, DISPLAY: ':99' })
  expect(fs.existsSync(path.join(home, 'app', version, appExecutable(process.platform))), launched.stderr).toBe(true)
}, 180_000)

it('refuses to pin a missing hash or another version', async () => {
  const staged = await stageLauncher(tmp)
  expect(makePackage(tmp, 'win32-x64').status).toBe(0)
  const incomplete = packLauncher(tmp, staged)
  expect(incomplete.stderr).toMatch(/no SHA-256 for @artjumble\/mainbus-(darwin-arm64|linux-x64)/)
  expect(incomplete.status).toBe(1)

  const meta = path.join(tmp, 'packages', 'win32-x64', 'meta.json')
  for (const key of ['darwin-arm64', 'linux-x64']) {
    fs.mkdirSync(path.join(tmp, 'packages', key))
    const other = { ...readJson(meta), key, name: `@artjumble/mainbus-${key}`, version: '9.9.9' }
    fs.writeFileSync(path.join(tmp, 'packages', key, 'meta.json'), JSON.stringify(other))
  }
  const mismatched = packLauncher(tmp, staged)
  expect(mismatched.stderr).toContain('they must match')
  expect(mismatched.status).toBe(1)
}, 120_000)

/** The three platform packages and the launcher, packed into `dir`/packages. */
async function packAll(dir: string): Promise<string> {
  for (const key of SUPPORTED_PLATFORMS) {
    const made = makePackage(dir, key)
    expect(made.status, made.stderr).toBe(0)
  }
  const packed = packLauncher(dir, await stageLauncher(dir))
  expect(packed.status, packed.stderr).toBe(0)
  return path.join(dir, 'packages')
}

/** Asynchronous, so that a registry in this process can answer meanwhile. */
function scriptAsync(name: string, ...args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const child = spawn(process.execPath, [path.join(root, 'scripts', 'npm', name), ...args], {
    cwd: root,
    env: env(),
    windowsHide: true,
    timeout: 90_000
  })
  return new Promise((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}

it('makes the release files from the packed packages, byte for byte, and refuses another build', async () => {
  const packages = await packAll(tmp)
  const installers = path.join(tmp, 'installers')
  fs.mkdirSync(installers)
  fs.writeFileSync(path.join(installers, 'Mainbus-arm64.dmg'), 'a dmg')
  const out = path.join(tmp, 'assets')
  const make = () => script('release-assets.mjs', '--dir', packages, '--out', out, '--include', installers)

  const made = make()
  expect(made.status, made.stderr).toBe(0)
  const archives = SUPPORTED_PLATFORMS.map(releaseAsset)
  expect(fs.readdirSync(out).sort()).toEqual(['Mainbus-arm64.dmg', 'SHASUMS256.txt', ...archives].sort())
  const pins = readJson(path.join(packages, 'mainbus', 'package.json')).mainbus.sha256
  const tar = tarBinary(process.platform, process.env)
  for (const key of SUPPORTED_PLATFORMS) {
    const meta = readJson(path.join(packages, key, 'meta.json'))
    const inPackage = spawnSync(tar, ['-xzOf', path.join(packages, key, meta.tarball), 'package/app.tar.gz'], { windowsHide: true })
    const asset = path.join(out, releaseAsset(key))
    expect(fs.readFileSync(asset).equals(inPackage.stdout)).toBe(true)
    expect(sha256(asset)).toBe(pins[key])
  }
  expect(fs.readFileSync(path.join(out, 'SHASUMS256.txt'), 'utf8')).toBe(
    ['Mainbus-arm64.dmg', ...archives]
      .sort()
      .map((name) => `${sha256(path.join(out, name))}  ${name}\n`)
      .join('')
  )

  // A platform package from another build than the launcher pins.
  const meta = path.join(packages, 'linux-x64', 'meta.json')
  const source = fakeApp(path.join(tmp, 'again'), 'linux-x64')
  fs.writeFileSync(path.join(source, 'extra'), 'another build')
  expect(script('platform-package.mjs', '--key', 'linux-x64', '--source', source, '--out', path.dirname(meta)).status).toBe(0)
  const mixed = make()
  expect(mixed.stderr).toContain('they come from different builds')
  expect(mixed.status).toBe(1)

  fs.rmSync(path.join(packages, 'linux-x64', readJson(meta).tarball))
  const missing = make()
  expect(missing.stderr).toContain(`no artjumble-mainbus-linux-x64-${version}.tgz`)
  expect(missing.status).toBe(1)
}, 180_000)

it('publishes what is missing, platform packages first, and nothing over another build', async () => {
  const packages = await packAll(tmp)
  const empty = await serve(path.join(tmp, 'built'))
  try {
    const dry = await scriptAsync('publish.mjs', '--dir', packages, '--tag', 'next', '--registry', `${empty.url}/`, '--dry-run')
    expect(dry.status, dry.stderr).toBe(0)
    const order = [...dry.stdout.matchAll(/^Publishing (\S+)@\S+ with the next tag$/gm)].map((match) => match[1])
    expect(order.at(-1)).toBe('@artjumble/mainbus')
    expect(order.slice(0, -1).sort()).toEqual(SUPPORTED_PLATFORMS.map((key) => `@artjumble/mainbus-${key}`).sort())
    const unchecked = await scriptAsync('publish.mjs', '--dir', packages, '--tag', 'beta', '--registry', `${empty.url}/`)
    expect(unchecked.stderr).toContain('--tag must be latest or next')
  } finally {
    empty.server.kill()
  }

  const full = await serve(packages)
  try {
    const again = await scriptAsync('publish.mjs', '--dir', packages, '--tag', 'next', '--registry', `${full.url}/`)
    expect(again.status, again.stderr).toBe(0)
    expect(again.stdout).not.toContain('Publishing')
    const checked = await scriptAsync('publish.mjs', '--dir', packages, '--check', '--registry', `${full.url}/`)
    expect(checked.status, checked.stderr).toBe(0)

    // The same version, rebuilt: the registry still serves the old one.
    const rebuilt = path.join(tmp, 'rebuilt')
    fs.cpSync(packages, rebuilt, { recursive: true })
    const tarball = path.join(rebuilt, 'mainbus', `artjumble-mainbus-${version}.tgz`)
    // Another gzip header: the same content in different bytes.
    const bytes = fs.readFileSync(tarball)
    bytes[4] ^= 1
    fs.writeFileSync(tarball, bytes)
    const other = await scriptAsync('publish.mjs', '--dir', rebuilt, '--tag', 'next', '--registry', `${full.url}/`)
    expect(other.stderr).toContain('already published from another build')
    expect(other.status).toBe(1)
  } finally {
    full.server.kill()
  }
}, 180_000)

it('packs and releases a pre-release version', async () => {
  const pre = '1.2.3-next.0'
  // A repository at that version: what platform-package.mjs reads of it.
  const repo = path.join(tmp, 'repo')
  fs.mkdirSync(path.join(repo, 'packaging', 'npm'), { recursive: true })
  const manifest = readJson(path.join(pkgDir, 'package.json'))
  manifest.version = pre
  for (const name of Object.keys(manifest.optionalDependencies)) manifest.optionalDependencies[name] = pre
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ version: pre }))
  fs.writeFileSync(path.join(repo, 'packaging', 'npm', 'package.json'), JSON.stringify(manifest))
  fs.writeFileSync(path.join(repo, 'LICENSE'), 'MIT License\n')

  const packages = path.join(tmp, 'packages')
  for (const key of SUPPORTED_PLATFORMS) {
    const out = path.join(packages, key)
    const made = script('platform-package.mjs', '--key', key, '--source', fakeApp(tmp, key), '--out', out, '--root', repo)
    expect(made.status, made.stderr).toBe(0)
  }
  const staged = await stageLauncher(tmp)
  fs.writeFileSync(path.join(staged, 'package.json'), JSON.stringify(manifest))
  const packed = packLauncher(tmp, staged)
  expect(packed.status, packed.stderr).toBe(0)

  const made = script('release-assets.mjs', '--dir', packages, '--out', path.join(tmp, 'assets'))
  expect(made.status, made.stderr).toBe(0)
  expect(fs.readdirSync(path.join(tmp, 'assets')).sort()).toEqual(['SHASUMS256.txt', ...SUPPORTED_PLATFORMS.map(releaseAsset)].sort())
}, 180_000)

it('releases only a tag that matches both package files, a pre-release under next', () => {
  const repo = path.join(tmp, 'repo')
  fs.mkdirSync(path.join(repo, 'packaging', 'npm'), { recursive: true })
  const write = (app: string, launcher = app) => {
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ version: app }))
    const manifest = { version: launcher, optionalDependencies: { '@artjumble/mainbus-linux-x64': launcher } }
    fs.writeFileSync(path.join(repo, 'packaging', 'npm', 'package.json'), JSON.stringify(manifest))
  }
  const release = (tag: string) => script('release-version.mjs', '--root', repo, '--tag', tag)

  write('0.1.0-next.0')
  expect(release('v0.1.0-next.0').stdout).toBe('version=0.1.0-next.0\ndist_tag=next\nprerelease=true\n')
  write('0.1.0')
  expect(release('v0.1.0').stdout).toBe('version=0.1.0\ndist_tag=latest\nprerelease=false\n')
  expect(release('v0.2.0').stderr).toContain('it must be v0.1.0')
  write('0.2.0', '0.1.0')
  const stale = release('v0.2.0')
  expect(stale.stderr).toContain('out of step')
  expect(stale.status).toBe(1)
}, 60_000)

it('finds the installed platform packages, beside the launcher and nested in it', async () => {
  const { platformPackageDirs } = await import(pathToFileURL(path.join(root, 'scripts', 'npm', 'common.mjs')).href)
  const modules = path.join(tmp, 'node_modules')
  const name = '@artjumble/mainbus'
  expect(platformPackageDirs(modules, name)).toEqual([])
  const nested = path.join(modules, '@artjumble', 'mainbus', 'node_modules', '@artjumble', 'mainbus-win32-x64')
  const beside = path.join(modules, '@artjumble', 'mainbus-linux-x64')
  for (const dir of [nested, beside, path.join(modules, '@artjumble', 'other')]) fs.mkdirSync(dir, { recursive: true })
  expect(platformPackageDirs(modules, name)).toEqual([beside, nested])
})

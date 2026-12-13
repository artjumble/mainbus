// What the npm packaging scripts share: reading the repo's files, hashing, and running npm and tar.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'

export const root = path.resolve(import.meta.dirname, '../..')
export const launcherDir = path.join(root, 'packaging', 'npm')

export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
export const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)

export async function hashFile(file, algorithm = 'sha256', encoding = 'hex') {
  const hash = createHash(algorithm)
  await pipeline(fs.createReadStream(file), hash)
  return hash.digest(encoding)
}

/** The size of every file under `dir`, without following symlinks. */
export function folderBytes(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((total, entry) => {
    const full = path.join(dir, entry.name)
    return total + (entry.isDirectory() ? folderBytes(full) : fs.lstatSync(full).size)
  }, 0)
}

export const mb = (bytes) => (bytes / 1_000_000).toFixed(1)

/** The OS's own tar, as the launcher picks it: on Windows by full path, because Git's GNU tar can come first. */
export function tarBinary() {
  if (process.platform === 'win32') return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  return process.platform === 'darwin' ? '/usr/bin/tar' : 'tar'
}

/** Runs a command to its end. Never synchronous: the local registry may be served by this same process. */
export function run(command, args, { cwd, env, shell = false, timeout = 600_000 } = {}) {
  // A shell takes one line. A bare command name stays unquoted: quoted, npm.cmd looks for npm in the current folder.
  const line = [path.isAbsolute(command) ? `"${command}"` : command, ...args.map((arg) => `"${arg}"`)].join(' ')
  const options = { cwd, env, timeout, windowsHide: true }
  const child = shell ? spawn(line, { ...options, shell: true }) : spawn(command, args, options)
  return new Promise((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}

/** Like `run`, but a failure throws with what the command printed. Returns its stdout. */
export async function mustRun(command, args, options) {
  const result = await run(command, args, options)
  if (result.status === 0) return result.stdout
  throw new Error(`${command} ${args.join(' ')} failed (${result.status}):\n${result.stderr || result.stdout}`)
}

/**
 * The environment for npm and what it installs: none of pnpm's `npm_config_*`, and empty npmrc files made in `dir`,
 * so that no settings or token of the real user are read.
 */
export function npmEnv(dir) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toLowerCase().startsWith('npm_config_')))
  for (const [name, file] of [['userconfig', 'user.npmrc'], ['globalconfig', 'global.npmrc']]) {
    env[`npm_config_${name}`] = path.join(dir, file)
    fs.writeFileSync(env[`npm_config_${name}`], '')
  }
  return env
}

/** npm and an installed bin are .cmd files on Windows, which only a shell runs. */
export const cmdShell = process.platform === 'win32'

/**
 * Packs the package in `dir` into `out` and checks that it would publish (`--dry-run`: nothing is uploaded).
 * Returns npm's description of the tarball.
 */
export async function packAndDryRun(dir, out) {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-npmrc-'))
  try {
    const options = { cwd: dir, env: npmEnv(config), shell: cmdShell }
    const packed = await mustRun('npm', ['pack', '--json', '--pack-destination', out], options)
    // npm refuses a pre-release version without a tag, even in a dry run; which tag doesn't matter here.
    // The unit tests set MAINBUS_NPM_OFFLINE, so that they never ask the real registry.
    await mustRun('npm', ['publish', '--dry-run', '--tag', 'next', ...(process.env.MAINBUS_NPM_OFFLINE ? ['--offline'] : [])], options)
    const [tarball] = JSON.parse(packed)
    // Some npm versions report a scoped package's file as `@scope/name-1.0.0.tgz`; the file is `scope-name-1.0.0.tgz`.
    return { ...tarball, filename: tarball.filename.replace('@', '').replace('/', '-') }
  } finally {
    fs.rmSync(config, { recursive: true, force: true })
  }
}

/** The package.json inside a packed package: what a publish of it would upload. */
export async function readTarballManifest(tarball) {
  return JSON.parse(await mustRun(tarBinary(), ['-xzOf', tarball, 'package/package.json']))
}

/**
 * The packed packages under `dir`: the launcher and one per platform it depends on, each with its meta.json and
 * tarball. They must all be the same version. Names and versions are read from the tarballs themselves.
 */
export async function findPackages(dir) {
  const files = fs.readdirSync(dir, { recursive: true }).map((file) => path.join(dir, file))
  const metas = files.filter((file) => path.basename(file) === 'meta.json').map(readJson)
  const packed = async (meta) => {
    const tarball = files.find((file) => path.basename(file) === meta.tarball)
    if (!tarball) throw new Error(`no ${meta.tarball} under ${dir}`)
    const manifest = await readTarballManifest(tarball)
    if (manifest.name !== meta.name || manifest.version !== meta.version) {
      throw new Error(`${meta.tarball} is ${manifest.name} ${manifest.version}, not ${meta.name} ${meta.version}`)
    }
    return { name: manifest.name, version: manifest.version, meta, manifest, tarball }
  }
  const launcherMeta = metas.find((meta) => !meta.key)
  if (!launcherMeta) throw new Error(`no packed launcher package under ${dir}`)
  const launcher = await packed(launcherMeta)
  const platforms = []
  for (const [name, version] of Object.entries(launcher.manifest.optionalDependencies)) {
    const meta = metas.find((candidate) => candidate.name === name)
    if (!meta) throw new Error(`no packed ${name} under ${dir}`)
    if (meta.version !== version || version !== launcher.version) {
      throw new Error(`${name} is ${meta.version} and ${launcher.name} ${launcher.version} depends on ${version}: they must match`)
    }
    platforms.push({ ...(await packed(meta)), key: meta.key })
  }
  return { launcher, platforms }
}

/**
 * The folders of the platform packages npm installed for the launcher `name` under `modules`, a `node_modules` folder:
 * beside the launcher, or nested in it, as a global install puts them.
 */
export function platformPackageDirs(modules, name) {
  const [scope, short] = name.split('/')
  return [modules, path.join(modules, scope, short, 'node_modules')].flatMap((folder) => {
    const scoped = path.join(folder, scope)
    if (!fs.existsSync(scoped)) return []
    return fs
      .readdirSync(scoped)
      .filter((entry) => entry.startsWith(`${short}-`))
      .map((entry) => path.join(scoped, entry))
  })
}

/** `--name value` and `--flag` arguments. */
export function parseArgs(argv, flags = []) {
  const options = {}
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].replace(/^--/, '')
    if (name === argv[i]) throw new Error(`unknown argument ${argv[i]}`)
    if (flags.includes(name)) options[name] = true
    else if (i + 1 < argv.length) options[name] = argv[++i]
    else throw new Error(`--${name} needs a value`)
  }
  return options
}

/** Runs a script's work, printing a failure as one message. */
export function main(work) {
  work().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

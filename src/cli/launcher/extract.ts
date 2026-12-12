// Verifies an app.tar.gz against its pinned SHA-256 and unpacks it into `<home>/app/<version>`.
import { execFile } from 'node:child_process'
import { NPM_PACKAGE } from '../../shared/npmPackage'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { appExecutable } from './platform'
import { entries, MARKER, removeTree, removeVersion, tmpPid } from './versions'

const RENAME_WAIT_MS = 3_000
const RENAME_STEP_MS = 100

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(fs.createReadStream(file), hash)
  return hash.digest('hex')
}

/** The OS's own tar. On Windows by full path: Git's GNU tar can come first on PATH. */
export function tarBinary(platform: NodeJS.Platform, env: Record<string, string | undefined>): string {
  if (platform === 'win32') return path.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'tar.exe')
  return platform === 'darwin' ? '/usr/bin/tar' : 'tar'
}

export type RunTar = (binary: string, args: string[]) => Promise<void>

const runTar: RunTar = (binary, args) =>
  new Promise((resolve, reject) => {
    execFile(binary, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, _stdout, stderr) => {
      if (!error) resolve()
      else reject(new Error(stderr.trim() || error.message))
    })
  })

interface Marker {
  version: string
  sha256: string
  /** Every file and symlink, with its size: what reuse checks, without hashing the archive again. */
  files: [string, number][]
}

function listFiles(dir: string, prefix = ''): [string, number][] {
  return fs.readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((entry): [string, number][] => {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) return listFiles(dir, relative)
    return [[relative, fs.lstatSync(path.join(dir, relative)).size]]
  })
}

/** Whether `dir` still holds everything that was extracted from the archive with this hash. */
export function isIntact(dir: string, version: string, sha256: string, platform: NodeJS.Platform): boolean {
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')) as Marker
    if (marker.version !== version || marker.sha256 !== sha256) return false
    if (!marker.files.some(([file]) => file === appExecutable(platform))) return false
    return marker.files.every(([file, size]) => fs.lstatSync(path.join(dir, file)).size === size)
  } catch {
    // No marker, a broken one, or a file that is gone.
    return false
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function removeDeadTmp(appRoot: string): void {
  for (const name of entries(appRoot)) {
    const pid = tmpPid(name)
    if (pid === null || isRunning(pid)) continue
    try {
      removeTree(path.join(appRoot, name))
    } catch {
      // The next launch tries again.
    }
  }
}

/** An archive fetched for this extraction: `file` is deleted afterwards, and `url` is what errors name. */
export interface Downloaded {
  file: string
  url: string
}

export interface ExtractOptions {
  appRoot: string
  version: string
  /** The archive on disk, or how to fetch it, which is only done when there is something to unpack. */
  archive: string | (() => Promise<Downloaded>)
  /** The archive's pinned SHA-256, in hex. */
  sha256: string
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  /** Called once, when the archive is about to be unpacked. */
  onExtract?: () => void
  runTar?: RunTar
}

/** The folder of this version's app: the copy already there when it is whole, else a fresh one. */
export async function ensureExtracted(options: ExtractOptions): Promise<string> {
  const { appRoot, version, archive, platform } = options
  const sha256 = options.sha256.toLowerCase()
  const dir = path.join(appRoot, version)
  const intact = () => isIntact(dir, version, sha256, platform)
  removeDeadTmp(appRoot)
  if (intact()) return dir

  if (typeof archive === 'string') return unpack(options, archive, archive)
  const { file, url } = await archive()
  try {
    return await unpack(options, file, url)
  } finally {
    removeTree(file)
  }
}

/** Checks the archive against its pin and unpacks it; `from` is where it came from. */
async function unpack(options: ExtractOptions, archive: string, from: string): Promise<string> {
  const { appRoot, version, platform, env } = options
  const sha256 = options.sha256.toLowerCase()
  const dir = path.join(appRoot, version)
  const intact = () => isIntact(dir, version, sha256, platform)

  const actual = await sha256File(archive)
  if (actual !== sha256) {
    throw new Error(
      `${from} doesn't match its pinned SHA-256 (expected ${sha256}, got ${actual}). ` +
        `Reinstall with \`npm i -g ${NPM_PACKAGE}\`.`
    )
  }
  // Another launch may have finished while this one was hashing.
  if (intact()) return dir
  options.onExtract?.()
  if (fs.existsSync(dir)) {
    try {
      removeVersion(dir)
    } catch (error) {
      throw new Error(`can't replace the damaged copy in ${dir}: close Mainbus and try again (${(error as Error).message})`)
    }
  }

  const tmp = `${dir}.tmp-${process.pid}`
  removeTree(tmp)
  fs.mkdirSync(tmp, { recursive: true })
  try {
    // -p keeps the file modes; Windows has none.
    const flags = platform === 'win32' ? '-xzf' : '-xzpf'
    try {
      await (options.runTar ?? runTar)(tarBinary(platform, env), [flags, archive, '-C', tmp])
    } catch (error) {
      throw new Error(`couldn't unpack ${from}: ${(error as Error).message}`)
    }
    if (!fs.existsSync(path.join(tmp, appExecutable(platform)))) {
      throw new Error(`${from} doesn't contain ${appExecutable(platform)}`)
    }
    const marker: Marker = { version, sha256, files: listFiles(tmp) }
    fs.writeFileSync(path.join(tmp, MARKER), JSON.stringify(marker))
    await renameWhenFree(tmp, dir, intact)
  } finally {
    removeTree(tmp)
  }
  return dir
}

/** Antivirus scans can hold the fresh files for a moment, and another launch can get there first. */
async function renameWhenFree(from: string, to: string, alreadyThere: () => boolean): Promise<void> {
  for (let waited = 0; ; waited += RENAME_STEP_MS) {
    try {
      fs.renameSync(from, to)
      return
    } catch (error) {
      if (alreadyThere()) return
      const code = (error as NodeJS.ErrnoException).code
      if (waited >= RENAME_WAIT_MS || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) throw error
      await new Promise((resolve) => setTimeout(resolve, RENAME_STEP_MS))
    }
  }
}

// The folders in `<home>/app`. The npm launcher names its copies by version (`0.1.0`); the stable build's
// scripts (scripts/build-stable.ps1, install-stable.sh) share the folder and name theirs by date
// (`20261122-1000-<commit>`), and both point at one with current.txt. Only version folders are the launcher's.
import fs from 'node:fs'
import path from 'node:path'

/** Written into a version folder last, so a folder that has it was extracted in full. */
export const MARKER = '.mainbus-npm.json'

/** How many versions stay: the one being launched and the two newest others. */
const KEPT = 3

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/
/** An extraction (`<version>.tmp-<pid>`) or a download (`….download`) in progress, or one that was killed. */
const TMP = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.tmp-(\d+)(?:\.download)?$/

export type Remove = (target: string) => void

export const removeTree: Remove = (target) => fs.rmSync(target, { recursive: true, force: true })

export function isVersionName(name: string): boolean {
  // A pre-release version's tmp folder also looks like a version.
  return VERSION.test(name) && !TMP.test(name)
}

/** The pid that was writing a tmp folder or download, or null when the name isn't one. */
export function tmpPid(name: string): number | null {
  const match = TMP.exec(name)
  return match ? Number(match[1]) : null
}

/** Semver precedence: negative when `a` is older than `b`. */
export function compareVersions(a: string, b: string): number {
  const [, ...left] = VERSION.exec(a)!
  const [, ...right] = VERSION.exec(b)!
  for (let i = 0; i < 3; i++) {
    const diff = Number(left[i]) - Number(right[i])
    if (diff !== 0) return diff
  }
  const [preA, preB] = [left[3], right[3]]
  if (preA === preB) return 0
  // A pre-release comes before its release.
  if (preA === undefined) return 1
  if (preB === undefined) return -1
  const [idsA, idsB] = [preA.split('.'), preB.split('.')]
  for (let i = 0; i < Math.min(idsA.length, idsB.length); i++) {
    const [x, y] = [idsA[i]!, idsB[i]!]
    if (x === y) continue
    const [numX, numY] = [/^\d+$/.test(x), /^\d+$/.test(y)]
    if (numX && numY) return Number(x) - Number(y)
    if (numX !== numY) return numX ? -1 : 1
    return x < y ? -1 : 1
  }
  return idsA.length - idsB.length
}

/** The names in a folder, or none when it doesn't exist. */
export function entries(dir: string): string[] {
  try {
    return fs.readdirSync(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/** The build that current.txt or previous.txt names, or null. */
export function readPointer(appRoot: string, file: 'current.txt' | 'previous.txt'): string | null {
  try {
    return fs.readFileSync(path.join(appRoot, file), 'utf8').trim() || null
  } catch {
    return null
  }
}

/** Points current.txt at `version`: the bare name, as `<home>/bin/mainbus.cmd` and scripts/mainbus read it. */
export function writeCurrent(appRoot: string, version: string): void {
  const file = path.join(appRoot, 'current.txt')
  try {
    if (fs.readFileSync(file, 'utf8') === version) return
  } catch {
    // Not there yet.
  }
  fs.writeFileSync(`${file}.tmp`, version, 'utf8')
  fs.renameSync(`${file}.tmp`, file)
}

/** Removes a version folder, the marker first: a removal that stops halfway must not look like a whole copy. */
export function removeVersion(dir: string, remove: Remove = removeTree): void {
  remove(path.join(dir, MARKER))
  remove(dir)
}

/**
 * Removes the old versions, keeping `current` and the two newest others. The order is semver, not age, so a newer
 * version that the user downgraded from stays. A folder that can't be removed (it may be running) is left for
 * the next launch.
 */
export function pruneVersions(appRoot: string, current: string, remove: Remove = removeTree): void {
  const others = entries(appRoot)
    .filter((name) => isVersionName(name) && name !== current)
    .sort((a, b) => compareVersions(b, a))
  const pointed = [readPointer(appRoot, 'current.txt'), readPointer(appRoot, 'previous.txt')]
  for (const name of others.slice(KEPT - 1)) {
    if (pointed.includes(name)) continue
    try {
      removeVersion(path.join(appRoot, name), remove)
    } catch {
      // Locked: the next launch tries again.
    }
  }
}

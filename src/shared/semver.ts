// Semver, as much of it as the npm launcher and the update notice need.

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

export const isSemver = (value: unknown): value is string => typeof value === 'string' && VERSION.test(value)

/** Semver precedence: negative when `a` is older than `b`. Both must be versions (see `isSemver`). */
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

// Waits for the registry to show what was just published. npm can take far longer to show a large package (the
// platform packages are well over 100 MB) than a small one, so the wait backs off and goes on for a long time.
const FIRST_WAIT_MS = 10_000
const LONGEST_WAIT_MS = 60_000
/** The release job's `timeout-minutes` in release.yml must stay above this. */
export const TOTAL_WAIT_MS = 40 * 60_000

/** The waits between rounds: doubling up to the longest one, `TOTAL_WAIT_MS` in all. */
export function waitSchedule() {
  const waits = []
  let left = TOTAL_WAIT_MS
  for (let next = FIRST_WAIT_MS; left > 0; next = Math.min(next * 2, LONGEST_WAIT_MS)) {
    waits.push(Math.min(next, left))
    left -= waits.at(-1)
  }
  return waits
}

const id = ({ name, version }) => `${name}@${version}`

/**
 * Looks up every package that hasn't appeared yet, round after round, until all have. `isPublished` says whether one
 * has; what it throws ends the wait. The time counted is the time waited, not what the lookups take.
 */
export async function waitForPublished(packages, isPublished, log = console.log) {
  const waits = waitSchedule()
  let pending = packages
  let waited = 0
  for (let round = 0; ; round++) {
    const found = await Promise.all(pending.map((item) => isPublished(item)))
    pending = pending.filter((_, i) => !found[i])
    if (pending.length === 0) return
    if (round === waits.length) break
    log(`waiting for npm to show ${pending.map(id).join(', ')}: ${Math.floor(waited / 60_000)} min so far`)
    await new Promise((resolve) => setTimeout(resolve, waits[round]))
    waited += waits[round]
  }
  throw new Error(
    `${pending.map(id).join(', ')} still not on the registry after ${TOTAL_WAIT_MS / 60_000} min. ` +
      'npm can be slow to show large packages: wait, then use "Re-run failed jobs" on this run. ' +
      "Don't publish again or push the tag again."
  )
}

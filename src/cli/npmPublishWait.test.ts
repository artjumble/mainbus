// How the release's check (scripts/npm/publish.mjs --check) waits for the registry to show the published packages.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TOTAL_WAIT_MS, waitForPublished, waitSchedule } from '../../scripts/npm/wait-published.mjs'

const big = { name: '@artjumble/mainbus-darwin-arm64', version: '1.0.0' }
const small = { name: '@artjumble/mainbus', version: '1.0.0' }

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** A registry that shows each package once that long has passed. */
function registry(after: Record<string, number>) {
  const start = Date.now()
  const lookups: string[] = []
  const isPublished = async ({ name }: { name: string }) => {
    lookups.push(name)
    return Date.now() - start >= after[name]
  }
  return { lookups, isPublished }
}

it('backs off from 10 s to 60 s, for 30 to 45 minutes in all', () => {
  const waits = waitSchedule()
  expect(waits.slice(0, 5)).toEqual([10_000, 20_000, 40_000, 60_000, 60_000])
  expect(Math.max(...waits)).toBe(60_000)
  expect(waits.reduce((sum, wait) => sum + wait, 0)).toBe(TOTAL_WAIT_MS)
  expect(TOTAL_WAIT_MS).toBeGreaterThanOrEqual(30 * 60_000)
  expect(TOTAL_WAIT_MS).toBeLessThanOrEqual(45 * 60_000)
})

it('passes a package that appears late, looking up all the pending ones each round and logging each wait', async () => {
  const other = { name: '@artjumble/mainbus-linux-x64', version: '1.0.0' }
  const { lookups, isPublished } = registry({ [big.name]: 20 * 60_000, [other.name]: 30_000, [small.name]: 0 })
  const log: string[] = []
  const done = waitForPublished([big, other, small], isPublished, (line) => log.push(line))
  await vi.advanceTimersByTimeAsync(0)
  expect(lookups).toEqual([big.name, other.name, small.name])
  await vi.advanceTimersByTimeAsync(21 * 60_000)
  await done
  expect(lookups.filter((name) => name === small.name)).toHaveLength(1)
  expect(lookups.filter((name) => name === other.name)).toHaveLength(3)
  expect(log[0]).toBe(`waiting for npm to show ${big.name}@1.0.0, ${other.name}@1.0.0: 0 min so far`)
  expect(log.at(-1)).toBe(`waiting for npm to show ${big.name}@1.0.0: 19 min so far`)
})

it('gives up after the whole wait, saying to re-run the failed jobs', async () => {
  const { isPublished } = registry({ [big.name]: Infinity, [small.name]: 0 })
  let error: Error | undefined
  const done = waitForPublished([big, small], isPublished, () => {}).catch((e: Error) => (error = e))
  await vi.advanceTimersByTimeAsync(TOTAL_WAIT_MS - 1)
  expect(error).toBeUndefined()
  await vi.advanceTimersByTimeAsync(1)
  await done
  expect(error?.message).toContain(`${big.name}@1.0.0 still not on the registry after 40 min`)
  expect(error?.message).not.toContain(`${small.name}@`)
  expect(error?.message).toContain('wait, then use "Re-run failed jobs" on this run')
  expect(error?.message).toContain("Don't publish again or push the tag again")
})

it('leaves the release job time to wait', () => {
  const workflow = fs.readFileSync(path.resolve(import.meta.dirname, '../../.github/workflows/release.yml'), 'utf8')
  const job = workflow.slice(workflow.indexOf('\n  release:'), workflow.indexOf('\n  verify:'))
  const minutes = Number(/timeout-minutes: (\d+)/.exec(job)?.[1])
  expect(minutes).toBeGreaterThanOrEqual(TOTAL_WAIT_MS / 60_000 + 15)
})

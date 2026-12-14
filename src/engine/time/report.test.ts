import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRepos, type Repos } from '../store'
import { FIXED_NOW, openTestDb, testRole } from '../store/testDb'
import { reachedTicketIds, timedTickets, workspaceTimeFor } from './report'

const DAY = '2026-10-30'
let repos: Repos
let cleanup: () => void
let clock: Date
let workspaceId: string
/** Oldest first. */
let ticketIds: string[]

async function reviewedTicket(ws: string, title: string): Promise<string> {
  const t = await repos.tickets.create({ workspaceId: ws, title, intent: 'i', spec: '', criteria: [], labels: [], column: 'ready' })
  const run = await repos.runs.create(t.id, [testRole()])
  clock = new Date(clock.getTime() + 60_000)
  await repos.runs.end(run, 'handoff')
  return t.id
}

beforeEach(async () => {
  const opened = await openTestDb()
  cleanup = opened.cleanup
  clock = FIXED_NOW
  repos = createRepos(opened.db, () => clock)
  workspaceId = (await repos.workspaces.create('/r', 'main', 'r', 'r')).id
  ticketIds = []
  for (let i = 0; i < 60; i++) ticketIds.push(await reviewedTicket(workspaceId, `T${i}`))
})
afterEach(() => cleanup())

describe('time report range', () => {
  it('includes every ticket that reached Review in a date range, past 50', async () => {
    const range = { since: DAY, until: DAY }
    expect(await reachedTicketIds(repos, workspaceId, range)).toEqual([...ticketIds].reverse())
    expect((await workspaceTimeFor(repos, workspaceId, range)).ticketCount).toBe(60)
    expect((await workspaceTimeFor(repos, workspaceId, { since: DAY })).ticketCount).toBe(60)
  })

  it('keeps Last N at 50 at most, and 10 by default', async () => {
    expect((await workspaceTimeFor(repos, workspaceId, { last: 50 })).ticketCount).toBe(50)
    expect(await reachedTicketIds(repos, workspaceId, { last: 100 })).toEqual([...ticketIds].reverse().slice(0, 50))
    expect(await reachedTicketIds(repos, workspaceId)).toHaveLength(10)
  })

  it('lets other work run between tickets, so a long range does not freeze the app', async () => {
    let turns = 0
    let timing = true
    const tick = (): void => {
      turns++
      if (timing) setImmediate(tick)
    }
    setImmediate(tick)
    await timedTickets(repos, workspaceId, ticketIds)
    timing = false
    expect(turns).toBeGreaterThanOrEqual(ticketIds.length - 1)
  })

  it("times the given tickets in order, leaving out unknown ones and another workspace's", async () => {
    const other = (await repos.workspaces.create('/s', 'main', 's', 's')).id
    const elsewhere = await reviewedTicket(other, 'Elsewhere')
    const [first, second] = ticketIds as [string, string]
    const timed = await timedTickets(repos, workspaceId, [second, 'nope', elsewhere, first])
    expect(timed.map((t) => t.ticketId)).toEqual([second, first])
    expect(timed[0]).toMatchObject({ title: 'T1', workspaceId, workspaceName: 'r' })
  })
})

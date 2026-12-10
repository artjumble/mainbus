import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Db } from '../db/open'
import { createRepos, type Repos } from './index'
import { FIXED_NOW, openTestDb, testRole } from './testDb'

let db: Db
let cleanup: () => void
let repos: Repos
let clock = FIXED_NOW
let wsId: string
let otherWs: string

beforeEach(async () => {
  clock = FIXED_NOW
  ;({ db, cleanup } = await openTestDb())
  repos = createRepos(db, () => clock)
  wsId = (await repos.workspaces.create('C:\\code\\shop', 'main', 'shop', 'shop')).id
  otherWs = (await repos.workspaces.create('C:\\code\\blog', 'main', 'blog', 'blog')).id
})
afterEach(() => cleanup())

const make = (workspaceId: string, title: string) => repos.tickets.create({ workspaceId, title, intent: 'x', spec: '', criteria: ['c'], labels: [], column: 'ready' })

async function approve(workspaceId: string, ticketId: string, command: string, minutes: number, reason: string | null = null): Promise<void> {
  clock = new Date(FIXED_NOW.getTime() + minutes * 60_000)
  const runId = await repos.runs.create(ticketId, [testRole()])
  await repos.autoApprovals.add({ workspaceId, ticketId, agentRunId: runId, role: 'Implementer', tool: 'Bash', command, path: null, input: null, reason })
}

describe('the auto-approvals log', () => {
  test('lists newest first with the ticket, role, command and rule', async () => {
    const t = await make(wsId, 'Login')
    await approve(wsId, t.id, 'npm install a', 1)
    await approve(wsId, t.id, 'git reset --hard', 2, 'Discards uncommitted work')
    const rows = await repos.autoApprovals.list(wsId)
    expect(rows.map((r) => r.command)).toEqual(['git reset --hard', 'npm install a'])
    expect(rows[0]).toMatchObject({ ticketId: t.id, number: t.number, title: 'Login', role: 'Implementer', tool: 'Bash', reason: 'Discards uncommitted work', path: null })
    expect(rows[1]!.reason).toBeNull()
    expect(rows[0]!.at).toBe(new Date(FIXED_NOW.getTime() + 2 * 60_000).toISOString())
  })

  test("is scoped to the workspace: another workspace's rows are absent", async () => {
    const a = await make(wsId, 'A')
    const b = await make(otherWs, 'B')
    await approve(wsId, a.id, 'one', 1)
    await approve(otherWs, b.id, 'two', 2)
    expect((await repos.autoApprovals.list(wsId)).map((r) => r.command)).toEqual(['one'])
    expect(await repos.autoApprovals.count(otherWs)).toBe(1)
    expect((await repos.autoApprovals.tickets(wsId)).map((t) => t.id)).toEqual([a.id])
  })

  test('filters by ticket and pages with before and a limit', async () => {
    const a = await make(wsId, 'A')
    const b = await make(wsId, 'B')
    await approve(wsId, a.id, 'a1', 1)
    await approve(wsId, b.id, 'b1', 2)
    await approve(wsId, a.id, 'a2', 3)
    await approve(wsId, a.id, 'a3', 4)
    expect((await repos.autoApprovals.list(wsId, { ticketId: b.id })).map((r) => r.command)).toEqual(['b1'])
    expect(await repos.autoApprovals.count(wsId, a.id)).toBe(3)
    const first = await repos.autoApprovals.list(wsId, { limit: 2 })
    expect(first.map((r) => r.command)).toEqual(['a3', 'a2'])
    const last = first[1]!
    const next = await repos.autoApprovals.list(wsId, { limit: 2, before: { at: last.at, id: last.id } })
    expect(next.map((r) => r.command)).toEqual(['b1', 'a1'])
  })

  test('since returns only the times at or after the cutoff; tickets lists each ticket once, newest number first', async () => {
    const a = await make(wsId, 'A')
    const b = await make(wsId, 'B')
    await approve(wsId, a.id, 'old', -90)
    await approve(wsId, a.id, 'x', -10)
    await approve(wsId, b.id, 'y', -5)
    const times = await repos.autoApprovals.since(wsId, new Date(FIXED_NOW.getTime() - 60 * 60_000).toISOString())
    expect(times).toEqual([new Date(FIXED_NOW.getTime() - 5 * 60_000).toISOString(), new Date(FIXED_NOW.getTime() - 10 * 60_000).toISOString()])
    expect(await repos.autoApprovals.count(wsId)).toBe(3)
    expect((await repos.autoApprovals.tickets(wsId)).map((t) => t.number)).toEqual([b.number, a.number])
  })

  test('rows go with the ticket', async () => {
    const a = await make(wsId, 'A')
    await approve(wsId, a.id, 'x', 1)
    await repos.ticketDeletions.deleteRows(a.id, { release: [], attachmentsPath: null, scratchPaths: [] })
    expect(await repos.autoApprovals.count(wsId)).toBe(0)
  })
})

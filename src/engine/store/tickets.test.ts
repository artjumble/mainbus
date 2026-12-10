import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { NewTicketInput } from '../../shared/domain'
import type { Db } from '../db/open'
import { FIXED_NOW, openTestDb } from './testDb'
import { createTicketRepo } from './tickets'
import { createWorkspaceRepo } from './workspaces'

let db: Db
let cleanup: () => void
let workspaceId: string
let clock: Date
const now = () => clock

beforeEach(async () => {
  ;({ db, cleanup } = await openTestDb())
  clock = FIXED_NOW
  workspaceId = (await createWorkspaceRepo(db, now).create('/r', 'main', 'r', 'r')).id
})
afterEach(() => cleanup())

function input(overrides: Partial<NewTicketInput> = {}): NewTicketInput {
  return {
    workspaceId,
    title: 'Add login',
    intent: 'Let people log in',
    spec: 'Use a form',
    criteria: ['form renders', 'bad password rejected'],
    labels: ['auth'],
    column: 'backlog',
    ...overrides
  }
}

describe('ticket repo', () => {
  it('ticket numbers increase per workspace starting at 1', async () => {
    const repo = createTicketRepo(db, now)
    const other = await createWorkspaceRepo(db, now).create('/other', 'main', 'other', 'other')

    const a = await repo.create(input())
    const b = await repo.create(input({ title: 'Second' }))
    const c = await repo.create(input({ workspaceId: other.id }))

    expect([a.number, b.number, c.number]).toEqual([1, 2, 1])
  })

  it("appends the user's later messages after the intent, each with its own time, and marks only the first as the orchestrator's", async () => {
    const repo = createTicketRepo(db, now)
    const later = [
      { text: 'website', at: '2026-01-01T00:00:00.000Z' },
      { text: 'and logout', at: '2026-01-01T00:01:00.000Z' }
    ]
    const t = await repo.create(input({ intentAdded: later, via: 'orchestrator' }))
    expect(t.intent).toEqual([{ text: 'Let people log in', at: FIXED_NOW.toISOString(), via: 'orchestrator' }, ...later])
    expect((await repo.create(input())).intent).toEqual([{ text: 'Let people log in', at: FIXED_NOW.toISOString() }])
  })

  it("puts an agent's context last, with its source, after the user's words; the first entry keeps no source", async () => {
    const repo = createTicketRepo(db, now)
    const later = [{ text: 'website', at: '2026-01-01T00:00:00.000Z' }]
    const source = { kind: 'agent' as const, agent: 'orchestrator', cwd: '/h/orchestrator' }
    const t = await repo.create(input({ intentAdded: later, via: 'orchestrator', agentContext: { text: 'The user asked.', source } }))
    expect(t.intent).toEqual([
      { text: 'Let people log in', at: FIXED_NOW.toISOString(), via: 'orchestrator' },
      ...later,
      { text: 'The user asked.', at: FIXED_NOW.toISOString(), source }
    ])
    expect((await repo.get(t.id))!.intent).toEqual(t.intent)
  })

  it('keeps the kind (change unless asked) and saves a report', async () => {
    const repo = createTicketRepo(db, now)
    expect((await repo.create(input())).kind).toBe('change')
    const t = await repo.create(input({ kind: 'investigate' }))
    expect(t).toMatchObject({ kind: 'investigate', report: null })
    expect(await repo.setReport(t.id, '# Findings')).toMatchObject({ kind: 'investigate', report: '# Findings' })
    expect(await repo.get(t.id)).toMatchObject({ report: '# Findings' })
  })

  it('keeps the setup state of the ticket folder, and null when none applies', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    expect(t.setup).toBeNull()
    const failed = { state: 'failed' as const, command: 'npm ci', exitCode: 1, timedOut: false, tail: 'npm ERR!' }
    expect((await repo.setSetup(t.id, failed)).setup).toEqual(failed)
    expect((await repo.get(t.id)).setup).toEqual(failed)
    expect((await repo.setSetup(t.id, null)).setup).toBeNull()
  })

  it('puts new tickets at the bottom: create, createMany and a promoted ticket take increasing ranks', async () => {
    const repo = createTicketRepo(db, now)
    const a = await repo.create(input())
    const [b, c] = await repo.createMany([input({ title: 'B' }), input({ title: 'C' })])
    const p = await repo.createPromoted(a, { title: 'P', spec: '' })
    expect([a, b!, c!, p].map((t) => t.rank)).toEqual([1, 2, 3, 4])
  })

  it('moves into Backlog or Ready to the bottom, or to the rank given; Done keeps the rank', async () => {
    const repo = createTicketRepo(db, now)
    const a = await repo.create(input({ column: 'ready' }))
    const b = await repo.create(input({ column: 'ready' }))
    expect((await repo.setManualColumn(a.id, 'backlog')).rank).toBe(3)
    expect((await repo.setManualColumn(b.id, 'backlog', 0.5)).rank).toBe(0.5)
    expect(await repo.setManualColumn(a.id, 'done')).toMatchObject({ manualColumn: 'done', rank: 3 })
    expect((await repo.setManualColumn(a.id, 'ready')).rank).toBe(4)
  })

  it('sets a rank, or all of several in one batch', async () => {
    const repo = createTicketRepo(db, now)
    const a = await repo.create(input())
    const b = await repo.create(input())
    expect((await repo.setRank(a.id, 'bottom')).rank).toBe(3)
    expect((await repo.setRank(b.id, -4)).rank).toBe(-4)
    await repo.setRanks([{ id: a.id, rank: 10 }, { id: b.id, rank: 20 }])
    expect([(await repo.get(a.id)).rank, (await repo.get(b.id)).rank]).toEqual([10, 20])
    await repo.setRanks([])
  })

  it("records the report's file: its path, then the commit or why the save failed", async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create({ ...input(), kind: 'investigate' })
    const path = 'docs/investigations/2026-11-06-1-x.md'
    expect(await repo.setReportFile(t.id, { path, commit: null, error: 'git commit failed' })).toMatchObject({
      reportFile: path,
      reportCommit: null,
      reportFileError: 'git commit failed'
    })
    await repo.setReportFile(t.id, { path, commit: 'abc123', error: null })
    expect(await repo.get(t.id)).toMatchObject({ reportFile: path, reportCommit: 'abc123', reportFileError: null })
  })

  it('creates a ticket with its criteria unchecked and in order', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input({ column: 'ready' }))
    expect(t).toEqual({
      setAsideRunId: null,
      id: expect.any(String),
      workspaceId,
      number: 1,
      rank: 1,
      kind: 'change',
      title: 'Add login',
      intent: [{ text: 'Let people log in', at: FIXED_NOW.toISOString() }],
      spec: 'Use a form',
      criteria: [
        { position: 0, text: 'form renders', checked: false, verdict: null },
        { position: 1, text: 'bad password rejected', checked: false, verdict: null }
      ],
      labels: ['auth'],
      manualColumn: 'ready',
      branch: null,
      worktreePath: null,
      pr: null,
      prError: null,
      report: null,
      reportFile: null,
      reportCommit: null,
      reportFileError: null,
      promotedFrom: null,
      runSettings: null,
      owner: 'agent',
      setup: null,
      doneAt: null,
      archivedAt: null,
      outcome: null,
      createdAt: FIXED_NOW.toISOString(),
      updatedAt: FIXED_NOW.toISOString()
    })
    expect(await repo.get(t.id)).toEqual(t)
  })

  it('createMany creates the tickets in order, numbered on from the last', async () => {
    const repo = createTicketRepo(db, now)
    await repo.create(input({ title: 'Earlier' }))
    const made = await repo.createMany([input({ title: 'One', criteria: ['a'] }), input({ title: 'Two', criteria: [] })])
    expect(made.map((t) => [t.number, t.title, t.criteria.map((c) => c.text)])).toEqual([
      [2, 'One', ['a']],
      [3, 'Two', []]
    ])
    expect(await repo.get(made[1]!.id)).toEqual(made[1])
  })

  it('createMany at the same time as other creates: each gets its own numbers, and nothing fails', async () => {
    const repo = createTicketRepo(db, now)
    const made = await Promise.all([
      repo.createMany([input({ title: 'a1' }), input({ title: 'a2' })]),
      repo.create(input({ title: 'b' })),
      repo.createMany([input({ title: 'c1' }), input({ title: 'c2' })])
    ])
    const numbers = made.flat().map((t) => t.number)
    expect(numbers.toSorted((x, y) => x - y)).toEqual([1, 2, 3, 4, 5])
    // Each batch's tickets are numbered one after the other.
    expect(made[0]!.map((t) => t.number)).toEqual([made[0]![0]!.number, made[0]![0]!.number + 1])
    expect(made[2]!.map((t) => t.number)).toEqual([made[2]![0]!.number, made[2]![0]!.number + 1])
  })

  it('a batch inside an open transaction still works', async () => {
    const repo = createTicketRepo(db, now)
    await db.transaction(async () => {
      await repo.createMany([input({ title: 'inside' })])
    })
    expect((await repo.list(workspaceId)).map((t) => t.title)).toEqual(['inside'])
  })

  it('createMany creates none when one insert fails', async () => {
    const repo = createTicketRepo(db, now)
    // The second ticket's workspace doesn't exist: its insert breaks the foreign key, after the first went in.
    await expect(
      repo.createMany([input({ title: 'One' }), input({ title: 'Two', workspaceId: 'missing' }), input({ title: 'Three' })])
    ).rejects.toThrow()
    expect(await repo.list(workspaceId)).toEqual([])
    // Numbering is unaffected.
    expect((await repo.create(input())).number).toBe(1)
  })

  it('intent is stored verbatim and only appended', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input({ intent: 'Fix it  \n exactly' }))
    const after = await repo.appendIntent(t.id, 'also X')
    expect(after.intent.map((e) => e.text)).toEqual(['Fix it  \n exactly', 'also X'])
    expect((await repo.get(t.id)).intent.map((e) => e.text)).toEqual(['Fix it  \n exactly', 'also X'])

    // TicketPatch has no intent key, so intent cannot be rewritten through update.
    // @ts-expect-error intent is not part of TicketPatch
    await repo.update(t.id, { intent: 'x' })
    expect((await repo.get(t.id)).intent.map((e) => e.text)).toEqual(['Fix it  \n exactly', 'also X'])
  })

  it('concurrent appendIntent calls both land', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    await Promise.all([repo.appendIntent(t.id, 'one'), repo.appendIntent(t.id, 'two')])
    const texts = (await repo.get(t.id)).intent.map((e) => e.text)
    expect(texts[0]).toBe('Let people log in')
    expect(texts.slice(1).sort()).toEqual(['one', 'two'])
  })

  it('appendIntent stamps the time and bumps updatedAt', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    clock = new Date('2026-10-31T08:00:00.000Z')
    const after = await repo.appendIntent(t.id, 'later')
    expect(after.intent[1]).toEqual({ text: 'later', at: '2026-10-31T08:00:00.000Z' })
    expect(after.updatedAt).toBe('2026-10-31T08:00:00.000Z')
  })

  it('updates title, spec and labels', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    clock = new Date('2026-10-31T08:00:00.000Z')
    const after = await repo.update(t.id, { title: 'New title', spec: 'New spec', labels: ['a', 'b'] })
    expect(after).toMatchObject({ title: 'New title', spec: 'New spec', labels: ['a', 'b'] })
    expect(after.updatedAt).toBe('2026-10-31T08:00:00.000Z')
    expect(after.criteria).toEqual(t.criteria)
  })

  it('update with criteria replaces them, keeping the checked state it is given', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    const after = await repo.update(t.id, {
      criteria: [{ position: 0, text: 'only one', checked: true }]
    })
    expect(after.criteria).toEqual([{ position: 0, text: 'only one', checked: true, verdict: null }])
    expect((await repo.get(t.id)).criteria).toEqual(after.criteria)
  })

  it('lists a workspace tickets by number and keeps criteria on each', async () => {
    const repo = createTicketRepo(db, now)
    const other = await createWorkspaceRepo(db, now).create('/other', 'main', 'other', 'other')
    await repo.create(input({ title: 'One' }))
    await repo.create(input({ title: 'Two', criteria: [] }))
    await repo.create(input({ workspaceId: other.id, title: 'Elsewhere' }))

    const list = await repo.list(workspaceId)
    expect(list.map((t) => [t.number, t.title, t.criteria.length])).toEqual([
      [1, 'One', 2],
      [2, 'Two', 0]
    ])
  })

  it('sets the manual column', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    expect((await repo.setManualColumn(t.id, 'done')).manualColumn).toBe('done')
    expect((await repo.get(t.id)).manualColumn).toBe('done')
  })

  it('sets and clears the worktree', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    const set = await repo.setWorktree(t.id, 'mainbus/1-add-login', 'C:\\home\\work\\r\\1-add-login')
    expect(set).toMatchObject({ branch: 'mainbus/1-add-login', worktreePath: 'C:\\home\\work\\r\\1-add-login' })
    const cleared = await repo.setWorktree(t.id, 'mainbus/1-add-login', null)
    expect(cleared).toMatchObject({ branch: 'mainbus/1-add-login', worktreePath: null })
  })

  it('records a pull request, and a failure until one succeeds', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    expect(await repo.setPrError(t.id, 'gh is not signed in')).toMatchObject({ pr: null, prError: 'gh is not signed in' })
    const opened = await repo.setPr(t.id, { url: 'https://github.com/o/r/pull/7', number: 7 })
    expect(opened).toMatchObject({ pr: { url: 'https://github.com/o/r/pull/7', number: 7 }, prError: null })
    expect(await repo.setPrError(t.id, 'the push was rejected')).toMatchObject({
      pr: { url: 'https://github.com/o/r/pull/7', number: 7 },
      prError: 'the push was rejected'
    })
  })

  it('checkCriterion ticks the criterion at a position, never unticks, and is null out of range', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    clock = new Date('2026-10-30T12:30:00.000Z')
    expect(await repo.checkCriterion(t.id, 1)).toEqual({ position: 1, text: 'bad password rejected', checked: true, verdict: null, wasChecked: false })
    const after = await repo.get(t.id)
    expect(after.criteria.map((c) => c.checked)).toEqual([false, true])
    expect(after.updatedAt).toBe('2026-10-30T12:30:00.000Z')
    // Ticking it again changes nothing and says it was already ticked.
    expect(await repo.checkCriterion(t.id, 1)).toEqual({ position: 1, text: 'bad password rejected', checked: true, verdict: null, wasChecked: true })
    expect((await repo.get(t.id)).criteria.map((c) => c.checked)).toEqual([false, true])
    expect(await repo.checkCriterion(t.id, 2)).toBeNull()
    expect(await repo.checkCriterion(t.id, -1)).toBeNull()
    expect(await repo.checkCriterion('missing', 0)).toBeNull()
  })

  it('setCriterionVerdict stores and replaces a verdict, ticks on met, never unticks, and survives update() that carries it', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    expect(t.criteria.map((c) => c.verdict)).toEqual([null, null])
    clock = new Date('2026-10-30T12:30:00.000Z')
    expect(await repo.setCriterionVerdict(t.id, 0, { verdict: 'partly', reason: 'no test' })).toEqual({
      position: 0,
      text: 'form renders',
      checked: false,
      verdict: { verdict: 'partly', reason: 'no test' }
    })
    let after = await repo.get(t.id)
    expect(after.updatedAt).toBe('2026-10-30T12:30:00.000Z')
    expect(after.criteria[0]!.checked).toBe(false)
    await repo.setCriterionVerdict(t.id, 0, { verdict: 'met', reason: 'ran it' })
    after = await repo.get(t.id)
    expect(after.criteria[0]).toMatchObject({ checked: true, verdict: { verdict: 'met', reason: 'ran it' } })
    await repo.setCriterionVerdict(t.id, 0, { verdict: 'not_met', reason: 'fails now' })
    after = await repo.get(t.id)
    expect(after.criteria[0]).toMatchObject({ text: 'form renders', checked: true, verdict: { verdict: 'not_met', reason: 'fails now' } })
    expect(await repo.setCriterionVerdict(t.id, 2, { verdict: 'met', reason: 'x' })).toBeNull()
    expect(await repo.setCriterionVerdict('missing', 0, { verdict: 'met', reason: 'x' })).toBeNull()
    // checkCriterion and the lists show it too.
    expect((await repo.checkCriterion(t.id, 0))?.verdict).toEqual({ verdict: 'not_met', reason: 'fails now' })
    // An update that carries the criteria keeps the verdict; one that drops it clears it.
    await repo.update(t.id, { criteria: after.criteria })
    expect((await repo.get(t.id)).criteria[0]!.verdict).toEqual({ verdict: 'not_met', reason: 'fails now' })
    await repo.update(t.id, { criteria: [{ position: 0, text: 'form renders', checked: true }] })
    expect((await repo.get(t.id)).criteria[0]!.verdict).toBeNull()
  })

  it('createPromoted copies the intent exactly, the report and labels, into a Ready Change ticket linked to the original', async () => {
    const repo = createTicketRepo(db, now)
    const original = await repo.create(input({ kind: 'investigate', column: 'ready', source: { agent: 'Claude Code' } as never, criteria: ['c'], labels: ['perf'] }))
    clock = new Date('2026-11-01T00:00:00.000Z')
    await repo.appendIntent(original.id, 'Later words')
    await repo.setReport(original.id, '# Findings')
    const source = await repo.get(original.id)

    clock = new Date('2026-11-02T00:00:00.000Z')
    const promoted = await repo.createPromoted(source, { title: 'Fix it', spec: 'Do X' })
    expect(promoted).toMatchObject({
      kind: 'change',
      title: 'Fix it',
      spec: 'Do X',
      manualColumn: 'ready',
      report: '# Findings',
      promotedFrom: original.id,
      labels: ['perf'],
      criteria: [],
      number: source.number + 1,
      createdAt: '2026-11-02T00:00:00.000Z'
    })
    expect(promoted.intent).toEqual(source.intent)
    expect(promoted.intent).toHaveLength(2)
    expect(promoted.intent[1]!.at).toBe('2026-11-01T00:00:00.000Z')
    expect(source.promotedFrom).toBeNull()

    expect(await repo.promotedTo(original.id)).toEqual(promoted)
    expect(await repo.promotedTo(promoted.id)).toBeNull()
    expect((await repo.get(promoted.id)).promotedFrom).toBe(original.id)
  })

  it('stores run settings, reads them back, and clears them', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    expect(t.runSettings).toBeNull()
    const settings = {
      excludedRoleIds: ['p'],
      roles: { i: { model: 'opus', effort: 'high' as const } },
      extraInstructions: 'Keep it small.',
      roleNames: { p: 'Planner', i: 'Implementer' }
    }
    expect((await repo.setRunSettings(t.id, settings)).runSettings).toEqual(settings)
    expect((await repo.get(t.id)).runSettings).toEqual(settings)
    expect((await repo.list(workspaceId))[0]!.runSettings).toEqual(settings)
    expect((await repo.setRunSettings(t.id, null)).runSettings).toBeNull()
    await expect(repo.setRunSettings('missing', null)).rejects.toThrow(/ticket/i)
  })

  it("createPromoted doesn't copy the run settings: the lineup differs", async () => {
    const repo = createTicketRepo(db, now)
    const original = await repo.create(input({ kind: 'investigate' }))
    const saved = await repo.setRunSettings(original.id, { excludedRoleIds: [], roles: {}, extraInstructions: 'x', roleNames: {} })
    const promoted = await repo.createPromoted(saved, { title: 'Fix it', spec: 'Do X' })
    expect(promoted.runSettings).toBeNull()
  })

  it('throws for an unknown ticket', async () => {
    const repo = createTicketRepo(db, now)
    await expect(repo.get('missing')).rejects.toThrow(/ticket/i)
    await expect(repo.update('missing', { title: 'x' })).rejects.toThrow(/ticket/i)
    await expect(repo.appendIntent('missing', 'x')).rejects.toThrow(/ticket/i)
  })
})

describe('done_at and archiving', () => {
  const at = (s: string) => {
    clock = new Date(s)
  }

  it('setManualColumn sets doneAt on entering Done, keeps it on a repeat, clears doneAt and archivedAt on leaving', async () => {
    const repo = createTicketRepo(db, now)
    const t = await repo.create(input())
    expect(t.doneAt).toBeNull()
    at('2026-11-01T00:00:00.000Z')
    expect((await repo.setManualColumn(t.id, 'done')).doneAt).toBe('2026-11-01T00:00:00.000Z')
    at('2026-11-02T00:00:00.000Z')
    expect((await repo.setManualColumn(t.id, 'done')).doneAt).toBe('2026-11-01T00:00:00.000Z')
    await repo.archive([t.id])
    const back = await repo.setManualColumn(t.id, 'ready')
    expect(back.doneAt).toBeNull()
    expect(back.archivedAt).toBeNull()
  })

  it('archive refuses non-Done tickets and archives none of a mixed batch; unknown ids throw', async () => {
    const repo = createTicketRepo(db, now)
    const done = await repo.setManualColumn((await repo.create(input())).id, 'done')
    const ready = await repo.setManualColumn((await repo.create(input({ title: 'B' }))).id, 'ready')
    await expect(repo.archive([done.id, ready.id])).rejects.toThrow(/Only Done tickets can be archived: #2 isn't Done\. Nothing was archived/)
    expect((await repo.get(done.id)).archivedAt).toBeNull()
    await expect(repo.archive(['missing'])).rejects.toThrow(/not found/i)
    expect(await repo.archive([])).toEqual([])
  })

  it('archive leaves manualColumn and updatedAt alone and keeps the first stamp; unarchive restores', async () => {
    const repo = createTicketRepo(db, now)
    const done = await repo.setManualColumn((await repo.create(input())).id, 'done')
    at('2026-11-05T00:00:00.000Z')
    const [a] = await repo.archive([done.id])
    expect(a!.archivedAt).toBe('2026-11-05T00:00:00.000Z')
    expect(a!.manualColumn).toBe('done')
    expect(a!.updatedAt).toBe(done.updatedAt)
    at('2026-11-06T00:00:00.000Z')
    expect((await repo.archive([done.id]))[0]!.archivedAt).toBe('2026-11-05T00:00:00.000Z')
    const [u] = await repo.unarchive([done.id])
    expect(u!.archivedAt).toBeNull()
    expect(u!.manualColumn).toBe('done')
    expect(u!.updatedAt).toBe(done.updatedAt)
    await expect(repo.unarchive(['missing'])).rejects.toThrow(/not found/i)
  })

  it('unarchive stamps restored_at and drops the batch id; leaving Done clears both', async () => {
    const { eq } = await import('drizzle-orm')
    const { tickets } = await import('../db/schema')
    const repo = createTicketRepo(db, now)
    const raw = async (id: string) => (await db.select().from(tickets).where(eq(tickets.id, id)))[0]!
    const t = await repo.setManualColumn((await repo.create(input())).id, 'done')
    await repo.archive([t.id])
    await db.update(tickets).set({ archiveBatchId: 'batch-1' }).where(eq(tickets.id, t.id))
    at('2026-11-07T00:00:00.000Z')
    await repo.unarchive([t.id])
    expect(await raw(t.id)).toMatchObject({ restoredAt: '2026-11-07T00:00:00.000Z', archiveBatchId: null, archivedAt: null })
    await repo.setManualColumn(t.id, 'ready')
    expect(await raw(t.id)).toMatchObject({ restoredAt: null, archiveBatchId: null })
    await repo.setManualColumn(t.id, 'done')
    await db.update(tickets).set({ restoredAt: 'x', archiveBatchId: 'y' }).where(eq(tickets.id, t.id))
    await repo.setManualColumn(t.id, 'backlog', 5)
    expect(await raw(t.id)).toMatchObject({ restoredAt: null, archiveBatchId: null })
  })

  it('list includes archived by default and leaves them out with includeArchived: false', async () => {
    const repo = createTicketRepo(db, now)
    const a = await repo.setManualColumn((await repo.create(input())).id, 'done')
    await repo.create(input({ title: 'B' }))
    await repo.archive([a.id])
    expect((await repo.list(workspaceId)).map((t) => t.number)).toEqual([1, 2])
    expect((await repo.list(workspaceId, { includeArchived: false })).map((t) => t.number)).toEqual([2])
  })

  it('listFinished: newest finished first, compound cursor across a shared stamp, limit, scoped, only Done', async () => {
    const repo = createTicketRepo(db, now)
    const ids: string[] = []
    at('2026-11-01T00:00:00.000Z')
    for (let i = 0; i < 3; i++) ids.push((await repo.setManualColumn((await repo.create(input({ title: `T${i + 1}` }))).id, 'done')).id)
    at('2026-11-02T00:00:00.000Z')
    for (let i = 3; i < 5; i++) ids.push((await repo.setManualColumn((await repo.create(input({ title: `T${i + 1}` }))).id, 'done')).id)
    await repo.create(input({ title: 'not done' }))
    const other = await createWorkspaceRepo(db, now).create('/o', 'main', 'o', 'o')
    await repo.setManualColumn((await repo.create(input({ workspaceId: other.id }))).id, 'done')
    await repo.archive([ids[0]!, ids[4]!])
    expect((await repo.listFinished(workspaceId)).map((t) => t.number)).toEqual([5, 4, 3, 2, 1])
    expect((await repo.listFinished(workspaceId, { scope: 'board' })).map((t) => t.number)).toEqual([4, 3, 2])
    expect((await repo.listFinished(workspaceId, { scope: 'archived' })).map((t) => t.number)).toEqual([5, 1])
    const seen: number[] = []
    let before: { finishedAt: string; number: number } | undefined
    for (;;) {
      const page = await repo.listFinished(workspaceId, { limit: 2, before })
      if (page.length === 0) break
      seen.push(...page.map((t) => t.number))
      const last = page[page.length - 1]!
      before = { finishedAt: last.doneAt!, number: last.number }
    }
    expect(seen).toEqual([5, 4, 3, 2, 1])
    expect(await repo.listFinished(workspaceId, { limit: 0 })).toHaveLength(1)
    expect((await repo.listFinished(workspaceId))[0]!.criteria).toHaveLength(2)
    expect(await repo.countFinished(workspaceId)).toBe(5)
    expect(await repo.countFinished(workspaceId, { scope: 'archived' })).toBe(2)
  })

  it('listFinished: sorts by when the ticket finished, not when it was archived', async () => {
    const repo = createTicketRepo(db, now)
    at('2026-10-01T00:00:00.000Z')
    const old = await repo.setManualColumn((await repo.create(input({ title: 'old' }))).id, 'done')
    at('2026-11-01T00:00:00.000Z')
    const recent = await repo.setManualColumn((await repo.create(input({ title: 'recent' }))).id, 'done')
    at('2026-12-01T00:00:00.000Z')
    await repo.archive([recent.id])
    await repo.archive([old.id])
    expect((await repo.listFinished(workspaceId)).map((t) => t.title)).toEqual(['recent', 'old'])
  })

  it('listFinished filters: owner, outcome, kind, label, and the finish date bounds', async () => {
    const repo = createTicketRepo(db, now)
    const mk = async (o: Partial<NewTicketInput>, when: string) => {
      at(when)
      return (await repo.setManualColumn((await repo.create(input(o))).id, 'done')).id
    }
    await mk({ title: 'A', labels: ['ui'] }, '2026-11-01T10:00:00.000Z')
    await mk({ title: 'B', labels: ['ui', 'api'], kind: 'investigate', column: 'ready' }, '2026-11-10T10:00:00.000Z')
    const c = await mk({ title: 'C', owner: 'human' }, '2026-11-20T10:00:00.000Z')
    const d = await mk({ title: 'D' }, '2026-12-01T10:00:00.000Z')
    await repo.closeAsWontDo(d, { reason: 'nope' })
    const q = async (o: Parameters<typeof repo.listFinished>[1]) => (await repo.listFinished(workspaceId, o)).map((t) => t.title).sort()
    expect(await q({ owner: 'mine' })).toEqual(['C'])
    expect(await q({ owner: 'agents' })).toEqual(['A', 'B', 'D'])
    expect(await q({ outcome: 'wont_do' })).toEqual(['D'])
    expect(await q({ outcome: 'done' })).toEqual(['A', 'B', 'C'])
    expect(await q({ kind: 'investigate' })).toEqual(['B'])
    expect(await q({ label: 'ui' })).toEqual(['A', 'B'])
    expect(await q({ label: 'u' })).toEqual([])
    expect(await q({ finishedFrom: '2026-11-10T10:00:00.000Z' })).toEqual(['B', 'C', 'D'])
    expect(await q({ finishedTo: '2026-11-20T10:00:00.000Z' })).toEqual(['A', 'B'])
    expect(await q({ finishedFrom: '2026-11-05T00:00:00.000Z', finishedTo: '2026-11-25T00:00:00.000Z', owner: 'agents' })).toEqual(['B'])
    expect(await repo.countFinished(workspaceId, { label: 'ui' })).toBe(2)
    expect(c).toBeTruthy()
  })

  it('finishedLabels: the distinct labels of Done tickets, sorted', async () => {
    const repo = createTicketRepo(db, now)
    const mk = async (labels: string[], done = true) => {
      const t = await repo.create(input({ labels }))
      if (done) await repo.setManualColumn(t.id, 'done')
    }
    await mk(['b', 'a'])
    await mk(['a', 'c'])
    await mk(['not-done'], false)
    expect(await repo.finishedLabels(workspaceId)).toEqual(['a', 'b', 'c'])
  })

  it('listFinished query: #N, digits, title, label, intent text, and % as a literal', async () => {
    const repo = createTicketRepo(db, now)
    const mk = async (o: Partial<NewTicketInput>) => (await repo.setManualColumn((await repo.create(input(o))).id, 'done')).id
    const ids = [
      await mk({ title: 'Alpha', labels: ['bug'], intent: 'first words' }),
      await mk({ title: 'Beta 100% sure', labels: ['Docs'], intent: 'second' }),
      await mk({ title: 'Gamma 2 things', labels: [], intent: 'zebra here' })
    ]
    await repo.archive(ids)
    const q = async (query: string) => (await repo.listFinished(workspaceId, { query })).map((t) => t.number).sort()
    expect(await q('#2')).toEqual([2])
    expect(await q('2')).toEqual([2, 3])
    expect(await q('ALPHA')).toEqual([1])
    expect(await q('docs')).toEqual([2])
    expect(await q('zebra')).toEqual([3])
    expect(await q('text')).toEqual([])
    expect(await q('%')).toEqual([2])
    expect(await q('_')).toEqual([])
  })

  it('countArchived counts the matches of a query, ignoring paging and unarchived tickets', async () => {
    const repo = createTicketRepo(db, now)
    const mk = async (title: string) => (await repo.setManualColumn((await repo.create(input({ title }))).id, 'done')).id
    const ids = [await mk('Alpha one'), await mk('Alpha two'), await mk('Beta')]
    await mk('Alpha not archived')
    expect(await repo.countArchived(workspaceId)).toBe(0)
    await repo.archive(ids)
    expect(await repo.countArchived(workspaceId)).toBe(3)
    expect(await repo.countArchived(workspaceId, { query: 'alpha' })).toBe(2)
    expect(await repo.countArchived(workspaceId, { query: '#3' })).toBe(1)
    expect(await repo.countArchived(workspaceId, { query: 'nothing' })).toBe(0)
  })

  it('promotions pairs each Change ticket with its source, archived ones included', async () => {
    const repo = createTicketRepo(db, now)
    const original = await repo.create(input({ kind: 'investigate', column: 'ready' }))
    await repo.setReport(original.id, '# Findings')
    const promoted = await repo.createPromoted(await repo.get(original.id), { title: 'Fix it', spec: 'Do X' })
    expect(await repo.promotions(workspaceId)).toEqual([
      {
        from: { id: original.id, number: original.number, title: original.title, archived: false },
        to: { id: promoted.id, number: promoted.number, title: 'Fix it', archived: false }
      }
    ])
    await repo.setManualColumn(original.id, 'done')
    await repo.archive([original.id])
    expect((await repo.promotions(workspaceId))[0]!.from.archived).toBe(true)
  })
})

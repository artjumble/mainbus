import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { BoardTicket } from '../shared/api'
import type { Ticket } from '../shared/domain'
import { runGit } from './git/git'
import { attachmentFoldersFor, type HomePaths } from './home'
import { createEngine, type Engine } from './index'
import { makeRepo } from './intake/testBoard'
import { FakeRuntime, type FakeStep } from './runtime/fakeRuntime'
import type { ExecFn } from './runtime/resolveClaude'
import { eventually } from './testWait'
import { testHome } from './testFixtures'

// Each test starts an engine over a real repository: allow for a loaded machine.
vi.setConfig({ testTimeout: 30_000 })

const migrationsDir = path.join(import.meta.dirname, 'db', 'migrations')
const exec: ExecFn = async () => ({ code: 1, stdout: '', stderr: 'no claude here' })

let tmp: string
let repoPath: string
let paths: HomePaths
let engines: Engine[]

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-delete-'))
  repoPath = await makeRepo(path.join(tmp, 'repo'))
  paths = await testHome(path.join(tmp, 'home'))
  engines = []
})

afterEach(async () => {
  for (const e of engines) await e.dispose()
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const WORKING: FakeStep[] = [{ emit: { kind: 'session', sessionId: 'role-sess' } }, { waitForSend: true }]

async function makeEngine(): Promise<Engine> {
  const runtime = new FakeRuntime(WORKING, { orchestrator: [{ emit: { kind: 'session', sessionId: 'orch' } }, { waitForSend: true }] })
  const engine = await createEngine({ paths, migrationsDir, runtime, git: runGit, exec })
  engines.push(engine)
  await engine.invoke('workspace.open', repoPath)
  return engine
}

const newTicket = (engine: Engine, title: string, column: 'backlog' | 'ready' = 'backlog', blockedBy?: string[]): Promise<Ticket> =>
  engine.invoke('ticket.create', { title, intent: `Do ${title}`, spec: '', criteria: ['one'], labels: [], column, ...(blockedBy ? { blockedBy } : {}) })

const ticketOf = async (engine: Engine, id: string): Promise<BoardTicket | undefined> => (await engine.invoke('board.get')).tickets.find((t) => t.id === id)

const png = (n = 0): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, n])

/** A ticket that ran, was stopped and has its folder, scratch folder and an attachment. */
async function ranTicket(engine: Engine, title = 'First'): Promise<Ticket> {
  const a = await newTicket(engine, title, 'ready')
  await engine.invoke('attachment.add', a.id, 'shot.png', png())
  await engine.invoke('agent.start', a.id)
  await eventually(async () => expect((await ticketOf(engine, a.id))!.state.column).toBe('in_progress'))
  return a
}

const branchExists = async (branch: string): Promise<boolean> => (await runGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], repoPath)).code === 0

describe('deleting a ticket for good', () => {
  test('a ticket that never ran needs no typed number; its number is never given again', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    const b = await newTicket(engine, 'Second')
    const preview = await engine.invoke('ticket.deletePreview', b.id)
    expect(preview).toMatchObject({ openRun: false, everRan: false, folder: null, dependents: [] })
    expect(await engine.invoke('ticket.delete', b.id, { releaseDependents: [] })).toEqual({ outcome: 'deleted', number: 2 })
    expect(await ticketOf(engine, b.id)).toBeUndefined()
    expect(await ticketOf(engine, a.id)).toBeDefined()
    expect((await newTicket(engine, 'Third')).number).toBe(3)
    expect(await engine.invoke('ticket.deletedIds')).toEqual([{ id: b.id, number: 2, workspaceId: a.workspaceId }])
  })

  test('refused while a run is open, however it is open', async () => {
    const engine = await makeEngine()
    const a = await ranTicket(engine)
    expect((await engine.invoke('ticket.deletePreview', a.id)).openRun).toBe(true)
    await expect(engine.invoke('ticket.delete', a.id, { typedNumber: a.number, releaseDependents: [] })).rejects.toThrow(/has a run open/)
    await engine.invoke('agent.pause', a.id)
    await expect(engine.invoke('ticket.delete', a.id, { typedNumber: a.number, releaseDependents: [] })).rejects.toThrow(/has a run open/)
    expect(await ticketOf(engine, a.id)).toBeDefined()
  })

  test('a ticket that ran needs its number typed, checked by the engine', async () => {
    const engine = await makeEngine()
    const a = await ranTicket(engine)
    await engine.invoke('agent.stop', a.id)
    expect((await engine.invoke('ticket.deletePreview', a.id)).everRan).toBe(true)
    await expect(engine.invoke('ticket.delete', a.id, { releaseDependents: [] })).rejects.toThrow(/Type 1/)
    await expect(engine.invoke('ticket.delete', a.id, { typedNumber: 2, releaseDependents: [] })).rejects.toThrow(/Type 1/)
    expect(await ticketOf(engine, a.id)).toBeDefined()
  })

  test("removes the folder, scratch and attachments of the ticket and nothing of another's; the branch stays", async () => {
    const engine = await makeEngine()
    const a = await ranTicket(engine, 'First')
    const twin = await ranTicket(engine, 'Second')
    await engine.invoke('agent.stop', a.id)
    await engine.invoke('agent.stop', twin.id)
    const mine = (await ticketOf(engine, a.id))!
    const theirs = (await ticketOf(engine, twin.id))!
    const ws = (await engine.invoke('workspace.get'))!
    const attachmentsA = path.join(attachmentFoldersFor(paths, ws.slug), '1')
    const attachmentsB = path.join(attachmentFoldersFor(paths, ws.slug), '2')
    expect(existsSync(attachmentsA) && existsSync(attachmentsB)).toBe(true)
    // A scratch folder of the ticket, and a look-alike for #11 that must survive deleting #1.
    const scratchRoot = path.join(paths.scratch, ws.slug)
    await fs.mkdir(path.join(scratchRoot, '1-first'), { recursive: true })
    await fs.mkdir(path.join(scratchRoot, '11-other'), { recursive: true })
    const twinFiles = await fs.readdir(theirs.worktreePath!)
    expect(existsSync(mine.worktreePath!)).toBe(true)

    expect(await engine.invoke('ticket.delete', a.id, { typedNumber: 1, releaseDependents: [] })).toEqual({ outcome: 'deleted', number: 1 })

    expect(existsSync(mine.worktreePath!)).toBe(false)
    expect(existsSync(attachmentsA)).toBe(false)
    expect(existsSync(path.join(scratchRoot, '1-first'))).toBe(false)
    expect(existsSync(path.join(scratchRoot, '11-other'))).toBe(true)
    expect(existsSync(attachmentsB)).toBe(true)
    expect(await fs.readdir(theirs.worktreePath!)).toEqual(twinFiles)
    expect(await branchExists(mine.branch!)).toBe(true)
    expect(await ticketOf(engine, a.id)).toBeUndefined()
    expect(await ticketOf(engine, twin.id)).toBeDefined()
    await expect(engine.invoke('ticket.view', a.id)).rejects.toThrow()
  })

  test('uncommitted work needs the user to agree; without it nothing changes', async () => {
    const engine = await makeEngine()
    const a = await ranTicket(engine)
    await engine.invoke('agent.stop', a.id)
    const t = (await ticketOf(engine, a.id))!
    await fs.writeFile(path.join(t.worktreePath!, 'wip.txt'), 'unsaved')
    expect((await engine.invoke('ticket.deletePreview', a.id)).dirty).toBe(true)
    expect(await engine.invoke('ticket.delete', a.id, { typedNumber: 1, releaseDependents: [] })).toEqual({ outcome: 'dirty' })
    expect(existsSync(path.join(t.worktreePath!, 'wip.txt'))).toBe(true)
    expect(await ticketOf(engine, a.id)).toBeDefined()
    expect(await engine.invoke('ticket.delete', a.id, { typedNumber: 1, releaseDependents: [], discardUncommitted: true })).toEqual({ outcome: 'deleted', number: 1 })
    expect(existsSync(t.worktreePath!)).toBe(false)
    expect(await branchExists(t.branch!)).toBe(true)
  })

  test('a leftover folder asks first; with the answer it goes', async () => {
    const engine = await makeEngine()
    const a = await ranTicket(engine)
    await engine.invoke('agent.stop', a.id)
    const t = (await ticketOf(engine, a.id))!
    // Git forgets the worktree but the files stay.
    await runGit(['worktree', 'remove', '--force', t.worktreePath!], repoPath)
    await fs.mkdir(t.worktreePath!, { recursive: true })
    await fs.writeFile(path.join(t.worktreePath!, 'left.txt'), 'x')
    const asked = await engine.invoke('ticket.delete', a.id, { typedNumber: 1, releaseDependents: [] })
    expect(asked).toMatchObject({ outcome: 'leftover', found: { files: 1 } })
    expect(existsSync(path.join(t.worktreePath!, 'left.txt'))).toBe(true)
    expect(await engine.invoke('ticket.delete', a.id, { typedNumber: 1, releaseDependents: [], deleteLeftover: true })).toMatchObject({ outcome: 'deleted' })
    expect(existsSync(t.worktreePath!)).toBe(false)
  })

  test('a folder that is not the ticket\'s own is never removed', async () => {
    const engine = await makeEngine()
    const a = await ranTicket(engine, 'First')
    const other = await ranTicket(engine, 'Second')
    await engine.invoke('agent.stop', a.id)
    await engine.invoke('agent.stop', other.id)
    const theirs = (await ticketOf(engine, other.id))!
    // #1 deleting must not touch #2's folder, even though both are in the workspace's folder.
    await engine.invoke('ticket.delete', a.id, { typedNumber: 1, releaseDependents: [] })
    expect(existsSync(theirs.worktreePath!)).toBe(true)
  })
})

describe('the tickets it blocks', () => {
  test('the user must choose: the ids must be exactly the dependents, and they are then freed with a note', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'Blocker')
    const b = await newTicket(engine, 'Dependent', 'ready', [a.id])
    const c = await newTicket(engine, 'Other', 'backlog')
    const preview = await engine.invoke('ticket.deletePreview', a.id)
    expect(preview.dependents).toEqual([{ id: b.id, number: 2, title: 'Dependent', done: false, archived: false }])
    expect(preview.blocksNow).toBe(true)
    // Without a choice, or with the wrong tickets, nothing is done.
    expect(await engine.invoke('ticket.delete', a.id, { releaseDependents: [] })).toEqual({ outcome: 'dependents_changed' })
    expect(await engine.invoke('ticket.delete', a.id, { releaseDependents: [b.id, c.id] })).toEqual({ outcome: 'dependents_changed' })
    expect(await ticketOf(engine, a.id)).toBeDefined()

    expect(await engine.invoke('ticket.delete', a.id, { releaseDependents: [b.id] })).toMatchObject({ outcome: 'deleted' })
    const freed = (await ticketOf(engine, b.id))!
    expect(freed.blockedBy).toEqual([])
    expect(freed.dependencyNotes).toEqual([expect.objectContaining({ kind: 'blocker_removed', blockers: [{ number: 1, title: 'Blocker' }] })])
  })

  test('an archived Done dependent is listed too', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'Blocker')
    const b = await newTicket(engine, 'Dependent', 'backlog', [a.id])
    await engine.invoke('ticket.wontDo', a.id, {})
    await engine.invoke('ticket.wontDo', b.id, {})
    await engine.invoke('ticket.archive', [b.id])
    const preview = await engine.invoke('ticket.deletePreview', a.id)
    expect(preview.dependents).toEqual([expect.objectContaining({ id: b.id, done: true, archived: true })])
    expect(await engine.invoke('ticket.delete', a.id, { releaseDependents: [b.id] })).toMatchObject({ outcome: 'deleted' })
  })
})

describe('only the user can delete', () => {
  test('the renderer is untrusted: unknown fields are refused', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    await expect(engine.invoke('ticket.delete', a.id, { releaseDependents: [], other: true } as never)).rejects.toThrow()
    await expect(engine.invoke('ticket.delete', a.id, { typedNumber: 'x', releaseDependents: [] } as never)).rejects.toThrow()
    expect(await ticketOf(engine, a.id)).toBeDefined()
  })

  test('no orchestrator tool, proposal kind, intake method or CLI command can reach it', async () => {
    const roots = ['orchestrator', 'proposals', 'intake', '../cli']
    const files: string[] = []
    const walk = async (dir: string): Promise<void> => {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) await walk(p)
        else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) files.push(p)
      }
    }
    for (const r of roots) await walk(path.join(import.meta.dirname, r))
    const offenders: string[] = []
    for (const f of files) {
      const text = await fs.readFile(f, 'utf8')
      if (/ticket\.delete\b|deleteTicket|deleteRows|ticket\.deletePreview/.test(text)) offenders.push(path.relative(import.meta.dirname, f))
    }
    expect(offenders).toEqual([])
  })
})

describe('leftovers of an unfinished deletion', () => {
  test('the files still recorded are removed at the next launch, and nothing else', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    await engine.invoke('attachment.add', a.id, 'shot.png', png())
    const ws = (await engine.invoke('workspace.get'))!
    const dir = path.join(attachmentFoldersFor(paths, ws.slug), '1')
    expect(existsSync(dir)).toBe(true)
    // The folder is held open: removing it fails, the ticket is gone, the files stay recorded.
    const real = fs.rm
    const spy = vi.spyOn(fs, 'rm').mockImplementation(async (p, o) => {
      if (String(p) === dir) throw new Error('EBUSY: held open')
      return real(p, o)
    })
    await engine.invoke('ticket.delete', a.id, { releaseDependents: [] })
    spy.mockRestore()
    expect(await ticketOf(engine, a.id)).toBeUndefined()
    expect(existsSync(dir)).toBe(true)
    await engine.dispose()
    engines = []
    await makeEngine()
    expect(existsSync(dir)).toBe(false)
    expect(existsSync(attachmentFoldersFor(paths, ws.slug))).toBe(true)
  })
})

describe('what else hears of the deletion', () => {
  test('a pending proposal about the ticket is dropped and its card is told; board.get is fine meanwhile', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First', 'ready')
    const events: { type: string; proposal?: { id: string; status: string } }[] = []
    engine.on((e) => events.push(e as never))
    const proposal = await engine.invoke('ticket.proposeStart', a.id)
    expect(proposal.status).toBe('pending')
    await engine.invoke('ticket.delete', a.id, { releaseDependents: [] })
    const told = events.filter((e) => e.type === 'proposal.changed' && e.proposal?.id === proposal.id).map((e) => e.proposal!.status)
    expect(told.at(-1)).toBe('failed')
    expect((await engine.invoke('board.get')).tickets.map((t) => t.id)).not.toContain(a.id)
  })
})

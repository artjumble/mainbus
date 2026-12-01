import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { runGit } from '../git/git'
import { WorktreeManager } from '../git/worktrees'
import { FakeRuntime } from '../runtime/fakeRuntime'
import { FIXED_NOW, testRole } from '../store/testDb'
import { finishDeletions, locateTicketFiles } from '../tickets/deletionFiles'
import { eventually } from '../testWait'
import { TicketRunner } from './ticketRunner'
import { exists, git, installRunnerHooks, keepAlive, makeRunner, pausedRun, paths, repos, repoPath, runners, ticket, worktrees } from './ticketRunnerHarness'

installRunnerHooks()

const handoff = () =>
  new FakeRuntime([
    { callTool: 'handoff', args: { summary: 'Done', notesForNext: '' } },
    { emit: { kind: 'turn_end', ok: true } }
  ])

const NO_DEPENDENTS = { typedNumber: undefined as number | undefined, releaseDependents: [] as string[] }
const confirm = () => ({ ...NO_DEPENDENTS, typedNumber: ticket.number })

/** A runner like the engine's, that also knows where a ticket's files outside its folder are. */
function filesRunner(wt: WorktreeManager = worktrees): TicketRunner {
  const runner = new TicketRunner({
    repos,
    worktrees: wt,
    runtime: handoff(),
    now: () => FIXED_NOW,
    emit: () => {},
    ticketFiles: { locate: (ws, t) => locateTicketFiles(paths, async () => paths, ws, t) }
  })
  runners.push(runner)
  return runner
}

/** A ticket in Review with its folder, and a scratch folder and an attachments folder of its own. */
async function reviewed(runner: TicketRunner) {
  await runner.start(ticket.id)
  await eventually(async () => expect(await runner.stateOf(ticket.id)).toMatchObject({ column: 'review' }))
  const t = await repos.tickets.get(ticket.id)
  const ws = (await repos.workspaces.get(t.workspaceId))!
  const attachments = path.join(paths.attachments, ws.slug, String(t.number))
  await fs.mkdir(attachments, { recursive: true })
  await fs.writeFile(path.join(attachments, 'x.png'), 'x')
  return { t, ws, attachments, wt: t.worktreePath as string, branch: t.branch as string }
}

const branchExists = async (branch: string): Promise<boolean> => {
  try {
    await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
    return true
  } catch {
    return false
  }
}

describe('deleting a ticket: crashes and failures at each step', () => {
  it('the row batch failing removes nothing from the database: the ticket stays, without its folder, its branch intact, and can be deleted again and started', async () => {
    const runner = filesRunner()
    const { wt, branch } = await reviewed(runner)
    vi.spyOn(repos.ticketDeletions, 'deleteRows').mockRejectedValueOnce(new Error('disk full'))
    await expect(runner.deleteTicket(ticket.id, confirm())).rejects.toThrow('disk full')
    // The folder went first; everything else is as it was.
    expect(await exists(wt)).toBe(false)
    expect(await repos.tickets.get(ticket.id)).toMatchObject({ id: ticket.id, branch, worktreePath: null })
    expect(await branchExists(branch)).toBe(true)
    expect(await repos.ticketDeletions.deletedOne(ticket.id)).toBeNull()
    expect(await repos.runs.latest(ticket.id)).not.toBeNull()
    // It can still be started again (a new folder on the same branch)...
    await runner.start(ticket.id).catch(() => {})
    // ...and deleted for good once the failure is gone.
    await eventually(async () => expect((await runner.stateOf(ticket.id)).agentStatus).not.toBe('working'))
    await expect(runner.deleteTicket(ticket.id, confirm())).resolves.toMatchObject({ outcome: 'deleted' })
    expect(await repos.tickets.byNumber(ticket.workspaceId, ticket.number)).toBeNull()
    expect(await branchExists(branch)).toBe(true)
  })

  it('a folder removal that fails with the folder still there keeps the ticket, leaves no pending removal, and a relaunch does not remove the folder', async () => {
    const failing = new WorktreeManager(async (args, cwd) => (args.includes('worktree') && args.includes('remove') ? { code: 1, stdout: '', stderr: 'boom' } : runGit(args, cwd)), paths, repos.cleanups, () => {})
    const runner = filesRunner(failing)
    const { wt } = await reviewed(runner)
    await expect(runner.deleteTicket(ticket.id, { ...confirm(), discardUncommitted: true })).rejects.toThrow(/git worktree remove failed/)
    expect(await exists(wt)).toBe(true)
    expect(await repos.cleanups.list()).toEqual([])
    expect(await repos.tickets.get(ticket.id)).toMatchObject({ worktreePath: wt })
    // The next launch finishes pending removals only: this folder is intact.
    expect(await new WorktreeManager(runGit, paths, repos.cleanups).recoverPendingCleanups()).toEqual([])
    expect(await exists(wt)).toBe(true)
  })

  it('an interrupted folder removal leaves the ticket present, and the next launch finishes the folder', async () => {
    const runner = filesRunner()
    const { wt } = await reviewed(runner)
    // The removal was decided and recorded, then Mainbus quit before it finished.
    await repos.cleanups.add(ticket.id, repoPath, wt, 'b')
    expect(await repos.tickets.get(ticket.id)).toMatchObject({ id: ticket.id })
    expect(await new WorktreeManager(runGit, paths, repos.cleanups).recoverPendingCleanups()).toEqual([ticket.id])
    expect(await exists(wt)).toBe(false)
    expect(await repos.tickets.get(ticket.id)).toMatchObject({ id: ticket.id })
  })

  it('scratch removal failing leaves the ticket gone and its scratch recorded; the next launch removes it, and only it', async () => {
    const scratchBusy = async (dir: string): Promise<void> => {
      if (dir.startsWith(paths.scratch)) throw new Error('EBUSY: held open')
      await fs.rm(dir, { recursive: true, force: true })
    }
    const wt = new WorktreeManager(runGit, paths, repos.cleanups, () => {}, scratchBusy)
    const runner = filesRunner(wt)
    const { t, ws } = await reviewed(runner)
    const mine = path.join(paths.scratch, ws.slug, path.basename(t.worktreePath!))
    const lookalike = path.join(paths.scratch, ws.slug, `${t.number}0-other`)
    await fs.mkdir(lookalike, { recursive: true })
    expect(await exists(mine)).toBe(true)

    await runner.deleteTicket(ticket.id, confirm())
    expect(await exists(mine)).toBe(true)
    expect(await repos.ticketDeletions.withFilesLeft()).toEqual([expect.objectContaining({ ticketId: ticket.id, scratchPaths: [mine] })])
    expect(await finishDeletions(repos.ticketDeletions, scratchBusy)).toBe(1)

    // A relaunch with a working remover finishes it.
    expect(await finishDeletions(repos.ticketDeletions, (d) => fs.rm(d, { recursive: true, force: true }))).toBe(0)
    expect(await exists(mine)).toBe(false)
    expect(await exists(lookalike)).toBe(true)
    expect(await repos.ticketDeletions.withFilesLeft()).toEqual([])
  })

  it("attachments added after the folder step are still found: the files are looked up just before the rows", async () => {
    const runner = filesRunner()
    const { ws } = await reviewed(runner)
    const dir = path.join(paths.attachments, ws.slug, String(ticket.number))
    await fs.rm(dir, { recursive: true, force: true })
    const real = repos.ticketDeletions.deleteRows.bind(repos.ticketDeletions)
    vi.spyOn(repos.ticketDeletions, 'deleteRows').mockImplementationOnce(real)
    // The folder appears while the folder step runs.
    const realRemove = worktrees.remove.bind(worktrees)
    vi.spyOn(worktrees, 'remove').mockImplementationOnce(async (...args) => {
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(path.join(dir, 'late.png'), 'x')
      return realRemove(...args)
    })
    await runner.deleteTicket(ticket.id, confirm())
    const [left] = await repos.ticketDeletions.withFilesLeft()
    expect(left?.attachmentsPath).toBe(dir)
  })
})

describe('deleting a ticket: only folders made for it', () => {
  async function foreign(target: string, linkTo?: string): Promise<{ branch: string }> {
    const t = await repos.tickets.get(ticket.id)
    if (linkTo) {
      await fs.mkdir(linkTo, { recursive: true })
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.symlink(linkTo, target, 'junction')
    } else {
      await fs.mkdir(target, { recursive: true })
      await fs.writeFile(path.join(target, 'precious.txt'), 'keep')
    }
    await repos.tickets.setWorktree(ticket.id, 'mainbus/x', target)
    return { branch: t.branch ?? 'mainbus/x' }
  }

  it.each([
    ['a folder elsewhere', (tmp: string) => path.join(tmp, 'elsewhere', '1-rate-limit')],
    ["another ticket's folder", (_: string, ws: string) => path.join(paths.worktrees, ws, '2-other-ticket')],
    ['a folder whose name is only a prefix of the number', (_: string, ws: string) => path.join(paths.worktrees, ws, '11-rate-limit')]
  ])('refuses %s and keeps the ticket and the files', async (_name, where) => {
    const runner = filesRunner()
    const ws = (await repos.workspaces.get(ticket.workspaceId))!
    const target = where(path.dirname(repoPath), ws.slug)
    await foreign(target)
    await expect(runner.deleteTicket(ticket.id, confirm())).rejects.toThrow(/not a folder Mainbus made for #/)
    expect(await exists(path.join(target, 'precious.txt'))).toBe(true)
    expect(await repos.tickets.get(ticket.id)).toMatchObject({ id: ticket.id })
  })

  it('refuses a link, and does not follow it', async () => {
    const runner = filesRunner()
    const ws = (await repos.workspaces.get(ticket.workspaceId))!
    const outside = path.join(path.dirname(repoPath), 'outside')
    await fs.mkdir(outside, { recursive: true })
    await fs.writeFile(path.join(outside, 'precious.txt'), 'keep')
    await foreign(path.join(paths.worktrees, ws.slug, `${ticket.number}-link`), outside)
    await expect(runner.deleteTicket(ticket.id, confirm())).rejects.toThrow(/not a folder Mainbus made for #/)
    expect(await exists(path.join(outside, 'precious.txt'))).toBe(true)
    expect(await repos.tickets.get(ticket.id)).toMatchObject({ id: ticket.id })
  })

  it('refuses a folder with no branch on record', async () => {
    const runner = filesRunner()
    const t = await repos.tickets.get(ticket.id)
    await repos.tickets.setWorktree(ticket.id, null as never, path.join(paths.worktrees, 'x', `${t.number}-a`))
    await expect(runner.deleteTicket(ticket.id, confirm())).rejects.toThrow(/no branch on record/)
    expect(await repos.tickets.get(ticket.id)).toMatchObject({ id: ticket.id })
  })
})

describe('deleting a ticket: a run open, however it is open', () => {
  const refused = (runner: TicketRunner) => expect(runner.deleteTicket(ticket.id, confirm())).rejects.toThrow(/has a run open/)

  it('running', async () => {
    const runner = makeRunner(new FakeRuntime(keepAlive))
    await runner.start(ticket.id)
    await eventually(async () => expect((await runner.stateOf(ticket.id)).agentStatus).toBe('working'))
    await refused(runner)
  })

  it('paused', async () => {
    await pausedRun()
    await refused(makeRunner(new FakeRuntime(keepAlive)))
  })

  it('queued: a run that is open with no process yet', async () => {
    await repos.runs.create(ticket.id, [testRole()])
    await refused(makeRunner(new FakeRuntime(keepAlive)))
  })

  it('setting up', async () => {
    const runner = makeRunner(new FakeRuntime(keepAlive))
    ;(runner as unknown as { setups: Map<string, unknown> }).setups.set(ticket.id, { controller: new AbortController(), done: Promise.resolve() })
    await refused(runner)
  })

  it('during restart recovery', async () => {
    const runner = makeRunner(new FakeRuntime(keepAlive))
    ;(runner as unknown as { recovering: boolean }).recovering = true
    await refused(runner)
  })

  it('and nothing is removed by the refusal', async () => {
    await repos.runs.create(ticket.id, [testRole()])
    await refused(makeRunner(new FakeRuntime(keepAlive)))
    expect(await repos.tickets.get(ticket.id)).toMatchObject({ id: ticket.id })
    expect(await repos.ticketDeletions.deletedOne(ticket.id)).toBeNull()
  })
})

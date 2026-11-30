import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FakeRuntime } from '../runtime/fakeRuntime'
import { replaceDependencyStatements } from '../store/dependencies'
import { FIXED_NOW } from '../store/testDb'
import { eventually } from '../testWait'
import { db, exists, git, installRunnerHooks, keepAlive, makeRunner, pausedRun, repos, ticket } from './ticketRunnerHarness'

installRunnerHooks()

const handoff = () =>
  new FakeRuntime([
    { callTool: 'handoff', args: { summary: 'Added the limiter', notesForNext: '' } },
    { emit: { kind: 'turn_end', ok: true } }
  ])

/** A ticket in Review whose folder git no longer lists but which holds files, and a ticket blocked by it. */
async function leftover() {
  const runner = makeRunner(handoff())
  await runner.start(ticket.id)
  await eventually(async () => expect(await runner.stateOf(ticket.id)).toMatchObject({ column: 'review' }))
  const { worktreePath, branch } = await repos.tickets.get(ticket.id)
  const wt = worktreePath as string
  await git(['worktree', 'remove', '--force', wt])
  await fs.mkdir(wt, { recursive: true })
  await fs.writeFile(path.join(wt, 'package.json'), '{}')
  const dependent = await repos.tickets.create({ workspaceId: ticket.workspaceId, title: 'Next', intent: 'x', spec: '', criteria: [], labels: [], column: 'ready' })
  const [first, ...rest] = replaceDependencyStatements(db, dependent.id, [ticket.id], FIXED_NOW.toISOString())
  await db.batch([first!, ...rest])
  return { runner, wt, branch: branch as string, dependent }
}

describe("closing a ticket as Won't do", () => {
  describe("when its folder is no longer a git worktree", () => {
    it('asks first and closes nothing; answering Delete closes it as Won\'t do with the reason, and the dependent stays blocked', async () => {
      const { runner, wt, branch, dependent } = await leftover()
      expect(await runner.wontDo(ticket.id, { reason: 'dropped', release: false, stopRun: false })).toEqual({ outcome: 'asked', stopped: false })
      expect(await repos.tickets.get(ticket.id)).toMatchObject({ manualColumn: 'ready', outcome: null })
      const [decision] = await repos.decisions.pending(ticket.id)
      expect(await repos.decisions.actionOf(decision!.id)).toMatchObject({ kind: 'leftover_folder', wontDo: { reason: 'dropped', release: false } })

      await runner.answer(decision!.id, { kind: 'option', index: 0 }, 'thread')
      expect(await exists(wt)).toBe(false)
      expect(await repos.tickets.get(ticket.id)).toMatchObject({ manualColumn: 'done', branch, outcome: { kind: 'wont_do', reason: 'dropped' } })
      expect(await repos.dependencies.blockersOf(dependent.id)).toEqual([expect.objectContaining({ done: false, wontDo: true })])
    })

    it('with the release box set, the answer releases the open dependents', async () => {
      const { runner, dependent } = await leftover()
      await runner.wontDo(ticket.id, { reason: null, release: true, stopRun: false })
      const [decision] = await repos.decisions.pending(ticket.id)
      await runner.answer(decision!.id, { kind: 'option', index: 0 }, 'thread')
      expect(await repos.tickets.get(ticket.id)).toMatchObject({ outcome: { kind: 'wont_do', reason: null } })
      expect(await repos.dependencies.blockersOf(dependent.id)).toEqual([])
    })

    it("a question already open from a plain move to Done is taken over by Won't do, and the reverse", async () => {
      const { runner } = await leftover()
      expect(await runner.moveToDone(ticket.id)).toBe('asked')
      const [plain] = await repos.decisions.pending(ticket.id)
      expect(await repos.decisions.actionOf(plain!.id)).toEqual({ kind: 'leftover_folder', path: expect.any(String) })

      await runner.wontDo(ticket.id, { reason: 'later', release: false, stopRun: false })
      expect(await repos.decisions.pending(ticket.id)).toHaveLength(1)
      expect(await repos.decisions.actionOf(plain!.id)).toMatchObject({ wontDo: { reason: 'later', release: false } })

      expect(await runner.moveToDone(ticket.id)).toBe('asked')
      expect((await repos.decisions.actionOf(plain!.id)) as object).not.toHaveProperty('wontDo')
      await runner.answer(plain!.id, { kind: 'option', index: 0 }, 'thread')
      expect(await repos.tickets.get(ticket.id)).toMatchObject({ manualColumn: 'done', outcome: null })
    })
  })

  describe('with a run open', () => {
    it('a paused run with uncommitted work answers dirty, and the run stays paused', async () => {
      await pausedRun()
      const { worktreePath } = await repos.tickets.get(ticket.id)
      await fs.writeFile(path.join(worktreePath as string, 'wip.txt'), 'unsaved\n')
      const runner = makeRunner(keepAliveRuntime())
      let stops = 0
      expect(await runner.wontDo(ticket.id, { reason: null, release: false, stopRun: true }, () => void stops++)).toEqual({ outcome: 'dirty', stopped: false })
      expect(stops).toBe(0)
      expect(await repos.runs.latest(ticket.id)).toMatchObject({ endReason: null })
      expect(await repos.tickets.get(ticket.id)).toMatchObject({ outcome: null })
    })

    it('without stopRun it throws and the mode is not told; with it the mode is told before the run ends', async () => {
      const runner = makeRunner(keepAliveRuntime())
      await runner.start(ticket.id)
      await eventually(async () => expect(await repos.runs.latest(ticket.id)).not.toBeNull())
      let told = 0
      await expect(runner.wontDo(ticket.id, { reason: null, release: false, stopRun: false }, () => void told++)).rejects.toThrow(/run open/)
      expect(told).toBe(0)

      let endReasonWhenTold: string | null | undefined
      const result = await runner.wontDo(ticket.id, { reason: null, release: false, stopRun: true }, async () => {
        endReasonWhenTold = (await repos.runs.latest(ticket.id))?.endReason
      })
      expect(result).toEqual({ outcome: 'moved', stopped: true })
      expect(endReasonWhenTold).toBeNull()
      expect(await repos.runs.latest(ticket.id)).toMatchObject({ endReason: 'stopped' })
    })
  })
})

function keepAliveRuntime(): FakeRuntime {
  return new FakeRuntime(keepAlive)
}

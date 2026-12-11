import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoardTicket } from '../shared/api'
import { FakeClock } from './holds/clock'
import { runCommand, type CommandRunner } from './git/command'
import { FakeGh } from './git/fakeGh'
import { runGit, type GitRunner } from './git/git'
import { createEngine, type Engine } from './index'
import { FakeRuntime, scriptFromFile } from './runtime/fakeRuntime'
import { testHome } from './testFixtures'
import { eventually } from './testWait'

vi.setConfig({ testTimeout: 60_000 })
const WAIT = { timeout: 30_000, interval: 50 }
const migrationsDir = path.join(process.cwd(), 'src', 'engine', 'db', 'migrations')

let tmp: string
let repo: string
let engine: Engine | undefined

async function git(args: string[], cwd = repo): Promise<string> {
  const r = await runGit(['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], cwd)
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`)
  return r.stdout.trim()
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-gitcalls-'))
  repo = path.join(tmp, 'repo')
  await fs.mkdir(repo)
  await git(['init', '-b', 'main'])
  await fs.writeFile(path.join(repo, 'readme.txt'), 'hi\n')
  await git(['add', '.'])
  await git(['commit', '-m', 'initial'])
  await git(['init', '--bare', '-b', 'main', path.join(tmp, 'origin.git')], tmp)
  await git(['remote', 'add', 'origin', path.join(tmp, 'origin.git')])
  await git(['push', '-u', 'origin', 'main'])
})

afterEach(async () => {
  await engine?.dispose().catch(() => {})
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** The git subcommand of a call, past `-c key=value` options: `worktree add`, `rev-parse`, `for-each-ref`... */
function subcommand(args: string[]): string {
  let i = 0
  while (args[i] === '-c') i += 2
  const verb = args[i] ?? ''
  return verb === 'worktree' || verb === 'remote' ? `${verb} ${args[i + 1]}` : verb
}

describe('the git processes of a Planner, Implementer, Reviewer lineup', () => {
  it('stay within a budget, and a role hop does not ask git which worktrees exist', async () => {
    const calls: string[] = []
    const countingGit: GitRunner = (args, cwd) => {
      calls.push(subcommand(args))
      return runGit(args, cwd)
    }
    const gh = new FakeGh()
    const commands: CommandRunner = gh.runner((file, args, opts) => {
      if (file === 'git') calls.push(subcommand(args))
      return runCommand(file, args, opts)
    })
    const handoff = { callTool: 'handoff' as const, args: { summary: 'Done', notesForNext: '' } }
    const runtime = new FakeRuntime(
      scriptFromFile({
        Planner: [handoff],
        Implementer: [{ writeFile: { path: 'hello.txt', content: 'hello\n' } }, { git: ['add', '.'] }, { git: ['commit', '-m', 'hello'] }, handoff],
        Reviewer: [handoff]
      })
    )
    // Fake timers: the stuck, freshness and base-test checks add no calls of their own.
    const clock = new FakeClock(new Date('2026-01-01T00:00:00Z'))
    const idle = { timer: clock, intervalMs: 60_000 }
    engine = await createEngine({
      paths: await testHome(path.join(tmp, 'home')),
      migrationsDir,
      runtime,
      git: countingGit,
      exec: async () => ({ code: 1, stdout: '', stderr: 'no claude here' }),
      commands,
      clock,
      stuck: idle,
      freshness: idle,
      baseTests: idle
    })
    const ws = await engine.invoke('workspace.open', repo)
    await engine.invoke('workspace.setOpenPrOnReview', true, ws.id)
    const lineup = await engine.invoke('lineup.get')
    const created = await engine.invoke('ticket.create', { title: 'Add hello', intent: 'Add hello.txt', spec: '', criteria: [], labels: [], column: 'ready' } as never)
    calls.length = 0
    const startedAt = performance.now()

    await engine.invoke('agent.start', created.id, { roleIds: lineup.map((r) => r.id) })
    const inReview = async (): Promise<BoardTicket> => (await engine!.invoke('board.get')).tickets.find((t) => t.id === created.id)!
    await eventually(async () => expect((await inReview()).state.column).toBe('review'), WAIT)
    const toReview = Math.round(performance.now() - startedAt)
    await eventually(() => expect(gh.prs.length).toBe(1), WAIT)
    await engine.settled()

    const byCommand = new Map<string, number>()
    for (const c of calls) byCommand.set(c, (byCommand.get(c) ?? 0) + 1)
    const table = [...byCommand].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${String(n).padStart(3)}  git ${c}`)
    process.stderr.write(`git processes for one lineup: ${calls.length}; Start to Review ${toReview} ms\n${table.join('\n')}\n`)

    // Worktree registrations are read for a removal, never to start a role in a folder Mainbus just made.
    expect(byCommand.get('worktree list') ?? 0).toBe(0)
    // One ref lookup per step that needs the base, not one per ref.
    expect(byCommand.get('rev-parse') ?? 0).toBeLessThanOrEqual(2)
    expect(calls.length).toBeLessThanOrEqual(Number(process.env.MAINBUS_GIT_BUDGET ?? 22))
  })
})

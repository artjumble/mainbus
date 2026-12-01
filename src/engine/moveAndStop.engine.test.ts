import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { BoardTicket } from '../shared/api'
import type { Column, Ticket } from '../shared/domain'
import { type HomePaths } from './home'
import { createEngine, type Engine } from './index'
import { runGit } from './git/git'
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
let runtime: FakeRuntime

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-move-stop-'))
  repoPath = await makeRepo(path.join(tmp, 'repo'))
  paths = await testHome(path.join(tmp, 'home'))
  engines = []
})

afterEach(async () => {
  for (const e of engines) await e.dispose()
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const WORKING: FakeStep[] = [{ emit: { kind: 'session', sessionId: 'role-sess' } }, { waitForSend: true }]
const ASKING: FakeStep[] = [
  { emit: { kind: 'session', sessionId: 'role-sess' } },
  { callTool: 'askUser', args: { question: 'Which API?', options: ['Old API', 'New API'] } },
  { waitForSend: true }
]

async function makeEngine(script: FakeStep[] = WORKING): Promise<Engine> {
  runtime = new FakeRuntime(script, { orchestrator: [{ emit: { kind: 'session', sessionId: 'orch' } }, { waitForSend: true }] })
  const engine = await createEngine({ paths, migrationsDir, runtime, git: runGit, exec })
  engines.push(engine)
  await engine.invoke('workspace.open', repoPath)
  return engine
}

const newTicket = (engine: Engine, title: string, column: 'backlog' | 'ready' = 'ready'): Promise<Ticket> =>
  engine.invoke('ticket.create', { title, intent: `Do ${title}`, spec: '', criteria: [], labels: [], column })
const ticketOf = async (engine: Engine, id: string): Promise<BoardTicket> => (await engine.invoke('board.get')).tickets.find((t) => t.id === id)!

async function started(engine: Engine, title = 'First'): Promise<Ticket> {
  const a = await newTicket(engine, title)
  await engine.invoke('agent.start', a.id)
  await eventually(async () => expect((await ticketOf(engine, a.id)).state.column).not.toBe('ready'))
  return a
}

type Setup = (engine: Engine) => Promise<Ticket>
const STATES: Array<[string, Setup, FakeStep[]?]> = [
  ['working', (e) => started(e)],
  [
    'paused',
    async (e) => {
      const a = await started(e)
      await e.invoke('agent.pause', a.id)
      await eventually(async () => expect((await ticketOf(e, a.id)).state.agentStatus).toBe('paused'))
      return a
    }
  ],
  [
    'queued',
    async (e) => {
      await e.invoke('settings.setMaxAgents', 1)
      await started(e, 'Holder')
      const b = await newTicket(e, 'Waiting')
      await e.invoke('agent.start', b.id)
      await eventually(async () => expect((await ticketOf(e, b.id)).state.agentStatus).toBe('queued'))
      return b
    }
  ],
  [
    'waiting',
    async (e) => {
      const a = await started(e)
      await eventually(async () => expect((await ticketOf(e, a.id)).state.agentStatus).toBe('waiting_on_you'))
      return a
    },
    ASKING
  ]
]
const TARGETS: Column[] = ['ready', 'backlog', 'done']

describe('Move and stop', () => {
  for (const [name, setup, script] of STATES) {
    for (const target of TARGETS) {
      test(`${name} agent, to ${target}: the run ends and the ticket moves`, async () => {
        const engine = await makeEngine(script)
        const a = await setup(engine)
        const before = (await ticketOf(engine, a.id)).state.column
        // A plain move is refused and changes nothing.
        if (target !== 'done') {
          await expect(engine.invoke('ticket.move', a.id, target)).rejects.toThrow()
          expect((await ticketOf(engine, a.id)).state.column).toBe(before)
        }
        expect(await engine.invoke('ticket.moveAndStop', a.id, target)).toEqual({ outcome: 'moved', stopped: true })
        const t = await ticketOf(engine, a.id)
        expect(t.state.column).toBe(target)
        expect(t.state.agentStatus ?? 'none').not.toMatch(/working|queued|paused|waiting_on_you/)
      })
    }
  }

  test('with no run open it is just a move', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'Idle', 'backlog')
    expect(await engine.invoke('ticket.moveAndStop', a.id, 'ready')).toEqual({ outcome: 'moved', stopped: false })
    expect((await ticketOf(engine, a.id)).state.column).toBe('ready')
  })

  test('uncommitted work: nothing is stopped', async () => {
    const engine = await makeEngine()
    const a = await started(engine)
    const { worktreePath } = await ticketOf(engine, a.id)
    await fs.writeFile(path.join(worktreePath!, 'wip.txt'), 'unsaved\n')
    expect(await engine.invoke('ticket.moveAndStop', a.id, 'ready')).toEqual({ outcome: 'dirty', stopped: false })
    const t = await ticketOf(engine, a.id)
    expect(t.state.column).toBe('in_progress')
    expect(t.state.agentStatus).toBe('working')
  })

  test('a refused move leaves unattended mode on; Move and stop of its own ticket does not start it again', async () => {
    const engine = await makeEngine()
    const a = await newTicket(engine, 'First')
    await engine.invoke('unattended.set', true)
    await eventually(async () => expect((await ticketOf(engine, a.id)).state.column).toBe('in_progress'))
    await expect(engine.invoke('ticket.move', a.id, 'ready')).rejects.toThrow()
    expect((await engine.invoke('unattended.get')).status.kind).not.toBe('off')
    expect(runtime.specs).toHaveLength(1)
    await engine.invoke('ticket.moveAndStop', a.id, 'backlog')
    await new Promise((r) => setTimeout(r, 500))
    expect((await ticketOf(engine, a.id)).state.column).toBe('backlog')
    expect(runtime.specs).toHaveLength(1)
  })

  test("a lane the ticket can't take is refused before anything is stopped", async () => {
    const engine = await makeEngine()
    const a = await started(engine)
    await expect(engine.invoke('ticket.moveAndStop', a.id, 'review')).rejects.toThrow(/lane comes from its runs/)
    expect((await ticketOf(engine, a.id)).state.agentStatus).toBe('working')
  })
})

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { runGit } from '../../engine/git/git'
import { createEngine, type Engine } from '../../engine/index'
import { makeRepo } from '../../engine/intake/testBoard'
import { FakeRuntime, type FakeStep } from '../../engine/runtime/fakeRuntime'
import type { ExecFn } from '../../engine/runtime/resolveClaude'
import { testHome } from '../../engine/testFixtures'
import { eventually } from '../../engine/testWait'
import { TrayController } from './controller'
import { recordingNotifier, recordTrayView } from './recording'

vi.setConfig({ testTimeout: 60_000 })

const migrationsDir = path.join(import.meta.dirname, '..', '..', 'engine', 'db', 'migrations')
const exec: ExecFn = async () => ({ code: 1, stdout: '', stderr: 'no claude here' })
const ASKING: FakeStep[] = [
  { emit: { kind: 'session', sessionId: 'role-sess' } },
  { callTool: 'askUser', args: { question: 'Which API?', options: ['Old API', 'New API'] } },
  { emit: { kind: 'turn_end', ok: true } },
  { waitForSend: true }
]

let tmp: string
let engine: Engine | null = null
let tray: TrayController | null = null

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-counts-'))
})
afterEach(async () => {
  tray?.dispose()
  await engine?.dispose()
  engine = null
  tray = null
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

test('the rail, the board, the tray and the orchestrator all count the same items', async () => {
  const paths = await testHome(path.join(tmp, 'home'))
  const repos = [await makeRepo(path.join(tmp, 'a')), await makeRepo(path.join(tmp, 'b'))]
  const runtimeOf = new FakeRuntime(ASKING, { orchestrator: [{ emit: { kind: 'session', sessionId: 's' } }, { waitForSend: true }] })
  engine = await createEngine({ paths, migrationsDir, runtime: runtimeOf, git: runGit, exec })
  const e = engine
  const workspaces = [await e.invoke('workspace.open', repos[0]!), await e.invoke('workspace.open', repos[1]!)]
  // Two questions in the first workspace, one in the second.
  for (const [ws, titles] of [[workspaces[0]!, ['One', 'Two']], [workspaces[1]!, ['Three']]] as const) {
    for (const title of titles) {
      const t = await e.invoke('ticket.create', { title, intent: 'x', spec: '', criteria: [], labels: [], column: 'ready' }, ws.id)
      await e.invoke('agent.start', t.id)
    }
  }
  const sizes = async () => Promise.all(workspaces.map(async (ws) => (await e.invoke('board.get', ws.id)).needsYou.length))
  await eventually(async () => expect(await sizes()).toEqual([2, 1]))

  const badges: { count: number; description: string }[] = []
  let tooltip = ''
  const view = recordTrayView({ setDot() {}, setToolTip: (t) => (tooltip = t), setMenu() {}, onClick() {}, destroy() {} })
  tray = new TrayController({
    source: e,
    view: view.view,
    window: { isVisible: () => true, isFocused: () => true, show() {}, hide() {}, minimize() {}, isMinimized: () => false, setBadge: (b) => badges.push(b), requestAttention() {}, navigate() {} },
    notifier: recordingNotifier().notifier,
    prefs: { noticeShown: () => true, markNoticeShown() {} },
    quit() {},
    platform: 'win32',
    timer: () => () => {}
  })
  await tray.start()

  const summaries = await e.invoke('workspace.summaries')
  expect(summaries.map((w) => w.needsYou)).toEqual([2, 1])
  expect(summaries.reduce((n, w) => n + w.needsYou, 0)).toBe(3)
  expect(badges.at(-1)).toMatchObject({ count: 3, description: '3 waiting in Needs you' })
  expect(tooltip).toContain('3 needs you')
  const runtime = runtimeOf
  await e.invoke('orchestrator.send', 'status?')
  await eventually(() => expect(runtime.orchestratorSpecs).toHaveLength(1))
  const listing = await runtime.orchestratorSpecs[0]!.tools.listWorkspaces()
  expect(listing).toContain(`(id ${workspaces[0]!.id})`)
  expect(listing.match(/Needs you: (\d+)/g)).toEqual(['Needs you: 2', 'Needs you: 1'])
})

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { TICKET_LOOKUP_MAX } from '../shared/api'
import { runGit } from './git/git'
import { createEngine, type Engine } from './index'
import { makeRepo } from './intake/testBoard'
import { FakeRuntime } from './runtime/fakeRuntime'
import type { ExecFn } from './runtime/resolveClaude'
import { testHome } from './testFixtures'

// The test starts an engine over a real repository: allow for a loaded machine.
vi.setConfig({ testTimeout: 30_000 })

const migrationsDir = path.join(import.meta.dirname, 'db', 'migrations')
const exec: ExecFn = async () => ({ code: 1, stdout: '', stderr: 'no claude here' })

let tmp: string
let engine: Engine

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-lookup-'))
  const paths = await testHome(path.join(tmp, 'home'))
  engine = await createEngine({ paths, migrationsDir, runtime: new FakeRuntime([]), git: runGit, exec })
})

afterEach(async () => {
  await engine.dispose()
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

test('ticket.lookup takes up to its cap of refs and rejects one more', async () => {
  const ws = await engine.invoke('workspace.open', await makeRepo(path.join(tmp, 'repo')))
  const ticket = await engine.invoke('ticket.create', { title: 'One', intent: 'one', spec: '', criteria: [], labels: [], column: 'backlog' })
  const refs = Array.from({ length: TICKET_LOOKUP_MAX }, (_, i) => ({ workspaceId: ws.id, number: ticket.number + i }))

  expect(await engine.invoke('ticket.lookup', refs)).toEqual([{ workspaceId: ws.id, number: ticket.number, id: ticket.id, title: 'One' }])
  await expect(engine.invoke('ticket.lookup', [...refs, { workspaceId: ws.id, number: 999 }])).rejects.toThrow('too_big')
})

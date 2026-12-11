import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runGit } from './git'
import { resolveRefs } from './refs'

let tmp: string
let repo: string

async function git(...args: string[]): Promise<string> {
  const r = await runGit(['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], repo)
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`)
  return r.stdout.trim()
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-refs-'))
  repo = path.join(tmp, 'repo')
  await fs.mkdir(repo)
  await git('init', '-b', 'main')
  await git('commit', '--allow-empty', '-m', 'initial')
})

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('resolveRefs', () => {
  it('finds each existing ref in one git call and gives null for a missing one', async () => {
    const head = await git('rev-parse', 'HEAD')
    await git('update-ref', 'refs/remotes/origin/main', head)
    const calls: string[][] = []
    const spy: typeof runGit = (args, cwd) => (calls.push(args), runGit(args, cwd))
    const got = await resolveRefs(spy, repo, ['refs/heads/main', 'refs/remotes/origin/main', 'refs/heads/nope'])
    expect([...got]).toEqual([
      ['refs/heads/main', head],
      ['refs/remotes/origin/main', head],
      ['refs/heads/nope', null]
    ])
    expect(calls).toHaveLength(1)
  })

  it('matches whole ref names, not prefixes', async () => {
    await git('branch', 'main/sub')
      .then(() => 'unexpected')
      .catch(() => 'conflict')
    await git('branch', 'feature/x')
    expect((await resolveRefs(runGit, repo, ['refs/heads/feature'])).get('refs/heads/feature')).toBeNull()
  })

  it('peels a branch that points at a tag to its commit, as rev-parse ^{commit} does', async () => {
    const head = await git('rev-parse', 'HEAD')
    await git('tag', '-a', 'v1', '-m', 'v1')
    const tag = await git('rev-parse', 'v1')
    await git('update-ref', 'refs/remotes/origin/tagged', tag)
    expect((await resolveRefs(runGit, repo, ['refs/remotes/origin/tagged'])).get('refs/remotes/origin/tagged')).toBe(head)
  })
})

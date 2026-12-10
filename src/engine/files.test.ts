import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Files } from './files'

let dir: string
let repo: string
let outside: string
const openPath = vi.fn(async () => {})
const showItem = vi.fn()
let files: Files

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mainbus-files-'))
  repo = path.join(dir, 'repo')
  outside = path.join(dir, 'outside')
  await fs.mkdir(path.join(repo, 'src'), { recursive: true })
  await fs.mkdir(outside)
  await fs.writeFile(path.join(repo, 'src', 'a.ts'), 'x')
  await fs.writeFile(path.join(repo, 'notes.md'), '# hi')
  await fs.writeFile(path.join(repo, 'run.bat'), 'echo hi')
  await fs.writeFile(path.join(repo, 'shot.png'), Buffer.from([1, 2, 3]))
  await fs.writeFile(path.join(outside, 'secret.txt'), 'no')
  openPath.mockClear()
  showItem.mockClear()
  files = new Files({ shell: { openPath, showItem }, roots: async () => ({ roots: [repo], repos: [{ id: 'w1', path: repo }] }) })
})
afterEach(() => fs.rm(dir, { recursive: true, force: true }))

describe('Files.resolve', () => {
  test('finds a relative path in the workspace repo and an absolute one inside it', async () => {
    const [rel, abs, md] = await files.resolve(['src/a.ts', path.join(repo, 'notes.md'), 'notes.md'], 'w1')
    expect(rel).toMatchObject({ input: 'src/a.ts', path: await fs.realpath(path.join(repo, 'src', 'a.ts')), canOpen: false, isImage: false })
    expect(abs?.path).not.toBeNull()
    expect(md?.canOpen).toBe(true)
  })
  test('refuses missing files, files outside the roots and .. escapes', async () => {
    const found = await files.resolve(['nope.ts', path.join(outside, 'secret.txt'), '../outside/secret.txt'], 'w1')
    expect(found.map((f) => f.path)).toEqual([null, null, null])
  })
  test('marks images', async () => {
    expect((await files.resolve(['shot.png'], 'w1'))[0]).toMatchObject({ isImage: true, canOpen: true })
  })
})

describe('Files.open, reveal and preview', () => {
  test('opens a safe type, and only reveals a script', async () => {
    await files.open(path.join(repo, 'notes.md'))
    expect(openPath).toHaveBeenCalledTimes(1)
    await files.open(path.join(repo, 'run.bat'))
    expect(openPath).toHaveBeenCalledTimes(1)
    expect(showItem).toHaveBeenCalledTimes(1)
    await files.reveal(path.join(repo, 'src', 'a.ts'))
    expect(showItem).toHaveBeenCalledTimes(2)
  })
  test('refuses a file outside the roots', async () => {
    await expect(files.open(path.join(outside, 'secret.txt'))).rejects.toThrow()
    await expect(files.reveal(path.join(outside, 'secret.txt'))).rejects.toThrow()
    expect(openPath).not.toHaveBeenCalled()
  })
  test('previews an image as a data URL, and nothing else', async () => {
    expect(await files.preview(path.join(repo, 'shot.png'))).toBe('data:image/png;base64,AQID')
    expect(await files.preview(path.join(repo, 'notes.md'))).toBeNull()
  })
})

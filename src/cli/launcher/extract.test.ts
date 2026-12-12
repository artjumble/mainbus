// Hashing, extraction, reuse and recovery, with a small archive and the system's tar.
import { execFile, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { ensureExtracted, sha256File, tarBinary, type ExtractOptions, type RunTar } from './extract'
import { appExecutable } from './platform'
import { fakeVersion, makeArchive, PLATFORM, removeTemp, sha256, tempDir } from './testApp'
import { MARKER } from './versions'

let tmp: string
let appRoot: string
let archive: string
let pin: string
let dir: string
let executable: string
let unpacks: number
const countingTar: RunTar = async (binary, args) => {
  unpacks++
  await promisify(execFile)(binary, args, { windowsHide: true })
}
const extract = (overrides: Partial<ExtractOptions> = {}) =>
  ensureExtracted({
    appRoot,
    version: '1.2.3',
    archive,
    sha256: pin,
    platform: PLATFORM,
    env: process.env,
    runTar: countingTar,
    ...overrides
  })

beforeEach(() => {
  tmp = tempDir()
  appRoot = path.join(tmp, 'home', 'app')
  archive = makeArchive(tmp)
  pin = sha256(archive)
  dir = path.join(appRoot, '1.2.3')
  executable = path.join(dir, appExecutable(PLATFORM))
  unpacks = 0
})
afterEach(() => removeTemp(tmp))

const expectWhole = () => {
  expect(fs.readFileSync(executable, 'utf8')).toBe('the app')
  expect(fs.readFileSync(path.join(dir, 'resources', 'cli', 'mainbus.cjs'), 'utf8')).toBe('the cli')
  expect(fs.readdirSync(appRoot)).toEqual(['1.2.3'])
}

it('hashes a file, and names the system tar', async () => {
  expect(await sha256File(archive)).toBe(pin)
  expect(tarBinary('win32', { SystemRoot: 'C:\\Windows' })).toBe(path.join('C:\\Windows', 'System32', 'tar.exe'))
  expect(tarBinary('darwin', {})).toBe('/usr/bin/tar')
  expect(tarBinary('linux', {})).toBe('tar')
})

it('unpacks into the version folder, and reuses it the next time', async () => {
  const messages: string[] = []
  const options = { sha256: pin.toUpperCase(), onExtract: () => messages.push('unpacking') }
  expect(await extract(options)).toBe(dir)
  expectWhole()
  expect(JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8'))).toMatchObject({ version: '1.2.3', sha256: pin })

  // Reuse doesn't even read the archive.
  fs.rmSync(archive)
  expect(await extract(options)).toBe(dir)
  expect(unpacks).toBe(1)
  expect(messages).toHaveLength(1)
})

it('writes nothing when the archive does not match its pin', async () => {
  await expect(extract({ sha256: '0'.repeat(64) })).rejects.toThrow("doesn't match its pinned SHA-256")
  expect(fs.existsSync(appRoot)).toBe(false)
})

it.each<[string, () => void]>([
  ['a file is gone', () => fs.rmSync(path.join(dir, 'resources', 'cli', 'mainbus.cjs'))],
  ['a file is truncated', () => fs.writeFileSync(executable, 'the')],
  ['the marker is gone', () => fs.rmSync(path.join(dir, MARKER))],
  ['the marker is broken', () => fs.writeFileSync(path.join(dir, MARKER), '{')],
  [
    'the marker is for another archive',
    () => {
      const marker = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8')) as object
      fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ ...marker, sha256: '0'.repeat(64) }))
    }
  ]
])('unpacks again when %s', async (_what, damage) => {
  await extract()
  damage()
  await extract()
  expectWhole()
  expect(unpacks).toBe(2)
})

it('replaces a folder that was never finished, and clears tmp folders of dead processes', async () => {
  fakeVersion(appRoot, '1.2.3', false)
  const dead = spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid
  fs.mkdirSync(path.join(appRoot, `1.2.2.tmp-${dead}`), { recursive: true })
  await extract()
  expectWhole()
})

it('leaves nothing behind when tar fails', async () => {
  fs.writeFileSync(archive, 'not an archive')
  await expect(extract({ sha256: sha256(archive) })).rejects.toThrow(`couldn't unpack ${archive}`)
  expect(fs.readdirSync(appRoot)).toEqual([])
})

it('uses the copy another launch finished first', async () => {
  // The other launch's copy appears while this one is unpacking.
  const overtaken: RunTar = async (binary, args) => {
    await countingTar(binary, args)
    fs.cpSync(args.at(-1)!, dir, { recursive: true })
    const files = [[appExecutable(PLATFORM), 'the app'.length]]
    fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ version: '1.2.3', sha256: pin, files }))
  }
  expect(await extract({ runTar: overtaken })).toBe(dir)
  expectWhole()
})

// Windows has neither; CI's macOS and Linux jobs run this.
it.skipIf(process.platform === 'win32')('keeps symlinks and executable bits', async () => {
  archive = makeArchive(tmp, (source) => fs.symlinkSync('cli/mainbus.cjs', path.join(source, 'resources', 'link')))
  await extract({ sha256: sha256(archive) })
  expect(fs.readlinkSync(path.join(dir, 'resources', 'link'))).toBe('cli/mainbus.cjs')
  expect(fs.statSync(executable).mode & 0o111).not.toBe(0)
})

// Test fixtures for the launcher: a small app archive made with the real system tar, and a temporary home.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { tarBinary } from './extract'
import type { Host } from './host'
import { appExecutable, SUPPORTED_PLATFORMS, type PlatformKey } from './platform'
import { MARKER } from './versions'

/** The supported machine this OS runs the tests as, whatever its own CPU is. */
export const PLATFORM = process.platform as 'win32' | 'darwin' | 'linux'
export const KEY: PlatformKey = SUPPORTED_PLATFORMS.find((key) => key.startsWith(`${PLATFORM}-`))!

export const sha256 = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')

/** Writes app.tar.gz into `dir`, holding the app's executable and a nested file. Returns its path. */
export function makeArchive(dir: string, extra?: (source: string) => void): string {
  const source = path.join(dir, 'unpacked')
  const executable = path.join(source, appExecutable(PLATFORM))
  fs.mkdirSync(path.dirname(executable), { recursive: true })
  fs.writeFileSync(executable, 'the app', { mode: 0o755 })
  fs.mkdirSync(path.join(source, 'resources', 'cli'), { recursive: true })
  fs.writeFileSync(path.join(source, 'resources', 'cli', 'mainbus.cjs'), 'the cli')
  extra?.(source)
  const archive = path.join(dir, 'app.tar.gz')
  execFileSync(tarBinary(PLATFORM, process.env), ['-czf', archive, '-C', source, '.'], { windowsHide: true })
  return archive
}

/** A copy of a version folder that the launcher could have left, without extracting one. */
export function fakeVersion(appRoot: string, name: string, marker = true): string {
  const dir = path.join(appRoot, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'app'), 'the app')
  if (marker) fs.writeFileSync(path.join(dir, MARKER), '{}')
  return dir
}

export function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-launcher-'))
}

export const removeTemp = (dir: string) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })

/** A host whose data home is `<tmp>/home`, with what it prints collected. Nothing comes from the real environment. */
export function testHost(tmp: string, overrides: Partial<Host> = {}): Host & { printed: string[]; errors: string[] } {
  const printed: string[] = []
  const errors: string[] = []
  return {
    platform: PLATFORM,
    arch: KEY.split('-')[1]!,
    libc: 'glibc',
    env: { MAINBUS_HOME: path.join(tmp, 'home'), DISPLAY: ':99', SystemRoot: process.env.SystemRoot },
    homedir: path.join(tmp, 'user'),
    cwd: tmp,
    packageRoot: path.join(tmp, 'package'),
    out: (line) => printed.push(line),
    err: (line) => errors.push(line),
    printed,
    errors,
    ...overrides
  }
}

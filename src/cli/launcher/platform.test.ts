import fs from 'node:fs'
import path from 'node:path'
import { appExecutable, displayProblem, linuxLibc, platformPackage, SUPPORTED_PLATFORMS } from './platform'

it.each([
  [{ platform: 'win32', arch: 'x64' }, '@artjumble/mainbus-win32-x64'],
  [{ platform: 'darwin', arch: 'arm64' }, '@artjumble/mainbus-darwin-arm64'],
  [{ platform: 'linux', arch: 'x64', libc: 'glibc' }, '@artjumble/mainbus-linux-x64']
] as const)('maps %o to %s', (machine, name) => {
  expect(platformPackage(machine).name).toBe(name)
})

it.each([
  [{ platform: 'win32', arch: 'ia32' }, 'win32-ia32'],
  [{ platform: 'win32', arch: 'arm64' }, 'win32-arm64'],
  [{ platform: 'darwin', arch: 'x64' }, 'darwin-x64'],
  [{ platform: 'linux', arch: 'arm64', libc: 'glibc' }, 'linux-arm64'],
  [{ platform: 'linux', arch: 'x64', libc: 'musl' }, 'linux-x64 with musl'],
  [{ platform: 'freebsd', arch: 'x64' }, 'freebsd-x64']
] as const)('names %o as unsupported', (machine, found) => {
  expect(() => platformPackage(machine)).toThrow(`isn't available for ${found}. Supported: win32-x64`)
})

it('supports exactly the packages the npm package depends on', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, '../../../packaging/npm/package.json'), 'utf8')
  ) as { optionalDependencies: Record<string, string> }
  expect(SUPPORTED_PLATFORMS.map((key) => `@artjumble/mainbus-${key}`).sort()).toEqual(Object.keys(manifest.optionalDependencies).sort())
})

it('reads the C library from a Node report', () => {
  expect(linuxLibc({ header: { glibcVersionRuntime: '2.39' } })).toBe('glibc')
  expect(linuxLibc({ header: {} })).toBe('musl')
})

it('needs a display on Linux only', () => {
  expect(displayProblem('linux', {})).toContain('no display')
  expect(displayProblem('linux', { DISPLAY: ':0' })).toBeNull()
  expect(displayProblem('linux', { WAYLAND_DISPLAY: 'wayland-0' })).toBeNull()
  expect(displayProblem('win32', {})).toBeNull()
  expect(displayProblem('darwin', {})).toBeNull()
})

it('knows the app executable of each OS', () => {
  expect(appExecutable('win32')).toBe('Mainbus.exe')
  expect(appExecutable('darwin')).toBe('Mainbus.app/Contents/MacOS/Mainbus')
  expect(appExecutable('linux')).toBe('mainbus-app')
})

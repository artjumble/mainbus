import { describe, expect, it } from 'vitest'
import { isNpmInstall } from './npmInstall'

const only = (marker: string) => (file: string) => file === marker

describe('isNpmInstall', () => {
  it.each([
    ['win32', 'C:\\home\\app\\1.2.3\\Mainbus.exe', 'C:\\home\\app\\1.2.3\\.mainbus-npm.json'],
    ['linux', '/home/u/app/1.2.3/mainbus-app', '/home/u/app/1.2.3/.mainbus-npm.json'],
    ['darwin', '/home/u/app/1.2.3/Mainbus.app/Contents/MacOS/Mainbus', '/home/u/app/1.2.3/.mainbus-npm.json']
  ] as const)('finds the launcher marker in the version folder on %s', (platform, execPath, marker) => {
    expect(isNpmInstall({ packaged: true, platform, execPath, exists: only(marker) })).toBe(true)
  })

  it('is false without the marker, and for an app that is not packaged', () => {
    const app = { platform: 'linux', execPath: '/opt/mainbus/mainbus-app' } as const
    expect(isNpmInstall({ ...app, packaged: true, exists: () => false })).toBe(false)
    expect(isNpmInstall({ ...app, packaged: false, exists: () => true })).toBe(false)
  })
})

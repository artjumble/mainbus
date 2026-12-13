import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentLauncher, type LauncherContext } from './launcher'
import { commandScript } from './macCommand'

const homeDir = '/Users/jo'
const command = '/Users/jo/.local/bin/mainbus'

const dragged = (extra: Partial<LauncherContext> = {}) =>
  agentLauncher({
    platform: 'darwin',
    packaged: true,
    execPath: '/Applications/Mainbus.app/Contents/MacOS/Mainbus',
    appPath: 'unused',
    home: null,
    homeDir,
    readFile: () => null,
    ...extra
  })

describe('agentLauncher for a copy from npm', () => {
  it.each(['win32', 'darwin', 'linux'] as const)('answers with the mainbus command on %s', (platform) => {
    expect(dragged({ platform, npmInstall: true, version: '0.1.0-next.0', home: '/tmp/home' })).toEqual({
      kind: 'npm',
      program: ['mainbus'],
      env: { MAINBUS_HOME: '/tmp/home' },
      exists: true,
      install: 'npm i -g @artjumble/mainbus@0.1.0-next.0'
    })
  })
})

describe('agentLauncher for a macOS app outside the stable layout', () => {
  it('answers with ~/.local/bin/mainbus', () => {
    expect(dragged()).toEqual({ kind: 'app', program: [command], env: {}, exists: false, onPath: false })
  })

  it('counts the command as there only when it is the script for this app', () => {
    const read: string[] = []
    const mine = dragged({
      readFile: (file) => {
        read.push(file)
        return commandScript('/Applications/Mainbus.app')
      }
    })
    expect(mine.exists).toBe(true)
    expect(read).toEqual([command])
    expect(dragged({ readFile: () => commandScript('/Users/jo/Desktop/Mainbus.app') }).exists).toBe(false)
  })

  it("says whether the command's folder is on PATH, with or without a trailing slash", () => {
    expect(dragged({ pathEnv: '/usr/bin:/Users/jo/.local/bin' }).onPath).toBe(true)
    expect(dragged({ pathEnv: '/Users/jo/.local/bin/:/usr/bin' }).onPath).toBe(true)
    expect(dragged({ pathEnv: '/usr/bin:/Users/jo/.local' }).onPath).toBe(false)
  })

  it('passes a MAINBUS_HOME override along', () => {
    expect(dragged({ home: '/tmp/home' }).env).toEqual({ MAINBUS_HOME: '/tmp/home' })
  })

  it('takes a folder that is not named like a build as outside the stable layout', () => {
    expect(dragged({ execPath: '/x/app/release/Mainbus.app/Contents/MacOS/Mainbus' }).kind).toBe('app')
  })
})

describe('agentLauncher', () => {
  it('keeps the Linux answer two folders above the executable', () => {
    const launcher = agentLauncher({
      platform: 'linux',
      packaged: true,
      execPath: '/opt/Mainbus/mainbus-app',
      appPath: 'unused',
      home: null,
      homeDir,
      exists: () => false
    })
    expect(launcher).toEqual({ kind: 'stable', program: ['/bin/mainbus'], env: {}, exists: false })
  })

  it('points the stable build at bin\mainbus.cmd two folders above its Mainbus.exe', () => {
    const appRoot = path.win32.join('C:', 'Users', 'x', 'AppData', 'Local', 'Mainbus')
    const seen: string[] = []
    const launcher = agentLauncher({
      platform: 'win32',
      packaged: true,
      execPath: path.win32.join(appRoot, 'app', '20261031-0900-abc1234', 'Mainbus.exe'),
      appPath: 'unused',
      home: null,
      homeDir,
      exists: (file) => {
        seen.push(file)
        return false
      }
    })
    const file = path.win32.resolve(appRoot, 'bin', 'mainbus.cmd')
    expect(launcher).toEqual({ kind: 'stable', program: [file], env: {}, exists: false })
    expect(seen).toEqual([file])
  })

  it('runs Node on the dev bundle and passes a MAINBUS_HOME override along', () => {
    const launcher = agentLauncher({
      platform: 'win32',
      packaged: false,
      execPath: 'electron.exe',
      appPath: path.win32.join('C:', 'src', 'mainbus'),
      home: 'C:\tmp\home',
      homeDir,
      exists: () => true
    })
    expect(launcher).toEqual({
      kind: 'dev',
      program: ['node', path.win32.join('C:', 'src', 'mainbus', 'out', 'cli', 'mainbus.cjs')],
      env: { MAINBUS_HOME: 'C:\tmp\home' },
      exists: true
    })
  })

  it("points the macOS stable build at bin/mainbus above Mainbus.app, in a folder with a space and a quote", () => {
    const home = "/Users/Jo O'Neil/Library/Application Support/Mainbus"
    const seen: string[] = []
    const launcher = agentLauncher({
      platform: 'darwin',
      packaged: true,
      execPath: `${home}/app/20261122-1200-abc1234/Mainbus.app/Contents/MacOS/Mainbus`,
      appPath: 'unused',
      home: null,
      homeDir,
      exists: (file) => {
        seen.push(file)
        return true
      }
    })
    expect(launcher).toEqual({ kind: 'stable', program: [`${home}/bin/mainbus`], env: {}, exists: true })
    expect(seen).toEqual([`${home}/bin/mainbus`])
  })

  it('runs Node on the dev bundle on macOS, with a MAINBUS_HOME override', () => {
    const launcher = agentLauncher({
      platform: 'darwin',
      packaged: false,
      execPath: '/x/Electron',
      appPath: '/Users/jo/src/mainbus',
      home: '/tmp/Jo home',
      homeDir,
      exists: () => false
    })
    expect(launcher).toEqual({
      kind: 'dev',
      program: ['node', '/Users/jo/src/mainbus/out/cli/mainbus.cjs'],
      env: { MAINBUS_HOME: '/tmp/Jo home' },
      exists: false
    })
  })
})

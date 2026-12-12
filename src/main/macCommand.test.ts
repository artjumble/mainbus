// The command a macOS app outside the stable layout writes to ~/.local/bin. Everything runs in a temporary home.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commandPath, commandScript, installMacCommand } from './macCommand'

const execPath = '/Applications/Mainbus.app/Contents/MacOS/Mainbus'
const posix = process.platform !== 'win32'

let tmp: string
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-cmd-'))
})
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('commandScript', () => {
  it('single-quotes the app path', () => {
    const script = commandScript(`/Users/Jo O'Neil/"a" $HOME/Mainbus.app`)
    expect(script.startsWith('#!/bin/sh\n# Installed by Mainbus (Settings > Connect agents)\n')).toBe(true)
    expect(script).toContain(`app='/Users/Jo O'\\''Neil/"a" $HOME/Mainbus.app'\n`)
    expect(script).not.toContain('\r')
  })

  describe.runIf(posix)('run by /bin/sh', () => {
    const install = (): { bundle: string; file: string } => {
      const bundle = path.join(tmp, `Jo's "q" $HOME & (x)!`, 'Mainbus.app')
      fs.mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true })
      fs.symlinkSync(process.execPath, path.join(bundle, 'Contents', 'MacOS', 'Mainbus'))
      fs.mkdirSync(path.join(bundle, 'Contents', 'Resources', 'cli'), { recursive: true })
      fs.writeFileSync(
        path.join(bundle, 'Contents', 'Resources', 'cli', 'mainbus.cjs'),
        'process.stdout.write(JSON.stringify({ args: process.argv.slice(2), node: process.env.ELECTRON_RUN_AS_NODE }));process.exitCode = 7'
      )
      const file = path.join(tmp, 'mainbus')
      fs.writeFileSync(file, commandScript(bundle), { mode: 0o755 })
      return { bundle, file }
    }

    it('runs the bundled CLI in Node mode, passing arguments and the exit code through', () => {
      const { file } = install()
      const args = ['ticket', 'show', 'two words', "it's", '"q"', '$HOME', '*', '']
      const r = spawnSync('/bin/sh', [file, ...args], { encoding: 'utf8' })
      expect(JSON.parse(r.stdout)).toEqual({ args, node: '1' })
      expect(r.status).toBe(7)
    })

    it('says the app is gone, with its path, and exits 3', () => {
      const { bundle, file } = install()
      fs.rmSync(bundle, { recursive: true })
      const r = spawnSync('/bin/sh', [file, 'ticket', 'list'], { encoding: 'utf8' })
      expect(r.status).toBe(3)
      expect(r.stdout).toBe('')
      expect(r.stderr).toContain(`Mainbus isn't at ${bundle} any more.`)
    })
  })
})

describe('installMacCommand', () => {
  const file = () => commandPath(tmp)
  const install = (from = execPath) => installMacCommand({ execPath: from, homeDir: tmp })

  it('creates ~/.local/bin and writes the script, executable, leaving nothing else', async () => {
    await install()
    expect(fs.readFileSync(file(), 'utf8')).toBe(commandScript('/Applications/Mainbus.app'))
    expect(fs.readdirSync(path.dirname(file()))).toEqual(['mainbus'])
    if (posix) expect(fs.statSync(file()).mode & 0o777).toBe(0o755)
  })

  it('replaces its own older script', async () => {
    await install('/Users/jo/Desktop/Mainbus.app/Contents/MacOS/Mainbus')
    await install()
    expect(fs.readFileSync(file(), 'utf8')).toBe(commandScript('/Applications/Mainbus.app'))
  })

  it("leaves a mainbus it didn't write alone", async () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    fs.writeFileSync(file(), '#!/usr/bin/env node\n')
    await expect(install()).rejects.toThrow("Mainbus didn't write it")
    expect(fs.readFileSync(file(), 'utf8')).toBe('#!/usr/bin/env node\n')
  })

  it.runIf(posix)('leaves a symlink alone, even one to its own script', async () => {
    const target = path.join(tmp, 'other')
    fs.writeFileSync(target, commandScript('/x/Mainbus.app'))
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    fs.symlinkSync(target, file())
    await expect(install()).rejects.toThrow("Mainbus didn't write it")
    expect(fs.lstatSync(file()).isSymbolicLink()).toBe(true)
    expect(fs.readFileSync(target, 'utf8')).toBe(commandScript('/x/Mainbus.app'))
  })

  it.each([
    ['/Volumes/Mainbus/Mainbus.app/Contents/MacOS/Mainbus', 'Applications folder'],
    ['/private/var/folders/a/T/AppTranslocation/B/d/Mainbus.app/Contents/MacOS/Mainbus', 'Applications folder'],
    ['/Users/jo/Library/Application Support/Mainbus/app/20261210-1200-abc/Mainbus.app/Contents/MacOS/Mainbus', 'stable build']
  ])('refuses %s and writes nothing', async (from, why) => {
    await expect(install(from)).rejects.toThrow(why)
    expect(fs.existsSync(path.join(tmp, '.local'))).toBe(false)
  })
})

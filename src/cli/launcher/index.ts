// The npm package's lib/launcher.js (built by vite.launcher.config.ts), which bin/mainbus.js loads for
// `mainbus`, `mainbus app` and `mainbus uninstall`.
import os from 'node:os'
import path from 'node:path'
import type { Host } from './host'
import { launchApp } from './launch'
import { linuxLibc } from './platform'
import { uninstallApp } from './uninstall'
import { updateCommand } from './update'

function currentHost(): Host {
  return {
    platform: process.platform,
    arch: process.arch,
    libc: process.platform === 'linux' ? linuxLibc(process.report.getReport()) : undefined,
    env: process.env,
    homedir: os.homedir(),
    cwd: process.cwd(),
    // The bundle is in lib/, one level below the package.
    packageRoot: path.join(__dirname, '..'),
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`)
  }
}

export function launch(args: string[]): Promise<number> {
  return launchApp(currentHost(), args)
}

export async function uninstall(args: string[]): Promise<number> {
  return uninstallApp(currentHost(), args)
}

export async function update(args: string[]): Promise<number> {
  return updateCommand(currentHost(), args)
}

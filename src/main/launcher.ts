import fs from 'node:fs'
import path from 'node:path'
import type { AgentLauncher } from '../shared/domain'
import { NPM_PACKAGE } from '../shared/npmPackage'
import { bundleOf, commandPath, commandScript, isStableLayout } from './macCommand'

export interface LauncherContext {
  packaged: boolean
  /** The app's executable in a packaged build: Mainbus.exe on Windows, Mainbus.app/Contents/MacOS/Mainbus on macOS. */
  execPath: string
  /** The repo root in dev. */
  appPath: string
  /** The app's data home when MAINBUS_HOME overrides it, already absolute; null for the default home. */
  home: string | null
  /** The user's home folder, where a macOS app outside the stable layout puts its command. */
  homeDir: string
  /** The PATH a terminal gets (the login shell's, once applied). */
  pathEnv?: string
  exists?: (file: string) => boolean
  /** A file's text, or null when it can't be read. */
  readFile?: (file: string) => string | null
  /** The OS whose path rules apply; the running one by default. */
  platform?: NodeJS.Platform
  /** The app was unpacked by the npm launcher (see isNpmInstall). */
  npmInstall?: boolean
  /** This app's version. */
  version?: string
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/**
 * How agents run this app's `mainbus`. A copy from npm answers with plain `mainbus`, the command a global install
 * puts on PATH; it counts as there, since the app can't tell what a terminal's PATH holds. The stable build answers with the launcher that the stable
 * build script writes to <data home>/bin: mainbus.cmd on Windows (two folders up from the build's
 * Mainbus.exe), mainbus on macOS (five folders up from the folder holding the executable: Contents, Mainbus.app, the
 * build, app). It always runs the current build, so it stays valid across rebuilds. Any other packaged macOS
 * app (one dragged into /Applications) answers with ~/.local/bin/mainbus, which counts as there only while it
 * is the script for this app, so a moved app offers to set it up again. Dev answers with Node on the bundle
 * `pnpm build` writes. A MAINBUS_HOME override goes along, as an absolute path, so the CLI reaches this app from
 * any folder.
 */
export function agentLauncher(ctx: LauncherContext): AgentLauncher {
  const exists = ctx.exists ?? fs.existsSync
  const platform = ctx.platform ?? process.platform
  const p = platform === 'win32' ? path.win32 : path.posix
  const home = ctx.home
  const env: Record<string, string> = home ? { MAINBUS_HOME: home } : {}

  if (ctx.npmInstall) {
    const spec = ctx.version ? `${NPM_PACKAGE}@${ctx.version}` : NPM_PACKAGE
    return { kind: 'npm', program: ['mainbus'], env, exists: true, install: `npm i -g ${spec}` }
  }

  if (ctx.packaged && platform === 'darwin') {
    const bundle = bundleOf(ctx.execPath)
    if (!isStableLayout(bundle)) {
      const file = commandPath(ctx.homeDir)
      const dir = path.posix.dirname(file)
      return {
        kind: 'app',
        program: [file],
        env,
        exists: (ctx.readFile ?? readText)(file) === commandScript(bundle),
        onPath: (ctx.pathEnv ?? '').split(':').some((entry) => entry.replace(/\/+$/, '') === dir)
      }
    }
  }

  let file: string
  if (!ctx.packaged) file = p.join(ctx.appPath, 'out', 'cli', 'mainbus.cjs')
  else if (platform === 'win32') file = p.resolve(p.dirname(ctx.execPath), '..', '..', 'bin', 'mainbus.cmd')
  else if (platform === 'darwin') file = p.resolve(p.dirname(ctx.execPath), '..', '..', '..', '..', '..', 'bin', 'mainbus')
  else file = p.resolve(p.dirname(ctx.execPath), '..', '..', 'bin', 'mainbus')
  return {
    kind: ctx.packaged ? 'stable' : 'dev',
    program: ctx.packaged ? [file] : ['node', file],
    env,
    exists: exists(file)
  }
}

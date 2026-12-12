import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveHome } from '../engine/home'
import { intakeEndpoint } from '../engine/intake/endpoint'
import { NPM_PACKAGE } from '../shared/npmPackage'
import type { IntakeTarget } from './client'

export type Env = Record<string, string | undefined>

/**
 * The stable build ships this bundle in resources\cli, next to the app's app.asar, and the npm package in
 * cli/, next to its own package.json; the npm package is always stable. Anywhere else it is a dev build.
 * That decides the default data home, the same way app.isPackaged does for the app.
 */
export function modeOf(bundleDir: string): 'stable' | 'dev' {
  const parent = path.join(bundleDir, '..')
  return fs.existsSync(path.join(parent, 'app.asar')) || isNpmPackage(parent) ? 'stable' : 'dev'
}

function isNpmPackage(dir: string): boolean {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
      name?: unknown
      bin?: { mainbus?: unknown }
    } | null
    return manifest?.name === NPM_PACKAGE && Boolean(manifest.bin?.mainbus)
  } catch {
    // No package.json there, or one that can't be read.
    return false
  }
}

/** The app this CLI talks to. `cwd` is where the command was run; a relative MAINBUS_HOME is taken from there. */
export function resolveTarget(env: Env, mode: 'stable' | 'dev', cwd: string, homedir: string = os.homedir()): IntakeTarget {
  const root = resolveHome(env, mode, homedir, cwd).root
  return { endpoint: intakeEndpoint(root), homeRoot: root }
}

/**
 * Mainbus sets MAINBUS_AGENT for its own agents, and MAINBUS_AGENT_HOME to the data home of the app that
 * runs them. Such an agent must not file tickets on that board, however it names the home (MAINBUS_HOME
 * pointing at it included), but may still test against a temporary one. Comparing endpoints compares the
 * homes the way the pipe name does. Without MAINBUS_AGENT_HOME (an app from before it existed), only an
 * explicit MAINBUS_HOME is let through. Returns the refusal, or null.
 */
export function refusalUnderAgent(env: Env, target: IntakeTarget): string | null {
  if (!env.MAINBUS_AGENT) return null
  const agentHome = env.MAINBUS_AGENT_HOME
  const own = agentHome ? intakeEndpoint(path.resolve(agentHome)) === target.endpoint : !env.MAINBUS_HOME
  if (!own) return null
  return (
    `Refusing to run: MAINBUS_AGENT is set, so this is a Mainbus agent, and ${target.homeRoot} is the data home ` +
    'of the Mainbus that runs it: it must not file tickets on that board. Set MAINBUS_HOME to a temporary data ' +
    'home to test against that instead.'
  )
}

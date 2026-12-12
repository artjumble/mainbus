// What the launcher reads from the process it runs in, passed in so tests can say what it is.
import path from 'node:path'
import { refusalUnderAgent, resolveTarget, type Env } from '../target'
import type { Machine } from './platform'

export interface Host extends Machine {
  env: Env
  homedir: string
  cwd: string
  /** The installed `mainbus` package: the folder with its package.json. */
  packageRoot: string
  out: (line: string) => void
  err: (line: string) => void
}

/** The data home's `app` folder. The npm package is always the stable build. */
export function appRootOf(host: Host): string {
  return path.join(resolveTarget(host.env, 'stable', host.cwd, host.homedir).homeRoot, 'app')
}

/**
 * A Mainbus agent must not unpack into, prune or remove the app of the Mainbus that runs it: the same test as
 * for filing tickets on its board. Returns the refusal, or null.
 */
export function agentRefusal(host: Host): string | null {
  const target = resolveTarget(host.env, 'stable', host.cwd, host.homedir)
  if (!refusalUnderAgent(host.env, target)) return null
  return (
    `refusing to run: MAINBUS_AGENT is set, so this is a Mainbus agent, and ${target.homeRoot} is the data home ` +
    'of the Mainbus that runs it. Set MAINBUS_HOME to a temporary data home instead.'
  )
}

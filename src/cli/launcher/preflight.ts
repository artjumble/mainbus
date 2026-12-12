// The setup check the launcher runs beside the app, so a terminal gets the same hints as the app's checklist.
import { checkGit } from '../../engine/git/checkGit'
import { execFileIn, resolveClaude } from '../../engine/runtime/resolveClaude'
import type { SetupCheck } from '../../shared/domain'
import type { Host } from './host'

export type Preflight = (host: Host) => Promise<SetupCheck>

export const preflightSetup: Preflight = async (host) => {
  // Not the user's folder: Windows would run a claude.exe or git.exe lying in it.
  const exec = execFileIn(host.packageRoot)
  const [claude, git] = await Promise.all([
    resolveClaude(exec, host.platform),
    checkGit((args) => exec('git', args), host.packageRoot)
  ])
  return { ok: claude.ok && git.ok, claude, git }
}

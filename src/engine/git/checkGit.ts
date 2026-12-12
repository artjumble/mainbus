import type { GitSetup } from '../../shared/domain'
import type { GitRunner } from './git'

/** Whether `git` runs: it can't when it isn't installed, or is only a stub that asks to be installed. */
export async function checkGit(git: GitRunner, cwd: string): Promise<GitSetup> {
  try {
    const run = await git(['--version'], cwd)
    if (run.code === 0) return { ok: true, version: /\d+\.\d+\S*/.exec(run.stdout)?.[0] ?? '' }
    return { ok: false, detail: run.stderr.trim().split(/\r?\n/)[0] || 'git --version failed' }
  } catch (error) {
    return { ok: false, detail: `Could not run git: ${error instanceof Error ? error.message : String(error)}` }
  }
}

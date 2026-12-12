// What Mainbus needs before it can run agents, as one list. The app's setup screen and the npm launcher both
// show it, so the labels and fix-it hints are here. Pure: the launcher bundles it for plain Node.
import type { SetupCheck } from './domain'

export const CLAUDE_SETUP_DOCS_URL = 'https://code.claude.com/docs/en/setup'
export const GIT_DOWNLOADS_URL = 'https://git-scm.com/downloads'

export interface ChecklistItem {
  id: 'claude' | 'login' | 'git'
  label: string
  /** `unchecked`: it can't be checked until the item before it is there. */
  state: 'ok' | 'missing' | 'unchecked'
  /** How to fix a missing item; commands are in backticks. */
  hint: string | null
}

const HINTS = {
  claude: `Install Claude Code: ${CLAUDE_SETUP_DOCS_URL}`,
  login: 'Run `claude auth login` in a terminal. Mainbus never signs in for you.',
  git: `Install Git: ${GIT_DOWNLOADS_URL}, then restart Mainbus.`
}

export function checklist({ claude, git }: SetupCheck): ChecklistItem[] {
  const found = claude.ok || claude.reason !== 'not_found'
  const signedIn = claude.ok || claude.reason === 'restart_required'
  const item = (id: ChecklistItem['id'], label: string, state: ChecklistItem['state']): ChecklistItem => ({
    id,
    label,
    state,
    hint: state === 'missing' ? HINTS[id] : null
  })
  return [
    item('claude', 'Claude Code installed', found ? 'ok' : 'missing'),
    item('login', 'Signed in to Claude Code', !found ? 'unchecked' : signedIn ? 'ok' : 'missing'),
    item('git', 'Git installed', git.ok ? 'ok' : 'missing')
  ]
}

/** The hints for what is missing, one line each, as the launcher prints them. */
export function terminalHints(check: SetupCheck): string[] {
  return checklist(check).flatMap((item) => (item.hint === null ? [] : [item.hint]))
}

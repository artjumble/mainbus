import { describe, expect, it } from 'vitest'
import type { ClaudeSetup, GitSetup, SetupCheck } from './domain'
import { checklist, terminalHints } from './setupChecklist'

const fine: ClaudeSetup = { ok: true, path: 'claude', version: '2.1.0' }
const bad = (reason: 'not_found' | 'not_logged_in' | 'restart_required'): ClaudeSetup => ({ ok: false, reason, detail: '' })
const git: GitSetup = { ok: true, version: '2.50.0' }
const noGit: GitSetup = { ok: false, detail: 'not found' }
const check = (claude: ClaudeSetup, g: GitSetup = git): SetupCheck => ({ ok: claude.ok && g.ok, claude, git: g })

const states = (c: SetupCheck) => checklist(c).map((i) => i.state)

describe('the setup checklist', () => {
  it.each<[string, SetupCheck, string[], RegExp[]]>([
    ['everything fine', check(fine), ['ok', 'ok', 'ok'], []],
    ['claude missing', check(bad('not_found')), ['missing', 'unchecked', 'ok'], [/Install Claude Code: https:/]],
    ['logged out', check(bad('not_logged_in')), ['ok', 'missing', 'ok'], [/claude auth login/]],
    ['git missing', check(fine, noGit), ['ok', 'ok', 'missing'], [/Install Git/]],
    ['all missing', check(bad('not_found'), noGit), ['missing', 'unchecked', 'missing'], [/Install Claude Code/, /Install Git/]],
    ['restart needed', check(bad('restart_required')), ['ok', 'ok', 'ok'], []]
  ])('%s', (_name, c, expected, hints) => {
    expect(states(c)).toEqual(expected)
    const printed = terminalHints(c)
    expect(printed).toHaveLength(hints.length)
    hints.forEach((hint, i) => expect(printed[i]).toMatch(hint))
    expect(printed).toEqual(checklist(c).flatMap((i) => (i.hint ? [i.hint] : [])))
  })
})

import { describe, expect, it } from 'vitest'
import type { BoardTicket } from '../../shared/api'
import type { Decision, StuckEpisode } from '../../shared/domain'
import type { Proposal, RedirectPayload } from '../../shared/proposals'
import { needsYouItems } from './needsYou'

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 9, 9, minute)).toISOString()

function decision(over: Partial<Decision>): Decision {
  return {
    id: 'd1', ticketId: 't1', agentRunId: 'r1', kind: 'question', question: 'Which API?', request: null, options: ['Old', 'New'], recommended: 1,
    allowAlways: true, status: 'pending', deferredUntil: null, answer: null, createdAt: at(0), answeredAt: null, answeredBy: null, answeredVia: null,
    ...over
  }
}

function episode(over: Partial<StuckEpisode> = {}): StuckEpisode {
  return {
    id: 'e1', agentRunId: 'r1', rule: 'repeated_failure', evidence: ['Bash failed 5 times'], hitCount: 1, needsCloserLook: false,
    openedAt: at(0), lastHitAt: at(0), escalatedAt: null, redirectedAt: null, ...over
  }
}

function ticket(over: { id?: string; number?: number; owner?: 'agent' | 'human'; agentStatus?: string | null; column?: string; decisions?: Decision[]; stuck?: StuckEpisode | null }): BoardTicket {
  const { decisions = [], stuck = null, agentStatus = decisions.length > 0 ? 'waiting_on_you' : 'working', column = 'needs_you', ...rest } = over
  return {
    id: 't1', number: 1, title: 'Login', workspaceId: 'w1', owner: 'agent', ...rest,
    state: { column, agentStatus }, pendingDecisions: decisions, stuck
  } as unknown as BoardTicket
}

function redirect(over: Partial<RedirectPayload> = {}, id = 'p1', createdAt = at(5)): Proposal {
  const payload: RedirectPayload = { ticketId: 't1', number: 1, title: 'Login', agentRunId: 'r1', episodeId: 'e1', role: 'Implementer', episodeEvidence: [], message: 'Try the fixtures', ...over }
  return { id, workspaceId: 'w1', orchestratorRunId: 'o1', kind: 'redirect', origin: 'orchestrator', payload, evidence: 'Same failure five times', status: 'pending', result: null, createdAt, decidedAt: null }
}

const roles: Record<string, string> = { r1: 'Planner' }
const build = (tickets: BoardTicket[], redirects: Proposal[] = []) => needsYouItems({ tickets, redirects, roleOfRun: (id) => roles[id] ?? null })

describe('needsYouItems', () => {
  it('builds a permission item with its request and actions, and leaves Always allow out when not allowed', () => {
    const request = { role: 'Implementer', tool: 'Bash', command: 'npm test', path: null, input: null, reason: null }
    const allowed = build([ticket({ decisions: [decision({ kind: 'permission', options: [], recommended: null, request })] })])
    expect(allowed).toEqual([
      expect.objectContaining({ kind: 'permission', id: 'd1', decisionId: 'd1', ticketId: 't1', number: 1, role: 'Planner', request, actions: ['allow_once', 'always_allow', 'deny', 'later'] })
    ])
    const guarded = build([ticket({ decisions: [decision({ kind: 'permission', allowAlways: false, request })] })])
    expect(guarded[0]!.actions).toEqual(['allow_once', 'deny', 'later'])
  })

  it('builds a question item with options, recommended and the reply action; falls back to the request role, then Agent', () => {
    const [q] = build([ticket({ decisions: [decision({})] })])
    expect(q).toMatchObject({ kind: 'question', question: 'Which API?', options: ['Old', 'New'], recommended: 1, role: 'Planner', actions: ['option', 'reply', 'later'] })
    const free = build([ticket({ decisions: [decision({ options: [], recommended: null, agentRunId: 'gone' })] })])
    expect(free[0]).toMatchObject({ role: 'Agent', actions: ['reply', 'later'] })
    const request = { role: 'Reviewer', tool: 'Bash', command: 'x', path: null, input: null, reason: null }
    expect(build([ticket({ decisions: [decision({ kind: 'permission', agentRunId: 'gone', request })] })])[0]!.role).toBe('Reviewer')
  })

  it('builds a stuck item from a live redirect proposal, with the episode evidence and the message', () => {
    const [s] = build([ticket({ stuck: episode() })], [redirect()])
    expect(s).toEqual({
      kind: 'stuck', id: 'p1', proposalId: 'p1', episodeId: 'e1', agentRunId: 'r1', workspaceId: 'w1', ticketId: 't1', number: 1, title: 'Login', role: 'Implementer',
      createdAt: at(5), evidence: ['Bash failed 5 times'], reason: 'Same failure five times', message: 'Try the fixtures', actions: ['send_it', 'edit_first', 'ignore']
    })
  })

  it('leaves out deferred decisions, failed or review tickets, and the user\'s own tickets', () => {
    expect(build([ticket({ decisions: [], agentStatus: 'failed' as never, column: 'needs_you' })])).toEqual([])
    expect(build([ticket({ agentStatus: 'done' as never, column: 'review' })])).toEqual([])
    expect(build([ticket({ owner: 'human', decisions: [decision({})], stuck: episode() })], [redirect()])).toEqual([])
    // A deferred decision is not in pendingDecisions at all.
    expect(build([ticket({ agentStatus: 'waiting_on_you', decisions: [] })])).toEqual([])
  })

  it('leaves out stale redirects and proposals of other kinds', () => {
    const t = (stuck: StuckEpisode | null) => [ticket({ stuck })]
    expect(build(t(null), [redirect()])).toEqual([])
    expect(build(t(episode({ id: 'e2' })), [redirect()])).toEqual([])
    expect(build(t(episode({ redirectedAt: at(9) })), [redirect()])).toEqual([])
    expect(build(t(episode()), [{ ...redirect(), kind: 'replace' }])).toEqual([])
    expect(build(t(episode()), [{ ...redirect(), status: 'confirmed' }])).toEqual([])
    expect(build(t(episode()), [redirect({ ticketId: 'elsewhere' })])).toEqual([])
  })

  it('orders oldest first across kinds and tickets', () => {
    const items = build(
      [
        ticket({ id: 't1', number: 1, decisions: [decision({ id: 'dB', ticketId: 't1', createdAt: at(10) })], stuck: episode() }),
        ticket({ id: 't2', number: 2, decisions: [decision({ id: 'dA', ticketId: 't2', createdAt: at(2) }), decision({ id: 'dC', ticketId: 't2', createdAt: at(10) })] })
      ],
      [redirect({}, 'p1', at(5))]
    )
    expect(items.map((i) => i.id)).toEqual(['dA', 'p1', 'dB', 'dC'])
  })
})

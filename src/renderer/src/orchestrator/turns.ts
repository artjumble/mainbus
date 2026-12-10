import type { StoredEvent, ThreadEvent } from '../../../shared/events'

type Kind = ThreadEvent['kind']

/** Kinds that start a turn: the person's message, or one Mainbus started itself. */
const OPENERS = new Set<Kind>(['user_message', 'wake', 'done_reviewed'])
/** Kinds that are the orchestrator working: they fold into the turn's one work row. (A notice is Mainbus speaking: it stays visible.) */
const WORK = new Set<Kind>(['tool_call', 'tool_result', 'thinking'])
/** Kinds the thread never shows. */
const HIDDEN = new Set<Kind>(['turn_end', 'compacted', 'session', 'usage', 'status', 'rate_limit', 'vcs_changed', 'needs_input', 'stuck', 'stuck_failed', 'role_handoff', 'role_hand_back'])

/** One turn: what started it, the work it did, its answer, and the cards and notes it left, in order. */
export interface Turn {
  /** Stable across new events: the first event's run and seq. */
  key: string
  opener: StoredEvent[]
  /** Tool calls and results, thinking, notices, and the interim messages said before the last tool step. */
  work: StoredEvent[]
  /** The messages after the last tool step (or the last message when there was no tool step). */
  answer: StoredEvent[]
  /** Everything else (proposals, receipts, errors...), in order. */
  extras: StoredEvent[]
  /** When the turn began and ended (the `at` of its first and its `turn_end`); the end is null while it is running. */
  startedAt: string | null
  endedAt: string | null
  /** No `turn_end` yet. */
  running: boolean
}

/** The session's compaction: where it fell (turns before `before` are summarized) and the session's own summary. */
export interface Compaction {
  before: number
  summary?: string
  trigger?: 'auto' | 'manual'
}

/** Splits the orchestrator's events into turns, and finds where the session compacted. */
export function buildTurns(events: StoredEvent[]): { turns: Turn[]; compactions: Compaction[] } {
  const raw: { events: StoredEvent[]; endedAt: string | null; ended: boolean }[] = []
  const compactions: Compaction[] = []
  let cur: (typeof raw)[number] | null = null
  let lastWasCompaction = false
  for (const stored of events) {
    const { event } = stored
    if (event.kind === 'compacted') {
      const index = cur !== null && !cur.ended ? raw.length - 1 : raw.length
      const last = compactions[compactions.length - 1]
      // The boundary and the summary arrive as two events, in either order: no turn between them means one compaction.
      if (last && lastWasCompaction) {
        if (event.summary !== undefined) last.summary = event.summary
        if (event.trigger !== undefined) last.trigger = event.trigger
      } else {
        compactions.push({ before: index, ...(event.summary !== undefined ? { summary: event.summary } : {}), ...(event.trigger ? { trigger: event.trigger } : {}) })
      }
      lastWasCompaction = true
      continue
    }
    if (HIDDEN.has(event.kind) && event.kind !== 'turn_end') continue
    if (event.kind === 'turn_end') {
      if (cur && !cur.ended) {
        cur.ended = true
        cur.endedAt = stored.at
        lastWasCompaction = false
      }
      continue
    }
    lastWasCompaction = false
    const startsTurn = cur === null || cur.ended || (OPENERS.has(event.kind) && cur.events.some((e) => !OPENERS.has(e.event.kind)))
    if (startsTurn) {
      cur = { events: [], endedAt: null, ended: false }
      raw.push(cur)
    }
    cur!.events.push(stored)
  }
  return { turns: raw.map((r) => classify(r)), compactions }
}

function classify(raw: { events: StoredEvent[]; endedAt: string | null; ended: boolean }): Turn {
  const lastWork = raw.events.map((e) => WORK.has(e.event.kind)).lastIndexOf(true)
  const opener: StoredEvent[] = []
  const work: StoredEvent[] = []
  const answer: StoredEvent[] = []
  const extras: StoredEvent[] = []
  raw.events.forEach((stored, i) => {
    const kind = stored.event.kind
    if (OPENERS.has(kind) && work.length + answer.length + extras.length === 0) opener.push(stored)
    else if (WORK.has(kind)) work.push(stored)
    else if (kind === 'message') (i > lastWork ? answer : work).push(stored)
    else extras.push(stored)
  })
  // Every message came before a tool step: the last one is still the answer.
  if (answer.length === 0) {
    const at = work.map((s) => s.event.kind === 'message').lastIndexOf(true)
    if (at >= 0) answer.push(...work.splice(at, 1))
  }
  const first = raw.events[0]
  return {
    key: first ? `${first.runId}:${first.seq}` : 'empty',
    opener,
    work,
    answer,
    extras,
    startedAt: first?.at ?? null,
    endedAt: raw.endedAt,
    running: !raw.ended
  }
}

/** The turns before this many from the end fold into "Earlier", when the session hasn't compacted. */
export const RECENT_TURNS = 8

/** Where the thread folds: the turns before `at` are "Earlier", with the session's summary when it compacted. */
export function earlierFold(turns: Turn[], compactions: Compaction[]): { at: number; summary?: string } {
  const last = compactions[compactions.length - 1]
  if (last && last.before > 0) return { at: Math.min(last.before, turns.length), ...(last.summary !== undefined ? { summary: last.summary } : {}) }
  if (turns.length > RECENT_TURNS) return { at: turns.length - RECENT_TURNS }
  return { at: 0 }
}

/** What the "Earlier" row counts: the person's messages and the orchestrator's replies in the folded turns. */
export function messageCount(turns: Turn[]): number {
  return turns.reduce((n, t) => n + t.opener.filter((s) => s.event.kind === 'user_message').length + (t.answer.length > 0 ? 1 : 0), 0)
}

/** "9s", "1m 5s": how long a turn took. */
export function formatDuration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

/** The proposals (ids) in these turns. */
export function proposalIds(turns: Turn[]): string[] {
  return turns.flatMap((t) => t.extras.flatMap((s) => (s.event.kind === 'proposal' ? [s.event.proposalId] : [])))
}

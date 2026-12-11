import { useEffect, useState } from 'react'
import type { EngineEvent } from '../../../shared/api'
import type { TicketEdit, TicketReorder } from '../../../shared/domain'
import type { OrchestratorQueue, OrchestratorStatus, StoredEvent, ThreadRun } from '../../../shared/events'
import type { Proposal } from '../../../shared/proposals'
import { invoke, onEngineEvent } from '../api'
import { showError } from '../notify'
import { mergeEvent } from '../thread/merge'

export interface OrchestratorThreadState {
  events: StoredEvent[]
  status: OrchestratorStatus
  /** Every orchestrator session, by id, as the thread names runs. */
  runs: Record<string, ThreadRun>
  /** Every proposal it made, by id: their cards are in the thread. */
  proposals: Record<string, Proposal>
  /** Every edit it made to a ticket, by id: their receipts are in the thread. */
  edits: Record<string, TicketEdit>
  /** Every reorder it made, by id: their receipts are in the thread. */
  reorders: Record<string, TicketReorder>
  /** The user's messages waiting for the turn under way to end. */
  queue: OrchestratorQueue
}

/**
 * All the sessions are one conversation: they share a ticket run, so the thread draws no "New run" between them
 * (a fresh session after a failed resume says so with a notice of its own).
 */
function threadRun(id: string): ThreadRun {
  return { id, ticketRunId: 'orchestrator', role: 'Orchestrator' }
}

const NO_QUEUE: OrchestratorQueue = { items: [], held: null }

function apply(state: OrchestratorThreadState, e: EngineEvent): OrchestratorThreadState {
  if (e.type === 'orchestrator.appended') {
    const { runId } = e.event
    const runs = runId in state.runs ? state.runs : { ...state.runs, [runId]: threadRun(runId) }
    return { ...state, events: mergeEvent(state.events, e.event), runs }
  }
  if (e.type === 'orchestrator.status') return { ...state, status: e.status }
  if (e.type === 'orchestrator.queue') return { ...state, queue: e.queue }
  if (e.type === 'proposal.changed') return { ...state, proposals: { ...state.proposals, [e.proposal.id]: e.proposal } }
  if (e.type === 'ticketEdit.changed') return { ...state, edits: { ...state.edits, [e.edit.id]: e.edit } }
  if (e.type === 'ticketReorder.changed') return { ...state, reorders: { ...state.reorders, [e.reorder.id]: e.reorder } }
  return state
}

/**
 * The orchestrator's thread: the stored history from `orchestrator.get`, kept current by the engine's live events
 * (including streaming previews) and its status. Events that arrive while the history loads are held and applied
 * after it. Null until loaded.
 */
export function useOrchestratorThread(): OrchestratorThreadState | null {
  const [state, setState] = useState<OrchestratorThreadState | null>(null)

  useEffect(() => {
    let loaded = false
    let cancelled = false
    const held: EngineEvent[] = []
    const off = onEngineEvent((e) => {
      if (!loaded) held.push(e)
      else setState((s) => (s ? apply(s, e) : s))
    })
    invoke('orchestrator.get').then(
      (history) => {
        if (cancelled) return
        loaded = true
        const events = history.events.reduce<StoredEvent[]>(mergeEvent, [])
        const runs = Object.fromEntries(history.runs.map((r) => [r.id, threadRun(r.id)]))
        const proposals = Object.fromEntries(history.proposals.map((p) => [p.id, p]))
        const edits = Object.fromEntries(history.edits.map((x) => [x.id, x]))
        const reorders = Object.fromEntries((history.reorders ?? []).map((x) => [x.id, x]))
        setState(held.reduce(apply, { events, status: history.status, runs, proposals, edits, reorders, queue: history.queue ?? NO_QUEUE }))
      },
      (err: unknown) => {
        if (cancelled) return
        loaded = true
        showError(err, 'Could not load the orchestrator')
        setState({ events: [], status: 'idle', runs: {}, proposals: {}, edits: {}, reorders: {}, queue: NO_QUEUE })
      }
    )
    return () => {
      cancelled = true
      off()
    }
  }, [])

  return state
}

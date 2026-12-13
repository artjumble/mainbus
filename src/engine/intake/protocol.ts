// The intake protocol between the running app and the `mainbus` CLI / MCP server: newline-delimited JSON
// over a named pipe (a unix socket off Windows). Types, constants and pure helpers only, so the CLI bundle can share it.
import type { AgentStatus, Column, IntentSource, Phase, TicketOwner } from '../../shared/domain'

/**
 * The protocol version, carried as `v` in every request. Bumped only for a change an older peer can't handle;
 * new optional fields don't bump it.
 */
export const INTAKE_VERSION = 1

/** Says which side to update when the CLI and the app speak different protocol versions. */
export function versionMismatchMessage(cli: number, app: number): string {
  return cli < app
    ? `This mainbus CLI is older than the running Mainbus app (intake protocol v${cli}; the app needs v${app}). Update the mainbus CLI to match the app.`
    : `The running Mainbus app is older than this mainbus CLI (intake protocol v${app}; the CLI needs v${cli}). Update Mainbus and restart it.`
}

/**
 * A request line longer than this (in bytes, without its newline) gets a too_large error and the connection closes.
 * The largest valid create has about 173,300 UTF-16 units of text, and JSON escaping turns a unit into at most
 * 6 bytes (`\u0001`), so it needs about 1.04 MB; 2 MiB leaves room for any client's escaping and spacing.
 */
export const MAX_LINE_BYTES = 2 * 1024 * 1024

export const INTAKE_METHODS = ['create', 'list', 'get'] as const
export type IntakeMethod = (typeof INTAKE_METHODS)[number]

export type RequestId = string | number

export interface IntakeRequest {
  v: typeof INTAKE_VERSION
  id: RequestId
  method: string
  params?: unknown
}

/** parse_error, bad_request, version_mismatch, unknown_method and too_large also end the connection after the reply. */
export type IntakeErrorCode =
  | 'invalid'
  | 'workspace_mismatch'
  | 'no_workspace'
  | 'not_found'
  | 'parse_error'
  | 'bad_request'
  | 'version_mismatch'
  | 'unknown_method'
  | 'too_large'
  | 'internal'

export interface IntakeError {
  code: IntakeErrorCode
  message: string
  /** The offending field, dotted for nested ones (`source.agent`, `criteria.2`). */
  field?: string
  /** On version_mismatch: the app's INTAKE_VERSION. */
  protocol?: number
}

/** id is null when the request could not be read far enough to find one. */
export type IntakeReply = { id: RequestId | null; result: unknown } | { id: RequestId | null; error: IntakeError }

export interface CreateParams {
  title: string
  intent: string
  spec?: string
  criteria?: string[]
  labels?: string[]
  /**
   * Absolute path inside a workspace's repo (or its ticket folders); it picks the workspace the ticket is filed in.
   * Omitted means `source.cwd` picks it.
   */
  repo?: string
  source: { agent: string; cwd: string }
}

export interface ListParams {
  /** Absolute path of the caller's folder: the workspace whose repo contains it is the one listed. */
  cwd: string
  column?: Column
  /** True lists the archived tickets (Done ones moved off the board) instead of the rest; omitted or false leaves them out. */
  archived?: boolean
}

export interface GetParams {
  /** Absolute path of the caller's folder: the workspace whose repo contains it is the one read. */
  cwd: string
  number: number
}

/** Where a ticket is and what its agent is doing. Never a decision's question or a failure message. */
export interface IntakeStatus {
  column: Column
  phase: Phase
  agentStatus: AgentStatus | null
  /** 'human' for the user's own ticket: its column is where the user put it, and its phase says no agent is working on it. */
  owner: TicketOwner
  /** 'wont_do' when the user closed the ticket as dropped: it sits in Done but was not finished. Null otherwise. */
  outcome: 'wont_do' | null
  /** The user's reason for dropping it; null when none was given or the ticket wasn't dropped. */
  outcomeReason: string | null
}

export interface IntakeTicketSummary extends IntakeStatus {
  number: number
  title: string
  labels: string[]
  /** Who filed the ticket, when an agent did; null for the user's own tickets. */
  source: IntentSource | null
  /** The ticket's pull request, once Mainbus has opened one. */
  prUrl: string | null
  createdAt: string
  updatedAt: string
}

/** The failures already known on the workspace's base branch, from Mainbus's own test runs there. */
export interface IntakeBaseTests {
  base: string
  commit: string
  at: string
  /** Why the latest run couldn't run the tests, else null. */
  error: string | null
  knownFailures: { command: string; test: string | null; intermittent: boolean; failedRuns: number; ofRuns: number }[]
}

export interface IntakeTicketDetail extends IntakeStatus {
  number: number
  title: string
  intent: { text: string; at: string; source: IntentSource | null }[]
  spec: string
  criteria: { text: string; checked: boolean }[]
  labels: string[]
  /** The ticket's pull request, once Mainbus has opened one. */
  prUrl: string | null
  /** Null when the workspace has no test commands or no run has finished; left out while Developer features are off. */
  baseTests?: IntakeBaseTests | null
  createdAt: string
  updatedAt: string
}

export interface IntakeResults {
  create: { number: number; title: string; column: 'backlog' }
  /** `archivedCount` is how many archived tickets the workspace has, whichever were listed. */
  list: { tickets: IntakeTicketSummary[]; archivedCount: number }
  get: IntakeTicketDetail
}

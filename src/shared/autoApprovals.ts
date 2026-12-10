/** One permission request Unattended mode allowed on its own, as the approvals view lists it. */
export interface AutoApproval {
  id: string
  /** ISO time it was allowed. */
  at: string
  ticketId: string
  number: number
  title: string
  runId: string
  role: string
  tool: string
  /** The shell command, when the tool was a shell. */
  command: string | null
  /** The file, when the tool was a file tool. */
  path: string | null
  /** A clipped JSON of the input of any other tool. */
  input: string | null
  /** The check that flagged it without making it a hard stop; null when none did. */
  reason: string | null
}

export interface ApprovalTicket {
  id: string
  number: number
  title: string
}

/** How many characters of a tool's input are kept. */
export const APPROVAL_INPUT_MAX = 1000

/** What was allowed: the command, else the file, else the tool and what it was given. */
export function approvalTarget(a: Pick<AutoApproval, 'tool' | 'command' | 'path' | 'input'>): string {
  if (a.command !== null && a.command !== '') return a.command
  if (a.path !== null && a.path !== '') return a.path
  return a.input !== null && a.input !== '' ? `Uses ${a.tool}: ${a.input}` : `Uses ${a.tool}`
}

/** Why it was allowed: what the check said, or that none of the hard stops applied. */
export function approvalRule(a: Pick<AutoApproval, 'reason'>): string {
  return a.reason !== null && a.reason !== '' ? a.reason : 'Not a hard stop'
}

/** The empty inbox's summary of the last hour. */
export function approvedSummary(count: number): string {
  return `Unattended approved ${count} low-risk ${count === 1 ? 'prompt' : 'prompts'} in the last hour`
}

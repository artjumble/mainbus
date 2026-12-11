import fs from 'node:fs/promises'
import type { EngineEvent } from '../../shared/api'
import type { CreateTicketsPayload, Proposal } from '../../shared/proposals'
import type { ImageRef } from '../../shared/attachments'
import type { EditedField, Effort, IntentAddition, ReorderPlacement, Ticket, TicketEdit, TicketReorder, Workspace } from '../../shared/domain'
import { describeEdit } from '../../shared/ticketEdit'
import { sessionUsageSoFar } from '../../shared/usageTotals'
import { parseEditInput, type EditInput } from '../tickets/edit'
import { parseReorderInput, type ReorderInput } from '../tickets/reorder'
import type { AgentEvent, OrchestratorQueue, OrchestratorStatus, OrchestratorThread, StoredEvent, ThreadEvent } from '../../shared/events'
import type { ProposalKindName } from '../../shared/proposals'
import { answeredBlock, type AnsweredDecision } from './answeredBlock'
import { releasedHoldsBlock, type ReleasedHold } from './releasedHoldsBlock'
import { unblockedBlock, type UnblockedTicket } from './unblockedBlock'
import { resurfacedBlock, type ResurfacedDecision } from './resurfacedBlock'
import { stuckBlock, type StuckReport } from './stuckBlock'
import { wakeDigest, wakeLine, type OpenDecision, type OpenTickets, type WakeItem } from './wakeDigest'
import { attachmentFoldersFor, orchestratorFolder, ticketFoldersFor, type HomePaths } from '../home'
import { createInBacklog, imagesAttached, listJoin, type PresetSource } from '../proposals/createTickets'
import { ProposalInvalid, type TicketToCreate } from '../proposals/kind'
import type { ProposalService } from '../proposals/service'
import { conversationDigest } from '../runner/digest'
import {
  ResumeFailedError,
  type AgentRuntime,
  type OrchestratorReadToolHandlers,
  type OrchestratorRunSpec,
  type PromptImage,
  type RunHandle
} from '../runtime/types'
import { isLoginFailure, isLoginFailureText, isUsageLimitText, type UsageLimit } from '../runner/usageLimit'
import type { OrchestratorRepo } from '../store/orchestrator'
import type { OrchestratorQueueRepo, QueueRow } from '../store/orchestratorQueue'
import type { Wake, WakeRepo } from '../store/wakes'
import { ORCHESTRATOR_DISALLOWED } from './config'
import { ORCHESTRATOR_EFFORT_DEFAULT, ORCHESTRATOR_MODEL_DEFAULT } from '../../shared/orchestratorModel'
import { withHeader } from './header'
import { oneLine } from '../roles/prompt'
import { mentionsLine, resolveMentions } from './mentions'
import { MAX_MENTIONS } from '../../shared/mentions'
import { imageListText, type OrchestratorImages, type StoredImage } from './images'
import { orchestratorVerdict } from './permissions'
import { resolveTargetWorkspace, resolveWorkspaceRef } from './workspaceRef'
import { buildOrchestratorPrompt } from './prompt'

export const EMPTY_MESSAGE = 'Type a message first'
export const BUSY_MESSAGE = 'The orchestrator is still working: wait for it, or Stop it first'
export const ALREADY_SENT_MESSAGE = 'That message was already sent'
/** Why the queue waits for the user after a turn failed. */
export const QUEUE_HELD_TURN_FAILED = "Not sent: the orchestrator's turn failed. Send one now to send them, or remove them."
/** Why the queue waits after the Claude login expired. */
export const QUEUE_HELD_LOGIN = 'Your Claude login expired. These are sent once you sign in again.'
export const RESUME_FAILED_NOTICE =
  "Couldn't resume the earlier conversation; started a new one from a digest of its last messages."

/** What a propose tool answers once the proposal is stored. */
export function proposedText(id: string): string {
  return `Proposed ${id}. The user will confirm, change or reject it, and you'll hear the outcome in your next turn. End your turn now.`
}

/** What a propose tool answers when the same proposal is already waiting for the user. */
export function pendingText(id: string): string {
  return `Proposal ${id} for this is already pending: the user hasn't decided on it yet, so nothing new was stored. End your turn now.`
}

export const NO_TURN_MESSAGE = 'Mainbus could not tell which message of the user this turn answers, so nothing was stored.'

export const WAKE_CREATE_MESSAGE = 'Tickets can only be created in answer to a message of the user. Nothing was created.'

/** The most follow-up tickets one review turn may propose. */
export const MAX_FOLLOW_UPS = 3

export const WAKE_EDIT_MESSAGE = 'Tickets can only be edited in answer to a message of the user. Nothing was changed.'

/** What update_ticket answers once the ticket is edited. */
export function editedText(workspace: string, number: number, title: string, fields: EditedField[], userWords: number): string {
  return `Updated #${number} ${JSON.stringify(title)} in ${workspace}: ${describeEdit(fields, userWords, "the user's words")}. The user can Undo it. Tell the user what changed.`
}

export const WAKE_REORDER_MESSAGE = 'Tickets can only be reordered in answer to a message of the user. Nothing was changed.'

const COLUMN_LABEL = { backlog: 'Backlog', ready: 'Ready' } as const

function placementText(placement: ReorderPlacement): string {
  if (placement === 'top') return 'to the top'
  if (placement === 'bottom') return 'to the bottom'
  return 'before' in placement ? `before #${placement.before}` : `after #${placement.after}`
}

/** What reorder_tickets answers once the column is reordered; says when Ready's order changes what unattended mode starts next. */
export function reorderedText(workspace: string, reorder: TicketReorder): string {
  const moved = reorder.moved.map((m) => `#${m.number}`).join(', ')
  const next = reorder.nextUp
  const unattended =
    next === null
      ? ''
      : ` Unattended mode starts Ready from the top, so it would now start ${next.after === null ? 'nothing' : `#${next.after}`} next${next.before === null ? '' : ` instead of #${next.before}`}.`
  return `Reordered ${COLUMN_LABEL[reorder.column]} in ${workspace}: moved ${moved} ${placementText(reorder.placement)}.${unattended} The user can Undo it. Tell the user the new order.`
}

/** How far back request_messages_back may reach. */
export const MAX_MESSAGES_BACK = 5

/** What create_tickets answers once the tickets exist. */
export function createdText(
  workspace: string,
  tickets: { number: number; title: string; preset?: string; owner?: 'human' }[],
  images?: number,
  notices: string[] = []
): string {
  const list = listJoin(tickets.map((t) => `#${t.number} ${JSON.stringify(t.title)}${t.preset ? ` (${t.preset} preset)` : ''}${t.owner === 'human' ? " (the user's own)" : ''}`))
  const dropped = notices.map((n) => ` ${n}`).join('')
  return `Created ${list} in ${workspace}'s Backlog${imagesAttached(images)}.${dropped} Tell the user which workspace they went into${tickets.some((t) => t.preset) ? ' and which preset each ticket got' : ''}.`
}

/** What a user message's images are in the digest a fresh session starts from: their names and paths, not the images. */
export function digestImagesNote(images: { filename: string; path: string }[]): string {
  return `[Sent with ${images.length === 1 ? 'an image' : `${images.length} images`}: ${images.map((i) => `${i.filename} at ${i.path}`).join('; ')}]`
}

/** How long shutdown waits for a queued message to finish starting, and for the last events to land. */
const SHUTDOWN_SETTLE_MS = 5000

export interface OrchestratorDeps {
  repo: OrchestratorRepo
  /** The user's messages waiting for the turn under way to end. */
  queue: OrchestratorQueueRepo
  runtime: AgentRuntime
  /** The data home: the orchestrator works in its `orchestrator` folder. */
  homeRoot: string
  /** The data home's folders: every open workspace's ticket folders are readable. */
  paths: HomePaths
  /** The folders holding a workspace's ticket folders (the data home's, and any under the "Ticket folders location"); without it, the data home's. */
  ticketFolders?: (ws: Workspace) => Promise<string[]>
  now: () => Date
  emit: (e: EngineEvent) => void
  /** Whether the user lets the orchestrator read web pages; asked at every tool call, so a change applies at once. */
  webAccess: () => Promise<boolean>
  /** The focused workspace, or null; send() rejects with `workspaceRequired` when there is none. */
  focused: () => Promise<Workspace | null>
  /** Every open workspace, oldest first. */
  workspaces: () => Promise<Workspace[]>
  /** The workspace of this decision's ticket, or null when the decision is unknown. */
  decisionWorkspace: (decisionId: string) => Promise<string | null>
  workspaceRequired: string
  readTools: OrchestratorReadToolHandlers
  proposals: ProposalService
  /** The images the user sends with messages. */
  images: OrchestratorImages
  /**
   * The one way tickets are created (as a confirmed proposal's are): all of them or none, with their images, emitting
   * board.changed.
   */
  createTickets: (ws: Workspace, inputs: TicketToCreate[]) => Promise<Ticket[]>
  /**
   * Edits a ticket of the workspace that hasn't started, with the user's `userWords` appended to its intent verbatim:
   * all of it or none, emitting board.changed. Throws ProposalInvalid for input that is wrong and an Error with the reason
   * for a ticket that can't be edited (unknown, running, Done). Returns the edit and the ticket's title.
   */
  editTicket: (
    ws: Workspace,
    input: EditInput,
    ctx: { userWords: string[]; orchestratorRunId: string }
  ) => Promise<{ edit: TicketEdit; title: string }>
  /** Every edit the orchestrator made, oldest first, for the thread's receipts. */
  edits: () => Promise<TicketEdit[]>
  /**
   * Reorders Backlog or Ready as the input says: all of it or none, emitting board.changed. Throws an Error with the reason
   * for a ticket that isn't in the column, an unknown or doubled number or a bad place. Returns the reorder (the record Undo
   * uses), or null when the column was already in that order and nothing was changed.
   */
  reorderTickets: (ws: Workspace, input: ReorderInput, ctx: { orchestratorRunId: string }) => Promise<TicketReorder | null>
  /** Every reorder the orchestrator made, oldest first, for the thread's receipts. */
  reorders: () => Promise<TicketReorder[]>
  /** The ticket with this number in the workspace, or null; checks the blockers a draft names. */
  ticketByNumber?: (workspaceId: string, number: number) => Promise<Ticket | null>
  /** The workspace's presets and Change lineup, to resolve a draft's or an edit's `preset`; without it a preset is refused. */
  presetSource?: PresetSource
  /** The decisions the user answered since `since` in any workspace, for the start of a message. */
  answeredSince: (since: string | null) => Promise<AnsweredDecision[]>
  /** The tickets whose hold was released since `since` in any workspace, by hand, by a start or by their date. */
  releasedSince: (since: string | null) => Promise<ReleasedHold[]>
  /** The tickets whose last open blocker reached Done since `since` in any workspace. */
  unblockedSince?: (since: string | null) => Promise<UnblockedTicket[]>
  /** The decisions the user put off that came back on their date since `since`. */
  resurfacedSince: (since: string | null) => Promise<ResurfacedDecision[]>
  /** The stuck episodes opened or escalated since `since` that are still open. */
  stuckSince: (since: string | null) => Promise<StuckReport[]>
  /** The wake queue's rows, to be marked as presented and acknowledged. */
  wakes: Pick<WakeRepo, 'markPresented' | 'ack'>
  /** The app-wide usage limit, told when the orchestrator's own turns run into it. */
  usage?: {
    rateLimit(event: Extract<AgentEvent, { kind: 'rate_limit' }>, runId: string | null): void
    hit(limit: UsageLimit, runId: string | null): void
  }
  /** The app-wide Claude login: told when the orchestrator's own turn fails on it; while it is expired nothing is sent. */
  login?: {
    failed(): void
    expired(): boolean
  }
  /**
   * What the pending wake rows are about now: the item for each row that still has something to say, the rows
   * whose ticket or referent is gone, and every open decision of every workspace.
   */
  wakeItems: (
    rows: Wake[]
  ) => Promise<{ presented: { row: Wake; item: WakeItem }[]; gone: Wake[]; open: OpenDecision[]; openTickets?: OpenTickets[] }>
  /**
   * A review turn of finished tickets ended well: for each ticket it reviewed, how many follow-up tickets it proposed and
   * their proposals. Not called when the turn failed or was interrupted (the rows are then presented again).
   */
  onReviewed?: (results: { ticketId: string; followUps: number; proposalIds: string[] }[]) => Promise<void>
  /**
   * The model and effort the user chose for it, read at the start of every turn: a change applies from the next turn.
   * Without it, Opus at medium effort.
   */
  modelEffort?: () => Promise<{ model: string; effort: Effort }>
  /** An orchestrator turn ended: for a wake turn, `finished` is false when it failed or was interrupted. The wake queue starts the next turn from it. */
  onTurnEnded?: (finished: boolean) => void
}

/** What the current turn answers: a message of the user (with the images sent with it), or the wake rows Mainbus presented. */
type Turn =
  | { kind: 'user'; message: string; images: ImageRef[] }
  | {
      kind: 'wake'
      rowIds: string[]
      /** The finished tickets this turn reviews; follow-ups may be proposed for these only. */
      reviews: { ticketId: string; workspaceId: string; number: number; title: string }[]
      /** The follow-up proposals made so far, for the cap and the tickets' Activity. */
      followUps: { ticketId: string; proposalId: string; drafts: number }[]
    }

interface Live {
  runId: string
  handle: RunHandle
  done: Promise<void>
  /** The folders the session was started able to read; the SDK fixes them at launch. */
  readableKey: string
  /** The model and effort its next turn runs with. */
  model: string
  effort: Effort
  /** Ended on purpose to relaunch with other folders: not a failure, and nothing is recorded for it. */
  retired?: boolean
}

function settleWithin(p: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const gaveUp = new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))
  return Promise.race([p.then(() => {}, () => {}), gaveUp]).finally(() => clearTimeout(timer))
}

/** Takes the optional `workspace` off a propose tool's input. */
function splitWorkspace(input: unknown): { workspace: string | undefined; rest: unknown } {
  if (typeof input !== 'object' || input === null || Array.isArray(input) || !('workspace' in input)) {
    return { workspace: undefined, rest: input }
  }
  const { workspace, ...rest } = input as Record<string, unknown>
  return { workspace: typeof workspace === 'string' ? workspace : undefined, rest }
}

/** Takes the optional `request_messages_back` off a tool's input. */
function splitMessagesBack(input: unknown): { back: unknown; rest: unknown } {
  if (typeof input !== 'object' || input === null || Array.isArray(input) || !('request_messages_back' in input)) {
    return { back: undefined, rest: input }
  }
  const { request_messages_back: back, ...rest } = input as Record<string, unknown>
  return { back, rest }
}

/** Takes the optional `follow_up_of` off a propose tool's input. */
function splitFollowUpOf(input: unknown): { followUpOf: unknown; rest: unknown } {
  if (typeof input !== 'object' || input === null || Array.isArray(input) || !('follow_up_of' in input)) {
    return { followUpOf: undefined, rest: input }
  }
  const { follow_up_of: followUpOf, ...rest } = input as Record<string, unknown>
  return { followUpOf, rest }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * The one orchestrator session of this data home. It starts on the first message, stays live between messages,
 * and after a restart the next message resumes it by session id (or, when that fails, starts a fresh one from a
 * digest of the conversation). It never touches the board or unattended mode, and touches tickets only to create
 * them in a Backlog when the user asks (create_tickets) to edit ones that haven't started (update_ticket) and to reorder Backlog or Ready when the user asks (reorder_tickets).
 */
export class OrchestratorSession {
  private status: OrchestratorStatus = 'idle'
  private live: Live | null = null
  private chain: Promise<unknown> = Promise.resolve()
  private shuttingDown = false
  /** What the current turn answers; null between turns. */
  private turn: Turn | null = null
  /** Wake turns queued or being started. */
  private starting = 0
  /** The queued messages, first first: a mirror of the store, which is the truth. */
  private queued: QueueRow[] = []

  constructor(private readonly deps: OrchestratorDeps) {}

  get folder(): string {
    return orchestratorFolder(this.deps.homeRoot)
  }

  async get(): Promise<OrchestratorThread> {
    const runs = await this.deps.repo.list()
    const events = (await Promise.all(runs.map((run) => this.deps.repo.events(run.id)))).flat()
    return {
      status: this.status,
      runs: runs.map(({ id, startedAt, endedAt, endReason }) => ({ id, startedAt, endedAt, endReason })),
      events,
      proposals: await this.deps.proposals.list(),
      edits: await this.deps.edits(),
      reorders: await this.deps.reorders(),
      queue: this.queueView()
    }
  }

  /** Reads the queue from the store: call once at launch, before anything is sent or woken. */
  async loadQueue(): Promise<void> {
    this.queued = await this.deps.queue.list()
  }

  private get held(): string | null {
    return this.queued[0]?.heldReason ?? null
  }

  private get loginExpired(): boolean {
    return this.deps.login?.expired() ?? false
  }

  /**
   * A turn failed (or could not start): the queue waits for the user. When the cause was the Claude login the whole
   * app is told, and the queue waits for the sign-in instead.
   */
  private async holdAfterFailure(why: unknown): Promise<void> {
    const text = typeof why === 'string' ? why : why === undefined ? undefined : errorText(why)
    if (isLoginFailureText(text)) this.deps.login?.failed()
    await this.holdQueue(this.loginExpired ? QUEUE_HELD_LOGIN : QUEUE_HELD_TURN_FAILED).catch(() => {})
  }

  /** The Claude login works again: the held messages are sent, in order. */
  async loginRestored(): Promise<void> {
    await this.serial(async () => {
      if (this.queued[0]?.heldReason === QUEUE_HELD_LOGIN) await this.deps.queue.releaseAll()
      await this.queueChanged()
      if (this.status === 'failed') this.setStatus('idle')
    }).catch(() => {})
    await this.drain()
  }

  private queueView(): OrchestratorQueue {
    return {
      items: this.queued.map(({ id, text, images, mentions, queuedAt }) => ({ id, text, images, mentions, queuedAt })),
      held: this.held
    }
  }

  /** Re-reads the queue after a change and tells the panel. */
  private async queueChanged(): Promise<void> {
    this.queued = await this.deps.queue.list()
    this.deps.emit({ type: 'orchestrator.queue', queue: this.queueView() })
  }

  /** Messages are waiting and nothing holds them back: they go before any wake turn. */
  private get queueWaiting(): boolean {
    return this.queued.length > 0 && this.held === null
  }

  private async holdQueue(reason: string): Promise<void> {
    if (this.queued.length === 0) return
    await this.deps.queue.holdAll(reason)
    await this.queueChanged()
  }

  /** A message of the user: text, images (at most 5, checked like attachments) or both. */
  async send(text: string, images?: unknown, mentions?: unknown): Promise<void> {
    if (
      mentions != null &&
      !(Array.isArray(mentions) && mentions.length <= MAX_MENTIONS && mentions.every((m) => typeof m === 'string'))
    )
      throw new Error('Mentions must be a list of workspace ids')
    const checked = this.deps.images.check(images)
    if (!checked.ok) throw new Error(checked.error)
    if (typeof text !== 'string' || (text.trim() === '' && checked.files.length === 0)) throw new Error(EMPTY_MESSAGE)
    const picked = (mentions as string[] | null | undefined) ?? []
    return this.serial(async () => {
      if (this.shuttingDown) throw new Error('Mainbus is shutting down')
      // Decided here, in the chain: a turn under way (or messages ahead of this one) means it waits its turn, and is
      // never fed into the turn under way.
      if (this.status === 'working' || this.queued.length > 0 || this.loginExpired) return this.enqueue(text, checked.files, picked)
      return this.sendNow(text, checked.files, picked)
    })
  }

  private async enqueue(text: string, files: { name: string; bytes: Uint8Array }[], picked: string[]): Promise<void> {
    if (!(await this.deps.focused())) throw new Error(this.deps.workspaceRequired)
    const stored = await this.deps.images.store(files)
    await this.deps.queue.add({ text, images: stored.map((i) => ({ id: i.id, filename: i.filename })), mentions: picked, heldReason: this.held ?? (this.loginExpired ? QUEUE_HELD_LOGIN : null) })
    await this.queueChanged()
    void this.drain()
  }

  /** Changes the words of a queued message; its images and picked mentions stay. */
  editQueued(id: string, text: string): Promise<void> {
    return this.serial(async () => {
      const row = this.queued.find((r) => r.id === id)
      if (!row) throw new Error(ALREADY_SENT_MESSAGE)
      if (typeof text !== 'string' || (text.trim() === '' && row.images.length === 0)) throw new Error(EMPTY_MESSAGE)
      if (!(await this.deps.queue.setText(id, text))) throw new Error(ALREADY_SENT_MESSAGE)
      await this.queueChanged()
    })
  }

  removeQueued(id: string): Promise<void> {
    return this.serial(async () => {
      if (!this.queued.some((r) => r.id === id) || (await this.deps.queue.remove(id)) === null) throw new Error(ALREADY_SENT_MESSAGE)
      await this.queueChanged()
    })
  }

  /**
   * Puts a queued message first and lets the queue go (it may have been held after a failed turn); a turn under way is
   * interrupted like Stop does, and the message is sent as soon as it ends. The rest follow in order.
   */
  async sendQueuedNow(id: string): Promise<void> {
    await this.serial(async () => {
      if (this.shuttingDown) throw new Error('Mainbus is shutting down')
      if (!(await this.deps.queue.moveToFront(id))) throw new Error(ALREADY_SENT_MESSAGE)
      await this.deps.queue.releaseAll()
      await this.queueChanged()
      if (this.live && this.status === 'working') await this.deps.runtime.interrupt(this.live.handle)
    })
    await this.drain()
  }

  /**
   * Sends the first queued message as a turn of its own when nothing is running and the queue isn't held; the end of
   * that turn sends the next. A message that can't be sent holds the queue, with the reason, for the user.
   */
  async drain(): Promise<void> {
    await this.serial(async () => {
      if (this.shuttingDown || this.status === 'working' || this.queued.length === 0 || this.held !== null || this.loginExpired) return
      const row = this.queued[0]!
      try {
        await this.deliver(row.text, () => this.queuedImages(row), row.mentions, () => this.dequeue(row.id))
      } catch (err) {
        await this.holdQueue(`Not sent: ${errorText(err)}. Send one now to try again, or remove it.`).catch(() => {})
      }
    }).catch(() => {})
  }

  /** A queued message's images, from their files, checked again. */
  private async queuedImages(row: QueueRow): Promise<{ stored: StoredImage[]; promptImages: PromptImage[] }> {
    const ids = row.images.map((i) => i.id)
    const stored = await this.deps.images.byIds(ids)
    if (stored.length !== ids.length) throw new Error('An image of the message is gone')
    return { stored, promptImages: await Promise.all(ids.map((id) => this.deps.images.forPrompt(id))) }
  }

  /** The message is in the thread now: it is no longer queued. */
  private async dequeue(id: string): Promise<void> {
    await this.deps.queue.remove(id)
    await this.queueChanged().catch(() => {})
  }

  /** True while a turn is running or a wake turn is being started. */
  get busy(): boolean {
    return this.status === 'working' || this.starting > 0 || this.queueWaiting
  }

  /**
   * Gives the orchestrator a turn of its own for these wake rows. Nothing happens while a turn is running: the rows
   * stay pending and are presented later. They are acknowledged only when the turn finishes.
   */
  wake(rows: Wake[]): Promise<void> {
    this.starting++
    return this.serial(() => this.wakeNow(rows)).finally(() => this.starting--)
  }

  /** Interrupts the current turn; the session stays, and the next message goes to it. */
  async stop(): Promise<void> {
    return this.serial(async () => {
      if (this.live && this.status === 'working') await this.deps.runtime.interrupt(this.live.handle)
    })
  }

  /** The app is quitting: the turn under way just ends, and the run stays open for the next launch to resume. */
  async shutdown(): Promise<void> {
    this.shuttingDown = true
    await settleWithin(this.chain, SHUTDOWN_SETTLE_MS)
    const live = this.live
    if (!live) return
    await this.deps.runtime.stop(live.handle).catch(() => {})
    await settleWithin(live.done, SHUTDOWN_SETTLE_MS)
  }

  /** Runs `step` after the earlier actions; a failed step does not block later ones. */
  private serial<T>(step: () => Promise<T>): Promise<T> {
    const result = this.chain.then(step)
    this.chain = result.catch(() => {})
    return result
  }

  private sendNow(text: string, files: { name: string; bytes: Uint8Array }[], picked: string[]): Promise<void> {
    return this.deliver(
      text,
      async () => {
        const stored = await this.deps.images.store(files)
        return { stored, promptImages: stored.map((i, n) => ({ mime: i.mime, base64: Buffer.from(files[n]!.bytes).toString('base64') })) }
      },
      picked
    )
  }

  /**
   * Starts the turn that answers one message of the user. `loadImages` stores or reads the message's images once the
   * turn is sure to be tried; `afterRecorded` runs when the message is in the thread.
   */
  private async deliver(
    text: string,
    loadImages: () => Promise<{ stored: StoredImage[]; promptImages: PromptImage[] }>,
    picked: string[],
    afterRecorded?: () => Promise<void>
  ): Promise<void> {
    if (this.shuttingDown) throw new Error('Mainbus is shutting down')
    // A message sent mid-turn would join the turn under way (at its next tool boundary), so the turn's one
    // message would no longer be the user's only one; a proposal's intent must be the words of its own turn.
    if (this.status === 'working') throw new Error(BUSY_MESSAGE)
    const ws = await this.deps.focused()
    if (!ws) throw new Error(this.deps.workspaceRequired)
    // The proposals decided since the user's last message open this one; read before it is recorded.
    const since = await this.deps.repo.lastUserMessageAt()
    const blocks = [
      await this.deps.proposals.outcomeBlock(since),
      answeredBlock(await this.deps.answeredSince(since)),
      releasedHoldsBlock(await this.deps.releasedSince(since)),
      unblockedBlock((await this.deps.unblockedSince?.(since)) ?? []),
      resurfacedBlock(await this.deps.resurfacedSince(since)),
      stuckBlock(await this.deps.stuckSince(since))
    ].filter((b) => b !== null)
    const outcomes = blocks.length === 0 ? null : blocks.join('\n\n')
    const opened = (body: string): string => (outcomes === null ? body : `${outcomes}\n\n${body}`)
    // Stored before the turn starts, so the message's record and the orchestrator's paths name files that exist.
    const { stored, promptImages } = await loadImages()
    const refs = stored.map((i) => ({ id: i.id, filename: i.filename }))
    // The images go in as image blocks, seen in this turn; their names and paths follow the user's words.
    const words = stored.length === 0 ? text : `${text === '' ? '' : `${text}\n\n`}${imageListText(stored)}`
    const mentioned = resolveMentions(text, picked, await this.deps.workspaces())
    const prompt = withHeader(ws, this.deps.now(), words, mentionsLine(mentioned))
    const mentions = mentioned.resolved.map((r) => ({ token: r.token, workspaceId: r.ws.id, name: r.ws.name }))
    await this.beginTurn(
      ws,
      {
        kind: 'user_message',
        text,
        ...(refs.length > 0 ? { images: refs } : {}),
        ...(mentions.length > 0 ? { mentions } : {})
      },
      { kind: 'user', message: text, images: refs },
      prompt,
      opened,
      promptImages,
      afterRecorded
    )
  }

  private async wakeNow(rows: Wake[]): Promise<void> {
    // The user's queued messages go first; the rows stay pending and ride along in a later turn.
    if (this.shuttingDown || this.status === 'working' || this.queueWaiting) return
    const ws = await this.deps.focused()
    if (!ws) return
    const { presented, gone, open, openTickets } = await this.deps.wakeItems(rows)
    // News whose ticket is gone has nothing to say.
    await this.deps.wakes.ack(gone.map((r) => r.id))
    if (presented.length === 0) return
    const rowIds = presented.map((p) => p.row.id)
    await this.deps.wakes.markPresented(rowIds)
    const items = presented.map((p) => p.item)
    const reviews = items.flatMap((i) =>
      i.kind === 'done_review' ? [{ ticketId: i.review.ticketId, workspaceId: i.review.workspaceId, number: i.review.number, title: i.review.title }] : []
    )
    const prompt = withHeader(ws, this.deps.now(), wakeDigest(items, open, openTickets))
    await this.beginTurn(
      ws,
      { kind: 'wake', items: items.map(wakeLine), ...(reviews.length > 0 ? { reviews: reviews.length } : {}) },
      { kind: 'wake', rowIds, reviews, followUps: [] },
      prompt,
      (body) => body
    )
  }

  /**
   * Starts a turn: records `shown` in the thread, then sends `prompt` to the live session, or starts one (resuming the
   * run's session when it has one, or from a digest of the conversation when that fails). `wrap` puts whatever opens
   * the turn before the prompt. `images` go with the prompt as image blocks.
   */
  private async beginTurn(
    ws: Workspace,
    shown: ThreadEvent,
    turn: Turn,
    prompt: string,
    wrap: (body: string) => string,
    images: PromptImage[] = [],
    afterRecorded?: () => Promise<void>
  ): Promise<void> {
    // The SDK fixes the folders a session can read at launch: a workspace opened or removed since means starting it
    // again (resuming the same conversation), so every repo stays readable.
    if (this.live && this.live.readableKey !== (await this.readable()).key) await this.retire(this.live)
    // A model or effort chosen since the last turn applies from this one, in the same conversation. No turn is under
    // way here: a message waits for the turn to end, and a wake turn waits too.
    const chosen = await this.modelEffort()
    if (this.live && (this.live.model !== chosen.model || this.live.effort !== chosen.effort)) await this.switchModel(this.live, chosen)
    if (this.live) {
      // The panel shows what the user typed; the agent gets it with the header.
      const live = this.live
      await this.record(live.runId, shown)
      await afterRecorded?.()
      this.setStatus('working')
      this.turn = turn
      try {
        await this.deps.runtime.send(live.handle, wrap(prompt), ...(images.length > 0 ? [images] : []))
      } catch (err) {
        this.turn = null
        this.setStatus('idle')
        if (turn.kind === 'wake') this.deps.onTurnEnded?.(false)
        await this.holdAfterFailure(err)
        throw err
      }
      return
    }

    await fs.mkdir(this.folder, { recursive: true })
    const open = await this.deps.repo.latestOpen()
    let runId = open?.id ?? (await this.deps.repo.create()).id
    const message = await this.record(runId, shown)
    await afterRecorded?.()
    this.setStatus('working')
    this.turn = turn
    try {
      if (open?.sessionId) {
        try {
          await this.launch(runId, ws, chosen, wrap(prompt), images, open.sessionId)
          return
        } catch (err) {
          if (!(err instanceof ResumeFailedError)) throw err
        }
        const earlier = (await this.deps.repo.events(runId)).filter((e) => e.seq < message.seq)
        await this.deps.repo.end(runId, 'resume_failed')
        runId = (await this.deps.repo.create()).id
        await this.record(runId, { kind: 'notice', text: RESUME_FAILED_NOTICE })
        // The earlier messages' images are named with their paths, not sent again; this message's go with it.
        await this.launch(runId, ws, chosen, wrap(`${conversationDigest(this.withImagePaths(earlier))}\n\n${prompt}`), images)
        return
      }
      await this.launch(runId, ws, chosen, wrap(prompt), images)
    } catch (err) {
      this.turn = null
      await this.record(runId, { kind: 'error', message: errorText(err) }).catch(() => {})
      this.setStatus('failed')
      if (turn.kind === 'wake') this.deps.onTurnEnded?.(false)
      await this.holdAfterFailure(err)
      throw err
    }
  }

  /**
   * The user dragged a Backlog or Ready card into In progress: a start proposal for the whole lineup, made by the
   * engine and shown in the thread. It is no orchestrator turn: nothing is sent to the agent and its status stays;
   * it hears the outcome in its next turn like any proposal. A start already pending for the ticket is returned.
   */
  proposeStartFromDrag(ticket: Ticket): Promise<Proposal> {
    return this.proposeFromUser(ticket, 'start_lineup', 'drag', {
      ticket: ticket.number,
      reason: `You dragged #${ticket.number} ${JSON.stringify(ticket.title)} into In progress.`
    })
  }

  /**
   * "Ask the orchestrator to start an agent once it's in Ready": the ticket reached Ready, so the engine makes the same
   * start proposal a drag does, shown in the thread. No orchestrator turn happens.
   */
  proposeStartWhenReady(ticket: Ticket): Promise<Proposal> {
    return this.proposeFromUser(ticket, 'start_lineup', 'button', {
      ticket: ticket.number,
      reason: `You asked for #${ticket.number} ${JSON.stringify(ticket.title)} to be proposed for starting once it was in Ready.`
    })
  }

  /**
   * The user pressed Replace… on a ticket: a replace proposal for its active role, made by the engine and shown in the
   * thread like a drag's start. No stuck episode is needed, and no orchestrator turn happens. A replace already
   * pending for the ticket is returned.
   */
  proposeReplaceFromButton(ticket: Ticket): Promise<Proposal> {
    const text = `You pressed Replace… on #${ticket.number} ${JSON.stringify(ticket.title)}.`
    return this.proposeFromUser(ticket, 'replace', 'button', { ticket: ticket.number, reason: text, evidence: text })
  }

  private proposeFromUser(ticket: Ticket, kind: ProposalKindName, from: 'drag' | 'button', input: unknown): Promise<Proposal> {
    return this.serial(async () => {
      if (this.shuttingDown) throw new Error('Mainbus is shutting down')
      // The ticket's own workspace, whichever one is focused.
      const ws = (await this.deps.workspaces()).find((w) => w.id === ticket.workspaceId)
      if (!ws) throw new Error('The workspace of that ticket was removed')
      // With no session yet the run is just a place for the card; the next message launches it.
      const runId = this.live?.runId ?? (await this.deps.repo.latestOpen())?.id ?? (await this.deps.repo.create()).id
      const made = await this.deps.proposals.propose(kind, input, { workspaceId: ws.id, orchestratorRunId: runId, userMessage: null, origin: from })
      if (!made.ok) throw new Error(made.error)
      // One already pending for the ticket comes back as it is, its card already in the thread.
      if (made.existing) return made.proposal
      await this.record(runId, { kind: 'proposal', proposalId: made.proposal.id, from })
      return made.proposal
    })
  }

  /**
   * A propose tool: stores the proposal, made from the message the current turn answers, and puts its card in
   * the thread here. An invalid one stores nothing, and the orchestrator is told why.
   */
  private async propose(kind: ProposalKindName, input: unknown): Promise<string> {
    const live = this.live
    const turn = this.turn
    if (!live || turn === null) return NO_TURN_MESSAGE
    // A wake turn answers no message of the user: the kinds that need one refuse it themselves.
    let userMessage = turn.kind === 'user' ? turn.message : null
    let followUps: IntentAddition[] | undefined
    let images: ImageRef[] | undefined
    // `workspace` names the ticket's workspace (or where new tickets go); the kinds' own schemas do not know it.
    let { workspace: ref, rest } = splitWorkspace(input)
    let followUpOf: { ticketId: string; number: number; title: string } | undefined
    if (kind === 'create_tickets') {
      const split = splitFollowUpOf(rest)
      rest = split.rest
      if (turn.kind === 'wake' && turn.reviews.length > 0) {
        const found = await this.followUpTarget(turn, split.followUpOf, ref)
        if (typeof found === 'string') return `Invalid proposal: ${found}. Nothing was stored; fix it and propose again.`
        followUpOf = { ticketId: found.ticketId, number: found.number, title: found.title }
        ref ??= found.workspaceId
        const drafts = (rest as { tickets?: unknown } | null)?.tickets
        const proposed = Array.isArray(drafts) ? drafts.length : 0
        const sofar = turn.followUps.reduce((n, f) => n + f.drafts, 0)
        if (sofar + proposed > MAX_FOLLOW_UPS) {
          return `Not stored: a review turn proposes at most ${MAX_FOLLOW_UPS} follow-up tickets and ${sofar} ${sofar === 1 ? 'is' : 'are'} already proposed. Summarise the rest in one message, ranked.`
        }
      } else if (split.followUpOf !== undefined) {
        return 'Invalid proposal: follow_up_of: only in a review of finished tickets. Nothing was stored; fix it and propose again.'
      }
    }
    if (kind === 'create_tickets') {
      // Only drafts carry the user's words; the other kinds' strict schemas refuse request_messages_back.
      const split = splitMessagesBack(rest)
      rest = split.rest
      if (turn.kind === 'user') {
        const req = await this.request(turn, split.back)
        if (!req.ok) return `Invalid proposal: ${req.error}. Nothing was stored; fix it and propose again.`
        userMessage = req.userMessage
        followUps = req.followUps
        images = req.images
      }
    }
    let workspaceId: string
    if (kind === 'answer') {
      // A decision belongs to one ticket, so it has one workspace.
      const given = (rest as { decision?: unknown } | null)?.decision
      const decision = typeof given === 'string' ? given : null
      const found = decision === null ? null : await this.deps.decisionWorkspace(decision)
      if (found === null) return `Invalid proposal: decision: there is no decision ${decision ?? ''}. Nothing was stored; fix it and propose again.`
      workspaceId = found
    } else {
      const focused = await this.deps.focused()
      if (!focused) return `${this.deps.workspaceRequired}. Nothing was stored.`
      const resolved = resolveWorkspaceRef(await this.deps.workspaces(), focused, ref)
      if (!resolved.ok) return `${resolved.text} Nothing was stored; fix it and propose again.`
      workspaceId = resolved.ws.id
    }
    const made = await this.deps.proposals.propose(kind, rest, {
      workspaceId,
      orchestratorRunId: live.runId,
      userMessage,
      ...(followUps ? { followUps } : {}),
      ...(images?.length ? { images } : {}),
      ...(followUpOf ? { followUpOf } : {})
    })
    if (!made.ok) return `Invalid proposal: ${made.error}. Nothing was stored; fix it and propose again.`
    if (made.existing) return pendingText(made.proposal.id)
    if (followUpOf && turn.kind === 'wake') {
      turn.followUps.push({ ticketId: followUpOf.ticketId, proposalId: made.proposal.id, drafts: (made.proposal.payload as CreateTicketsPayload).tickets.length })
    }
    await this.record(live.runId, { kind: 'proposal', proposalId: made.proposal.id })
    return proposedText(made.proposal.id)
  }

  /**
   * The finished ticket a follow-up is for: `given` is its number, and it must be one under review in the workspace
   * (`ref`, or the review's own when only one has that number). The reason why not, as text, when it isn't.
   */
  private async followUpTarget(
    turn: Extract<Turn, { kind: 'wake' }>,
    given: unknown,
    ref: string | undefined
  ): Promise<{ ticketId: string; workspaceId: string; number: number; title: string } | string> {
    const list = listJoin(turn.reviews.map((r) => `#${r.number}`))
    const why = `follow_up_of: required, and must be the number of one of the finished tickets under review (${list})`
    if (typeof given !== 'number' || !Number.isInteger(given)) return why
    let candidates = turn.reviews.filter((r) => r.number === given)
    if (ref !== undefined) {
      const focused = await this.deps.focused()
      if (!focused) return this.deps.workspaceRequired
      const resolved = resolveWorkspaceRef(await this.deps.workspaces(), focused, ref)
      if (!resolved.ok) return resolved.text
      candidates = candidates.filter((r) => r.workspaceId === resolved.ws.id)
    }
    if (candidates.length === 0) return why
    if (candidates.length > 1) return `follow_up_of: #${given} is under review in more than one workspace; name the workspace`
    return candidates[0]!
  }

  /**
   * The user's request that drafts are made from: this turn's message (`back` 0 or left out), or the one `back` messages
   * before it, followed by every later message up to this turn's, verbatim. `images` are the ones sent with those
   * messages: the only ones a ticket made from the request can attach.
   */
  private async request(
    turn: Extract<Turn, { kind: 'user' }>,
    back: unknown
  ): Promise<{ ok: true; userMessage: string; followUps?: IntentAddition[]; images: ImageRef[] } | { ok: false; error: string }> {
    if (back === undefined || back === null || back === 0) return { ok: true, userMessage: turn.message, images: turn.images }
    if (typeof back !== 'number' || !Number.isInteger(back) || back < 0 || back > MAX_MESSAGES_BACK) {
      return { ok: false, error: `request_messages_back: must be a whole number from 0 to ${MAX_MESSAGES_BACK}` }
    }
    const messages = await this.deps.repo.recentUserMessages(back + 1)
    if (messages.length < back + 1) {
      const earlier = messages.length - 1
      const have = earlier === 0 ? 'is no earlier message' : earlier === 1 ? 'is only 1 earlier message' : `are only ${earlier} earlier messages`
      return { ok: false, error: `request_messages_back: there ${have} of the user` }
    }
    const [first, ...followUps] = messages
    return {
      ok: true,
      userMessage: first!.text,
      followUps: followUps.map(({ text, at }) => ({ text, at })),
      images: messages.flatMap((m) => m.images)
    }
  }

  /**
   * create_tickets: creates the drafts in a workspace's Backlog at once, with no card, and puts a receipt in the thread.
   * Everything is checked first: an invalid call creates nothing, and the orchestrator is told why.
   */
  private async createNow(input: unknown): Promise<string> {
    const live = this.live
    const turn = this.turn
    if (!live || turn === null) return NO_TURN_MESSAGE
    if (turn.kind !== 'user') return WAKE_CREATE_MESSAGE
    const { workspace: ref, rest } = splitWorkspace(input)
    const target = resolveTargetWorkspace(await this.deps.workspaces(), ref)
    if (!target.ok) return `${target.text} Nothing was created.`
    const { back, rest: drafts } = splitMessagesBack(rest)
    const req = await this.request(turn, back)
    if (!req.ok) return `Invalid: ${req.error}. Nothing was created; fix it and try again.`
    let made: Awaited<ReturnType<typeof createInBacklog>>
    try {
      made = await createInBacklog(drafts, req, target.ws, this.deps.createTickets, this.folder, this.deps.ticketByNumber ? (n) => this.deps.ticketByNumber!(target.ws.id, n) : undefined, this.deps.presetSource)
    } catch (err) {
      if (err instanceof ProposalInvalid) return `Invalid: ${err.message}. Nothing was created; fix it and try again.`
      // An image that can't be attached any more (its file gone or changed): still nothing was created.
      return `Couldn't create the tickets: ${errorText(err)}. Nothing was created.`
    }
    const tickets = made.created.map((t) => ({ id: t.id, number: t.number, title: t.title, ...(t.owner === 'human' ? { owner: 'human' as const } : {}) }))
    await this.record(live.runId, {
      kind: 'tickets_created',
      workspaceId: target.ws.id,
      workspace: target.ws.name,
      tickets,
      ...(made.withContext ? { context: true as const } : {}),
      ...(made.images ? { images: made.images } : {})
    })
    return createdText(target.ws.name, tickets.map((t, i) => ({ ...t, preset: made.presets[i] })), made.images, made.notices)
  }

  /**
   * update_ticket: edits a ticket that hasn't started, at once with no card, and puts a receipt (with Undo) in the thread.
   * The user's words are never written by the orchestrator: with add_user_words, the user's own messages of this request are
   * appended verbatim. Everything is checked first: a refused call changes nothing, and the orchestrator is told why.
   */
  private async updateNow(input: unknown): Promise<string> {
    const live = this.live
    const turn = this.turn
    if (!live || turn === null) return NO_TURN_MESSAGE
    if (turn.kind !== 'user') return WAKE_EDIT_MESSAGE
    const { workspace: ref, rest } = splitWorkspace(input)
    const target = resolveTargetWorkspace(await this.deps.workspaces(), ref)
    if (!target.ok) return `${target.text} Nothing was changed.`
    const { back, rest: fields } = splitMessagesBack(rest)
    let edit: EditInput
    try {
      edit = parseEditInput(fields)
    } catch (err) {
      if (err instanceof ProposalInvalid) return `Invalid: ${err.message}. Nothing was changed; fix it and try again.`
      throw err
    }
    let userWords: string[] = []
    if (edit.add_user_words === true) {
      const req = await this.request(turn, back)
      if (!req.ok) return `Invalid: ${req.error}. Nothing was changed; fix it and try again.`
      // A message of only images has no words to append.
      userWords = [req.userMessage, ...(req.followUps ?? []).map((f) => f.text)].filter((t) => t.trim() !== '')
      if (userWords.length === 0) return 'Invalid: add_user_words: the user\'s message has no words, only images. Nothing was changed; fix it and try again.'
    } else if (back !== undefined) {
      return 'Invalid: request_messages_back: only with add_user_words. Nothing was changed; fix it and try again.'
    }
    let made: Awaited<ReturnType<OrchestratorDeps['editTicket']>>
    try {
      made = await this.deps.editTicket(target.ws, edit, { userWords, orchestratorRunId: live.runId })
    } catch (err) {
      if (err instanceof ProposalInvalid) return `Invalid: ${err.message}. Nothing was changed; fix it and try again.`
      return `${errorText(err)}. Nothing was changed.`
    }
    const { edit: done, title } = made
    await this.record(live.runId, {
      kind: 'ticket_edited',
      editId: done.id,
      workspaceId: target.ws.id,
      workspace: target.ws.name,
      ticket: { id: done.ticketId, number: done.number, title }
    })
    return editedText(target.ws.name, done.number, title, done.fields, done.intentAdded.length)
  }

  /**
   * reorder_tickets: reorders Backlog or Ready at once, with no card, and puts a receipt (with Undo) in the thread. Only
   * the order changes. Everything is checked first: a refused call changes nothing, and the orchestrator is told why.
   */
  private async reorderNow(input: unknown): Promise<string> {
    const live = this.live
    const turn = this.turn
    if (!live || turn === null) return NO_TURN_MESSAGE
    if (turn.kind !== 'user') return WAKE_REORDER_MESSAGE
    const { workspace: ref, rest } = splitWorkspace(input)
    const target = resolveTargetWorkspace(await this.deps.workspaces(), ref)
    if (!target.ok) return `${target.text} Nothing was changed.`
    let parsed: ReorderInput
    try {
      parsed = parseReorderInput(rest)
    } catch (err) {
      if (err instanceof ProposalInvalid) return `Invalid: ${err.message}. Nothing was changed; fix it and try again.`
      throw err
    }
    let made: TicketReorder | null
    try {
      made = await this.deps.reorderTickets(target.ws, parsed, { orchestratorRunId: live.runId })
    } catch (err) {
      return `${errorText(err)}. Nothing was changed.`
    }
    if (made === null) return `${COLUMN_LABEL[parsed.column]} in ${target.ws.name} is already in that order; nothing was changed.`
    await this.record(live.runId, { kind: 'tickets_reordered', reorderId: made.id, workspaceId: target.ws.id, workspace: target.ws.name, column: made.column })
    return reorderedText(target.ws.name, made)
  }

  /**
   * Every open workspace's repo, ticket folders and attachments folder: the whole folder, not each ticket's, because
   * tickets start, finish and gain images while the session runs. The folders exist up front because the CLI may skip a
   * folder it cannot find. Nothing else of Mainbus's data is readable.
   */
  private async readable(): Promise<{ folders: string[]; ticketFolders: string[]; attachmentFolders: string[]; key: string }> {
    const all = await this.deps.workspaces()
    const ticketFolders = (
      await Promise.all(all.map((w) => this.deps.ticketFolders?.(w) ?? Promise.resolve([ticketFoldersFor(this.deps.paths, w.slug)])))
    ).flat()
    const attachmentFolders = all.map((w) => attachmentFoldersFor(this.deps.paths, w.slug))
    // A folder on a drive that is gone must not stop the orchestrator.
    await Promise.all([...ticketFolders, ...attachmentFolders].map((f) => fs.mkdir(f, { recursive: true }).catch(() => {})))
    const folders = [...all.map((w) => w.repoPath), ...ticketFolders, ...attachmentFolders]
    return { folders, ticketFolders, attachmentFolders, key: JSON.stringify(folders) }
  }

  /** Ends the live session without recording a failure; the run stays open to be resumed. */
  private async retire(live: Live): Promise<void> {
    live.retired = true
    await this.deps.runtime.stop(live.handle).catch(() => {})
    await live.done
    if (this.live === live) this.live = null
  }

  private modelEffort(): Promise<{ model: string; effort: Effort }> {
    return this.deps.modelEffort?.() ?? Promise.resolve({ model: ORCHESTRATOR_MODEL_DEFAULT, effort: ORCHESTRATOR_EFFORT_DEFAULT })
  }

  /**
   * Moves the live session to another model and effort for its next turns: through the runtime's model change when it
   * has one, else (or when that fails) by ending it, so the turn resumes the same conversation with them.
   */
  private async switchModel(live: Live, chosen: { model: string; effort: Effort }): Promise<void> {
    if (this.deps.runtime.setModelEffort) {
      try {
        await this.deps.runtime.setModelEffort(live.handle, chosen.model, chosen.effort)
        live.model = chosen.model
        live.effort = chosen.effort
        return
      } catch {
        // Resumed below instead.
      }
    }
    await this.retire(live)
  }

  /** The user messages among `events` with their images' names and paths before their words, for a digest. */
  private withImagePaths(events: StoredEvent[]): StoredEvent[] {
    return events.map((e) => {
      if (e.event.kind !== 'user_message' || (!e.event.images?.length && !e.event.mentions?.length)) return e
      const notes = [
        ...(e.event.images?.length
          ? [digestImagesNote(e.event.images.map((i) => ({ filename: i.filename, path: this.deps.images.pathOf(i) })))]
          : []),
        ...(e.event.mentions?.length
          ? [`[Mentioned workspaces: ${e.event.mentions.map((m) => `${oneLine(m.name)} (id ${m.workspaceId})`).join('; ')}]`]
          : [])
      ]
      const note = notes.join(' ')
      return { ...e, event: { ...e.event, text: e.event.text === '' ? note : `${note} ${e.event.text}` } }
    })
  }

  private async launch(
    runId: string,
    ws: Workspace,
    chosen: { model: string; effort: Effort },
    prompt: string,
    images: PromptImage[],
    resumeSessionId?: string
  ): Promise<void> {
    const cwd = this.folder
    const { folders: readable, ticketFolders, attachmentFolders, key } = await this.readable()
    const spec: OrchestratorRunSpec = {
      kind: 'orchestrator',
      cwd,
      prompt,
      ...(images.length > 0 ? { promptImages: images } : {}),
      appendSystemPrompt: buildOrchestratorPrompt(ticketFolders, attachmentFolders),
      model: chosen.model,
      effort: chosen.effort,
      additionalDirectories: readable,
      disallowedTools: ORCHESTRATOR_DISALLOWED,
      ...(resumeSessionId !== undefined
        ? { resumeSessionId, usageBaseline: sessionUsageSoFar((await this.deps.repo.events(runId)).map((e) => e.event), resumeSessionId) }
        : {}),
      tools: {
        ...this.deps.readTools,
        createTickets: (a) => this.createNow(a),
        updateTicket: (a) => this.updateNow(a),
        reorderTickets: (a) => this.reorderNow(a),
        proposeCreateTickets: (a) => this.propose('create_tickets', a),
        proposeStart: (a) => this.propose('start_lineup', a),
        proposePause: (a) => this.propose('pause', a),
        proposeStop: (a) => this.propose('stop', a),
        proposeSkip: (a) => this.propose('skip', a),
        proposeHold: (a) => this.propose('hold', a),
        proposeSetOwner: (a) => this.propose('set_owner', a),
        proposeAnswer: (a) => this.propose('answer', a),
        proposeRedirect: (a) => this.propose('redirect', a),
        proposeReplace: (a) => this.propose('replace', a),
        proposePromote: (a) => this.propose('promote', a),
        proposeUpdateFromMain: (a) => this.propose('update_from_main', a),
        proposeMerge: (a) => this.propose('merge', a)
      },
      onPermission: async (req) =>
        orchestratorVerdict(req.toolName, req.input, { cwd, readable }, { allowed: await this.deps.webAccess() })
    }
    const handle = await this.deps.runtime.start(spec)
    if (this.shuttingDown) {
      await this.deps.runtime.stop(handle).catch(() => {})
      return
    }
    const live: Live = { runId, handle, done: Promise.resolve(), readableKey: key, model: chosen.model, effort: chosen.effort }
    this.live = live
    live.done = this.pump(live)
  }

  private async pump(live: Live): Promise<void> {
    try {
      for await (const event of this.deps.runtime.events(live.handle)) {
        try {
          await this.onEvent(live, event)
        } catch (err) {
          if (!this.shuttingDown) {
            await this.record(live.runId, { kind: 'error', message: `Mainbus could not handle an orchestrator event: ${errorText(err)}` }).catch(() => {})
          }
        }
      }
    } catch (err) {
      if (!this.shuttingDown) await this.record(live.runId, { kind: 'error', message: errorText(err) }).catch(() => {})
    }
    if (live.retired) return
    const cutShort = this.turn
    if (this.live === live) {
      this.live = null
      // Its turn is over: the next message starts a new session.
      this.turn = null
    }
    // Quitting ends the turn under way and records nothing more: the run stays open for the next launch.
    if (this.shuttingDown) return
    // A wake turn cut short leaves its rows pending.
    if (cutShort?.kind === 'wake') this.deps.onTurnEnded?.(false)
    await this.record(live.runId, { kind: 'process_exit', code: null }).catch(() => {})
    if (this.status === 'working') {
      this.setStatus('failed')
      await this.holdAfterFailure(undefined)
    }
  }

  private async onEvent(live: Live, event: AgentEvent): Promise<void> {
    if (this.shuttingDown) return
    if ((event.kind === 'message' || event.kind === 'thinking') && event.partial) {
      // Streaming previews are shown but never stored; the final event follows.
      const preview: StoredEvent = { runId: live.runId, seq: 0, at: this.deps.now().toISOString(), event }
      this.deps.emit({ type: 'orchestrator.appended', event: preview })
      return
    }
    if (event.kind === 'session') await this.deps.repo.setSession(live.runId, event.sessionId)
    await this.record(live.runId, event)
    // A usage limit is the whole app's: the agents pause too, and wake turns wait for the reset.
    if (event.kind === 'rate_limit') this.deps.usage?.rateLimit(event, null)
    if (event.kind === 'turn_end') {
      const turn = this.turn
      this.turn = null
      this.setStatus(event.ok || event.interrupted ? 'idle' : 'failed')
      if (isLoginFailure(event)) this.deps.login?.failed()
      else if (!event.ok && isUsageLimitText(event.error)) this.deps.usage?.hit({ resetsAt: null }, null)
      const finished = event.ok && !event.interrupted
      // Acknowledged only now that the turn finished: a failed or interrupted one leaves its rows to be presented again.
      if (turn?.kind === 'wake' && finished) {
        await this.deps.wakes.ack(turn.rowIds)
        if (turn.reviews.length > 0) {
          const results = turn.reviews.map((r) => {
            const made = turn.followUps.filter((f) => f.ticketId === r.ticketId)
            return { ticketId: r.ticketId, followUps: made.reduce((n, f) => n + f.drafts, 0), proposalIds: made.map((f) => f.proposalId) }
          })
          // Losing the note in the ticket's Activity must not undo the turn.
          await this.deps.onReviewed?.(results).catch(() => {})
        }
      }
      if (turn?.kind === 'wake' || finished) this.deps.onTurnEnded?.(finished)
      // A turn that ended well, or that the user stopped, sends the next queued message; a failed one holds them for the user.
      if (event.ok || event.interrupted) void this.drain()
      else await this.holdAfterFailure(isLoginFailure(event) ? (event.error ?? 'Failed to authenticate') : event.error)
    }
  }

  private async record(runId: string, event: ThreadEvent): Promise<StoredEvent> {
    const stored = await this.deps.repo.append(runId, event)
    this.deps.emit({ type: 'orchestrator.appended', event: stored })
    return stored
  }

  private setStatus(status: OrchestratorStatus): void {
    if (this.status === status) return
    this.status = status
    this.deps.emit({ type: 'orchestrator.status', status })
  }
}

// Shared by the engine, the preload and the renderer: no Node imports (the renderer typechecks this file).
// Mostly types; the channel names and error name at the bottom are the only runtime values.
import type { Attachment } from './attachments'
import type { ApprovalTicket, AutoApproval } from './autoApprovals'
import type { NeedsYouItem } from './needsYou'
import type {
  AgentLauncher,
  ArchiveAgeDays,
  ArchiveBatch,
  AllowRule,
  Blocker,
  DeletePreview,
  LeftoverFound,
  FinishedTicket,
  TicketRef,
  DependencyNote,
  OwnerChange,
  TicketOwner,
  AppSettings,
  BaseTestsView,
  CardVia,
  SetupCheck,
  UpdateState,
  Decision,
  DecisionAnswer,
  Effort,
  GhStatus,
  Hold,
  HoldOptions,
  Lineup,
  LineupPreset,
  LineupPresetInput,
  LineupRole,
  LineupRoleInput,
  NewTicketInput,
  ReportSettingsInput,
  RailBadgeInput,
  SetupSettingsInput,
  RunSettingsInput,
  StartOptions,
  StripRole,
  TestCommand,
  BranchFreshness,
  StuckEpisode,
  Column,
  Ticket,
  TicketKind,
  TicketEdit,
  TicketEditNote,
  TicketReorder,
  TicketPatch,
  ThemeId,
  TicketState,
  UnattendedState,
  UsageState,
  LoginState,
  WhenClosed,
  Workspace
} from './domain'
import type { TicketTime, TimedTicket } from './timeBreakdown'
import type { UsageTotals } from './usageTotals'
import type { MergeMethod, MergeOptions, MergeOutcome, MergePlan, MergePreview } from './merge'
import type { OrchestratorQueue, OrchestratorStatus, OrchestratorThread, StoredEvent, ThreadRun } from './events'
import type { Proposal } from './proposals'
import type { OrchestratorFamily, OrchestratorModelState } from './orchestratorModel'
import type { ModelOption } from './models'
import type { VoiceModelId, VoiceModelStatus, VoiceSettings } from './voice'

/** A local branch, and whether origin has it too. */
export interface BranchOption {
  name: string
  onRemote: boolean
}

/** What Add workspace needs to choose the base branch of a folder that is ready. */
export interface BaseBranchChoice {
  /** The checked-out branch. */
  current: string
  /** The repo's default branch (origin/HEAD, main or master), else the checked-out one. */
  suggested: string
  branches: BranchOption[]
  /** The repo's default branch that exists locally (origin/HEAD, main or master); null when there is none. */
  defaultBranch: string | null
  /** Whether the repo has an origin remote. */
  hasRemote: boolean
  /** For a folder that was a workspace before and was removed: the base it had, and whether that branch still exists. */
  removed: { baseBranch: string; exists: boolean } | null
}

/** The most refs one `ticket.lookup` call takes; the engine rejects more. */
export const TICKET_LOOKUP_MAX = 60

export interface TicketLookup {
  workspaceId: string
  number: number
  id: string
  title: string
}

/** A path from the orchestrator's text: `path` is the real file when it is inside a workspace or a ticket folder, else null. */
export interface FileInfo {
  input: string
  path: string | null
  isImage: boolean
  canOpen: boolean
}

/** A workspace's local branches, and whether its base is on the remote. */
export interface WorkspaceBranches {
  baseBranch: string
  branches: BranchOption[]
  defaultBranch: string | null
  hasRemote: boolean
  baseOnRemote: boolean
}

/** Whether a chosen folder can open as a workspace, and if not, why. `root` is the repository root (the folder itself when there is no repository). */
export interface FolderReadiness {
  status: 'ready' | 'not_a_repo' | 'no_commits' | 'detached_head'
  folder: string
  root: string
  /** Only when the status is 'ready'. */
  base?: BaseBranchChoice
  /** Only when the status is 'ready': the suggested base, when it isn't main, master or the remote's default, or isn't on origin. */
  baseWarning?: BaseBranchWarning
}

/** A base branch worth a second look before the workspace is added. */
export interface BaseBranchWarning {
  branch: string
  /** True when there is a remote and `origin/<branch>` doesn't exist, so pull requests would fail. */
  notOnRemote: boolean
  /** True when the branch is the stored base of a removed workspace that adding the folder brings back. */
  restored: boolean
}

/** Options of `workspace.open`. */
export interface OpenWorkspaceOptions {
  /** The base branch for a new workspace (or to change a removed one's on re-adding); it must exist locally. */
  baseBranch?: string
}

/** Something in the folder worth a second look before it is committed. */
export interface SetupWarning {
  kind: 'secret' | 'generated' | 'large'
  path: string
  files: number
  bytes: number
}

/** What a first commit of the folder's files would include. */
export interface SetupPreview {
  root: string
  files: number
  bytes: number
  /** One per top-level name, sorted. */
  entries: { name: string; folder: boolean; files: number; bytes: number }[]
  warnings: SetupWarning[]
}

export interface PrepareOptions {
  /** Commit the folder's files (true) or make an empty commit (false). */
  commitFiles: boolean
  /** Append the warned-about items to .gitignore first; only with commitFiles. */
  writeGitignore?: boolean
}

/** An open workspace with what the rail shows beside its name. */
export type WorkspaceSummary = Workspace & {
  /** An agent is working in it (or queued, or about to resume after a restart). */
  active: boolean
  /** How many items are in its Needs you inbox (what its agents are blocked on). */
  needsYou: number
  /** Agents working, waiting on you, and open but paused or queued: what the rail's status line and the Fleet line count. */
  working: number
  waiting: number
  idle: number
}

/**
 * A ticket as the board shows it: its state, and its lineup strip (the latest ticket run's roles, or the
 * workspace lineup before the first run). `skipTo` names the role Skip to next role would start: null when no
 * role is active, or when the active role is the last.
 */
export type BoardTicket = Ticket & {
  state: TicketState
  lineup: StripRole[]
  skipTo: string | null
  /** The ticket's open decisions, oldest first: the card's Answer control answers the first. */
  pendingDecisions: Decision[]
  /** The decisions the user put off with Later…, oldest first. */
  deferredDecisions: Decision[]
  /** The user's hold on the ticket, or null. */
  hold: Hold | null
  /** The open stuck episode of the ticket's open run, or null. */
  stuck: StuckEpisode | null
  /** The images the user attached, oldest first. */
  attachments: Attachment[]
  /** What was dropped from the saved run settings because the lineup changed since, one sentence each. */
  runSettingsNotices: string[]
  /** The edits the orchestrator made to it at the user's request, oldest first (the ticket's Activity). */
  edits: TicketEditNote[]
  /** The tickets that block it, by number; empty when none. */
  blockedBy: Blocker[]
  /** When it was unblocked, or started while blocked, oldest first (the ticket's Activity). */
  dependencyNotes: DependencyNote[]
  /** When it was marked as the user's or handed to agents, oldest first (the ticket's Activity). */
  ownerChanges: OwnerChange[]
  /** How far its branch is behind the newest base, and whether merging it would conflict; null when not checked (no branch, or Done). */
  freshness: BranchFreshness | null
  /** The Investigate ticket this one was promoted from, and the Change ticket made from it; either may be archived. */
  promotion: { from: TicketRef | null; to: TicketRef | null }
}

/** An image to attach to a ticket being created: its name as given and its bytes. */
export interface NewAttachment {
  name: string
  bytes: Uint8Array
}

/**
 * What the engine pushes to the renderer. Partial (streaming) thread events carry seq 0: they are never stored.
 * A thread event comes with the run it belongs to.
 */
export type EngineEvent =
  | { type: 'board.changed'; workspaceId: string }
  /** A ticket was deleted for good (only the user can); its id and number are what is left of it. */
  | { type: 'ticket.deleted'; workspaceId: string; ticketId: string; number: number }
  /** The workspace's base-branch test run started, progressed, finished, or is waiting for agents to finish. */
  | { type: 'baseTests.changed'; workspaceId: string }
  /** Developer features were turned on or off (the effective value). */
  | { type: 'developer.changed'; on: boolean }
  | { type: 'thread.appended'; workspaceId: string; ticketId: string; event: StoredEvent; run: ThreadRun }
  | { type: 'decision.changed'; workspaceId: string; decision: Decision }
  | { type: 'unattended.changed'; workspaceId: string; state: UnattendedState }
  /** A workspace was opened, focused or removed; `focusedId` is the one the board shows now. */
  | { type: 'workspaces.changed'; focusedId: string | null }
  | { type: 'usage.changed'; state: UsageState }
  /** The update-available notice appeared, changed or went away. */
  | { type: 'update.changed'; state: UpdateState }
  | { type: 'login.changed'; state: LoginState }
  /** An event of the orchestrator's thread; partial ones carry seq 0, as in a ticket's thread. */
  | { type: 'orchestrator.appended'; event: StoredEvent }
  | { type: 'orchestrator.status'; status: OrchestratorStatus }
  /** The queue of the user's messages waiting for the orchestrator's turn to end changed. */
  | { type: 'orchestrator.queue'; queue: OrchestratorQueue }
  /** The orchestrator's model or effort setting changed, or its model list was read: what its next turn uses. */
  | { type: 'orchestrator.model'; state: OrchestratorModelState }
  /** The models offered for agents' roles were read from the user's `claude`. */
  | { type: 'models.changed'; options: ModelOption[] }
  /** A proposal was made, decided, carried out or failed. */
  | { type: 'proposal.changed'; proposal: Proposal }
  /** The orchestrator edited a ticket, or the edit was undone. */
  | { type: 'ticketEdit.changed'; edit: TicketEdit }
  /** The orchestrator reordered Backlog or Ready, or the reorder was undone. */
  | { type: 'ticketReorder.changed'; reorder: TicketReorder }
  /** The Theme setting changed: the window and the page switch theme without a restart. */
  | { type: 'theme.changed'; theme: ThemeId }
  /** The Voice input setting changed. */
  | { type: 'voice.changed'; voice: VoiceSettings }
  /** A voice model's download progressed, finished, failed, or the model was removed. */
  | { type: 'voice.models'; models: VoiceModelStatus[] }

/** Every command the renderer can send to the engine. A thrown error reaches the renderer as a rejected promise. */
export interface EngineCommands {
  'setup.check'(): SetupCheck
  /** Whether this is an npm install, and the newer version to tell the user about. */
  'update.get'(): UpdateState
  /** Hides the notice for this version; a newer one shows again. */
  'update.dismiss'(version: string): UpdateState
  /** The focused workspace: the one the board shows; null when none is open. */
  'workspace.get'(): Workspace | null
  /** Every open workspace, oldest first. */
  'workspace.list'(): Workspace[]
  /**
   * Every open workspace, oldest first, with what the rail shows: whether an agent is working in it and how many of its
   * tickets need you. Read from stored state, so it is right at launch before agents are back.
   */
  'workspace.summaries'(): WorkspaceSummary[]
  /**
   * Opens the repository as a workspace and focuses it. A new workspace's base branch is the one given in the options,
   * else the repo's default branch (origin/HEAD, then main or master), else the checked-out branch. A repo that is open
   * already is returned as it is, and focused; a removed one comes back with its board.
   */
  'workspace.open'(repoPath: string, options?: OpenWorkspaceOptions): Workspace
  /** Whether the folder can open as a workspace, and if not, why (a rejection carries only text, so the reason comes here). */
  'workspace.check'(repoPath: string): FolderReadiness
  /**
   * What a first commit of the folder's files would include: counts, top-level entries, and warnings for likely secrets
   * and large or generated folders. Only for a folder without a repository or without commits. Changes nothing.
   */
  'workspace.previewSetup'(repoPath: string): SetupPreview
  /**
   * After the user confirmed:  when there is no repository, a first commit (of the files, or empty), then opens
   * the workspace. A missing git identity or a detached HEAD is refused with what to run. Never sets git's configuration,
   * adds a remote or pushes. Only the renderer can reach it: the agent intake has no way to make Mainbus commit.
   */
  'workspace.prepare'(repoPath: string, options: PrepareOptions): Workspace
  /** Makes the workspace the focused one, which is remembered. Unknown or removed ids are refused. */
  'workspace.focus'(id: string): Workspace
  /**
   * Removes the workspace from Mainbus; never deletes the repo. Refused while any of its agents is open, or while a ticket's
   * folder has uncommitted changes. `keptFolders` are ticket folders that could not be removed and were left as they are.
   */
  'workspace.remove'(id: string): { keptFolders: string[] }
  /**
   * The switch "Open a PR when a ticket reaches Review". Like Retry below, only the renderer can reach it:
   * the agent intake (pipe, CLI, MCP) has no way to make Mainbus push.
   */
  'workspace.setOpenPrOnReview'(on: boolean, workspaceId?: string): Workspace
  /** The workspace's local branches, and whether its base branch is on origin (read locally, no network). */
  'workspace.branches'(workspaceId?: string): WorkspaceBranches
  /**
   * Changes the workspace's base branch: new tickets, freshness, base-branch tests, merges and new pull requests use it.
   * Existing tickets keep their branches, and their open pull requests are not retargeted. A branch that doesn't exist
   * locally is refused. Renderer only, like the switch below.
   */
  'workspace.setBaseBranch'(branch: string, workspaceId?: string): Workspace
  /** How Merge… merges a pull request: a merge commit (the default), a squash or a rebase. Renderer only, like the switch above. */
  'workspace.setMergeMethod'(method: MergeMethod, workspaceId?: string): Workspace
  /**
   * "Save investigation reports in the repo" and its folder; what is left out stays as it is. A folder that leaves the
   * repo is refused with the reason. Like the switch above, only the renderer can reach it.
   */
  'workspace.setReportSettings'(settings: ReportSettingsInput, workspaceId?: string): Workspace
  /**
   * The workspace's rail tile: a short label (1 to 3 characters, unique among the open workspaces) and a colour from
   * the palette. What is left out stays as it is; null clears it back to the automatic value. A label another open
   * workspace shows is refused with the reason. Renderer only, like the switch above.
   */
  'workspace.setRailBadge'(badge: RailBadgeInput, workspaceId?: string): Workspace
  /**
   * "Unattended: tickets at once": how many of the workspace's tickets unattended mode keeps working at once. A whole number
   * from 1 to "Agents running at once" (default 1); anything else is refused with the reason. Renderer only, like the switch above.
   */
  'workspace.setUnattendedAtOnce'(n: number, workspaceId?: string): Workspace
  /**
   * "Archive Done tickets after": null (Off, the default) or 7, 14, 30 or 90 days; anything else is refused. Choosing a
   * number sweeps the workspace at once; after that the sweep runs at start-up and daily. Renderer only, like the switch above.
   */
  'workspace.setAutoArchiveDays'(days: ArchiveAgeDays | null, workspaceId?: string): Workspace
  /**
   * The setup command Mainbus runs in each new ticket folder, and its timeout in minutes; what is left out stays as it is.
   * A command with a line break, or a timeout outside 1 to 60, is refused with the reason. The command runs outside the
   * agents' permissions, so only the renderer can reach this.
   */
  'workspace.setSetupSettings'(settings: SetupSettingsInput, workspaceId?: string): Workspace
  /**
   * The workspace's test commands, run on the newest base branch to learn which failures are already there; an empty list
   * turns that off. A refused list throws with the reason. The commands run outside the agents' permissions, so only the
   * renderer can reach this.
   */
  'workspace.setTestCommands'(commands: TestCommand[], workspaceId?: string): Workspace
  /** The last base-branch test run, its known failures, and whether a run is under way or waiting for agents to finish. */
  'workspace.baseTests'(workspaceId?: string): BaseTestsView
  /** Runs the test commands on the newest base branch now, whatever the agents are doing; returns once the run is queued. Renderer only. */
  'workspace.runBaseTests'(workspaceId?: string): void
  /** Whether the GitHub CLI is installed and signed in; never any of its output. */
  'github.check'(workspaceId?: string): GhStatus
  /** The tickets of the workspace (the focused one unless given). */
  'board.get'(workspaceId?: string): {
    tickets: BoardTicket[]
    /** The workspace's Needs you inbox, oldest first: the one list every needs-you count comes from. */
    needsYou: NeedsYouItem[]
    /** How many archived tickets the board leaves out. */
    archived: number
    /** The newest sweep or bulk archive whose notice is still open ("Restore all archived by this"); null when none. */
    archiveNotice: ArchiveBatch | null
    /** What Unattended allowed on its own: the times of the last hour's approvals (newest first) and how many there are in all. */
    approved: { recent: string[]; total: number }
  }
  /** How many of the workspace's Done tickets reached Done more than `days` days ago and aren't archived: the bulk action's confirmation. Renderer only. */
  'archive.countOlder'(days: ArchiveAgeDays, workspaceId?: string): number
  /** Archives every Done ticket that reached Done more than `days` days ago, as one batch; null when there were none. Renderer only. */
  'archive.olderThan'(days: ArchiveAgeDays, workspaceId?: string): ArchiveBatch | null
  /** Restores the tickets the batch archived (and only those); returns how many came back. Renderer only. */
  'archive.restoreBatch'(batchId: string): number
  /** Closes the batch's notice without restoring anything. Renderer only. */
  'archive.closeNotice'(batchId: string): void
  /** One ticket as the board shows it, archived or not: how the app opens a ticket that isn't on the board. */
  'ticket.view'(id: string): BoardTicket
  /**
   * The workspace's Done tickets, on the board or archived (`scope`, default both), newest finished first, `limit` at a
   * time (default 50). `before` is the last row of the previous page. `total` counts every match, paging ignored;
   * `labels` are the distinct labels of the workspace's Done tickets, whatever the filters. Renderer only.
   */
  'finished.list'(
    opts: {
      scope?: 'board' | 'archived' | 'all'
      query?: string
      owner?: 'mine' | 'agents'
      outcome?: 'done' | 'wont_do'
      kind?: TicketKind
      label?: string
      /** ISO time, inclusive. */
      finishedFrom?: string
      /** ISO time, exclusive. */
      finishedTo?: string
      before?: { finishedAt: string; number: number }
      limit?: number
    },
    workspaceId?: string
  ): { tickets: FinishedTicket[]; total: number; labels: string[] }
  /**
   * The user's own ticket: a source can only come in through agent intake. `attachments` are images to attach to it,
   * checked before the ticket is created: one that can't be attached creates nothing.
   */
  'ticket.create'(
    i: Omit<NewTicketInput, 'workspaceId' | 'source' | 'via' | 'intentAdded' | 'agentContext' | 'runSettings'> & {
      attachments?: NewAttachment[]
      /** The name of one of the workspace's presets: the ticket starts with its run settings. Refused for an unknown name or an Investigate ticket. */
      preset?: string
    },
    workspaceId?: string
  ): Ticket
  /**
   * Attaches an image to the ticket: a PNG, JPEG, GIF or WebP (by its leading bytes), at most 10 MB, at most 20 per
   * ticket; anything else is refused with a plain reason. A ticket's working agent is told in a message. Only the renderer can reach these.
   */
  'attachment.add'(ticketId: string, name: string, bytes: Uint8Array): Attachment
  /** Removes the attachment and its file; a ticket's working agent is told. Nothing happens when it is already gone. */
  'attachment.remove'(id: string): void
  /** The ticket's attachments, oldest first. */
  'attachment.list'(ticketId: string): Attachment[]
  /** The image as a data URL: the renderer's only way to an attachment's file. */
  'attachment.data'(id: string): string
  'ticket.update'(id: string, p: TicketPatch): Ticket
  /** Replaces the ticket's blockers (ids of tickets in its workspace) at any time; a cycle or another workspace's ticket is refused. Only the renderer can reach it. */
  'ticket.setBlockedBy'(id: string, blockerIds: string[]): Ticket
  'ticket.appendIntent'(id: string, text: string): Ticket
  /**
   * Puts every field the orchestrator's edit changed back as it was, and removes the intent entries that edit appended.
   * Refused, with the reason, when the ticket changed or started since, or the edit is already undone. Only the renderer can reach it.
   */
  'ticket.undoEdit'(editId: string): TicketEdit
  /**
   * Puts the column back in the order before the orchestrator's reorder. Refused, with the reason, when the column changed
   * since or the reorder is already undone. Only the renderer can reach it.
   */
  'ticket.undoReorder'(reorderId: string): TicketReorder
  /** Moving to done can answer 'dirty': the worktree has uncommitted work and the ticket stays where it was. */
  'ticket.move'(id: string, c: Column, before?: string | null): 'moved' | 'dirty' | 'asked'
  /**
   * The Move and stop of the ticket view's dialog: stops the ticket's open run, then moves it, as one step. A plain `ticket.move`
   * of such a ticket is refused. 'dirty' (uncommitted work) stops nothing. If the stop worked but the move failed, it throws
   * and says so. Reached only from the app, never by the orchestrator.
   */
  'ticket.moveAndStop'(id: string, c: Column, before?: string | null): { outcome: 'moved' | 'dirty' | 'asked'; stopped: boolean }
  /**
   * Closes the ticket as Won't do: moves it to Done and records that it was dropped, with an optional reason. Done tickets can
   * be marked too (or have the reason changed). `releaseDependents` stops the open tickets it blocks from being blocked by it.
   * A ticket with an open run needs `stopRun`, which stops it first; with uncommitted work in its folder nothing is stopped
   * and the answer is 'dirty' (`stopped` says whether the run had already been stopped). 'asked': its folder needs a question
   * answered first, and the answer closes it this way. Reached only from the app, never by the orchestrator.
   */
  'ticket.wontDo'(
    id: string,
    opts?: { reason?: string; releaseDependents?: boolean; stopRun?: boolean }
  ): { outcome: 'moved' | 'dirty' | 'asked'; stopped: boolean }
  /**
   * What deleting the ticket for good would remove and leave, for the Delete dialog's second step. Reached only from the app.
   */
  'ticket.deletePreview'(id: string): DeletePreview
  /**
   * Deletes the ticket for good, from inside the Delete dialog. Refused with a run open; a ticket that has run needs its number
   * typed; `releaseDependents` must be exactly the tickets it blocks now ('dependents_changed' otherwise, nothing done).
   * 'dirty' and 'leftover' change nothing and ask: the dialog repeats with `discardUncommitted` or `deleteLeftover`. Reached only
   * from the app, never by the orchestrator, a proposal, the CLI or MCP.
   */
  'ticket.delete'(
    id: string,
    opts: { typedNumber?: number; releaseDependents: string[]; discardUncommitted?: boolean; deleteLeftover?: boolean }
  ): { outcome: 'deleted'; number: number } | { outcome: 'dirty' } | { outcome: 'leftover'; found: LeftoverFound } | { outcome: 'dependents_changed' }
  /** The tickets deleted for good (id and number only), so "#N" links to them can say "deleted". */
  'ticket.deletedIds'(): { id: string; number: number; workspaceId: string }[]
  /**
   * Moves a ticket within its column, Backlog or Ready: just above the ticket `before`, or to the bottom when null.
   * Refused when the ticket is in another column, or `before` isn't in the same column. Not a move: nothing else changes.
   */
  'ticket.reorder'(id: string, before: string | null): void
  /**
   * Holds the ticket, optionally until a date (ISO, in the future): unattended mode and start proposals leave it
   * alone. It doesn't touch a running agent. A held ticket keeps its hold and takes the new date and reason.
   */
  'ticket.hold'(id: string, opts?: HoldOptions): Hold
  /** Releases the ticket's hold; nothing happens when it has none. */
  'ticket.unhold'(id: string): void
  /**
   * Archives Done tickets: they leave the board and the orchestrator's default list, and stay Done everywhere else
   * (blockers, reports, usage). If any isn't Done, it refuses and archives none.
   */
  'ticket.archive'(ids: string[]): void
  /** Puts archived tickets back in Done on the board. */
  'ticket.unarchive'(ids: string[]): void
  /**
   * Saves the run settings every start of the ticket uses unless it chooses its own; null clears them, back to the
   * lineup's defaults. Only while the ticket is in Backlog or Ready with no run open.
   */
  'ticket.setRunSettings'(id: string, settings: RunSettingsInput | null): Ticket
  /**
   * Marks the ticket as the user's own ('human': no agent ever starts on it) or hands it to agents. Refused while a run is
   * open (queued or paused included) and in Done. Saved run settings are kept: ignored while it is the user's, back in force
   * when handed to agents. Records an Activity entry; setting the owner it already has changes nothing.
   */
  'ticket.setOwner'(id: string, owner: TicketOwner): Ticket
  /**
   * The title and spec the Promote dialog starts with for an Investigate ticket's report: the ticket's title and a
   * spec drafted from the report (`drafted`), or the report itself when that failed. Refuses a ticket that can't be promoted.
   */
  'ticket.draftPromotion'(id: string): { title: string; spec: string; drafted: boolean }
  /**
   * Promotes the Investigate ticket's report: a new Change ticket in Ready with the same intent, this title and
   * spec, and the report attached; the original moves to Done. Changes nothing if the original can't move to Done.
   */
  'ticket.promote'(id: string, fields: { title: string; spec: string }): Ticket
  /** Retry: pushes the branch of a ticket in Review again and opens its PR if it has none. Never forces. */
  'ticket.openPr'(id: string): void
  /**
   * "Save report to repo": writes and commits an Investigate ticket's report in Review again, after a failure, then
   * pushes and opens its PR when the workspace asks for that. Only the renderer can reach it.
   */
  'ticket.saveReport'(id: string): void
  /**
   * "Run setup again": runs the workspace's setup command in the ticket's folder, while no role is working. The result
   * lands in the ticket's thread. Only the renderer can reach it.
   */
  'ticket.runSetup'(id: string): void
  /**
   * "Update from main": ends the ticket's open run, if any, and starts an Implementer-only run that merges the newest base
   * into the branch. Refused unless the branch is behind and no role is working. Only the renderer can reach it.
   */
  'ticket.updateFromMain'(id: string): void
  /**
   * What Merge… would do to a ticket in Review, or why it can't: through its pull request on GitHub, or, with no remote or
   * no pull request, into the local base branch. Changes nothing. Only the renderer can reach it.
   */
  'ticket.mergePreview'(id: string): MergePreview
  /**
   * Merge…: merges the ticket's pull request (gh, the workspace's merge method) or its branch into the local base, then
   * moves it to Done unless `moveToDone` is false. Works the plan out again and refuses, changing nothing, if it differs
   * from `expect`, the one the user saw. Only the renderer can reach it, and the orchestrator can only propose it.
   */
  'ticket.merge'(id: string, opts: MergeOptions & { expect: MergePlan }): MergeOutcome
  /** Where the ticket's time went, per run and role, from its stored events. */
  'ticket.time'(ticketId: string): TicketTime
  /**
   * The ids of the workspace's tickets that reached Review, newest first: the newest `last` (10 by default, at most 50), or
   * all of those between the days `since` and `until` (YYYY-MM-DD), with no maximum.
   */
  'workspace.timeReportTickets'(opts: { last?: number; since?: string; until?: string }, workspaceId?: string): string[]
  /**
   * Where each ticket's time went, in the order given, so a long time report can be loaded in batches. At most 50 ids;
   * tickets of other workspaces are left out.
   */
  'workspace.ticketTimes'(ticketIds: string[], workspaceId?: string): TimedTicket[]
  /** Every run of the ticket, oldest first: their events, and the runs themselves (for each event's role). */
  'thread.get'(ticketId: string): { events: StoredEvent[]; decisions: Decision[]; runs: ThreadRun[] }
  /**
   * Runs the ticket through its lineup, as a new ticket run. `roleIds` picks the roles to run (in lineup order);
   * without it every role runs. Rejects an empty list or an id that isn't in the lineup.
   */
  'agent.start'(ticketId: string, opts?: StartOptions): void
  'agent.send'(ticketId: string, text: string): void
  'agent.stop'(ticketId: string): void
  'agent.continue'(ticketId: string): void
  /** Interrupts the active role and stops its process; the run stays open, Paused, until Resume. */
  'agent.pause'(ticketId: string): void
  /** Resumes a role the user paused, in the same session, with "Continue.". */
  'agent.resume'(ticketId: string): void
  /**
   * Ends the active role as handed off, with a handoff summary Mainbus generates from its log, and starts the
   * next ticked role; on the last role the ticket goes to Review. Like Pause and Resume, only the renderer can reach it.
   */
  'agent.skip'(ticketId: string): void
  /** Answers a pending decision from `via`; a decision already answered (from anywhere) is refused and nothing is delivered. */
  'decision.answer'(id: string, a: DecisionAnswer, via: CardVia): void
  /**
   * Later…: puts a pending decision off until `until` (ISO, in the future) through a hold on it. It leaves Needs you
   * and can still be answered; on its date it is pending again. Refuses a decision that isn't pending.
   */
  'decision.defer'(id: string, until: string): Decision
  /** Brings a deferred decision back now; refuses one that isn't deferred. */
  'decision.bringBack'(id: string): void
  /** The workspace's lineup of that kind (Change unless given), first role first. */
  'lineup.get'(lineup?: Lineup, workspaceId?: string): LineupRole[]
  /**
   * Replaces the whole lineup of that kind (Change unless given), in order. Rejects, with a message for the settings screen, a lineup with no
   * roles, an empty or duplicate name, or a hand-back to a role that isn't earlier in the lineup.
   */
  'lineup.save'(roles: LineupRoleInput[], lineup?: Lineup, workspaceId?: string): LineupRole[]
  /** The workspace's presets of run settings for the Change lineup, first first. */
  'preset.list'(workspaceId?: string): LineupPreset[]
  /**
   * Adds a preset (no id) or replaces the one with that id, renaming it if the name changed. The settings are checked against the
   * Change lineup. Rejects a blank, long or taken name, and settings that don't fit the lineup, with a message for the settings screen.
   */
  'preset.save'(preset: LineupPresetInput, workspaceId?: string): LineupPreset
  /** Removes the preset. Tickets that used it keep their settings. */
  'preset.remove'(id: string): void
  'allowRules.list'(workspaceId?: string): AllowRule[]
  'allowRules.remove'(id: string): void
  /** How agents run the mainbus CLI and MCP server of this app; null when not known (tests). */
  'agents.launcher'(): AgentLauncher | null
  /**
   * Sets up the `mainbus` command of a macOS app outside the stable build (~/.local/bin/mainbus) and answers with the
   * launcher afterwards. Rejects where the app can't, and for a `mainbus` there that Mainbus didn't write. Only the
   * renderer can reach it.
   */
  'agents.installCommand'(): AgentLauncher
  /** The app's global settings. */
  'settings.get'(): AppSettings
  /**
   * "Agents running at once": a whole number from 1 to 10. Lowering it stops no running agent; new starts queue until
   * fewer are running than the new number. Only the renderer can reach it.
   */
  'settings.setMaxAgents'(n: number): AppSettings
  /** "When I close the window": 'tray' keeps Mainbus running while agents are open, 'quit' always quits. Only the renderer can reach it. */
  'settings.setWhenClosed'(v: WhenClosed): AppSettings
  /** "Let the orchestrator read web pages": whether it may use WebFetch and WebSearch. Takes effect at its next tool call. Only the renderer can reach it. */
  'settings.setOrchestratorWebAccess'(on: boolean): AppSettings
  /**
   * "Review finished tickets for follow-ups": `on` turns the orchestrator's review of tickets that reach Done on or off, and
   * `waitMinutes` (a multiple of 0.5 from 1 to 30) is how long it waits after the last one. Only the renderer can reach it.
   */
  'settings.setReviewDone'(v: { on?: boolean; waitMinutes?: number }): AppSettings
  /**
   * "Ticket folders location": where new tickets' worktrees, scratch folders and base-test folders are made; null (or an empty
   * string) is the data home. Checks the folder (absolute local path, can be created and written, not inside a repository) and
   * rejects with a message when it fails; `warning` is set when the paths would be long. Applies to new tickets only.
   * Only the renderer can reach it.
   */
  'settings.setTicketFoldersLocation'(location: string | null): { settings: AppSettings; warning: string | null }
  /**
   * The orchestrator's model: the latest Fable, Opus or Sonnet that the user's `claude` offers. Rejects a family it doesn't
   * offer. Applies from its next turn, in the same conversation. Only the renderer can reach it.
   */
  'settings.setOrchestratorModel'(family: OrchestratorFamily): AppSettings
  /** The orchestrator's effort, low to max. Applies from its next turn, in the same conversation. Only the renderer can reach it. */
  'settings.setOrchestratorEffort'(effort: Effort): AppSettings
  /** "Developer features": on or off. Applied live, through a developer.changed event. Only the renderer can reach it. */
  'settings.setDeveloperFeatures'(on: boolean): AppSettings
  /** "Theme": a theme id. Applied live, through a theme.changed event. Only the renderer can reach it. */
  /** "Tell me when a new version is out". */
  'settings.setUpdateNotice'(on: boolean): AppSettings
  'settings.setTheme'(v: ThemeId): AppSettings
  /** "Voice input": changes the given settings; rejects an unknown model or language. Applied live, through a voice.changed event. Only the renderer can reach it. */
  'settings.setVoice'(patch: Partial<VoiceSettings>): AppSettings
  /** Whether each voice model is on disk, and the progress of one being downloaded. Only the renderer can reach it. */
  'voice.models'(): VoiceModelStatus[]
  /** Downloads the model once, from its pinned address, into the data folder; resolves when it is installed. Only called after the user agrees. */
  'voice.downloadModel'(id: VoiceModelId): VoiceModelStatus[]
  /** Stops the model's download and removes what was fetched. */
  'voice.cancelDownload'(id: VoiceModelId): VoiceModelStatus[]
  /** Deletes the downloaded model. */
  'voice.removeModel'(id: VoiceModelId): VoiceModelStatus[]
  /**
   * Unattended mode: works through Ready one ticket at a time. Only the renderer can reach these: the agent
   * intake (pipe, CLI, MCP) has no way to switch it on. Each workspace has its own, remembered across a restart; the focused workspace unless given.
   */
  'unattended.get'(workspaceId?: string): UnattendedState
  'unattended.set'(on: boolean, workspaceId?: string): UnattendedState
  /** What Unattended mode allowed on its own in the workspace, newest first, `limit` at a time (default 50); `before` is the last row of the previous page. `total` counts the filtered rows; `tickets` lists every ticket in the log. Read-only; renderer only. */
  'unattended.approvals'(
    opts: { ticketId?: string; before?: { at: string; id: string }; limit?: number },
    workspaceId?: string
  ): { approvals: AutoApproval[]; tickets: ApprovalTicket[]; total: number }
  /** The usage limit state: ok, a warning near the limit, or limited. Only the renderer can reach these. */
  'usage.get'(): UsageState
  /** Resume now: ends the usage-limited state early and resumes the paused agents in the order they were paused. */
  'usage.resumeNow'(): void
  /** Whether the Claude login works. Only the renderer can reach these. */
  'login.get'(): LoginState
  /** "I've signed in": checks the login now; when it works the paused agents resume. Gives the state afterwards. */
  'login.recheck'(): LoginState
  /**
   * The orchestrator: one conversation for the whole app, which only reads. Like unattended mode, only the
   * renderer can reach it. `get` gives every run's events and its status.
   */
  'orchestrator.get'(): OrchestratorThread
  /** The tickets with these numbers, in these workspaces, that exist: for the `#12` links in the orchestrator's text. */
  'ticket.lookup'(refs: { workspaceId: string; number: number }[]): TicketLookup[]
  /** Which of the file paths in the orchestrator's text are files inside a workspace or a ticket folder, and what can be done with them. */
  'files.resolve'(paths: string[], workspaceId?: string): FileInfo[]
  /** A small image file as a data URL; null when it isn't one, is too big, or is outside the workspaces and ticket folders. */
  'files.preview'(path: string): string | null
  /** Opens a file with its default app when that is safe (images, text, PDF); otherwise shows it in its folder. */
  'files.open'(path: string): void
  /** Shows a file in its folder. */
  'files.reveal'(path: string): void
  /** What the orchestrator's turns used, over all its runs; null when none was recorded. */
  'orchestrator.usage'(): UsageTotals | null
  /** The model and effort its next turn uses, the models the setting offers, and a notice when the saved one isn't offered. */
  'orchestrator.model'(): OrchestratorModelState
  /**
   * The models offered for agents' roles, as every select shows them: the latest Fable when the user's `claude` offers
   * one, then Opus, Sonnet and Haiku, labelled with their versions; the bare aliases when its list can't be read.
   */
  'models.list'(): ModelOption[]
  /**
   * Starts the conversation on the first message, or resumes it after a restart. `images` go with it (at most 5,
   * checked like attachments); a message with neither text nor images is rejected. `mentions` are the ids of
   * the workspaces the user picked from the @ list; `@name` typed by hand is resolved by the engine.
   * While a turn is running (or messages are already queued) the message is queued instead: it is sent as a turn of its
   * own, in order, once the turn ends, and never reaches the turn under way.
   */
  'orchestrator.send'(text: string, images?: NewAttachment[], mentions?: string[]): void
  /** Changes the words of a queued message (its images and picked mentions stay); rejected once it was sent. */
  'orchestrator.editQueued'(id: string, text: string): void
  /** Takes a message out of the queue; rejected once it was sent. */
  'orchestrator.removeQueued'(id: string): void
  /** Interrupts the turn under way (if any) and sends this queued message at once; the rest follow in order. */
  'orchestrator.sendQueuedNow'(id: string): void
  /** An image sent to the orchestrator, as a data URL: the renderer's only way to its file. */
  'orchestrator.image'(id: string): string
  /** Interrupts the turn under way; the conversation goes on with the next message. */
  'orchestrator.stop'(): void
  /**
   * The user dragged a Backlog or Ready card into In progress: stores a start proposal for it (the whole lineup),
   * with no orchestrator turn. Returns the pending proposal; an existing pending start for the ticket is returned
   * as it is. Only the renderer can reach it.
   */
  'ticket.proposeStart'(ticketId: string): Proposal
  /**
   * The user pressed Replace… on a ticket with an open run: stores a replace proposal for its active role, with no
   * orchestrator turn and no stuck episode needed. Returns the pending proposal, which the orchestrator panel shows;
   * one already pending for the ticket is returned as it is. Only the renderer can reach it.
   */
  'ticket.proposeReplace'(ticketId: string): Proposal
  /**
   * The orchestrator's proposals, decided once only. Confirm carries it out: as proposed, or with the user's
   * `override` (validated like the proposal). A failure while carrying it out comes back as a failed proposal.
   */
  'proposal.confirm'(id: string, override?: unknown): Proposal
  'proposal.reject'(id: string): Proposal
}

export type CommandName = keyof EngineCommands

export type CommandArgs<K extends CommandName> = Parameters<EngineCommands[K]>
export type CommandResult<K extends CommandName> = ReturnType<EngineCommands[K]>

/** What the preload exposes as `window.mainbus`. */
export interface MainbusApi {
  /** The OS the app runs on (`process.platform`), for wording that differs by platform. */
  platform: string
  /** The OS display language ("de-DE"), which dates are formatted in; Chromium's own locale is always en-US when packaged. */
  systemLanguage?: string
  invoke<K extends CommandName>(command: K, ...args: CommandArgs<K>): Promise<CommandResult<K>>
  /** Subscribes to engine events; returns the unsubscribe function. */
  on(listener: (e: EngineEvent) => void): () => void
  /** Shows the native folder picker. Resolves to the chosen folder, or null when the user cancels. */
  openFolder(): Promise<string | null>
  /** Subscribes to the main process asking the app to show a ticket or the Needs you column; returns the unsubscribe function. */
  onNavigate(listener: (nav: AppNavigation) => void): () => void
}

/** The window's process argument that carries `MainbusApi.systemLanguage` to the preload, followed by the language. */
export const SYSTEM_LANGUAGE_ARG = '--mainbus-system-language='

/** The IPC channels between the preload and the main process. */
export const INVOKE_CHANNEL = 'engine:invoke'
export const EVENT_CHANNEL = 'engine:event'
export const OPEN_FOLDER_CHANNEL = 'dialog:openFolder'

/** The channel on which the main process tells the renderer to show something (a toast or the tray was clicked, or the application menu's Settings). */
export const NAVIGATE_CHANNEL = 'app:navigate'

/** Where the main process asks the renderer to go. `needsYou` shows the board and its Needs you inbox. */
export type AppNavigation =
  | { to: 'ticket'; workspaceId: string; ticketId: string }
  | { to: 'needsYou'; workspaceId: string | null }
  | { to: 'appSettings' }

/** The `name` of the error thrown by agent commands when Claude is not set up. Electron keeps it in the rejection's message. */
export const SETUP_REQUIRED = 'SetupRequiredError'

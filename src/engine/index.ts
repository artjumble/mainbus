import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  SETUP_REQUIRED,
  TICKET_LOOKUP_MAX,
  type BaseBranchChoice,
  type BoardTicket,
  type CommandArgs,
  type CommandName,
  type CommandResult,
  type EngineEvent,
  type OpenWorkspaceOptions,
  type TicketLookup
} from '../shared/api'
import type { DraftColumn } from '../shared/proposals'
import type { NeedsYouItem } from '../shared/needsYou'
import {
  checkUnattendedAtOnce,
  LINEUPS,
  TEST_RESULT_FORMATS,
  type AgentLauncher,
  type ClaudeSetup,
  type Column,
  type Lineup,
  type LineupRole,
  type RunSettings,
  type RunSettingsInput,
  type StartOptions,
  type StuckEpisode,
  type Ticket,
  type TicketEdit,
  type TicketReorder,
  type TicketOwner,
  type TicketRef,
  type Workspace
} from '../shared/domain'
import { agentsMayAct, lanesFor, yoursText } from '../shared/owner'
import { applyRunSettings, checkRunSettings, findPreset, presetNames, presetRunSettings, sameRunSettings } from '../shared/runSettings'
import { openDb } from './db/open'
import { realClock, type Clock } from './holds/clock'
import { HoldService } from './holds/holds'
import { runCommand, type CommandRunner } from './git/command'
import type { GitRunner } from './git/git'
import { checkGit } from './git/checkGit'
import { UpdateCheck } from './updates/updateCheck'
import { baseChoiceWarning } from '../shared/baseBranch'
import { branchExists, currentBranch, defaultBranch, hasOrigin, workspaceBranches, listBranches } from './git/baseBranch'
import { checkFolder, notReadyMessage, prepareFolder, previewSetup, WorkspaceNotReadyError } from './git/folderSetup'
import { PullRequestPublisher } from './git/pullRequests'
import { ReportFileSaver } from './git/reportFiles'
import { slugify } from './git/slug'
import { BranchFreshnessChecker } from './git/freshness'
import { BranchMerger, refusalText } from './git/merge'
import { RAIL_COLORS, labelKey, railLabelProblem, railLabels } from '../shared/railBadge'
import { MERGE_METHODS, samePlan, type MergeOptions, type MergeOutcome, type MergePlan, type MergePreview } from '../shared/merge'
import { WorktreeManager, type RemoveDir } from './git/worktrees'
import { BaseTestMonitor, type BaseTestMonitorDeps } from './baseline/monitor'
import { BaselineWorktrees } from './baseline/folder'
import { FreshnessMonitor, type FreshnessMonitorDeps } from './freshness/monitor'
import { LOCKFILES, updateInstructions, updateRoleOf } from './freshness/update'
import { Files, type FileShell } from './files'
import { orchestratorFolder, scratchPathFor, ticketFoldersFor, ticketPathsFor, type HomePaths } from './home'
import { checkTicketFoldersLocation } from './ticketFolders/location'
import { Attachments, type AttachmentWithPath } from './attachments/attachments'
import { createIntakeHandler, type IntakeHandler } from './intake/methods'
import { BOARD_COLUMNS, blockPlacement, compareRank, isRanked, placement, type BlockPlace } from '../shared/boardOrder'
import { COLUMNS, createReadTools } from './orchestrator/readTools'
import { reachedTicketIds, ticketTimeFor, timedTickets, TIME_REPORT_BATCH_MAX } from './time/report'
import type { AnsweredDecision } from './orchestrator/answeredBlock'
import type { ReleasedHold } from './orchestrator/releasedHoldsBlock'
import type { ResurfacedDecision } from './orchestrator/resurfacedBlock'
import type { StuckReport } from './orchestrator/stuckBlock'
import { OrchestratorImages } from './orchestrator/images'
import { OrchestratorSession } from './orchestrator/session'
import { OrchestratorModels } from './orchestrator/models'
import { modelOptions, setModelOptions } from '../shared/models'
import { familyName, isOrchestratorFamily, type OrchestratorModelState } from '../shared/orchestratorModel'
import { ProposalInvalid, type TicketToCreate } from './proposals/kind'
import { nextUpOf, type ReorderInput } from './tickets/reorder'
import type { NewTicketReorder } from './store/ticketReorders'
import type { BatchItem } from 'drizzle-orm/batch'
import { insertDependencyStatements, replaceDependencyStatements } from './store/dependencies'
import { checkBlockers } from './tickets/dependencies'
import { finishDeletions, locateTicketFiles } from './tickets/deletionFiles'
import { notDoneYetText, openBlockers } from '../shared/dependencies'
import type { UnblockedTicket } from './orchestrator/unblockedBlock'
import { WakeScheduler } from './orchestrator/wakes'
import type { OpenDecision, OpenTickets, WakeItem } from './orchestrator/wakeDigest'
import { doneReviewOf } from './orchestrator/doneReview'
import type { Wake, WakeKind } from './store/wakes'
import { createProposalService, type ProposalService } from './proposals/service'
import { ProcessSweeper } from './processes/sweep'
import { createSetupCommandRunner, type SetupCommandRunner } from './setup/setupCommand'
import { railCounts } from './state/railCounts'
import { needsYouItems } from './state/needsYou'
import { ArchiveSweeper, archiveCutoff, type ArchiveSweeperDeps } from './archive/sweeper'
import { StuckDetector, realTimer, type StuckDetectorDeps } from './stuck/detector'
import { headCommit, newestChange } from './stuck/files'
import { firedAgainAfterRedirect } from './stuck/ladder'
import { TicketRunner, SKIP_SUMMARY_MS, type RunExpectation } from './runner/ticketRunner'
import { draftPromotionSpec, whyNotPromotable, withReportFile } from './tickets/promote'
import { planEdit, whyNotEditable, type EditInput } from './tickets/edit'
import { EditChangedError } from './store/ticketEdits'
import { ticketFields } from './tickets/validate'
import { UnattendedMode, type KeepAwake } from './runner/unattended'
import { orchestratorUsage } from '../shared/usageTotals'
import { UsageGate, usageHooks } from './runner/usageGate'
import { LoginGate } from './runner/loginGate'
import { resolveClaude, type ExecFn } from './runtime/resolveClaude'
import type { AgentRuntime } from './runtime/types'
import { createRepos } from './store'
import { createVoiceModels } from './voice/models'
import { VOICE_MODELS, type VoiceModelSpec } from '../shared/voice'

/** Thrown by agent commands when Claude Code isn't set up (no usable `claude` binary, or not logged in). */
export class SetupRequiredError extends Error {
  constructor(message = 'Claude Code is not set up: install it and log in, then restart Mainbus') {
    super(message)
    this.name = SETUP_REQUIRED
  }
}

const archiveDays = z.union([z.literal(7), z.literal(14), z.literal(30), z.literal(90)])

export interface EngineConfig {
  paths: HomePaths
  migrationsDir: string
  /** The app's version, recorded in the database when it migrates it. */
  appVersion?: string
  /** Null when setup is incomplete: agent commands then throw SetupRequiredError. */
  runtime: AgentRuntime | null
  git: GitRunner
  exec: ExecFn
  /** Runs `git push` and `gh` for pull requests; tests pass a fake gh. Defaults to running them for real. */
  commands?: CommandRunner
  /** Finds and ends the processes an agent leaves running; tests pass one with a fake process table. */
  processes?: ProcessSweeper
  /**
   * Deletes a folder and everything in it (ticket scratch folders). The app passes one built on Electron's
   * original-fs: Electron's own fs treats a .asar file as a folder, and deleting an agent's node_modules\electron
   * through it never finishes. By default fs.rm, which is right outside Electron (the CLI, tests).
   */
  removeDir?: RemoveDir
  /** Runs the workspace's setup command in a new ticket folder; tests pass a fake. By default the real thing, ending its processes with the sweeper above. */
  setupCommands?: SetupCommandRunner
  /** Shown in the Connect agents settings; asked each time, since the launcher can appear while the app runs. */
  launcher?: () => AgentLauncher | null
  /** Sets up the `mainbus` command (a macOS app outside the stable build); without it, the app can't. */
  installAgentCommand?: () => Promise<void>
  /** Why the intake pipe couldn't be opened, if it couldn't; shown in the Connect agents settings. */
  intakeError?: () => string | null
  /** Whether the system is in its dark scheme at launch, read before nativeTheme.themeSource is set; only used to move a stored Match Windows choice to a theme. */
  systemDark?: boolean
  /** True when MAINBUS_DEVELOPER=1 turns Developer features on; read by the main process, not here. */
  developerFromEnv?: boolean
  /** Held while unattended mode is on and a ticket is working or a usage limit is waited out; the app passes Electron's powerSaveBlocker. */
  keepAwake?: KeepAwake
  /** Opens a file with its default app and shows it in its folder, for the orchestrator's file chips; the app passes Electron's shell. Without it, they do nothing. */
  fileShell?: FileShell
  /** The time and the one timer that releases holds on their date; tests (and the end-to-end tests) pass a fake. */
  clock?: Clock
  /** The stuck detector's timer, interval and file probe; tests pass fakes. By default a real timer, once a minute. */
  stuck?: Partial<Pick<StuckDetectorDeps, 'timer' | 'intervalMs' | 'newestChange' | 'headCommit'>>
  /** The automatic archive sweep's timer and interval; tests pass fakes. By default a real timer, once a day. */
  archive?: Partial<Pick<ArchiveSweeperDeps, 'timer' | 'intervalMs'>>
  /** The freshness monitor's timer and interval; tests pass fakes. By default a real timer, every five minutes. */
  freshness?: Partial<Pick<FreshnessMonitorDeps, 'timer' | 'intervalMs'>>
  /** The base-branch tests' command runner, timer and intervals; tests pass fakes. By default the real runner and a real timer. */
  baseTests?: Partial<Pick<BaseTestMonitorDeps, 'commands' | 'timer' | 'intervalMs' | 'retryMs'>>
  /** How long to wait before trying again when a usage limit has no known reset; 15 minutes by default (tests shorten it). */
  usageRetryMs?: number
  /** How long to wait between checks of the Claude login while it is expired; 5 minutes by default (tests shorten it). */
  loginCheckMs?: number
  /** How long drafting a promoted ticket's spec may take before the report stands in; as long as a skip's summary by default (tests shorten it). */
  promoteSummaryTimeoutMs?: number
  /** Downloads the voice models and asks npm for the newest version; tests pass a fake. Defaults to the global fetch. */
  fetch?: typeof fetch
  /** The app was unpacked by the npm launcher, so it says when a newer version is out. */
  npmInstall?: boolean
  /** The voice models that may be downloaded; tests pass a tiny one. */
  voiceModels?: VoiceModelSpec[]
}

export interface Engine {
  invoke<K extends CommandName>(k: K, ...args: CommandArgs<K>): Promise<CommandResult<K>>
  /** Subscribes to engine events; returns the unsubscribe function. */
  on(listener: (e: EngineEvent) => void): () => void
  /** Answers requests from local agents (the intake pipe). Creates tickets in Backlog, lists and reads them; nothing else. */
  intake: IntakeHandler
  /** Settles when restart recovery, the queue, every ticket's queued actions and every unattended mode have run their course (for tests). */
  settled(): Promise<void>
  /** Stops live agents (their runs stay resumable) and closes the database. Safe to call twice. */
  dispose(): Promise<void>
}

type Handlers = {
  [K in CommandName]: (...args: CommandArgs<K>) => CommandResult<K> | Promise<CommandResult<K>>
}

/** Stands in for a runtime when setup is incomplete. The facade stops agent commands before they reach it. */
const missingRuntime: AgentRuntime = {
  start: () => Promise.reject(new SetupRequiredError()),
  send: () => Promise.reject(new SetupRequiredError()),
  interrupt: () => Promise.reject(new SetupRequiredError()),
  stop: () => Promise.resolve(),
  summarize: () => Promise.reject(new SetupRequiredError()),
  // Never called: there is no run without a runtime.
  events: () => (async function* () {})()
}

const WORKSPACE_REQUIRED = 'Open a workspace first'

/** The lineup a request names, or an error: the renderer sends whatever it likes. */
function knownLineup(lineup: string): Lineup {
  if (!(LINEUPS as readonly string[]).includes(lineup)) throw new Error(`Unknown lineup: ${lineup}`)
  return lineup as Lineup
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** How long quitting waits for restart recovery to notice the shutdown. */
const RECOVERY_WAIT_MS = 5_000

export async function createEngine(cfg: EngineConfig): Promise<Engine> {
  const clock = cfg.clock ?? realClock
  const now = () => clock.now()
  const handle = await openDb(cfg.paths, cfg.migrationsDir, undefined, undefined, cfg.appVersion ?? null)
  try {
    const repos = createRepos(handle.db, now, { developerFromEnv: cfg.developerFromEnv ?? false })
    // Someone who had Match Windows keeps the theme they were seeing: the stored 'system' becomes their light or dark theme, once.
    await repos.settings.migrateSystemTheme(cfg.systemDark ?? false)
    const voiceModels = createVoiceModels({
      dir: cfg.paths.models,
      fetch: cfg.fetch ?? ((input, init) => globalThis.fetch(input, init)),
      manifest: cfg.voiceModels ?? VOICE_MODELS,
      emit: (e) => emit(e)
    })
    const listeners = new Set<(e: EngineEvent) => void>()
    // One unattended mode per workspace, created below once the runner they drive exists; each sees every event
    // before the listeners do.
    const modes = new Map<string, UnattendedMode>()
    let usageGate: UsageGate | null = null
    let loginGateRef: LoginGate | null = null
    let wakeSchedulerRef: WakeScheduler | null = null
    let proposalService: ProposalService | null = null
    // The runner's, once it exists: a decision put off frees its agent's slot for the queue.
    let kickQueue: (() => void) | null = null
    const emit = (e: EngineEvent): void => {
      for (const m of modes.values()) m.observe(e)
      // Wake turns that waited for the reset get their turn once the limit lifts.
      if (e.type === 'usage.changed' && e.state.kind !== 'limited') void wakeSchedulerRef?.limitLifted()
      if (e.type === 'decision.changed' && e.decision.status === 'deferred') kickQueue?.()
      // A decision answered elsewhere or deferred ends the answer proposals still waiting on it.
      if (e.type === 'decision.changed' && e.decision.status !== 'pending') {
        void proposalService?.decisionSettled(e.decision).catch(() => {})
      }
      for (const listener of [...listeners]) {
        try {
          listener(e)
        } catch {
          // One bad listener must not stop the others or the engine.
        }
      }
    }

    // News for the orchestrator's turns of its own. The session it wakes exists below; nothing fires before start().
    let orchestratorSession: OrchestratorSession | null = null
    const wakeScheduler = new WakeScheduler({
      repo: repos.wakes,
      clock,
      wake: (rows) => orchestratorSession?.wake(rows) ?? Promise.resolve(),
      busy: () => orchestratorSession?.busy ?? true,
      usageLimitedUntil: () => loginGateRef?.nextCheckAt() ?? usageGate?.limitedUntil() ?? null,
      canWake: async () => cfg.runtime !== null && (await repos.workspaces.list()).length > 0,
      doneReviewWaitMs: async () => Math.round((await repos.settings.get()).reviewDoneWaitMinutes * 60_000)
    })
    wakeSchedulerRef = wakeScheduler
    const addWake = async (workspaceId: string, kind: WakeKind, ref: string): Promise<void> => {
      // Losing the news must never break what produced it; the board still shows it.
      // A removed workspace has nobody to tell.
      if ((await repos.workspaces.get(workspaceId)) === null) return
      if (await repos.wakes.add(workspaceId, kind, ref).catch(() => false)) wakeScheduler.added()
    }

    const holds = new HoldService({
      holds: repos.holds,
      tickets: repos.tickets,
      decisions: repos.decisions,
      clock,
      emit,
      onReleasedByDate: async ({ workspaceId, hold, decision }) => {
        if (decision !== null) return addWake(workspaceId, 'resurfaced', decision.id)
        // A hold on the user's own ticket runs out quietly: nothing for an agent to do about it.
        const held = await repos.tickets.get(hold.targetId).catch(() => null)
        if (held && !agentsMayAct(held)) return
        return addWake(workspaceId, 'released_hold', hold.id)
      }
    })

    // New branches start from the newest base; the monitor (below) measures open branches against it.
    const freshnessChecker = new BranchFreshnessChecker(cfg.git, cfg.commands ?? runCommand)
    // The data home's paths, with the ticket folders (worktrees, scratch, baselines) under the "Ticket folders location" when it is set.
    // Looked up when a folder is made, so changing the setting applies to the next new ticket; tickets keep their recorded folders.
    const ticketPaths = async (): Promise<HomePaths> => ticketPathsFor(cfg.paths, (await repos.settings.get()).ticketFoldersLocation)
    // The folders holding a workspace's ticket folders: the data home's, the current location's, and where its open tickets really are.
    const ticketFoldersOf = async (ws: Workspace): Promise<string[]> => {
      const found = [ticketFoldersFor(cfg.paths, ws.slug), ticketFoldersFor(await ticketPaths(), ws.slug)]
      for (const t of await repos.tickets.list(ws.id)) if (t.worktreePath) found.push(path.dirname(t.worktreePath))
      const seen = new Set<string>()
      return found.filter((f) => {
        const key = process.platform === 'win32' ? path.resolve(f).toLowerCase() : path.resolve(f)
        return seen.has(key) ? false : (seen.add(key), true)
      })
    }
    const worktrees = new WorktreeManager(cfg.git, ticketPaths, repos.cleanups, undefined, cfg.removeDir, async (ws) => {
      const base = await freshnessChecker.newestBase(ws, { fetch: true })
      // The fetch may have moved origin/<base>: the other open tickets are measured against it now (freshness exists by the time a ticket starts).
      void freshness.refresh(ws.id, { fetch: false }).catch(() => {})
      return { ref: base.ref, notice: base.notice }
    })
    const attachments = new Attachments({
      repo: repos.attachments,
      paths: cfg.paths,
      ticket: (id) => repos.tickets.get(id),
      workspace: (id) => repos.workspaces.get(id)
    })
    const files = new Files({
      shell: cfg.fileShell ?? { openPath: async () => {}, showItem: () => {} },
      roots: async () => {
        const workspaces = await repos.workspaces.list()
        return {
          roots: [...workspaces.map((w) => w.repoPath), cfg.paths.worktrees, orchestratorFolder(cfg.paths.root)],
          repos: workspaces.map((w) => ({ id: w.id, path: w.repoPath }))
        }
      }
    })
    const orchestratorImages = new OrchestratorImages({ repo: repos.orchestratorImages, homeRoot: cfg.paths.root })
    // Read from the user's own `claude` once per launch, in the orchestrator's folder; the aliases stand in without one.
    const runtimeModels = cfg.runtime?.supportedModels?.bind(cfg.runtime)
    const orchestratorModels = new OrchestratorModels(
      runtimeModels
        ? async () => {
            const folder = orchestratorFolder(cfg.paths.root)
            await fs.mkdir(folder, { recursive: true })
            return runtimeModels(folder)
          }
        : null
    )
    const orchestratorModelState = async (): Promise<OrchestratorModelState> =>
      orchestratorModels.state(await repos.settings.get())
    const emitOrchestratorModel = async (): Promise<void> => {
      emit({ type: 'orchestrator.model', state: await orchestratorModelState() })
    }
    void orchestratorModels.load().then(() => emitOrchestratorModel().catch(() => {}))
    // The roles' models come from the same list. Every select, schema and check reads them through shared/models, so
    // whatever checks a chosen model waits for them first: a saved Fable isn't refused while the list is being read.
    const roleModelsReady = orchestratorModels.roleOptions().then((options) => {
      setModelOptions(options)
      emit({ type: 'models.changed', options: modelOptions() })
    })
    const pullRequests = new PullRequestPublisher(cfg.commands ?? runCommand)
    const merger = new BranchMerger(cfg.commands ?? runCommand)
    // Created beside the runner it drives; it reads its stored state before anything can start (see below).
    const gate: UsageGate = (usageGate = new UsageGate({
      settings: repos.settings,
      clock,
      emit,
      ...(cfg.usageRetryMs !== undefined ? { retryMs: cfg.usageRetryMs } : {}),
      runner: {
        pauseForUsageLimit: (runId) => runner.pauseForUsageLimit(runId),
        releaseLimitPaused: () => runner.releaseLimitPaused(),
        probe: () => runner.probe(),
        limitPausedCount: () => runner.limitPausedCount(),
        kickQueue: () => runner.kickQueue()
      }
    }))
    // The Claude login: checked with `claude auth status` while it is expired (the way setup checks it).
    const loginGate: LoginGate = (loginGateRef = new LoginGate({
      settings: repos.settings,
      clock,
      emit,
      check: async () => (await resolveClaude(cfg.exec)).ok,
      ...(cfg.loginCheckMs !== undefined ? { checkMs: cfg.loginCheckMs } : {}),
      runner: {
        pauseForUsageLimit: (runId) => runner.pauseForUsageLimit(runId),
        releaseLimitPaused: (text) => runner.releaseLimitPaused(text),
        limitPausedCount: () => runner.limitPausedCount()
      },
      restored: async () => {
        await wakeSchedulerRef?.loginRestored()
        await orchestratorSession?.loginRestored()
      }
    }))
    const sweeper = cfg.processes ?? new ProcessSweeper()
    const runner: TicketRunner = new TicketRunner({
      repos,
      worktrees,
      runtime: cfg.runtime ?? missingRuntime,
      now,
      emit,
      unattended: (workspaceId) => modes.get(workspaceId)?.isOn() ?? false,
      baseRef: (ws) => freshnessChecker.newestBase(ws, { fetch: false }).then((b) => b.ref),
      usage: usageHooks(gate, loginGate),
      pullRequests,
      reportFiles: new ReportFileSaver(cfg.commands ?? runCommand),
      processes: sweeper,
      onDeleted: async ({ workspaceId, ticketId, dropped, rewritten }) => {
        // Unattended mode lets go first, so the board change that follows finds nothing of the ticket.
        modes.get(workspaceId)?.forget(ticketId)
        for (const id of [...dropped, ...rewritten]) emit({ type: 'proposal.changed', proposal: await repos.proposals.get(id) })
      },
      ticketFiles: { locate: (ws, ticket) => locateTicketFiles(cfg.paths, ticketPaths, ws, ticket) },
      setup: cfg.setupCommands ?? createSetupCommandRunner(sweeper),
      branchMoved: (workspaceId) => void freshness.refresh(workspaceId, { fetch: false }).catch(() => {}),
      onMovedToDone: (ticketId, wasDone) => movedToDone(ticketId, wasDone),
      onFailed: ({ workspaceId, runId }) => addWake(workspaceId, 'failure', runId),
      attachments: { sync: (ticketId, scratch) => attachments.sync(ticketId, scratch, { skipIfNone: true }) },
      baseTests: (workspaceId) => baseTests.summaryOf(workspaceId)
    })
    const stuckDetector = new StuckDetector({
      repos,
      now,
      emit,
      timer: cfg.stuck?.timer ?? realTimer,
      ...(cfg.stuck?.intervalMs !== undefined ? { intervalMs: cfg.stuck.intervalMs } : {}),
      observe: (ticketId) => runner.observeRun(ticketId),
      failIfExhausted: (ticketId, runId) => runner.failIfExhausted(ticketId, runId),
      noteStuck: (ticketId, runId, note) => runner.noteStuck(ticketId, runId, note),
      onStuck: (workspaceId, episode) => addWake(workspaceId, 'stuck', episode.id),
      newestChange: cfg.stuck?.newestChange ?? ((worktreePath) => newestChange(worktreePath)),
      headCommit: cfg.stuck?.headCommit ?? ((worktreePath) => headCommit(cfg.git, worktreePath))
    })
    const archiveSweeper = new ArchiveSweeper({
      repos,
      now,
      emit,
      timer: cfg.archive?.timer ?? realTimer,
      ...(cfg.archive?.intervalMs !== undefined ? { intervalMs: cfg.archive.intervalMs } : {})
    })
    const freshness = new FreshnessMonitor({
      repos,
      checker: freshnessChecker,
      now,
      emit,
      timer: cfg.freshness?.timer ?? realTimer,
      ...(cfg.freshness?.intervalMs !== undefined ? { intervalMs: cfg.freshness.intervalMs } : {})
    })
    const baselineFolders = new BaselineWorktrees(cfg.git, ticketPaths)
    const baseTests = new BaseTestMonitor({
      repos,
      checker: freshnessChecker,
      folders: baselineFolders,
      git: cfg.git,
      commands: cfg.baseTests?.commands ?? cfg.setupCommands ?? createSetupCommandRunner(sweeper),
      agentsWorking: () => runner.agentsWorking(),
      now,
      emit,
      timer: cfg.baseTests?.timer ?? realTimer,
      ...(cfg.baseTests?.intervalMs !== undefined ? { intervalMs: cfg.baseTests.intervalMs } : {}),
      ...(cfg.baseTests?.retryMs !== undefined ? { retryMs: cfg.baseTests.retryMs } : {}),
      enabled: async () => (await repos.settings.get()).developerFeatures
    })
    await worktrees.recoverPendingCleanups()
    // Files of tickets deleted for good that an earlier launch didn't finish removing.
    await finishDeletions(repos.ticketDeletions, cfg.removeDir ?? ((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 })), (m) => console.warn(m)).catch(() => {})
    // Before recovery kicks the queue: a limit stored at the last quit must hold the agents back from the start.
    await gate.load()
    await loginGate.load()
    await runner.markAllNotAlive()
    kickQueue = () => runner.kickQueue()
    // Holds that came due while Mainbus was closed are released before anything can start a ticket.
    await holds.start()
    stuckDetector.start()
    await archiveSweeper.start()
    const updates = new UpdateCheck({
      settings: repos.settings,
      clock,
      fetch: cfg.fetch ?? ((input, init) => globalThis.fetch(input, init)),
      currentVersion: cfg.appVersion,
      npmInstall: cfg.npmInstall ?? false,
      emit: (state) => emit({ type: 'update.changed', state })
    })
    // Not waited for: the notice appears when npm answers.
    void updates.check()
    // Not waited for: the first measurements arrive on the board when they are done.
    freshness.start()
    void freshness.refreshAll().catch(() => {})
    baseTests.start()

    /** The workspace a renderer command is about: the one named, else the focused one. */
    const requireWorkspace = async (id?: string): Promise<Workspace> => {
      if (id !== undefined) {
        if (typeof id !== 'string') throw new Error('Unknown workspace')
        const named = await repos.workspaces.get(id)
        if (!named) throw new Error('Unknown workspace: it may have been removed')
        return named
      }
      const ws = await repos.workspaces.focused()
      if (!ws) throw new Error(WORKSPACE_REQUIRED)
      return ws
    }
    const requireRuntime = (): void => {
      if (cfg.runtime === null) throw new SetupRequiredError()
    }

    // The machine stays awake while any workspace's mode has work: a count, so one mode stopping does not let it sleep.
    const baseAwake = cfg.keepAwake ?? { start: () => {}, stop: () => {} }
    let awakeHolds = 0
    const keepAwake = {
      start: () => {
        if (awakeHolds++ === 0) baseAwake.start()
      },
      stop: () => {
        if (awakeHolds > 0 && --awakeHolds === 0) baseAwake.stop()
      }
    }

    // Whether each is on is stored per workspace, and restored once the agents are back (see recovery below).
    const modeFor = (ws: Workspace): UnattendedMode => {
      let mode = modes.get(ws.id)
      if (!mode) {
        mode = new UnattendedMode({
          workspaceId: ws.id,
          runner,
          tickets: () => repos.tickets.list(ws.id),
          checkCanRun: async () => {
            requireRuntime()
            await requireWorkspace(ws.id)
          },
          emit,
          limitedUntil: () => gate.limitedUntil(),
          loginExpired: () => loginGate.isExpired(),
          held: () => holds.heldIds(),
          blocked: () => repos.dependencies.blockedIds(ws.id),
          atOnce: async () => Math.min((await repos.workspaces.get(ws.id))?.unattendedAtOnce ?? 1, (await repos.settings.get()).maxAgents),
          keepAwake,
          now,
          remember: (on) => repos.workspaces.setUnattendedOn(ws.id, on),
          remembered: () => repos.workspaces.unattendedOn(ws.id)
        })
        modes.set(ws.id, mode)
      }
      return mode
    }
    for (const ws of await repos.workspaces.list()) modeFor(ws)
    /** The mode of the workspace this ticket is in, if it has one. */
    const modeOfTicket = async (ticketId: string): Promise<UnattendedMode | undefined> => {
      const ticket = await repos.tickets.get(ticketId).catch(() => null)
      return ticket ? modes.get(ticket.workspaceId) : undefined
    }

    /** The branch name as the user gave it, if the repository has it as a local branch; otherwise a refusal that says so. */
    async function requireLocalBranch(repoPath: string, branch: string): Promise<string> {
      const name = z.string().min(1).max(255).parse(branch)
      if (!(await branchExists(cfg.git, repoPath, name))) throw new Error(`There's no branch ${name} in ${repoPath}`)
      return name
    }

    /** Saves a new base branch (already checked) and lets everything that measures against it know. */
    async function applyBaseBranch(ws: Workspace, branch: string): Promise<Workspace> {
      const updated = await repos.workspaces.setBaseBranch(ws.id, branch)
      emit({ type: 'board.changed', workspaceId: updated.id })
      emit({ type: 'workspaces.changed', focusedId: (await repos.workspaces.focused())?.id ?? updated.id })
      emit({ type: 'baseTests.changed', workspaceId: updated.id })
      void freshness.refresh(updated.id).catch(() => {})
      baseTests.poke()
      return updated
    }

    /** The base branch Add workspace offers for a ready folder, and what a removed workspace of this repo had. */
    async function baseChoice(root: string): Promise<BaseBranchChoice> {
      const current = (await currentBranch(cfg.git, root))!
      const known = (await repos.workspaces.listAll()).find((w) => w.removed && samePath(path.resolve(w.repoPath), root))
      return {
        current,
        suggested: (await defaultBranch(cfg.git, root)) ?? current,
        branches: await listBranches(cfg.git, root),
        defaultBranch: await defaultBranch(cfg.git, root),
        hasRemote: await hasOrigin(cfg.git, root),
        removed: known ? { baseBranch: known.baseBranch, exists: await branchExists(cfg.git, root, known.baseBranch) } : null
      }
    }

    async function openWorkspace(repoPath: string, options?: OpenWorkspaceOptions): Promise<Workspace> {
      const wanted = z.strictObject({ baseBranch: z.string().min(1).max(255).optional() }).optional().parse(options)?.baseBranch
      const folder = path.resolve(repoPath)
      const isFolder = await fs.stat(folder).then(
        (s) => s.isDirectory(),
        () => false
      )
      if (!isFolder) throw new Error(`Folder does not exist: ${folder}`)

      const readiness = await checkFolder(cfg.git, folder)
      const root = readiness.root
      if (readiness.status === 'not_a_repo') throw new WorkspaceNotReadyError('not_a_repo', folder, root, notReadyMessage(readiness))

      // The same repo again is the workspace it already is (a removed one comes back, board and all).
      const known = (await repos.workspaces.listAll()).find((w) => samePath(path.resolve(w.repoPath), root))
      if (known) {
        if (known.removed) await repos.workspaces.restore(known.id)
        let live = (await repos.workspaces.get(known.id))!
        if (known.removed && live.railLabel !== null) {
          // Another workspace may have taken the label meanwhile: the colour is kept, the label goes back to automatic.
          const others = (await repos.workspaces.list()).filter((w) => w.id !== live.id)
          const shown = railLabels(others)
          if (others.some((w) => labelKey(shown.get(w.id) ?? '') === labelKey(live.railLabel!))) {
            live = await repos.workspaces.setRailBadge(live.id, { label: null })
          }
        }
        if (known.removed && wanted !== undefined && wanted !== live.baseBranch) {
          live = await applyBaseBranch(live, await requireLocalBranch(root, wanted))
        }
        modeFor(live)
        await repos.workspaces.setFocused(live.id)
        emit({ type: 'board.changed', workspaceId: live.id })
        emit({ type: 'workspaces.changed', focusedId: live.id })
        return live
      }

      if (readiness.status !== 'ready') {
        throw new WorkspaceNotReadyError(readiness.status, folder, root, notReadyMessage(readiness))
      }
      const baseBranch =
        wanted !== undefined
          ? await requireLocalBranch(root, wanted)
          : ((await defaultBranch(cfg.git, root)) ?? (await currentBranch(cfg.git, root))!)
      const name = path.basename(root)
      const workspace = await repos.workspaces.create(root, baseBranch, name, slugify(name))
      modeFor(workspace)
      await repos.workspaces.setFocused(workspace.id)
      emit({ type: 'board.changed', workspaceId: workspace.id })
      emit({ type: 'workspaces.changed', focusedId: workspace.id })
      return workspace
    }

    /** The ids of the tickets of the workspace that have an agent open, or are starting one. */
    async function ticketsWithOpenAgents(workspaceId: string): Promise<Ticket[]> {
      const open: Ticket[] = []
      for (const t of await repos.tickets.list(workspaceId)) {
        const latest = await repos.runs.latest(t.id)
        if ((latest && latest.endReason === null) || runner.isLaunching(t.id)) open.push(t)
      }
      return open
    }
    const numbers = (tickets: Ticket[]): string => tickets.map((t) => `#${t.number}`).join(', ')

    /**
     * Removes the workspace from Mainbus: its row stays (marked removed) so its tickets and history are not lost, and
     * the repo is never touched. Folders with uncommitted work are never removed; they are returned.
     */
    async function removeWorkspace(id: string): Promise<{ keptFolders: string[] }> {
      const ws = await repos.workspaces.get(id)
      if (!ws) throw new Error('Unknown workspace: it may have been removed already')
      const refuse = (open: Ticket[]): Error =>
        new Error(`${ws.name} has agents open on ${numbers(open)}. Stop them (or let them finish) first; nothing was removed.`)
      const open = await ticketsWithOpenAgents(id)
      if (open.length > 0) throw refuse(open)
      const tickets = await repos.tickets.list(id)
      const dirty: string[] = []
      for (const t of tickets) {
        if (t.worktreePath !== null && (await worktrees.isDirty(ws.repoPath, t.worktreePath))) dirty.push(`#${t.number} (${t.worktreePath})`)
      }
      if (dirty.length > 0) {
        throw new Error(`These folders have uncommitted changes: ${dirty.join(', ')}. Commit or discard them first; nothing was removed.`)
      }

      // First, so nothing new starts in it; an agent that slipped in meanwhile puts it back.
      await repos.workspaces.markRemoved(id)
      const slipped = await ticketsWithOpenAgents(id)
      if (slipped.length > 0) {
        await repos.workspaces.restore(id)
        throw refuse(slipped)
      }

      const mode = modes.get(id)
      if (mode) {
        await mode.set(false)
        mode.dispose()
        modes.delete(id)
      }
      await repos.workspaces.setUnattendedOn(id, false)
      await baseTests.forget(ws)
      for (const p of await repos.proposals.list()) {
        if (p.workspaceId !== id || p.status !== 'pending') continue
        const failed = await repos.proposals.failPending(p.id, 'Its workspace was removed')
        if (failed) emit({ type: 'proposal.changed', proposal: failed })
      }
      const wakes = (await repos.wakes.pending()).filter((w) => w.workspaceId === id)
      await repos.wakes.ack(wakes.map((w) => w.id))
      for (const t of tickets) await holds.unhold(t.id).catch(() => {})

      const keptFolders: string[] = []
      for (const t of tickets) {
        if (t.worktreePath === null || t.branch === null) continue
        try {
          const outcome = await worktrees.remove(t.id, ws.repoPath, t.worktreePath, t.branch, { discard: false })
          if (outcome === 'removed') await repos.tickets.setWorktree(t.id, t.branch, null)
          else keptFolders.push(t.worktreePath)
        } catch {
          // A folder a program holds open, or that is not a worktree any more: left as it is.
          keptFolders.push(t.worktreePath)
        }
      }
      // The images go with the workspace; the repo never had them.
      await attachments.removeWorkspace(ws).catch((err: unknown) => console.warn(`Mainbus could not remove ${ws.name}'s attachments: ${errorText(err)}`))
      emit({ type: 'workspaces.changed', focusedId: (await repos.workspaces.focused())?.id ?? null })
      return { keptFolders }
    }

    /**
     * The one way tickets are created: by the user (ticket.create), by an agent (intake), or from a proposal the
     * user confirmed. In order, all of them or none.
     */
    async function createTickets(
      ws: Workspace,
      inputs: TicketToCreate[],
      record?: { proposalId: string; column: DraftColumn }
    ): Promise<Ticket[]> {
      // The images the orchestrator attaches are checked and written first, and recorded with the tickets: all or none.
      const prepared = inputs.some((i) => i.images?.length) ? await attachments.prepareForNew(ws, await imagesToAttach(inputs)) : null
      let tickets: Ticket[]
      try {
        const known = new Set((await repos.tickets.list(ws.id)).map((t) => t.id))
        inputs.forEach((input, i) => {
          for (const b of input.blockedBy ?? []) {
            if ('draft' in b ? b.draft < 0 || b.draft >= i : !known.has(b.id)) {
              throw new ProposalInvalid(`A blocker of ticket ${i} isn't a ticket in ${ws.name} or an earlier ticket of this call`)
            }
          }
        })
        const at = now().toISOString()
        tickets = await repos.tickets.createMany(
          inputs.map(({ images: _images, blockedBy: _blockedBy, ...input }) => ({ ...input, workspaceId: ws.id })),
          (ids) => [
            ...(record ? [repos.proposals.ticketsResultStatement(record.proposalId, ids, record.column)] : []),
            ...(prepared?.statements(ids) ?? []),
            // The links go in the same batch: the tickets and their blockers are all or none.
            ...inputs.flatMap((input, i) =>
              insertDependencyStatements(
                handle.db,
                ids[i]!,
                [...new Set((input.blockedBy ?? []).map((b) => ('draft' in b ? ids[b.draft]! : b.id)))],
                at
              )
            )
          ]
        )
      } catch (err) {
        await prepared?.discard()
        throw err
      }
      await prepared
        ?.place(tickets)
        .catch((err: unknown) => console.warn(`Mainbus could not move the new tickets' images into place: ${errorText(err)}`))
      emit({ type: 'board.changed', workspaceId: ws.id })
      return tickets
    }
    // The user's and the agents' own tickets: only the orchestrator's carry its images.
    const createTicket = async (ws: Workspace, input: Omit<TicketToCreate, 'images'>): Promise<Ticket> =>
      (await createTickets(ws, [{ ...input, images: undefined }]))[0]!

    /** Each ticket's images to attach: the files of the images the user sent the orchestrator, read and checked again. */
    async function imagesToAttach(inputs: TicketToCreate[]): Promise<{ name: string; bytes: Uint8Array }[][]> {
      const read = new Map<string, { name: string; bytes: Uint8Array }>()
      for (const id of new Set(inputs.flatMap((i) => i.images ?? []))) {
        const { image, bytes } = await orchestratorImages.read(id).catch((err: unknown) => {
          throw new Error(`An image the user sent can't be attached: ${errorText(err)}`)
        })
        read.set(id, { name: image.filename, bytes })
      }
      return inputs.map((i) => (i.images ?? []).map((id) => read.get(id)!))
    }

    /**
     * "Ask the orchestrator to start an agent once it's in Ready": when a ticket with the flag is in Ready, its start is
     * proposed, once. A ticket that could not be proposed for stays in Ready, and the flag is spent.
     */
    const proposeStartIfAsked = async (ticketId: string): Promise<void> => {
      if (!(await repos.tickets.takeStartWhenReady(ticketId))) return
      if (!agentsMayAct(await repos.tickets.get(ticketId))) return // the flag is spent; handing it back doesn't revive it
      try {
        await orchestrator.proposeStartWhenReady(await repos.tickets.get(ticketId))
      } catch {
        // The ticket is in Ready either way; the person can start it themselves.
      }
    }

    // The ticket view's Pause, Stop and Skip; a confirmed proposal goes through the same functions.
    // With `expect`, they fail rather than act on a role other than the one named.
    // Stopping needs no runtime: without one nothing is live, and a paused run can still be ended.
    // Stopping the ticket unattended mode is running turns the mode off: the user is here.
    const stopTicket = async (ticketId: string, expect?: RunExpectation): Promise<void> => {
      ;(await modeOfTicket(ticketId))?.userStopped(ticketId)
      return runner.stop(ticketId, expect)
    }
    // Like Stop: pausing needs no runtime, and pausing the ticket unattended mode is running turns the mode off.
    const pauseTicket = async (ticketId: string, expect?: RunExpectation): Promise<void> => {
      ;(await modeOfTicket(ticketId))?.userPaused(ticketId)
      return runner.pause(ticketId, expect)
    }
    const skipTicket = (ticketId: string, expect?: RunExpectation): Promise<void> => {
      requireRuntime()
      return runner.skip(ticketId, expect)
    }

    // The ticket view's Update from main; a confirmed proposal goes through the same functions.
    /** Why a ticket can't be updated from main right now, or null. Judged from the last freshness check. */
    const whyNotUpdatableNow = async (ticket: Ticket): Promise<string | null> => {
      const n = `#${ticket.number}`
      if (!agentsMayAct(ticket)) return yoursText(ticket.number)
      if (ticket.kind !== 'change') return `${n} is an Investigate ticket; Update from main is for Change tickets`
      if (ticket.manualColumn === 'done') return `${n} is Done`
      if (ticket.branch === null || ticket.worktreePath === null) return `${n} has no branch yet`
      const fresh = freshness.statusOf(ticket.id)
      if (fresh === null || fresh.behind === 0) return `${n} is not behind ${(await repos.workspaces.get(ticket.workspaceId))?.baseBranch ?? 'main'}`
      const { agentStatus, settingUp } = await runner.stateOf(ticket.id)
      if (agentStatus === 'working' || agentStatus === 'queued' || settingUp || runner.isLaunching(ticket.id)) {
        return `A role is working on ${n}; wait for it to hand off, or pause it first`
      }
      if (updateRoleOf(await repos.lineups.get(ticket.workspaceId, ticket.kind)) === null) {
        return `The Change lineup has no Implementer, so there is no role to merge main`
      }
      return null
    }
    /**
     * Ends the ticket's open run, if there is one, and starts the Implementer-only Update run. `expect` is the open run the
     * caller saw (null: none was open); without it the open run, whichever it is, ends.
     */
    const updateFromMain = async (ticketId: string, expect?: RunExpectation | null): Promise<void> => {
      requireRuntime()
      const ticket = await repos.tickets.get(ticketId)
      const ws = await requireWorkspace(ticket.workspaceId)
      // Measured now, so the instructions name what main looks like at this moment.
      await freshness.refresh(ws.id)
      const why = await whyNotUpdatableNow(ticket)
      if (why !== null) throw new Error(why)
      const fresh = freshness.statusOf(ticketId)!
      const base = await freshnessChecker.newestBase(ws, { fetch: false })
      const lineup = await repos.lineups.get(ws.id, ticket.kind)
      const role = updateRoleOf(lineup)!
      // The model and effort the ticket's saved run settings give this role.
      const chosen = applyRunSettings(ticket.runSettings, lineup).options.roles?.[role.id]
      const lockfileChanged = ws.setupCommand !== '' && (await freshnessChecker.differs(ws.repoPath, ticket.branch!, base.sha, LOCKFILES))
      ;(await modeOfTicket(ticketId))?.userStopped(ticketId)
      await runner.updateFromMain(
        ticketId,
        {
          roleId: role.id,
          extraInstructions: updateInstructions({ ref: base.ref, sha: base.sha, behind: fresh.behind, conflicts: fresh.conflicts, lockfileChanged }),
          notice: `Update from main: the ${role.name} merges ${base.ref}, which has ${fresh.behind} commit${fresh.behind === 1 ? '' : 's'} this branch lacks${fresh.conflicts.length > 0 ? ` (conflicts in ${fresh.conflicts.join(', ')})` : ''}.`,
          setupAgain: lockfileChanged,
          ...(chosen ? { roles: { [role.id]: chosen } } : {})
        },
        expect
      )
    }

    // The ticket view's Promote; a confirmed proposal goes through the same functions.
    const promoting = new Set<string>()
    /** Tickets being deleted for good right now: promoting or merging one meanwhile is refused, and the other way round. */
    const deleting = new Set<string>()
    const whyNotPromotableNow = async (ticket: Ticket): Promise<string | null> =>
      whyNotPromotable(ticket, (await runner.stateOf(ticket.id)).column, await repos.tickets.promotedTo(ticket.id))
    const draftPromotion = async (ticket: Ticket) =>
      draftPromotionSpec(cfg.runtime ?? missingRuntime, cfg.paths, ticket, cfg.promoteSummaryTimeoutMs ?? SKIP_SUMMARY_MS, (u) =>
        void runner.recordCallUsage(ticket.id, { ...u, call: 'promote' }).catch(() => {})
      )
    /** The one way a ticket moves to Done: the ticket view's move, and a promotion's. 'dirty' leaves it where it was. */
    const moveTicketToDone = async (id: string): Promise<'moved' | 'dirty' | 'asked'> => {
      ;(await modeOfTicket(id))?.userMoved(id, 'done')
      const outcome = await runner.moveToDone(id)
      return outcome === 'done' ? 'moved' : outcome
    }
    /** Where a move puts the ticket among the ranked lanes: undefined for the bottom. Refuses an agent's ticket a lane its runs decide. */
    const rankFor = async (id: string, column: Exclude<Column, 'done'>, before: unknown): Promise<number | undefined> => {
      const owned = await repos.tickets.get(id)
      // An agent's ticket takes its lane from its runs: only the user's own tickets are placed in the other lanes.
      if (!lanesFor(owned).includes(column)) throw new Error(
          agentsMayAct(owned)
            ? `#${owned.number} is an agent's ticket; its ${COLUMNS[column]} lane comes from its runs`
            : `#${owned.number} can't be put in ${COLUMNS[column]}: the board has no such lane for a ticket of yours`
        )
      if (before !== undefined && before !== null && typeof before !== 'string') throw new Error('before must be a ticket id or null')
      if (typeof before === 'string' && isRanked(column)) {
        const inColumn = await columnInOrder(owned.workspaceId, column)
        const place = placement(inColumn, id, before)
        await repos.tickets.setRanks(place.rebalance)
        if (place.rank !== 'bottom') return place.rank
      }
      return undefined
    }
    /** After a ticket reached Done, by a move or by the answer to a question about its folder. */
    const movedToDone = async (id: string, wasDone: boolean): Promise<void> => {
      // A Done ticket has nothing left to hold back.
      await holds.unhold(id)
      // Won't do is not finished: nothing is unblocked by it, and there is no work to review for follow-ups.
      const dropped = (await repos.tickets.get(id)).outcome !== null
      if (!wasDone && !dropped) await noteUnblocked(id)
      if (!wasDone && !dropped) await queueDoneReview(id).catch(() => {})
      // Main may have just moved: the open tickets are measured against it again.
      void freshness.refresh((await repos.tickets.get(id)).workspaceId).catch(() => {})
    }
    /**
     * After a ticket reached Done: the orchestrator is woken to review it for follow-ups. Not when the setting is off, when the
     * ticket never ran, or when it was reviewed in the last day (it went out of Done and back in).
     */
    async function queueDoneReview(id: string): Promise<void> {
      if (!(await repos.settings.get()).reviewDoneTickets) return
      if (!agentsMayAct(await repos.tickets.get(id))) return
      if ((await repos.runs.latest(id)) === null) return
      const since = new Date(now().getTime() - 24 * 60 * 60 * 1000).toISOString()
      if (await repos.wakes.reviewedSince('done_review', id, since)) return
      await addWake((await repos.tickets.get(id)).workspaceId, 'done_review', id)
    }
    /** After a ticket reached Done: each ticket it was the last open blocker of is noted as unblocked (its Activity, the orchestrator's next turn). */
    async function noteUnblocked(doneId: string): Promise<void> {
      let any = false
      let workspaceId: string | null = null
      for (const dependentId of await repos.dependencies.dependentsOf(doneId)) {
        const dependent = await repos.tickets.get(dependentId)
        if (dependent.manualColumn === 'done') continue
        const blockers = await repos.dependencies.blockersOf(dependentId)
        if (blockers.length === 0 || openBlockers(blockers).length > 0) continue
        await repos.dependencies.addNote(dependentId, { kind: 'unblocked', blockers: blockers.map((b) => ({ number: b.number, title: b.title })), via: null })
        any = true
        workspaceId = dependent.workspaceId
      }
      if (any && workspaceId) emit({ type: 'board.changed', workspaceId })
    }
    /**
     * The one way a ticket is started by the user or a confirmed proposal. A ticket with blockers that aren't Done is refused
     * unless `startAnyway`; starting anyway is recorded in its Activity. (Unattended mode skips blocked tickets and never gets here.)
     */
    const startChecked = async (ticketId: string, opts: StartOptions | undefined, via: 'ticket' | 'proposal'): Promise<void> => {
      requireRuntime()
      // A human-owned ticket is refused inside runner.start (layer 1), before the hold is released or a note written.
      await roleModelsReady
      const { startAnyway, ...rest } = opts ?? {}
      const open = openBlockers(await repos.dependencies.blockersOf(ticketId))
      if (open.length > 0 && !startAnyway) throw new Error(`${notDoneYetText(open)}, so it can't start yet`)
      await runner.start(ticketId, opts === undefined ? undefined : rest)
      if (open.length > 0) {
        await repos.dependencies.addNote(ticketId, { kind: 'started_blocked', blockers: open.map((b) => ({ number: b.number, title: b.title })), via })
        emit({ type: 'board.changed', workspaceId: (await repos.tickets.get(ticketId)).workspaceId })
      }
    }
    async function promoteTicket(ticketId: string, input: { title: string; spec: string }): Promise<Ticket> {
      // The renderer is untrusted: the same rules as any ticket's fields.
      const fields = z.strictObject({ title: ticketFields.title, spec: ticketFields.spec }).parse(input)
      if (promoting.has(ticketId)) throw new Error('This ticket is already being promoted')
      if (deleting.has(ticketId)) throw new Error('This ticket is being deleted')
      promoting.add(ticketId)
      try {
        const original = await repos.tickets.get(ticketId)
        const why = await whyNotPromotableNow(original)
        if (why !== null) throw new Error(why)
        // Done first: if creating the Change ticket then fails, Promote still works from Done.
        const moveOutcome = original.manualColumn !== 'done' ? await moveTicketToDone(ticketId) : 'moved'
        if (moveOutcome === 'dirty') {
          throw new Error(`#${original.number}'s folder has uncommitted changes, so it can't move to Done; nothing was promoted`)
        }
        if (moveOutcome === 'asked') {
          throw new Error(`#${original.number}'s folder is no longer a git worktree; answer the question on the ticket first; nothing was promoted`)
        }
        const moved = await repos.tickets.get(ticketId)
        // Whatever spec was confirmed, it names the report's file in the repo.
        const created = await repos.tickets.createPromoted(moved, { ...fields, spec: withReportFile(fields.spec, moved) })
        // The promoted ticket's agents get the same images; a failed copy doesn't undo the promotion.
        await attachments.copyAll(original, created).catch((err: unknown) => console.warn(`Mainbus could not copy #${original.number}'s attachments: ${errorText(err)}`))
        emit({ type: 'board.changed', workspaceId: created.workspaceId })
        return created
      } finally {
        promoting.delete(ticketId)
      }
    }

    // The ticket view's Merge…; a confirmed proposal goes through the same functions.
    const merging = new Set<string>()
    /** Why a ticket can't be merged now (it isn't in Review, has no branch, is running), or null. */
    const whyNotMergeableNow = async (ticket: Ticket): Promise<string | null> => {
      const n = `#${ticket.number}`
      if (ticket.manualColumn === 'done') return `${n} is Done`
      const state = await runner.stateOf(ticket.id)
      if (state.column !== 'review' || state.settingUp || runner.isLaunching(ticket.id)) return `${n} is not in Review`
      if (ticket.branch === null) return `${n} has no branch yet`
      return null
    }
    const mergePreview = async (ticketId: string): Promise<MergePreview> => {
      const ticket = await repos.tickets.get(ticketId)
      const why = await whyNotMergeableNow(ticket)
      if (why !== null) return { ok: false, reason: why, suggest: null }
      return merger.preview(await requireWorkspace(ticket.workspaceId), ticket)
    }
    /**
     * Merges the ticket, then moves it to Done unless asked not to. The plan is worked out again first and must be the one
     * `expect` (what the user saw); otherwise nothing is done. A refusal from GitHub or git throws and leaves the ticket in Review.
     */
    const mergeTicket = async (ticketId: string, opts: MergeOptions & { expect: MergePlan; proposalId?: string }): Promise<MergeOutcome> => {
      if (merging.has(ticketId)) throw new Error('This ticket is already being merged')
      if (deleting.has(ticketId)) throw new Error('This ticket is being deleted')
      merging.add(ticketId)
      try {
        const ticket = await repos.tickets.get(ticketId)
        const ws = await requireWorkspace(ticket.workspaceId)
        const preview = await mergePreview(ticketId)
        if (!preview.ok) throw new Error(refusalText(preview))
        if (!samePlan(preview.plan, opts.expect)) {
          throw new Error('Something changed since you looked at this; look at what Merge… will do again')
        }
        const plan = preview.plan
        const commit = await merger.merge(ws, plan, { deleteBranch: opts.deleteBranch === true && plan.kind === 'pull_request' })
        await runner.recordMerged(ticketId, {
          kind: 'merged',
          base: ws.baseBranch,
          via: plan.kind,
          how: plan.kind === 'pull_request' ? plan.method : plan.how,
          ...(plan.kind === 'pull_request' ? { number: plan.pr.number, url: plan.pr.url } : {}),
          commit,
          ...(opts.proposalId === undefined ? {} : { proposalId: opts.proposalId })
        })
        // A pull request merge happened on GitHub: fetch the base (as Update from main does). The user's checkout is not touched.
        let fetchError: string | null = null
        if (plan.kind === 'pull_request') fetchError = (await freshnessChecker.newestBase(ws, { fetch: true })).fetchError
        void freshness.refresh(ws.id, { fetch: false }).catch(() => {})
        const moved = opts.moveToDone === false ? 'not_asked' : await moveTicketToDone(ticketId)
        emit({ type: 'board.changed', workspaceId: ws.id })
        return { plan, commit, moved, fetchError }
      } finally {
        merging.delete(ticketId)
      }
    }

    // Confirmed proposals are carried out here, by engine code, never by the orchestrator.
    const proposals = (proposalService = createProposalService({
      repo: repos.proposals,
      emit,
      exec: {
        workspace: (id) => repos.workspaces.get(id),
        orchestratorFolder: orchestratorFolder(cfg.paths.root),
        createTickets,
        lineup: (workspaceId, kind) => repos.lineups.get(workspaceId, kind),
        presets: (workspaceId) => repos.presets.list(workspaceId),
        ticketByNumber: (workspaceId, number) => repos.tickets.byNumber(workspaceId, number),
        async whyNotStartable(ticket) {
          if (!agentsMayAct(ticket)) return yoursText(ticket.number)
          const held = await holds.active(ticket.id)
          if (held) {
            const until = held.until === null ? '' : ` until ${held.until.slice(0, 10)}`
            return `#${ticket.number} is on hold${until}; the user has to release the hold first`
          }
          // Checked before the column: a running ticket is In progress or Needs you, and is said to be running.
          const latest = await repos.runs.latest(ticket.id)
          if ((latest && latest.endReason === null) || runner.isLaunching(ticket.id)) {
            return `#${ticket.number} is already running`
          }
          const { column } = await runner.stateOf(ticket.id)
          if (column === 'backlog' || column === 'ready') return null
          return `#${ticket.number} is in ${COLUMNS[column]}; only Backlog or Ready tickets can be started`
        },
        // A proposal the user confirmed over a blocker is a start anyway; startLineup checks that it said so.
        startTicket: (ticketId, opts) => startChecked(ticketId, { ...opts, startAnyway: true }, 'proposal'),
        async openBlockers(ticket) {
          return openBlockers(await repos.dependencies.blockersOf(ticket.id))
        },
        async activeRole(ticket) {
          return runner.activeRole(ticket.id)
        },
        pauseTicket,
        openStuckEpisode: (runId) => repos.stuck.open(runId),
        redirectTicket: (ticketId, expect, message, proposalId) => {
          requireRuntime()
          return runner.redirect(ticketId, { agentRunId: expect.agentRunId }, message, async () => {
            const open = await repos.stuck.open(expect.agentRunId)
            return open?.id === expect.episodeId && (await repos.stuck.markRedirected(expect.episodeId))
          }, proposalId)
        },
        replaceTicket: (ticketId, expect, request) => {
          requireRuntime()
          return runner.replace(ticketId, expect, request)
        },
        stopTicket,
        skipTicket,
        now,
        holdTicket: (ticketId, opts) => holds.hold(ticketId, opts),
        setOwner: (ticketId, owner) => setOwner(ticketId, owner),
        whyNotPromotable: whyNotPromotableNow,
        whyNotUpdatable: whyNotUpdatableNow,
        freshnessOf: (ticket) => freshness.statusOf(ticket.id),
        updateFromMain: (ticketId, expect) => updateFromMain(ticketId, expect),
        mergePreview,
        mergeTicket,
        draftPromotionSpec: draftPromotion,
        promoteTicket,
        async decision(id) {
          const decision = await repos.decisions.get(id).catch(() => null)
          const ticket = decision && (await repos.tickets.get(decision.ticketId).catch(() => null))
          return decision && ticket ? { decision, ticket } : null
        },
        answerDecision: (id, a) => {
          requireRuntime()
          return runner.answer(id, a, 'orchestrator')
        }
      }
    }))

    // Before the orchestrator panel or the outcome block can read proposals.
    await proposals.failUnfinished()

    // The intake's tickets need only their state; the board's carry their lineup strip as well.
    const boardTickets = async (ws: { id: string }, opts?: { includeArchived?: boolean }) => {
      const tickets = await repos.tickets.list(ws.id, { includeArchived: opts?.includeArchived ?? false })
      return Promise.all(tickets.map(async (t) => ({ ...t, state: await runner.stateOf(t.id) })))
    }
    /** The workspace's tickets now in this ranked column, top first. */
    const columnInOrder = async (workspaceId: string, column: Column) =>
      (await boardTickets({ id: workspaceId })).filter((t) => t.state.column === column).sort(compareRank)
    const boardTicket = async (ws: Workspace, number: number) => {
      const ticket = await repos.tickets.byNumber(ws.id, number)
      return ticket && { ...ticket, state: await runner.stateOf(ticket.id) }
    }

    const boardView = async (ws: Workspace, opts?: { includeArchived?: boolean }): Promise<BoardTicket[]> =>
      boardTicketsOf(ws, await repos.tickets.list(ws.id, { includeArchived: opts?.includeArchived ?? false }))

    /** The workspace's Needs you inbox, from its board view: the one list every needs-you count comes from. */
    const needsYouOf = async (board: BoardTicket[]): Promise<NeedsYouItem[]> => {
      const roles = new Map<string, string | null>()
      for (const t of board) {
        for (const d of t.pendingDecisions) {
          if (!roles.has(d.agentRunId)) roles.set(d.agentRunId, (await repos.runs.get(d.agentRunId).catch(() => null))?.role ?? null)
        }
      }
      return needsYouItems({ tickets: board, redirects: await repos.proposals.pending('redirect'), roleOfRun: (id) => roles.get(id) ?? null })
    }

    /** The board's view of these tickets of the workspace, archived or not. */
    const boardTicketsOf = async (ws: Workspace, tickets: Ticket[]): Promise<BoardTicket[]> => {
      const promotions = await repos.tickets.promotions(ws.id)
      const holdOf = new Map((await repos.holds.activeOf('ticket')).map((h) => [h.targetId, h]))
      // Read once, for every ticket that hasn't run yet.
      const lineups = new Map<Lineup, Promise<LineupRole[]>>()
      const workspaceLineup = (kind: Lineup) => {
        let lineup = lineups.get(kind)
        if (!lineup) lineups.set(kind, (lineup = repos.lineups.get(ws.id, kind)))
        return lineup
      }
      const stuckOf = await repos.stuck.openByTicket()
      // Only the tickets being built: an archived ticket's rows are read when it is opened (ticket.view).
      const ids = tickets.map((t) => t.id)
      const [attached, edited, blockedBy, dependencyNotes, ownerChanges] = await Promise.all([
        repos.attachments.listForTickets(ids),
        repos.ticketEdits.listForTickets(ids),
        repos.dependencies.forTickets(ids),
        repos.dependencies.notesForTickets(ids),
        repos.tickets.ownerChangesFor(ids)
      ])
      // The first match wins, as `find` did.
      const fromOf = new Map<string, TicketRef>()
      const toOf = new Map<string, TicketRef>()
      for (const p of promotions) {
        if (!fromOf.has(p.to.id)) fromOf.set(p.to.id, p.from)
        if (!toOf.has(p.from.id)) toOf.set(p.from.id, p.to)
      }
      // A ticket deleted since the list was read is left out of this view.
      const gone = (err: unknown): null => {
        if (err instanceof Error && err.message.startsWith('Ticket not found')) return null
        throw err
      }
      const built = await Promise.all(
        tickets.map(async (t) => {
          const view = await runner.boardView(t.id, () => workspaceLineup(t.kind)).catch(gone)
          if (view === null) return null
          return {
          ...t,
          ...view,
          hold: holdOf.get(t.id) ?? null,
          stuck: stuckOf.get(t.id) ?? null,
          freshness: freshness.statusOf(t.id),
          attachments: attached.get(t.id) ?? [],
          blockedBy: blockedBy.get(t.id) ?? [],
          dependencyNotes: dependencyNotes.get(t.id) ?? [],
          ownerChanges: ownerChanges.get(t.id) ?? [],
          promotion: {
            from: fromOf.get(t.id) ?? null,
            to: toOf.get(t.id) ?? null
          },
          edits: (edited.get(t.id) ?? []).map(({ id, at, fields, intentAdded, undoneAt }) => ({ id, at, fields, userWords: intentAdded.length, undoneAt })),
          // Worked out on each read and never written back: they show until the user saves or resets.
          runSettingsNotices: t.runSettings === null ? [] : applyRunSettings(t.runSettings, await workspaceLineup(t.kind)).notices
          }
        })
      )
      return built.filter((t): t is NonNullable<typeof t> => t !== null)
    }

    /** Saves a ticket's run settings, checked against its own lineup, whenever no run is open: before the first start, or after a run has ended. */
    const setRunSettings = async (id: string, input: RunSettingsInput | null): Promise<Ticket> => {
      const ticket = await assertNotDone(id)
      const latest = await repos.runs.latest(id)
      if ((latest && latest.endReason === null) || runner.isLaunching(id)) throw new Error("Run settings can't be changed while a run is open")
      await roleModelsReady
      let settings = input === null ? null : checkRunSettings(input, await repos.lineups.get(ticket.workspaceId, ticket.kind))
      // The preset's name stays only while the settings are still exactly the preset's: a tweak makes them the user's own.
      if (settings?.preset !== undefined) {
        const lineup = await repos.lineups.get(ticket.workspaceId, ticket.kind)
        const found = findPreset(await repos.presets.list(ticket.workspaceId), settings.preset)
        const resolved = found ? presetRunSettings(found, lineup).settings : null
        const { preset: _name, ...own } = settings
        settings = found && resolved && sameRunSettings(own, resolved) ? { ...own, preset: found.name } : own
      }
      const saved = await repos.tickets.setRunSettings(id, settings)
      emit({ type: 'board.changed', workspaceId: saved.workspaceId })
      return saved
    }

    /**
     * Marks a ticket as the user's or hands it to agents. Refused in Done and while a run is open. Saved run settings are
     * left alone: ignored while the user owns it (nothing starts), in force again when it is handed back.
     */
    const setOwner = async (id: string, input: TicketOwner): Promise<Ticket> => {
      // The renderer is untrusted.
      const owner = z.enum(['agent', 'human']).parse(input)
      const ticket = await assertNotDone(id)
      if (ticket.owner === owner) return ticket
      const saved = await runner.setOwner(id, owner)
      emit({ type: 'board.changed', workspaceId: saved.workspaceId })
      return saved
    }

    /** The blockers for this ticket, checked against its workspace's tickets and links: their ids, or the reason they are refused. */
    const checkedBlockers = async (ticket: Ticket, ids: string[]): Promise<string[] | string> => {
      const checked = checkBlockers(ticket.id, ids, await repos.tickets.list(ticket.workspaceId), await repos.dependencies.edges(ticket.workspaceId))
      return checked.ok ? checked.ids : checked.reason
    }
    const resolveBlockerNumbers = async (ws: Workspace, ticket: Ticket, numbers: number[]): Promise<string[] | string> => {
      const ids: string[] = []
      for (const n of numbers) {
        const found = await repos.tickets.byNumber(ws.id, n)
        if (!found) return `There is no ticket #${n} in ${ws.name}`
        ids.push(found.id)
      }
      return checkedBlockers(ticket, ids)
    }

    /** Tickets being edited or having an edit undone, so two of them never overlap. */
    const editing = new Set<string>()
    const withEditGuard = async <T>(ticketId: string, step: () => Promise<T>): Promise<T> => {
      if (editing.has(ticketId)) throw new Error('This ticket is being edited right now')
      editing.add(ticketId)
      try {
        return await step()
      } finally {
        editing.delete(ticketId)
      }
    }
    /** Refuses a Done ticket: its data and run settings are read-only until it is moved back to Backlog or Ready. */
    const assertNotDone = async (ticketId: string): Promise<Ticket> => {
      const ticket = await repos.tickets.get(ticketId)
      if ((await runner.stateOf(ticketId)).column === 'done') {
        throw new Error(`#${ticket.number} is Done, so it can't be changed. Move it back to Backlog or Ready to change it.`)
      }
      return ticket
    }
    const whyNotEditableNow = async (ticket: Ticket): Promise<string | null> => {
      const latest = await repos.runs.latest(ticket.id)
      const runOpen = (latest !== null && latest.endReason === null) || runner.isLaunching(ticket.id)
      return whyNotEditable(ticket, (await runner.stateOf(ticket.id)).column, runOpen)
    }

    /**
     * The orchestrator's update_ticket, at the user's request: the ticket's title, spec, criteria and labels, and the user's
     * own messages appended to its intent. The record of it is what the panel's receipt and Undo use.
     */
    const editByOrchestrator = async (
      ws: Workspace,
      input: EditInput,
      ctx: { userWords: string[]; orchestratorRunId: string }
    ): Promise<{ edit: TicketEdit; title: string }> => {
      const ticket = await repos.tickets.byNumber(ws.id, input.ticket)
      if (!ticket) throw new Error(`There is no ticket #${input.ticket} in ${ws.name}`)
      return withEditGuard(ticket.id, async () => {
        const why = await whyNotEditableNow(ticket)
        if (why !== null) throw new Error(why)
        const current = await repos.dependencies.blockersOf(ticket.id)
        let preset: { name: string; settings: RunSettings | null } | undefined
        if (input.preset !== undefined) {
          if (ticket.kind === 'investigate') throw new ProposalInvalid(`#${ticket.number} is an Investigate ticket, and presets are for Change tickets`)
          const presets = await repos.presets.list(ws.id)
          const found = findPreset(presets, input.preset)
          if (!found) throw new ProposalInvalid(`preset: there is no preset ${JSON.stringify(input.preset)} in ${ws.name}; its presets are ${presetNames(presets)}`)
          preset = { name: found.name, settings: presetRunSettings(found, await repos.lineups.get(ws.id, 'change')).settings }
        }
        const plan = planEdit(ticket, input, current.map((b) => b.number), preset)
        // Checked before anything is written, so a refusal changes nothing.
        let blockedBy: string[] | undefined
        if (plan.after.blockedBy) {
          const resolved = await resolveBlockerNumbers(ws, ticket, plan.after.blockedBy)
          if (typeof resolved === 'string') throw new ProposalInvalid(resolved)
          blockedBy = resolved
        }
        const edit = await repos.ticketEdits.apply({
          ...(blockedBy ? { blockedBy } : {}),
          ...(plan.runSettings !== undefined ? { runSettings: plan.runSettings } : {}),
          ticketId: ticket.id,
          workspaceId: ws.id,
          orchestratorRunId: ctx.orchestratorRunId,
          patch: plan.patch,
          fields: plan.fields,
          before: plan.before,
          after: plan.after,
          userWords: ctx.userWords
        })
        emit({ type: 'board.changed', workspaceId: ws.id })
        emit({ type: 'ticketEdit.changed', edit })
        return { edit, title: plan.after.title ?? ticket.title }
      })
    }

    /** Undo of an orchestrator edit, refused with the reason when the ticket changed or started since. */
    const undoEdit = async (editId: string): Promise<TicketEdit> => {
      const edit = await repos.ticketEdits.get(editId)
      return withEditGuard(edit.ticketId, async () => {
        if (edit.undoneAt !== null) throw new Error(`The edit of #${edit.number} is already undone`)
        const ticket = await repos.tickets.get(edit.ticketId)
        const why = await whyNotEditableNow(ticket)
        if (why !== null) throw new Error(`Can't undo: ${why}`)
        const latest = await repos.runs.latest(ticket.id)
        if (latest !== null && latest.startedAt > edit.at) throw new Error(`Can't undo: #${edit.number} was started since this edit`)
        let undone: TicketEdit
        try {
          let blockedBy: string[] | undefined
          if (edit.before.blockedBy) {
            // A ticket that is gone is dropped; a loop it would now make refuses the Undo.
            const found = await Promise.all(edit.before.blockedBy.map((n) => repos.tickets.byNumber(edit.workspaceId, n)))
            const resolved = await checkedBlockers(ticket, found.filter((t): t is Ticket => t !== null).map((t) => t.id))
            if (typeof resolved === 'string') throw new Error(`Can't undo: ${resolved}`)
            blockedBy = resolved
          }
          undone = await repos.ticketEdits.undo(edit, blockedBy)
        } catch (err) {
          if (err instanceof EditChangedError) throw new Error(`Can't undo: ${err.message}`)
          throw err
        }
        emit({ type: 'board.changed', workspaceId: edit.workspaceId })
        emit({ type: 'ticketEdit.changed', edit: undone })
        return undone
      })
    }

    /** Columns being reordered or having a reorder undone, so two of them never overlap. */
    const reordering = new Set<string>()
    const withReorderGuard = async <T>(workspaceId: string, column: 'backlog' | 'ready', step: () => Promise<T>): Promise<T> => {
      const key = `${workspaceId}:${column}`
      if (reordering.has(key)) throw new Error(`${COLUMNS[column]} is being reordered right now; try again in a moment`)
      reordering.add(key)
      try {
        return await step()
      } finally {
        reordering.delete(key)
      }
    }
    /**
     * The one way a ranked column is reordered, for the user's own reorder and the orchestrator's: `plan` picks the block and
     * where it goes from the column as it is (and may throw to refuse); the block's new ranks are written (with `record`'s
     * record of it in the same batch, when given; it answers null for no record, and then nothing is written) and the board
     * is told. Only ranks are written: a reorder is not a change to the ticket (its updatedAt stays).
     */
    const reorderColumn = async (
      workspaceId: string,
      column: 'backlog' | 'ready',
      plan: (inColumn: Ticket[]) => { ids: string[]; place: BlockPlace } | Promise<{ ids: string[]; place: BlockPlace }>,
      record?: (inColumn: Ticket[], order: string[]) => Promise<NewTicketReorder | null>
    ): Promise<TicketReorder | null> =>
      withReorderGuard(workspaceId, column, async () => {
        const inColumn = await columnInOrder(workspaceId, column)
        const { ids, place } = await plan(inColumn)
        const { order, ranks } = blockPlacement(inColumn, ids, place)
        let made: TicketReorder | null = null
        if (record) {
          const input = await record(inColumn, order)
          if (input === null) return null
          made = await repos.ticketReorders.apply(ranks, input)
        } else {
          await repos.tickets.setRanks(ranks)
        }
        emit({ type: 'board.changed', workspaceId })
        if (made) emit({ type: 'ticketReorder.changed', reorder: made })
        return made
      })

    /**
     * The orchestrator's reorder_tickets, at the user's request: the tickets named (by number) go to the top, the bottom or
     * next to a ticket of Backlog or Ready as a block. Everything is checked before anything is written: a refusal changes
     * nothing. Null when the column is already in that order.
     */
    const reorderByOrchestrator = async (
      ws: Workspace,
      input: ReorderInput,
      ctx: { orchestratorRunId: string }
    ): Promise<TicketReorder | null> => {
      const { column } = input
      const named = new Set<number>()
      for (const n of input.order) {
        if (named.has(n)) throw new Error(`#${n} is named twice`)
        named.add(n)
      }
      const anchorNumber = typeof input.placement === 'object' ? ('before' in input.placement ? input.placement.before : input.placement.after) : null
      const numberToId = async (inColumn: Ticket[], n: number, what: string): Promise<string> => {
        const found = inColumn.find((t) => t.number === n)
        if (found) return found.id
        const other = await repos.tickets.byNumber(ws.id, n)
        if (!other) throw new Error(`There is no ticket #${n} in ${ws.name}`)
        throw new Error(`#${n}${what} is in ${COLUMNS[(await runner.stateOf(other.id)).column]}, not ${COLUMNS[column]}`)
      }
      const skip =
        column === 'ready'
          ? { held: await holds.heldIds(), blocked: await repos.dependencies.blockedIds(ws.id) }
          : { held: new Set<string>(), blocked: new Set<string>() }
      let ids: string[] = []
      let anchor: string | null = null
      return reorderColumn(
        ws.id,
        column,
        async (inColumn) => {
          ids = []
          for (const n of input.order) ids.push(await numberToId(inColumn, n, ''))
          if (anchorNumber !== null) {
            if (named.has(anchorNumber)) throw new Error(`#${anchorNumber} is both in the order and the place to put it next to`)
            anchor = await numberToId(inColumn, anchorNumber, '')
          }
          const place: BlockPlace =
            input.placement === 'top' || input.placement === 'bottom'
              ? { at: input.placement }
              : 'before' in input.placement
                ? { at: 'before', id: anchor! }
                : { at: 'after', id: anchor! }
          return { ids, place }
        },
        async (inColumn, order) => {
          if (order.every((id, i) => id === inColumn[i]!.id)) return null
          const byId = new Map(inColumn.map((t) => [t.id, t]))
          const nextUp =
            column === 'ready'
              ? { before: nextUpOf(inColumn, skip), after: nextUpOf(order.map((id) => byId.get(id)!), skip) }
              : null
          return {
            workspaceId: ws.id,
            orchestratorRunId: ctx.orchestratorRunId,
            column,
            placement: input.placement,
            moved: ids.map((id) => ({
              id,
              number: byId.get(id)!.number,
              title: byId.get(id)!.title,
              from: inColumn.findIndex((t) => t.id === id) + 1,
              to: order.indexOf(id) + 1
            })),
            before: inColumn.map((t) => ({ id: t.id, number: t.number, rank: t.rank })),
            after: order,
            nextUp: nextUp !== null && nextUp.before !== nextUp.after ? nextUp : null
          }
        }
      )
    }

    /** Undo of an orchestrator reorder, refused with the reason when the column changed since. */
    const undoReorder = async (reorderId: string): Promise<TicketReorder> => {
      const reorder = await repos.ticketReorders.get(reorderId)
      return withReorderGuard(reorder.workspaceId, reorder.column, async () => {
        if (reorder.undoneAt !== null) throw new Error(`This reorder of ${COLUMNS[reorder.column]} is already undone`)
        const now = (await columnInOrder(reorder.workspaceId, reorder.column)).map((t) => t.id)
        if (now.length !== reorder.after.length || now.some((id, i) => id !== reorder.after[i])) {
          const label = COLUMNS[reorder.column]
          const numbers = new Map(reorder.before.map((t) => [t.id, t.number]))
          const gone = reorder.after.find((id) => !now.includes(id))
          const added = now.find((id) => !reorder.after.includes(id))
          throw new Error(
            gone !== undefined
              ? `Can't undo: #${numbers.get(gone)} is no longer in ${label}`
              : added !== undefined
                ? `Can't undo: a ticket was added to ${label} since`
                : `Can't undo: ${label}'s order was changed since`
          )
        }
        const undone = await repos.ticketReorders.undo(reorder)
        emit({ type: 'board.changed', workspaceId: reorder.workspaceId })
        emit({ type: 'ticketReorder.changed', reorder: undone })
        return undone
      })
    }

    /** What the renderer is told of an attachment: never where its file is. */
    const withoutPath = ({ path: _path, ...a }: AttachmentWithPath) => a

    /**
     * After an attachment was added or removed: the board shows it, the scratch folder's copies follow, and the ticket's
     * working agent is told in a short message, queued like the user's own (so it never interrupts a turn).
     */
    const attachmentChanged = async (change: 'attached' | 'removed', a: AttachmentWithPath): Promise<void> => {
      const ticket = await repos.tickets.get(a.ticketId)
      emit({ type: 'board.changed', workspaceId: ticket.workspaceId })
      if (ticket.worktreePath === null) return
      const copies = await attachments.sync(ticket.id, scratchPathFor(cfg.paths, ticket.worktreePath)).catch(() => [])
      const copy = copies.find((c) => c.filename === a.filename)
      const text =
        change === 'removed'
          ? `The user removed the attachment ${a.filename}; its copy is gone from your scratch folder.`
          : copy
            ? `The user attached ${a.filename}: ${copy.path}`
            : null
      if (text !== null) void runner.announce(ticket.id, text).catch(() => {})
    }

    /** The New ticket dialog's images: all checked before the ticket exists, so a refused one creates nothing. */
    const checkNewAttachments = (files: unknown): { name: string; bytes: Uint8Array }[] => {
      if (files === undefined) return []
      if (!Array.isArray(files)) throw new Error('Attachments must be a list')
      const why = attachments.check(files as { name: string; bytes: unknown }[], 0)
      if (why !== null) throw new Error(why)
      return files as { name: string; bytes: Uint8Array }[]
    }

    /** What a wake row says now, or null when its run, episode, hold, decision or ticket is gone. */
    async function wakeItemOf(row: Wake): Promise<WakeItem | null> {
      const workspace = (await repos.workspaces.get(row.workspaceId))?.name
      if (workspace === undefined) return null
      const item = await wakeItemIn(row)
      if (item === null) return null
      if (item.kind === 'done_review') return { ...item, review: { ...item.review, workspace } }
      return item.kind === 'stuck' ? { ...item, report: { ...item.report, workspace } } : { ...item, workspace }
    }
    async function wakeItemIn(row: Wake): Promise<WakeItem | null> {
      switch (row.kind) {
        case 'failure': {
          const run = await repos.runs.get(row.ref)
          const ticket = run && (await repos.tickets.get(run.ticketId).catch(() => null))
          if (!run || !ticket) return null
          const errors = (await repos.runs.events(run.id)).filter((e) => e.event.kind === 'error')
          const last = errors.at(-1)?.event
          return { kind: 'failure', number: ticket.number, title: ticket.title, role: run.role, error: last?.kind === 'error' ? last.message : null }
        }
        case 'stuck': {
          const found = await repos.stuck.byId(row.ref)
          const ticket = found && (await repos.tickets.get(found.ticketId).catch(() => null))
          if (!found || !ticket) return null
          return { kind: 'stuck', report: stuckReportOf(ticket.number, ticket.title, found.role, found.episode), open: found.open }
        }
        case 'released_hold': {
          const hold = await repos.holds.get(row.ref)
          const ticket = hold && (await repos.tickets.get(hold.targetId).catch(() => null))
          if (ticket && !agentsMayAct(ticket)) return null
          return hold && ticket ? { kind: 'released_hold', number: ticket.number, title: ticket.title, until: hold.until } : null
        }
        case 'done_review': {
          const ticket = await repos.tickets.get(row.ref).catch(() => null)
          // Moved back out of Done, or the setting turned off since: nothing to review.
          // A review queued before the ticket was closed as Won't do has nothing to review either.
          if (!ticket || !agentsMayAct(ticket) || ticket.manualColumn !== 'done' || ticket.outcome !== null || !(await repos.settings.get()).reviewDoneTickets) return null
          return { kind: 'done_review', review: await doneReviewOf(repos, ticket) }
        }
        case 'resurfaced': {
          const decision = await repos.decisions.get(row.ref).catch(() => null)
          const ticket = decision && (await repos.tickets.get(decision.ticketId).catch(() => null))
          if (!decision || !ticket) return null
          return { kind: 'resurfaced', number: ticket.number, title: ticket.title, question: decision.question, decisionId: decision.id, stillOpen: decision.status === 'pending' }
        }
      }
    }
    /** The refs of this kind that a wake turn presented since `since`: the "Since your last turn" blocks leave them out. */
    const wakesPresented = async (kind: WakeKind, since: string | null): Promise<Set<string>> =>
      new Set((await repos.wakes.presentedSince(since)).filter((w) => w.kind === kind).map((w) => w.ref))

    // Its events never reach unattended mode as board changes: the orchestrator is not a ticket.
    const stuckReportOf = (number: number, title: string, role: string, episode: StuckEpisode): StuckReport => ({
      number,
      title,
      role,
      evidence: episode.evidence,
      hitCount: episode.hitCount,
      needsCloserLook: episode.needsCloserLook,
      redirected: episode.redirectedAt !== null,
      firedAgain: firedAgainAfterRedirect(episode)
    })

    const orchestrator = (orchestratorSession = new OrchestratorSession({
      repo: repos.orchestrator,
      queue: repos.orchestratorQueue,
      runtime: cfg.runtime ?? missingRuntime,
      homeRoot: cfg.paths.root,
      paths: cfg.paths,
      ticketFolders: ticketFoldersOf,
      now,
      emit,
      webAccess: async () => (await repos.settings.get()).orchestratorWebAccess,
      modelEffort: async () => {
        // Before its session starts: its tool schemas offer the roles' models.
        await roleModelsReady
        const s = await orchestratorModelState()
        return { model: s.current.model, effort: s.effort }
      },
      focused: () => repos.workspaces.focused(),
      workspaces: () => repos.workspaces.list(),
      decisionWorkspace: async (id) => {
        const decision = await repos.decisions.get(id).catch(() => null)
        const ticket = decision && (await repos.tickets.get(decision.ticketId).catch(() => null))
        return ticket ? ticket.workspaceId : null
      },
      workspaceRequired: WORKSPACE_REQUIRED,
      readTools: createReadTools({
        repos,
        focused: () => repos.workspaces.focused(),
        list: () => repos.workspaces.list(),
        board: boardView,
        needsYouCount: async (ws) => (await needsYouOf(await boardView(ws))).length,
        ticket: async (ws, number) => {
          const found = await repos.tickets.byNumber(ws.id, number)
          return found ? (await boardTicketsOf(ws, [found]))[0]! : null
        },
        usage: () => gate.state(),
        attachments: (ticketId) => attachments.list(ticketId),
        baseTests: (ws) => baseTests.summaryOf(ws.id),
        baseTestsShown: async () => (await repos.settings.get()).developerFeatures
      }),
      proposals,
      images: orchestratorImages,
      createTickets: (ws, inputs) => createTickets(ws, inputs),
      editTicket: editByOrchestrator,
      edits: () => repos.ticketEdits.listAll(),
      reorderTickets: reorderByOrchestrator,
      reorders: () => repos.ticketReorders.listAll(),
      answeredSince: async (since) => {
        const answered: AnsweredDecision[] = []
        for (const ws of await repos.workspaces.list()) {
          for (const a of await repos.decisions.answeredSince(ws.id, since)) answered.push({ ...a, workspace: ws.name })
        }
        return answered
      },
      ticketByNumber: (workspaceId, number) => repos.tickets.byNumber(workspaceId, number),
      presetSource: async (workspaceId) => ({ presets: await repos.presets.list(workspaceId), lineup: await repos.lineups.get(workspaceId, 'change') }),
      unblockedSince: async (since) => {
        const unblocked: UnblockedTicket[] = []
        for (const n of await repos.dependencies.unblockedSince(since)) {
          const ticket = await repos.tickets.get(n.ticketId).catch(() => null)
          const ws = ticket && (await repos.workspaces.get(ticket.workspaceId))
          // A ticket a Done blocker was later marked Won't do on is blocked again: it is not news that it could start.
          if (ticket && openBlockers(await repos.dependencies.blockersOf(ticket.id)).length > 0) continue
          if (ticket && ws) unblocked.push({ number: ticket.number, title: ticket.title, workspace: ws.name, blockers: n.blockers })
        }
        return unblocked
      },
      releasedSince: async (since) => {
        const released: ReleasedHold[] = []
        const presented = await wakesPresented('released_hold', since)
        for (const h of await repos.holds.releasedSince('ticket', since)) {
          if (presented.has(h.id)) continue
          const ticket = await repos.tickets.get(h.targetId).catch(() => null)
          const ws = ticket && (await repos.workspaces.get(ticket.workspaceId))
          if (ticket && ws && h.releasedAt !== null && agentsMayAct(ticket)) {
            released.push({ number: ticket.number, title: ticket.title, workspace: ws.name, until: h.until, releasedAt: h.releasedAt })
          }
        }
        return released
      },
      resurfacedSince: async (since) => {
        const resurfaced: ResurfacedDecision[] = []
        const presented = await wakesPresented('resurfaced', since)
        for (const h of await repos.holds.releasedSince('decision', since)) {
          if (presented.has(h.targetId)) continue
          // Only those whose date came: an answer or Bring back released the others.
          if (h.until === null || h.releasedAt === null || h.until > h.releasedAt) continue
          const decision = await repos.decisions.get(h.targetId).catch(() => null)
          if (decision?.status !== 'pending') continue
          const ticket = await repos.tickets.get(decision.ticketId).catch(() => null)
          const ws = ticket && (await repos.workspaces.get(ticket.workspaceId))
          if (ticket && ws) {
            resurfaced.push({ number: ticket.number, title: ticket.title, workspace: ws.name, question: decision.question, until: h.until })
          }
        }
        return resurfaced
      },
      stuckSince: async (since) => {
        const reports: StuckReport[] = []
        const presented = await wakesPresented('stuck', since)
        for (const { ticketId, role, episode } of await repos.stuck.changedSince(since)) {
          if (presented.has(episode.id)) continue
          const ticket = await repos.tickets.get(ticketId).catch(() => null)
          const ws = ticket && (await repos.workspaces.get(ticket.workspaceId))
          if (!ticket || !ws) continue
          reports.push({ ...stuckReportOf(ticket.number, ticket.title, role, episode), workspace: ws.name })
        }
        return reports
      },
      wakes: repos.wakes,
      usage: { rateLimit: (event, runId) => gate.rateLimit(event, runId), hit: (limit, runId) => gate.hit(limit, runId) },
      login: { failed: () => loginGate.failed(null), expired: () => loginGate.isExpired() },
      wakeItems: async (rows) => {
        const presented: { row: Wake; item: WakeItem }[] = []
        const gone: Wake[] = []
        for (const row of rows) {
          const item = await wakeItemOf(row)
          if (item === null) gone.push(row)
          else presented.push({ row, item })
        }
        const open: OpenDecision[] = []
        for (const ws of await repos.workspaces.list()) {
          for (const { number, title, decision } of await repos.decisions.openIn(ws.id)) {
            open.push({
              workspace: ws.name,
              id: decision.id,
              number,
              title,
              question: decision.question,
              status: decision.status === 'deferred' ? 'deferred' : 'pending',
              deferredUntil: decision.deferredUntil
            })
          }
        }
        // What a review compares its ideas with: each reviewed ticket's workspace's open tickets and its newest Done ones.
        const openTickets: OpenTickets[] = []
        const reviewed = new Set(presented.flatMap((p) => (p.item.kind === 'done_review' ? [p.item.review.workspaceId] : [])))
        for (const ws of await repos.workspaces.list()) {
          if (!reviewed.has(ws.id)) continue
          const board = await boardView(ws)
          const isDone = (t: BoardTicket): boolean => t.state.column === 'done'
          const recentDone = board.filter(isDone).sort((a, b) => b.number - a.number).slice(0, 15)
          openTickets.push({
            workspace: ws.name,
            tickets: [...board.filter((t) => !isDone(t)), ...recentDone]
              .sort((a, b) => a.number - b.number)
              .map((t) => ({ number: t.number, title: t.title, column: t.outcome ? "done, won't do" : t.state.column }))
          })
        }
        return { presented, gone, open, openTickets }
      },
      onReviewed: async (results) => {
        for (const r of results) await runner.recordDoneReviewed(r.ticketId, { kind: 'done_reviewed', followUps: r.followUps, proposalIds: r.proposalIds })
      },
      onTurnEnded: (finished) => void wakeScheduler.turnEnded(finished)
    }))
    // The queued messages are known before the first wake turn can be decided.
    await orchestrator.loadQueue()
    await wakeScheduler.start()

    // Restart recovery runs in the background, so the window and the board (read from the DB) don't wait for the
    // sweep of leftover processes: agents that were working resume, queued ones start, then unattended mode comes back.
    const recovery = runner
      .recover({ resume: cfg.runtime !== null })
      // Timers and the reset that passed while closed: after recovery (which skips the paused agents), before the mode.
      .then(() => (cfg.runtime !== null ? gate.start() : undefined))
      .then(() => (cfg.runtime !== null ? loginGate.start() : undefined))
      // Messages queued before the restart are sent now, in order (drain handles its own errors).
      .then(() => (cfg.runtime !== null ? orchestrator.drain() : undefined))
      .then(() => Promise.all([...modes.values()].map((m) => m.restore())))
      .catch((err: unknown) => console.warn(`Mainbus could not finish restart recovery: ${err instanceof Error ? err.message : String(err)}`))

    const currentLauncher = (): AgentLauncher | null => {
      const launcher = cfg.launcher?.()
      if (!launcher) return null
      const intakeError = cfg.intakeError?.() ?? null
      return intakeError === null ? launcher : { ...launcher, intakeError }
    }

    const handlers: Handlers = {
      'setup.check': async () => {
        const [found, git] = await Promise.all([resolveClaude(cfg.exec), checkGit(cfg.git, cfg.paths.root)])
        // Claude was fixed after launch: the runtime is chosen once, at startup.
        const claude: ClaudeSetup =
          found.ok && cfg.runtime === null ? { ok: false, reason: 'restart_required', detail: 'Restart Mainbus to use Claude Code.' } : found
        return { ok: claude.ok && git.ok, claude, git }
      },
      'update.get': () => updates.state(),
      'update.dismiss': (version) => updates.dismiss(version),
      'settings.setUpdateNotice': async (on) => {
        const settings = await repos.settings.setUpdateNotice(on)
        await updates.settingChanged()
        return settings
      },
      'workspace.get': () => repos.workspaces.focused(),
      'workspace.list': () => repos.workspaces.list(),
      'workspace.summaries': async () => {
        return Promise.all(
          (await repos.workspaces.list()).map(async (ws) => {
            const board = await boardView(ws)
            return { ...ws, ...railCounts(board, runner.isRecovering()), needsYou: (await needsYouOf(board)).length }
          })
        )
      },
      'workspace.open': openWorkspace,
      'workspace.check': async (folder) => {
        const readiness = await checkFolder(cfg.git, z.string().min(1).parse(folder))
        if (readiness.status !== 'ready') return readiness
        const base = await baseChoice(readiness.root)
        // A live workspace added again is only focused: its base doesn't change, so there is nothing to warn about.
        const { baseWarning: _current, ...plain } = readiness
        const live = (await repos.workspaces.listAll()).some((w) => !w.removed && samePath(path.resolve(w.repoPath), readiness.root))
        if (live) return { ...plain, base }
        // The branch Add workspace starts on as the base: the default one, which a removed workspace may have had too.
        const baseWarning = baseChoiceWarning(base, base.suggested)
        return baseWarning ? { ...plain, base, baseWarning } : { ...plain, base }
      },
      'workspace.previewSetup': (folder) => previewSetup(cfg.git, z.string().min(1).parse(folder)),
      // Renderer-only too: the agent intake has no way to make Mainbus commit.
      'workspace.prepare': async (folder, options) => {
        const input = z.strictObject({ commitFiles: z.boolean(), writeGitignore: z.boolean().optional() }).parse(options)
        return openWorkspace(await prepareFolder(cfg.git, z.string().min(1).parse(folder), input))
      },
      'workspace.focus': async (id) => {
        const ws = await requireWorkspace(id)
        await repos.workspaces.setFocused(ws.id)
        emit({ type: 'workspaces.changed', focusedId: ws.id })
        return ws
      },
      'workspace.remove': (id) => removeWorkspace(id),
      // Reached only through `invoke` (the renderer's IPC), like ticket.openPr and unattended.set.
      'workspace.setOpenPrOnReview': async (on, workspaceId) => {
        const ws = await repos.workspaces.setOpenPrOnReview((await requireWorkspace(workspaceId)).id, on === true)
        emit({ type: 'board.changed', workspaceId: ws.id })
        return ws
      },
      'workspace.branches': async (workspaceId) => workspaceBranches(cfg.git, await requireWorkspace(workspaceId)),
      // Renderer-only too: a base branch decides where tickets start and what pull requests target.
      'workspace.setBaseBranch': async (branch, workspaceId) => {
        const ws = await requireWorkspace(workspaceId)
        const name = await requireLocalBranch(ws.repoPath, branch)
        return applyBaseBranch(ws, name)
      },
      'workspace.setMergeMethod': async (method, workspaceId) => {
        const input = z.enum(MERGE_METHODS).parse(method)
        const ws = await repos.workspaces.setMergeMethod((await requireWorkspace(workspaceId)).id, input)
        emit({ type: 'board.changed', workspaceId: ws.id })
        return ws
      },
      // Renderer-only too: the agent intake has no way to make Mainbus commit.
      'workspace.setReportSettings': async (settings, workspaceId) => {
        const input = z
          .strictObject({ saveReports: z.boolean().optional(), reportsFolder: z.string().max(500).optional() })
          .parse(settings)
        const ws = await repos.workspaces.setReportSettings((await requireWorkspace(workspaceId)).id, input)
        emit({ type: 'board.changed', workspaceId: ws.id })
        return ws
      },
      // Renderer-only, like the settings above.
      'workspace.setRailBadge': async (badge, workspaceId) => {
        const input = z
          .strictObject({
            label: z.string().max(64).nullable().optional(),
            color: z.enum(RAIL_COLORS).nullable().optional()
          })
          .parse(badge)
        const ws = await requireWorkspace(workspaceId)
        if (typeof input.label === 'string' && input.label.trim() !== '') {
          const problem = railLabelProblem(input.label, ws.id, await repos.workspaces.list())
          if (problem) throw new Error(problem)
        }
        const saved = await repos.workspaces.setRailBadge(ws.id, input)
        emit({ type: 'board.changed', workspaceId: saved.id })
        return saved
      },
      // Renderer-only, like the others: no agent can reach it.
      'workspace.setUnattendedAtOnce': async (n, workspaceId) => {
        const value = z.number().int().parse(n)
        const checked = checkUnattendedAtOnce(value, (await repos.settings.get()).maxAgents)
        if (!checked.ok) throw new Error(checked.reason)
        const ws = await repos.workspaces.setUnattendedAtOnce((await requireWorkspace(workspaceId)).id, checked.n)
        // The mode looks at the board again, so a raised number starts more tickets at once.
        emit({ type: 'board.changed', workspaceId: ws.id })
        return ws
      },
      // Renderer-only, like the others. Sweeping at once means choosing 14 days archives what is already older, not tomorrow.
      'workspace.setAutoArchiveDays': async (days, workspaceId) => {
        const value = z.union([z.literal(7), z.literal(14), z.literal(30), z.literal(90), z.null()]).parse(days)
        const ws = await repos.workspaces.setAutoArchiveDays((await requireWorkspace(workspaceId)).id, value)
        await archiveSweeper.sweepWorkspace(ws)
        emit({ type: 'board.changed', workspaceId: ws.id })
        return ws
      },
      // Renderer-only: this command runs outside the permission guard, so no agent can set it.
      'workspace.setSetupSettings': async (settings, workspaceId) => {
        const input = z
          .strictObject({ command: z.string().max(2000).optional(), timeoutMinutes: z.number().optional() })
          .parse(settings)
        const ws = await repos.workspaces.setSetupSettings((await requireWorkspace(workspaceId)).id, input)
        emit({ type: 'board.changed', workspaceId: ws.id })
        return ws
      },
      // Renderer-only, like the setup command: these run outside the agents' permission guard.
      'workspace.setTestCommands': async (commands, workspaceId) => {
        const input = z
          .array(z.strictObject({ name: z.string().max(200), command: z.string().max(2000), format: z.enum(TEST_RESULT_FORMATS) }))
          .max(50)
          .parse(commands)
        const ws = await repos.workspaces.setTestCommands((await requireWorkspace(workspaceId)).id, input)
        emit({ type: 'baseTests.changed', workspaceId: ws.id })
        baseTests.poke()
        return ws
      },
      'workspace.timeReportTickets': async (opts, workspaceId) => reachedTicketIds(repos, (await requireWorkspace(workspaceId)).id, opts),
      'workspace.ticketTimes': async (ticketIds, workspaceId) => {
        const input = z.array(z.string().max(100)).max(TIME_REPORT_BATCH_MAX).parse(ticketIds)
        return timedTickets(repos, (await requireWorkspace(workspaceId)).id, input)
      },
      'ticket.time': (ticketId) => ticketTimeFor(repos, ticketId),
      'workspace.baseTests': async (workspaceId) => baseTests.viewOf((await requireWorkspace(workspaceId)).id),
      'workspace.runBaseTests': async (workspaceId) => {
        if (!(await repos.settings.get()).developerFeatures) throw new Error('Turn on Developer features in Settings › Developer to run base branch tests')
        const ws = await requireWorkspace(workspaceId)
        if (ws.testCommands.length === 0) throw new Error('Add a test command first')
        void baseTests.runNow(ws.id).catch(() => {})
      },
      'github.check': async (workspaceId) => pullRequests.checkGh((await requireWorkspace(workspaceId)).repoPath),

      'board.get': async (workspaceId) => {
        const ws = workspaceId === undefined ? await repos.workspaces.focused() : await requireWorkspace(workspaceId)
        const tickets = ws ? await boardView(ws) : []
        return {
          tickets,
          needsYou: await needsYouOf(tickets),
          archived: ws ? await repos.tickets.countArchived(ws.id) : 0,
          archiveNotice: ws ? await repos.archive.openNotice(ws.id) : null,
          approved: ws
            ? {
                recent: await repos.autoApprovals.since(ws.id, new Date(now().getTime() - 3_600_000).toISOString()),
                total: await repos.autoApprovals.count(ws.id)
              }
            : { recent: [], total: 0 }
        }
      },
      'archive.countOlder': async (days, workspaceId) =>
        repos.archive.countOlder((await requireWorkspace(workspaceId)).id, archiveCutoff(now(), archiveDays.parse(days)), 'bulk'),
      'archive.olderThan': async (days, workspaceId) => {
        const ws = await requireWorkspace(workspaceId)
        const olderThanDays = archiveDays.parse(days)
        const done = await repos.archive.archiveOlder(ws.id, { cutoff: archiveCutoff(now(), olderThanDays), basis: 'bulk', olderThanDays })
        if (done !== null) emit({ type: 'board.changed', workspaceId: ws.id })
        return done?.batch ?? null
      },
      'archive.restoreBatch': async (batchId) => {
        const id = z.string().min(1).parse(batchId)
        const workspaceId = (await repos.archive.batch(id))?.workspaceId
        const restored = await repos.archive.restoreBatch(id)
        if (workspaceId !== undefined) emit({ type: 'board.changed', workspaceId })
        return restored
      },
      'archive.closeNotice': async (batchId) => {
        const id = z.string().min(1).parse(batchId)
        const workspaceId = (await repos.archive.batch(id))?.workspaceId
        await repos.archive.closeNotice(id)
        if (workspaceId !== undefined) emit({ type: 'board.changed', workspaceId })
      },
      'ticket.view': async (id) => {
        const ticket = await repos.tickets.get(id)
        const ws = await requireWorkspace(ticket.workspaceId)
        return (await boardTicketsOf(ws, [ticket]))[0]!
      },
      'finished.list': async (opts, workspaceId) => {
        const ws = await requireWorkspace(workspaceId)
        const parsed = z
          .strictObject({
            scope: z.enum(['board', 'archived', 'all']).optional(),
            query: z.string().max(500).optional(),
            owner: z.enum(['mine', 'agents']).optional(),
            outcome: z.enum(['done', 'wont_do']).optional(),
            kind: z.enum(['change', 'investigate']).optional(),
            label: z.string().max(200).optional(),
            finishedFrom: z.string().max(40).optional(),
            finishedTo: z.string().max(40).optional(),
            before: z.strictObject({ finishedAt: z.string(), number: z.number().int() }).optional(),
            limit: z.number().int().min(1).max(200).optional()
          })
          .parse(opts ?? {})
        const rows = await repos.tickets.listFinished(ws.id, parsed)
        const { before: _before, limit: _limit, ...filter } = parsed
        return {
          tickets: rows.map((t) => ({
            id: t.id,
            number: t.number,
            title: t.title,
            labels: t.labels,
            kind: t.kind,
            outcome: t.outcome,
            owner: t.owner,
            pr: t.pr,
            finishedAt: t.doneAt ?? t.updatedAt,
            archivedAt: t.archivedAt
          })),
          total: await repos.tickets.countFinished(ws.id, filter),
          labels: await repos.tickets.finishedLabels(ws.id)
        }
      },

      // The user's own words: never marked as agent-written, whatever the renderer sends.
      'ticket.create': async ({ attachments: files, preset: presetName, owner: givenOwner, ...input }, workspaceId) => {
        const ws = await requireWorkspace(workspaceId)
        // The renderer is untrusted.
        const owner = z.enum(['agent', 'human']).optional().parse(givenOwner) ?? 'agent'
        if (owner === 'human') {
          if (presetName !== undefined && presetName !== '') throw new Error("Presets are for agents' tickets; a ticket of yours has no run settings")
          if (input.startWhenReady) throw new Error("A ticket of yours can't ask the orchestrator to start an agent")
        }
        const images = checkNewAttachments(files)
        // The ticket gets a copy of the preset's settings, never a link to it.
        let runSettings: RunSettings | null = null
        if (presetName !== undefined && presetName !== '') {
          if (input.kind === 'investigate') throw new Error('Presets are for Change tickets')
          const presets = await repos.presets.list(ws.id)
          const preset = findPreset(presets, presetName)
          if (!preset) throw new Error(`There is no preset ${JSON.stringify(presetName)} in ${ws.name}; its presets are ${presetNames(presets)}`)
          runSettings = presetRunSettings(preset, await repos.lineups.get(ws.id, 'change')).settings
        }
        const blockerIds = input.blockedBy ?? []
        if (blockerIds.length > 0) {
          const known = await repos.tickets.list(ws.id)
          const checked = checkBlockers(null, blockerIds, known, new Map())
          if (!checked.ok) throw new Error(checked.reason)
        }
        const ticket = await createTicket(ws, {
          ...input,
          blockedBy: undefined,
          ...(blockerIds.length > 0 ? { blockedBy: blockerIds.map((id) => ({ id })) } : {}),
          kind: input.kind === 'investigate' ? 'investigate' : 'change',
          ...(owner === 'human' ? { owner } : {}),
          source: undefined,
          via: undefined,
          intentAdded: undefined,
          agentContext: undefined,
          runSettings
        })
        for (const image of images) {
          try {
            await attachments.add(ticket.id, image.name, image.bytes)
          } catch (err) {
            emit({ type: 'board.changed', workspaceId: ws.id })
            throw new Error(`#${ticket.number} was created, but ${image.name} couldn't be attached: ${errorText(err)}`)
          }
        }
        if (images.length > 0) emit({ type: 'board.changed', workspaceId: ws.id })
        if (input.column === 'ready') await proposeStartIfAsked(ticket.id)
        return ticket
      },
      'attachment.add': async (ticketId, name, bytes) => {
        if (typeof ticketId === 'string') await assertNotDone(ticketId)
        const added = await attachments.add(ticketId, name, bytes)
        await attachmentChanged('attached', added)
        return withoutPath(added)
      },
      'attachment.remove': async (id) => {
        const found = typeof id === 'string' ? await repos.attachments.get(id) : null
        if (found) await assertNotDone(found.ticketId)
        const removed = await attachments.remove(id)
        if (removed) await attachmentChanged('removed', removed)
      },
      'attachment.list': async (ticketId) => (await attachments.list(ticketId)).map(withoutPath),
      'attachment.data': (id) => attachments.dataUrl(id),
      'ticket.update': async (id, patch) => {
        await assertNotDone(id)
        const ticket = await repos.tickets.update(id, patch)
        emit({ type: 'board.changed', workspaceId: ticket.workspaceId })
        return ticket
      },
      // Reached only through `invoke` (the renderer's IPC): the user edits blockers at any time, even when a run is open.
      'ticket.setBlockedBy': async (id, blockerIds) => {
        const ticket = await assertNotDone(id)
        const checked = await checkedBlockers(ticket, blockerIds)
        if (typeof checked === 'string') throw new Error(checked)
        await handle.db.batch(replaceDependencyStatements(handle.db, id, checked, now().toISOString()) as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])
        emit({ type: 'board.changed', workspaceId: ticket.workspaceId })
        return repos.tickets.get(id)
      },
      'ticket.appendIntent': async (id, text) => {
        await assertNotDone(id)
        const ticket = await repos.tickets.appendIntent(id, text)
        emit({ type: 'board.changed', workspaceId: ticket.workspaceId })
        return ticket
      },
      // Reached only through `invoke` (the renderer's IPC): only the user undoes the orchestrator's edit.
      'ticket.undoEdit': (editId) => undoEdit(editId),
      // Reached only through `invoke` (the renderer's IPC): only the user undoes the orchestrator's reorder.
      'ticket.undoReorder': (reorderId) => undoReorder(reorderId),
      'ticket.move': async (id, input, before) => {
        // The renderer is untrusted.
        const column = z.enum(BOARD_COLUMNS as [Column, ...Column[]]).parse(input)
        if (column === 'done') return moveTicketToDone(id)
        const rank = await rankFor(id, column, before)
        // Unattended mode hears of the move only once the runner has accepted it: a refused move changes nothing for it.
        await runner.moveToColumn(id, column, rank, async () => (await modeOfTicket(id))?.userMoved(id, column))
        if (column === 'ready') await proposeStartIfAsked(id)
        return 'moved'
      },
      // Reached only through `invoke` (the renderer's IPC), from the confirmed Move and stop dialog: a plain move stays refused.
      'ticket.moveAndStop': async (id, input, before) => {
        const column = z.enum(BOARD_COLUMNS as [Column, ...Column[]]).parse(input)
        const rank = column === 'done' ? undefined : await rankFor(id, column, before)
        const result = await runner.moveAndStop(id, column, rank, {
          beforeStop: async () => (await modeOfTicket(id))?.userStopped(id),
          accepted: async () => (await modeOfTicket(id))?.userMoved(id, column)
        })
        if (result.outcome === 'moved' && column === 'ready') await proposeStartIfAsked(id)
        return result
      },
      // Reached only through `invoke` (the renderer's IPC): the orchestrator has no way to drop a ticket.
      'ticket.wontDo': async (id, input) => {
        const opts = z
          .strictObject({ reason: z.string().max(1000).optional(), releaseDependents: z.boolean().optional(), stopRun: z.boolean().optional() })
          .parse(input ?? {})
        const reason = (opts.reason ?? '').trim()
        ;(await modeOfTicket(id))?.userMoved(id, 'done')
        return runner.wontDo(
          id,
          { reason: reason === '' ? null : reason, release: opts.releaseDependents === true, stopRun: opts.stopRun === true },
          async () => (await modeOfTicket(id))?.userStopped(id)
        )
      },
      // Reached only through `invoke` (the renderer's IPC), like wontDo: no tool, proposal, CLI or MCP path can delete a ticket.
      'ticket.deletePreview': async (id) => runner.deletionPlan(id),
      'ticket.deletedIds': async () => (await repos.ticketDeletions.deleted()).map((d) => ({ id: d.id, number: d.number, workspaceId: d.workspaceId })),
      'ticket.delete': async (id, input) => {
        const opts = z
          .strictObject({
            typedNumber: z.number().int().optional(),
            releaseDependents: z.array(z.string()).max(1000),
            discardUncommitted: z.boolean().optional(),
            deleteLeftover: z.boolean().optional()
          })
          .parse(input ?? {})
        if (typeof id !== 'string') throw new Error('Unknown ticket')
        if (promoting.has(id) || merging.has(id)) throw new Error('This ticket is being promoted or merged; try again in a moment')
        if (deleting.has(id)) throw new Error('This ticket is already being deleted')
        deleting.add(id)
        try {
          const result = await runner.deleteTicket(id, opts)
          if (result.outcome === 'deleted') {
            // The files go (what can't is finished at the next launch).
            await finishDeletions(repos.ticketDeletions, cfg.removeDir ?? ((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 })), (m) => console.warn(m), id).catch(() => {})
            void freshness.refresh(result.workspaceId, { fetch: false }).catch(() => {})
          }
          return result.outcome === 'deleted' ? { outcome: 'deleted' as const, number: result.number } : result
        } finally {
          deleting.delete(id)
        }
      },
      'ticket.reorder': async (id, before) => {
        if (before !== null && typeof before !== 'string') throw new Error('before must be a ticket id or null')
        const ticket = await repos.tickets.get(id)
        const { column } = await runner.stateOf(id)
        if (!isRanked(column)) throw new Error(`#${ticket.number} is in ${COLUMNS[column]}; only Backlog and Ready can be reordered`)
        await reorderColumn(ticket.workspaceId, column, (inColumn) => {
          if (before !== null && !inColumn.some((t) => t.id === before)) throw new Error(`That ticket isn't in ${COLUMNS[column]} any more`)
          if (before === id) throw new Error('A ticket cannot be placed before itself')
          return { ids: [id], place: before === null ? { at: 'bottom' } : { at: 'before', id: before } }
        })
      },
      'ticket.draftPromotion': async (id) => {
        const ticket = await repos.tickets.get(id)
        const why = await whyNotPromotableNow(ticket)
        if (why !== null) throw new Error(why)
        return { title: ticket.title, ...(await draftPromotion(ticket)) }
      },
      'ticket.promote': (id, fields) => promoteTicket(id, fields),
      'ticket.hold': (id, opts) => holds.hold(id, opts),
      'ticket.unhold': (id) => holds.unhold(id),
      'ticket.archive': async (ids) => {
        const archived = await repos.tickets.archive(z.array(z.string().min(1)).parse(ids))
        for (const workspaceId of new Set(archived.map((t) => t.workspaceId))) emit({ type: 'board.changed', workspaceId })
      },
      'ticket.unarchive': async (ids) => {
        const restored = await repos.tickets.unarchive(z.array(z.string().min(1)).parse(ids))
        for (const workspaceId of new Set(restored.map((t) => t.workspaceId))) emit({ type: 'board.changed', workspaceId })
      },
      'ticket.setRunSettings': (id, settings) => setRunSettings(id, settings),
      'ticket.setOwner': (id, owner) => setOwner(id, owner),
      'ticket.openPr': (id) => runner.openPr(id),
      'ticket.saveReport': (id) => runner.saveReport(id),
      'ticket.runSetup': (id) => runner.runSetupAgain(id),
      'ticket.updateFromMain': (id) => updateFromMain(id),
      // Reached only through `invoke` (the renderer's IPC): the intake has no way to make Mainbus merge, and the orchestrator can only propose it.
      'ticket.mergePreview': (id) => mergePreview(id),
      'ticket.merge': (id, opts) => {
        const input = z
          .strictObject({ deleteBranch: z.boolean().optional(), moveToDone: z.boolean().optional(), expect: z.custom<MergePlan>((v) => typeof v === 'object' && v !== null) })
          .parse(opts)
        return mergeTicket(id, input)
      },

      // Every run of the ticket, oldest first, so Start again keeps the earlier runs in view.
      'thread.get': async (ticketId) => {
        const runs = await repos.runs.listForTicket(ticketId)
        const events = (await Promise.all(runs.map((run) => repos.runs.events(run.id)))).flat()
        return {
          events,
          decisions: await repos.decisions.forTicket(ticketId),
          runs: runs.map((run) => ({ id: run.id, ticketRunId: run.ticketRunId, role: run.role }))
        }
      },

      // The user starting a held ticket by hand releases its hold (once the start has gone through).
      'agent.start': async (ticketId, opts) => {
        await startChecked(ticketId, opts, 'ticket')
        await holds.unhold(ticketId)
      },
      'agent.send': (ticketId, text) => {
        requireRuntime()
        return runner.send(ticketId, text)
      },
      'agent.stop': (ticketId) => stopTicket(ticketId),
      'agent.continue': (ticketId) => {
        requireRuntime()
        return runner.continue(ticketId)
      },
      'agent.pause': (ticketId) => pauseTicket(ticketId),
      'agent.resume': (ticketId) => {
        requireRuntime()
        return runner.resumePaused(ticketId)
      },
      'agent.skip': (ticketId) => skipTicket(ticketId),
      'decision.answer': (id, answer, via) => {
        requireRuntime()
        return runner.answer(id, answer, via)
      },

      'decision.defer': (id, until) => holds.defer(id, until),
      'decision.bringBack': (id) => holds.bringBack(id),

      'lineup.get': async (lineup = 'change', workspaceId) => repos.lineups.get((await requireWorkspace(workspaceId)).id, knownLineup(lineup)),
      // The board changes too: before a ticket's first run, its lineup strip is the workspace lineup.
      'lineup.save': async (roles, lineup = 'change', workspaceId) => {
        const ws = await requireWorkspace(workspaceId)
        const saved = await repos.lineups.save(ws.id, roles, knownLineup(lineup))
        emit({ type: 'board.changed', workspaceId: ws.id })
        return saved
      },

      'preset.list': async (workspaceId) => repos.presets.list((await requireWorkspace(workspaceId)).id),
      'preset.save': async (preset, workspaceId) => {
        const ws = await requireWorkspace(workspaceId)
        if (typeof preset !== 'object' || preset === null || typeof preset.name !== 'string') throw new Error('The preset is not valid')
        await roleModelsReady
        const settings = checkRunSettings(preset.settings, await repos.lineups.get(ws.id, 'change'))
        return repos.presets.save(ws.id, { ...(preset.id !== undefined ? { id: preset.id } : {}), name: preset.name, settings })
      },
      'preset.remove': async (id) => {
        await repos.presets.remove(id)
      },

      'allowRules.list': async (workspaceId) => {
        const ws = workspaceId === undefined ? await repos.workspaces.focused() : await requireWorkspace(workspaceId)
        return ws ? repos.allowRules.list(ws.id) : []
      },
      'allowRules.remove': (id) => repos.allowRules.remove(id),

      'agents.launcher': () => currentLauncher(),
      'agents.installCommand': async () => {
        if (!cfg.installAgentCommand) throw new Error("This app can't set up the mainbus command")
        await cfg.installAgentCommand()
        const launcher = currentLauncher()
        if (!launcher) throw new Error("This app can't set up the mainbus command")
        return launcher
      },

      // Reached only through `invoke` (the renderer's IPC); the intake handler below has no way to it.
      'settings.get': () => repos.settings.get(),
      'settings.setMaxAgents': async (n) => {
        const settings = await repos.settings.setMaxAgents(n)
        // A higher cap may let queued agents start; a lower one waits for the count to fall.
        runner.kickQueue()
        return settings
      },

      'settings.setWhenClosed': (v) => repos.settings.setWhenClosed(v),
      'settings.setOrchestratorWebAccess': (on) => repos.settings.setOrchestratorWebAccess(on),
      'settings.setReviewDone': (v) => repos.settings.setReviewDone(v),
      'settings.setTicketFoldersLocation': async (location) => {
        const checked = await checkTicketFoldersLocation(location, { dataHome: cfg.paths.root, workspaces: await repos.workspaces.list(), git: cfg.git })
        return { settings: await repos.settings.setTicketFoldersLocation(checked.location), warning: checked.warning }
      },
      // Read at the start of each orchestrator turn: a turn under way keeps the model and effort it started with.
      'settings.setOrchestratorModel': async (family) => {
        // A family the binary doesn't offer is refused; the repo refuses anything that is no family at all.
        const { options } = await orchestratorModels.load()
        if (isOrchestratorFamily(family) && !options.some((o) => o.family === family)) {
          throw new Error(`${familyName(family)} isn't offered by your claude`)
        }
        const settings = await repos.settings.setOrchestratorModel(family)
        await emitOrchestratorModel()
        return settings
      },
      'settings.setOrchestratorEffort': async (effort) => {
        const settings = await repos.settings.setOrchestratorEffort(effort)
        await emitOrchestratorModel()
        return settings
      },
      'settings.setDeveloperFeatures': async (on) => {
        const settings = await repos.settings.setDeveloperFeatures(on)
        emit({ type: 'developer.changed', on: settings.developerFeatures })
        if (settings.developerFeatures) baseTests.poke()
        else baseTests.pause()
        return settings
      },
      'settings.setTheme': async (v) => {
        const settings = await repos.settings.setTheme(v)
        emit({ type: 'theme.changed', theme: settings.theme })
        return settings
      },
      'settings.setVoice': async (patch) => {
        const settings = await repos.settings.setVoice(patch)
        emit({ type: 'voice.changed', voice: settings.voice })
        return settings
      },
      'voice.models': () => voiceModels.statuses(),
      'voice.downloadModel': (id) => voiceModels.download(id),
      'voice.cancelDownload': (id) => voiceModels.cancel(id),
      'voice.removeModel': (id) => voiceModels.remove(id),

      'unattended.get': async (workspaceId) => {
        // Before any workspace is open there is nothing to run.
        const ws = workspaceId === undefined ? await repos.workspaces.focused() : await requireWorkspace(workspaceId)
        return ws ? modeFor(ws).get() : { on: false, status: { kind: 'off' } }
      },
      'unattended.approvals': async (opts, workspaceId) => {
        const ws = await requireWorkspace(workspaceId)
        const parsed = z
          .strictObject({
            ticketId: z.string().min(1).optional(),
            before: z.strictObject({ at: z.string(), id: z.string() }).optional(),
            limit: z.number().int().min(1).max(200).optional()
          })
          .parse(opts ?? {})
        return {
          approvals: await repos.autoApprovals.list(ws.id, { ...parsed, limit: parsed.limit ?? 50 }),
          tickets: await repos.autoApprovals.tickets(ws.id),
          total: await repos.autoApprovals.count(ws.id, parsed.ticketId)
        }
      },
      'unattended.set': async (on, workspaceId) => modeFor(await requireWorkspace(workspaceId)).set(on === true),

      // Reached only through `invoke` (the renderer's IPC), like unattended.set.
      'usage.get': () => gate.state(),
      'usage.resumeNow': () => gate.resumeNow(),
      'login.get': () => loginGate.state(),
      'login.recheck': () => loginGate.recheck(),

      // Reached only through `invoke` (the renderer's IPC). Like Stop, stopping and reading need no runtime.
      'orchestrator.get': () => orchestrator.get(),
      'ticket.lookup': async (refs) => {
        const found: TicketLookup[] = []
        for (const ref of z.array(z.object({ workspaceId: z.string().min(1), number: z.number().int() })).max(TICKET_LOOKUP_MAX).parse(refs)) {
          const ticket = await repos.tickets.byNumber(ref.workspaceId, ref.number)
          if (ticket) found.push({ workspaceId: ref.workspaceId, number: ticket.number, id: ticket.id, title: ticket.title })
        }
        return found
      },
      'files.resolve': (paths, workspaceId) => files.resolve(z.array(z.string()).parse(paths), workspaceId),
      'files.preview': (p) => files.preview(z.string().parse(p)),
      'files.open': (p) => files.open(z.string().parse(p)),
      'files.reveal': (p) => files.reveal(z.string().parse(p)),
      'orchestrator.usage': async () => orchestratorUsage((await orchestrator.get()).events),
      'orchestrator.model': () => orchestratorModelState(),
      'models.list': async () => {
        await roleModelsReady
        return modelOptions()
      },
      'orchestrator.send': (text, images, mentions) => {
        requireRuntime()
        return orchestrator.send(text, images, mentions)
      },
      'orchestrator.image': (id) => orchestratorImages.dataUrl(id),
      'orchestrator.stop': () => orchestrator.stop(),
      'orchestrator.editQueued': (id, text) => orchestrator.editQueued(id, text),
      'orchestrator.removeQueued': (id) => orchestrator.removeQueued(id),
      'orchestrator.sendQueuedNow': (id) => {
        requireRuntime()
        return orchestrator.sendQueuedNow(id)
      },
      // They act on the ticket's own workspace, whichever one is focused.
      'ticket.proposeStart': async (ticketId) => {
        await roleModelsReady
        return orchestrator.proposeStartFromDrag(await repos.tickets.get(ticketId))
      },
      'ticket.proposeReplace': async (ticketId) => orchestrator.proposeReplaceFromButton(await repos.tickets.get(ticketId)),
      // Reached only through `invoke` (the renderer's IPC): only the user decides a proposal. No runtime needed.
      'proposal.confirm': async (id, override) => {
        await roleModelsReady
        return proposals.confirm(id, override)
      },
      'proposal.reject': (id) => proposals.reject(id)
    }

    const intake = createIntakeHandler({
      workspaces: () => repos.workspaces.list(),
      ticketFolders: ticketFoldersOf,
      createTicket: (ws, input) => createTicket(ws, { ...input, blockedBy: undefined }),
      tickets: boardTickets,
      ticket: boardTicket,
      baseTests: (ws) => baseTests.summaryOf(ws.id),
      baseTestsShown: async () => (await repos.settings.get()).developerFeatures
    })

    let disposal: Promise<void> | null = null
    return {
      async settled() {
        await recovery
        // A start by a mode kicks the queue, and the other way round: go on until a pass finds nothing to wait for.
        for (;;) {
          const waited = [await runner.settled(), ...(await Promise.all([...modes.values()].map((m) => m.settled())))]
          if (!waited.some(Boolean)) return
        }
      },
      async invoke(k, ...args) {
        if (disposal) throw new Error('Mainbus is shutting down')
        if (!Object.hasOwn(handlers, k)) throw new Error(`Unknown command: ${String(k)}`)
        const handler = handlers[k] as (...a: unknown[]) => unknown
        return (await handler(...args)) as CommandResult<typeof k>
      },
      intake(method, params) {
        if (disposal) return Promise.reject(new Error('Mainbus is shutting down'))
        return intake(method, params)
      },
      on(listener) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      dispose() {
        disposal ??= (async () => {
          try {
            // First, so the queue starts nothing while the agents are stopped.
            for (const m of modes.values()) m.dispose()
            gate.dispose()
            loginGate.dispose()
            holds.dispose()
            stuckDetector.dispose()
            archiveSweeper.dispose()
            freshness.dispose()
            baseTests.dispose()
            wakeScheduler.dispose()
            updates.dispose()
            await Promise.all([runner.shutdown(), orchestrator.shutdown()])
            // Recovery stops at its next step once the runner is shutting down; wait for it, but not for long.
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, RECOVERY_WAIT_MS)
              void recovery.finally(() => {
                clearTimeout(timer)
                resolve()
              })
            })
          } finally {
            // A measurement under way reads the database.
            await freshness.idle()
            await baseTests.idle()
            await updates.idle()
            listeners.clear()
            handle.close()
          }
        })()
        return disposal
      }
    }
  } catch (error) {
    handle.close()
    throw error
  }
}

import type { Db } from '../db/open'
import { createAllowRuleRepo, type AllowRuleRepo } from './allowRules'
import { createBaseTestRepo, type BaseTestRepo } from './baseTests'
import { createArchiveRepo, type ArchiveRepo } from './archive'
import { createAutoApprovalRepo, type AutoApprovalRepo } from './autoApprovals'
import { createAttachmentRepo, type AttachmentRepo } from './attachments'
import { createCleanupRepo, type PendingCleanupRepo } from './cleanups'
import { createDependencyRepo, type DependencyRepo } from './dependencies'
import { createDecisionRepo, type DecisionRepo } from './decisions'
import { createHoldRepo, type HoldRepo } from './holds'
import { createLineupRepo, type LineupRepo } from './lineups'
import { createOrchestratorRepo, type OrchestratorRepo } from './orchestrator'
import { createOrchestratorQueueRepo, type OrchestratorQueueRepo } from './orchestratorQueue'
import { createOrchestratorImageRepo, type OrchestratorImageRepo } from './orchestratorImages'
import { createPresetRepo, type PresetRepo } from './presets'
import { createProposalRepo, type ProposalRepo } from './proposals'
import { createRunRepo, type RunRepo } from './runs'
import { createSettingsRepo, type SettingsRepo } from './settings'
import { createTicketEditRepo, type TicketEditRepo } from './ticketEdits'
import { createTicketReorderRepo, type TicketReorderRepo } from './ticketReorders'
import { createStuckRepo, type StuckRepo } from './stuck'
import { createTicketDeletionRepo, type TicketDeletionRepo } from './ticketDeletion'
import { createTicketRepo, type TicketRepo } from './tickets'
import { createWakeRepo, type WakeRepo } from './wakes'
import { createWorkspaceRepo, type WorkspaceRepo } from './workspaces'

export interface Repos {
  workspaces: WorkspaceRepo
  lineups: LineupRepo
  presets: PresetRepo
  tickets: TicketRepo
  ticketDeletions: TicketDeletionRepo
  archive: ArchiveRepo
  autoApprovals: AutoApprovalRepo
  ticketEdits: TicketEditRepo
  ticketReorders: TicketReorderRepo
  attachments: AttachmentRepo
  allowRules: AllowRuleRepo
  runs: RunRepo
  decisions: DecisionRepo
  cleanups: PendingCleanupRepo
  orchestrator: OrchestratorRepo
  orchestratorImages: OrchestratorImageRepo
  orchestratorQueue: OrchestratorQueueRepo
  proposals: ProposalRepo
  holds: HoldRepo
  dependencies: DependencyRepo
  stuck: StuckRepo
  wakes: WakeRepo
  settings: SettingsRepo
  baseTests: BaseTestRepo
}

export function createRepos(db: Db, now: () => Date, opts: { developerFromEnv?: boolean } = {}): Repos {
  const tickets = createTicketRepo(db, now)
  return {
    workspaces: createWorkspaceRepo(db, now),
    lineups: createLineupRepo(db),
    presets: createPresetRepo(db, now),
    tickets,
    ticketDeletions: createTicketDeletionRepo(db, now),
    archive: createArchiveRepo(db, now),
    autoApprovals: createAutoApprovalRepo(db, now),
    ticketEdits: createTicketEditRepo(db, now, tickets),
    ticketReorders: createTicketReorderRepo(db, now),
    attachments: createAttachmentRepo(db, now),
    allowRules: createAllowRuleRepo(db),
    runs: createRunRepo(db, now),
    decisions: createDecisionRepo(db, now),
    cleanups: createCleanupRepo(db, now),
    orchestrator: createOrchestratorRepo(db, now),
    orchestratorImages: createOrchestratorImageRepo(db, now),
    orchestratorQueue: createOrchestratorQueueRepo(db, now),
    proposals: createProposalRepo(db, now),
    holds: createHoldRepo(db, now),
    dependencies: createDependencyRepo(db, now),
    stuck: createStuckRepo(db, now),
    wakes: createWakeRepo(db, now),
    settings: createSettingsRepo(db, opts),
    baseTests: createBaseTestRepo(db)
  }
}

import { Alert, Anchor, Badge, Box, Button, Center, Flex, Group, Loader, Menu, Stack, Tabs, Text, Title, Tooltip } from '@mantine/core'
import { Fragment, useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { invoke } from '../api'
import { attachToTicket, useImagePaste } from '../attachments/files'
import { asOwnChange } from '../board/ownChanges'
import { HoldChip } from '../board/HoldChip'
import { FreshnessChip } from '../board/FreshnessChip'
import { CONFLICT_LOOK } from '../board/chipStyles'
import { YouBadge } from '../board/YouBadge'
import { agentsMayAct } from '../../../shared/owner'
import { StuckChip, StuckEvidence } from '../board/StuckChip'
import { PausedChip, PhaseChip, PrLink, QueuedChip, SettingUpChip } from '../board/TicketCard'
import { showError } from '../notify'
import { useMainbus, type BoardTicket } from '../store'
import { showAgentError } from '../thread/agentError'
import { Composer } from '../thread/Composer'
import { liveLine } from '../thread/liveLine'
import { Thread } from '../thread/Thread'
import { useThread } from '../thread/useThread'
import { Activity, ContextPane } from './ContextPane'
import { BriefSummary } from './BriefSummary'
import { OutcomeTab, latestHandoff } from './OutcomeTab'
import { TimeSection, useTicketTime } from './TimeSection'
import { UsageSection } from './UsageSection'
import { TAB_LABELS, defaultTab, relativeTime, replyTarget, type TicketTab } from './ticketTabs'
import { formatCost, ticketUsage } from '../../../shared/usageTotals'
import { formatMinutes } from '../../../shared/timeBreakdown'
import { ContextResizeHandle } from './ContextResizeHandle'
import { DEFAULT_CONTEXT_WIDTH, clampContextWidth, maxContextWidth, readContextWidth, writeContextWidth } from './contextWidth'
import { useHoldMenu } from './HoldMenu'
import { LineupStrip } from './LineupStrip'
import { TITLES as COLUMNS, useMoveMenu, moveWithNotices } from './MoveMenu'
import { ticketActions, type ActionId } from './ticketActions'
import { runSettingsName } from '../../../shared/runSettings'
import { DeleteTicketModal } from './DeleteTicketModal'
import { WontDoBadge, WontDoReason } from '../board/WontDoBadge'
import { movesToReady } from './HandToAgentsModal'
import { PromoteModal } from './PromoteModal'
import { PreviousRunView } from './PreviousRunView'
import { RunSettingsModal, runSettingsEditable } from './RunSettingsModal'
import { SkipModal } from './SkipModal'
import { MergeModal } from './MergeModal'
import { UpdateFromMainModal } from './UpdateFromMainModal'
import { StartBlockedModal } from './StartBlockedModal'
import { openBlockers } from '../../../shared/dependencies'

/** Below this width the ticket view has no room for the side pane beside a usable conversation (the pane plus about 420 px). */
const NARROW_BELOW = 800

/** True when the ticket view is too narrow for the side pane beside the conversation. 0 means not laid out yet: not narrow. */
export function isNarrowTicketView(width: number): boolean {
  return width > 0 && width < NARROW_BELOW
}

/** The element's width, kept up to date; 0 until it is measured. */
function useElementWidth(): [(el: HTMLElement | null) => void, number] {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!el) return
    const measure = (): void => setWidth(el.getBoundingClientRect().width)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [el])
  return [setEl, width]
}

/** The split view for one ticket: its context on the left, the live agent thread on the right. */
export function TicketView(): ReactElement {
  const ticketId = useMainbus((s) => s.currentTicketId)
  // An archived ticket isn't on the board: the store reads it by id.
  const ticket = useMainbus((s) => s.tickets.find((t) => t.id === ticketId) ?? (s.offBoardTicket?.id === ticketId ? s.offBoardTicket : undefined))
  const loading = useMainbus((s) => s.offBoardLoading)
  const workspace = useMainbus((s) => s.workspace)
  const closeTicket = useMainbus((s) => s.closeTicket)
  const fromArchive = useMainbus((s) => s.finishedOpen)
  const fromApprovals = useMainbus((s) => s.approvalsOpen)
  const [widthRef, width] = useElementWidth()
  const narrow = isNarrowTicketView(width)
  // Narrow only: the side pane, opened over the conversation.
  const [detailsOpen, setDetailsOpen] = useState(false)

  const back = (
    <Anchor component="button" type="button" size="sm" onClick={closeTicket} style={{ alignSelf: 'flex-start' }}>
      {fromApprovals ? '← Approved by Unattended' : fromArchive ? '← Finished tickets' : `← ${workspace?.name ?? 'Workspace'} board`}
    </Anchor>
  )

  if (!ticket) {
    return (
      <Stack p="md" gap="md">
        {back}
        {loading ? (
          <Loader size="sm" aria-label="Loading the ticket" />
        ) : (
          <Text>This ticket is no longer on the board.</Text>
        )}
      </Stack>
    )
  }

  return (
    // Fills Main (a flex column of 100dvh, under the usage banner): 100vh would overshoot it and leave scroll area.
    <Flex direction="column" flex={1} mih={0} ref={widthRef}>
      <TicketBody key={ticket.id} ticket={ticket} back={back} narrow={narrow} viewWidth={width} detailsOpen={detailsOpen} onToggleDetails={() => setDetailsOpen((o) => !o)} onCloseDetails={() => setDetailsOpen(false)} />
    </Flex>
  )
}

/** Why Mainbus couldn't push the branch or open the PR, with a Retry that runs the same steps again. */
function PrFailure({ ticket }: { ticket: BoardTicket }): ReactElement {
  const [retrying, setRetrying] = useState(false)

  async function retry(): Promise<void> {
    setRetrying(true)
    try {
      // A new failure comes back on the ticket, through the board; a refusal comes back here.
      await invoke('ticket.openPr', ticket.id)
    } catch (err) {
      showError(err, "Couldn't open a PR")
    } finally {
      setRetrying(false)
    }
  }

  return (
    <Alert color="needs" variant="light" p="xs" mt={4}>
      <Group gap="sm" wrap="nowrap" justify="space-between">
        <Text size="sm">{`Couldn't open a PR: ${ticket.prError}`}</Text>
        <Button size="compact-sm" variant="default" loading={retrying} onClick={() => void retry()}>
          Retry
        </Button>
      </Group>
    </Alert>
  )
}

/** Why Mainbus couldn't save the report as a file in the repo (the report itself is kept), with a retry. */
function ReportFileFailure({ ticket }: { ticket: BoardTicket }): ReactElement {
  const [saving, setSaving] = useState(false)

  async function retry(): Promise<void> {
    setSaving(true)
    try {
      // A new failure comes back on the ticket, through the board; a refusal comes back here.
      await invoke('ticket.saveReport', ticket.id)
    } catch (err) {
      showError(err, "Couldn't save the report to the repo")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Alert color="needs" variant="light" p="xs" mt={4}>
      <Group gap="sm" wrap="nowrap" justify="space-between">
        <Text size="sm">{`Couldn't save the report to the repo: ${ticket.reportFileError?.replace(/\.$/, '')}. The report is kept on the ticket.`}</Text>
        <Button size="compact-sm" variant="default" loading={saving} onClick={() => void retry()} style={{ flexShrink: 0 }}>
          Save report to repo
        </Button>
      </Group>
    </Alert>
  )
}

const DETAILS_ID = 'ticket-details'

function TicketBody({
  ticket,
  back,
  narrow,
  viewWidth,
  detailsOpen,
  onToggleDetails,
  onCloseDetails
}: {
  ticket: BoardTicket
  back: ReactElement
  narrow: boolean
  viewWidth: number
  detailsOpen: boolean
  onToggleDetails: () => void
  onCloseDetails: () => void
}): ReactElement {
  const thread = useThread(ticket.id)
  // The tab the person picked; until then the state-dependent default (Conversation while a run is open, Outcome after the last hand-off).
  const [picked, setPicked] = useState<TicketTab | null>(() => useMainbus.getState().openedTab)
  // Counts up each time "Edit" or "Add to your words" in the summary asks the Brief tab to open its editor or focus its box.
  const [specEditRequest, setSpecEditRequest] = useState(0)
  const [storedWidth, setStoredWidth] = useState(readContextWidth)
  const contextMax = maxContextWidth(viewWidth)
  const contextWidth = clampContextWidth(storedWidth, viewWidth)
  function onContextWidthChange(next: number, done: boolean): void {
    setStoredWidth(next)
    if (done) writeContextWidth(next)
  }
  // A move the engine has not finished (a move to Done may remove the worktree): nothing may start meanwhile.
  const moving = useMainbus((s) => ticket.id in s.pendingMoves)
  const [busy, setBusy] = useState(false)
  // Run setup again has been asked for and the engine has not answered yet; setup can take minutes, so it never holds `busy` (Stop must stay usable).
  const [startingSetup, setStartingSetup] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Held in a ref as well: two clicks in the same tick must not both pass the guard.
  const working = useRef(false)
  // True once this screen has started a run that the board has not shown yet, so a retried send does not start again.
  const started = useRef(false)
  const [skipping, setSkipping] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [merging, setMerging] = useState(false)
  // Start was asked for while a blocker isn't Done: the question is showing.
  const [askingStart, setAskingStart] = useState(false)
  const openBlocked = openBlockers(ticket.blockedBy)
  const [promoting, setPromoting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const promoted = ticket.promotion.to !== null
  const announce = useMainbus((s) => s.announce)
  // A replaced run opened on its own, read-only; null for the live thread.
  const [viewing, setViewing] = useState<string | null>(null)
  const proposeReplace = useMainbus((s) => s.proposeReplace)
  const workspace = useMainbus((s) => s.workspace)
  const { agentStatus, canContinue, phase, pausedByUser, pausedByLimit, settingUp } = ticket.state
  const isDone = phase === 'done'
  // The user's own ticket: nothing here starts, steers or updates an agent.
  const mine = !agentsMayAct(ticket)
  // An Investigate ticket's report can become a Change ticket, once.
  const canPromote =
    ticket.kind === 'investigate' && !!ticket.report && (ticket.state.column === 'review' || ticket.state.column === 'done') && !promoted
  const ended = agentStatus === 'failed' || agentStatus === 'handed_off'
  // A ticket whose latest run ended can be started again; a done ticket cannot (it would re-create the removed worktree).
  const canStart = !mine && !isDone && ((agentStatus === null && !canContinue) || ended)
  const runOpen =
    canContinue || pausedByUser || pausedByLimit === true || agentStatus === 'working' || agentStatus === 'queued' || agentStatus === 'waiting_on_you'

  // "Run setup again": the workspace has a command, the folder exists and no role is working or about to be.
  const canRunSetup =
    !mine &&
    !isDone &&
    settingUp !== true &&
    (workspace?.setupCommand ?? '') !== '' &&
    ticket.worktreePath !== null &&
    (agentStatus === null || agentStatus === 'handed_off' || agentStatus === 'failed' || agentStatus === 'paused')

  // "Update from main": the branch lacks commits of the base and no role is working, queued or starting. A paused or waiting run is ended by it.
  const canUpdate =
    !mine &&
    !isDone &&
    ticket.kind === 'change' &&
    (ticket.freshness?.behind ?? 0) > 0 &&
    ticket.worktreePath !== null &&
    settingUp !== true &&
    (agentStatus === null || agentStatus === 'handed_off' || agentStatus === 'failed' || agentStatus === 'paused' || agentStatus === 'waiting_on_you')

  const conflicts = (ticket.freshness?.conflicts.length ?? 0) > 0

  // "Merge…": a ticket in Review with a branch.
  const canMerge = !mine && !isDone && ticket.state.column === 'review' && ticket.branch !== null && settingUp !== true

  useEffect(() => {
    started.current = false
  }, [agentStatus, canContinue])

  // Opened over the conversation: focus moves into the pane.
  const detailsRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (narrow && detailsOpen) detailsRef.current?.focus({ preventScroll: true })
  }, [narrow, detailsOpen])

  function runSetup(): void {
    setStartingSetup(true)
    // The result lands in the thread; only a refusal comes back here.
    invoke('ticket.runSetup', ticket.id)
      .catch((err: unknown) => showAgentError(err, 'Could not run setup'))
      .finally(() => setStartingSetup(false))
  }

  /** Runs one agent command at a time; resolves false when it failed or another one was in progress. */
  async function guarded(step: () => Promise<void>, title: string): Promise<boolean> {
    if (working.current) return false
    working.current = true
    setBusy(true)
    try {
      await asOwnChange(ticket.id, step)
      return true
    } catch (err) {
      showAgentError(err, title)
      return false
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  async function control(
    command: 'agent.start' | 'agent.stop' | 'agent.continue' | 'agent.pause' | 'agent.resume',
    title: string,
    startAnyway = false
  ): Promise<void> {
    await guarded(async () => {
      if (command === 'agent.start' && startAnyway) await invoke(command, ticket.id, { startAnyway: true })
      else await invoke(command, ticket.id)
      if (command === 'agent.start') started.current = false
    }, title)
  }

  /** Start, Start again and the empty panel's Start: a ticket with an open blocker asks first. */
  function start(): void {
    if (openBlocked.length > 0) setAskingStart(true)
    else void control('agent.start', 'Could not start')
  }

  async function send(text: string): Promise<void> {
    // Another command is in progress, or a move that would have to finish before a start: keep the text, say nothing.
    if (working.current || (moving && canStart && !started.current)) throw new Error('busy')
    // A blocked ticket asks before it starts; the text stays in the box, and sending again follows once the run has started.
    if (canStart && !started.current && openBlocked.length > 0) {
      setAskingStart(true)
      throw new Error('busy')
    }
    const delivered = await guarded(async () => {
      // A new run starts first, then gets the message.
      if (canStart && !started.current) {
        await invoke('agent.start', ticket.id)
        started.current = true
      }
      await invoke('agent.send', ticket.id, text)
      started.current = false
    }, 'Could not send your message')
    if (!delivered) throw new Error('not sent')
  }

  /** Archives the Done ticket, or restores the archived one to Done; the screen reader hears which. */
  async function setArchived(archive: boolean): Promise<void> {
    const done = await guarded(async () => {
      await invoke(archive ? 'ticket.archive' : 'ticket.unarchive', [ticket.id])
      // Read before announcing, so what is on screen already matches what is said.
      await useMainbus.getState().refreshBoard()
    }, archive ? 'Could not archive' : 'Could not restore')
    if (!done) return
    announce(archive ? `Archived #${ticket.number} ${ticket.title}` : `Restored #${ticket.number} ${ticket.title} to Done`)
    // The button that was pressed is replaced by its opposite: focus stays where the person was.
    setTimeout(() => document.querySelector<HTMLElement>('[data-archive-toggle]')?.focus(), 0)
  }

  /** Holds the ticket until a date (ISO) or with no date. Resolves true once it is held. */
  function hold(until: string | null): Promise<boolean> {
    return guarded(async () => {
      await invoke('ticket.hold', ticket.id, until === null ? {} : { until })
    }, 'Could not hold')
  }

  /** Skip to next role, once confirmed. Resolves true once skipped. */
  function skip(): Promise<boolean> {
    return guarded(() => invoke('agent.skip', ticket.id), 'Could not skip')
  }

  function updateFromMain(): Promise<boolean> {
    return guarded(() => invoke('ticket.updateFromMain', ticket.id), 'Could not update from main')
  }

  /** Replace…: opens the replace card in the orchestrator panel, with no stuck episode needed. */
  function replace(): Promise<boolean> {
    return guarded(() => proposeReplace(ticket.id), 'Could not propose a replacement')
  }

  /** Mark done: the same move as the Move to… menu, with its notices. */
  async function markDone(): Promise<void> {
    await moveWithNotices(useMainbus.getState().moveTicket, ticket.id, 'done')
  }

  /** Hands the ticket to agents, once confirmed. Resolves true once it is. */
  async function handToAgents(): Promise<boolean> {
    const done = await guarded(() => invoke('ticket.setOwner', ticket.id, 'agent').then(() => undefined), 'Could not hand it to agents')
    if (done) {
      announce(`Handed #${ticket.number} to agents${movesToReady(ticket.state.column) ? '; it moved to Ready' : ''}`)
      // The panel is replaced: focus goes to Start once it renders, else to the ticket's title.
      setTimeout(() => {
        const start = document.querySelector<HTMLElement>('[data-nobody-working] button')
        ;(start ?? document.querySelector<HTMLElement>('h2'))?.focus()
      }, 50)
    }
    return done
  }

  /** Attaches images to the ticket; a working agent is told by Mainbus. */
  const attach = useCallback(
    (files: File[]) => {
      // A Done ticket is read-only: a pasted image is left alone.
      if (!isDone) void attachToTicket(ticket.id, files, ticket.attachments.length)
    },
    [ticket.id, ticket.attachments.length, isDone]
  )

  useImagePaste(attach)

  /** Opens a replaced run's thread; any other run is the live one, so the link goes back to it. */
  const viewRun = useCallback(
    (runId: string) => setViewing(thread?.events.some((e) => e.runId === runId && e.event.kind === 'replaced') ? runId : null),
    [thread]
  )

  const activeRole = mine ? undefined : ticket.lineup.find((r) => r.active)
  // No run has happened: the thread is replaced by the panel that offers Start (so the controls row doesn't).
  const emptyPanel = thread !== null && thread.events.length === 0 && canStart && !ended
  const runCount = new Set(Object.values(thread?.runs ?? {}).map((r) => r.ticketRunId)).size
  const reply = replyTarget({
    canStart,
    ended,
    activeRole: activeRole?.name,
    firstRole: ticket.lineup[0]?.name,
    runs: runCount,
    resumable: canContinue || pausedByUser || pausedByLimit === true,
    pendingQuestion: (thread?.decisions ?? []).some((d) => d.kind === 'question' && (d.status === 'pending' || d.status === 'deferred'))
  })
  const handoff = thread ? latestHandoff(thread.events, thread.runs) : null
  const tab: TicketTab = picked ?? defaultTab({ mine, agentStatus, done: isDone || ticket.archivedAt !== null, hasHandoff: handoff !== null })
  const hasRuns = runCount > 0
  const time = useTicketTime(ticket.id, thread?.events ?? [], hasRuns)
  const usageTotal = thread ? ticketUsage(thread.events, thread.runs).total : null
  const usageLabel = [usageTotal && usageTotal.costUsd !== null ? formatCost(usageTotal.costUsd) : null, time ? formatMinutes(time.totalMs) : null].filter(Boolean).join(' · ')
  const showSummary = tab === 'outcome' || tab === 'conversation'
  const replyShown = showSummary
  const composerPlaceholder = canStart && !ended ? 'Optional instructions for the lineup' : 'Steer it, answer a question, add context'

  const focusMore = useCallback(() => moreRef.current?.focus(), [])
  const moveMenu = useMoveMenu({
    ticket,
    openRun: runOpen
      ? {
          role: activeRole?.name ?? 'agent',
          status: agentStatus === 'waiting_on_you' ? 'waiting for you' : pausedByUser || pausedByLimit ? 'paused' : 'running'
        }
      : null,
    returnFocus: focusMore
  })
  const holdMenu = useHoldMenu({ onHold: hold })
  const base = ticket.freshness?.baseBranch ?? 'main'
  const actions = ticketActions({
    mine,
    isDone,
    archived: ticket.archivedAt !== null,
    inReview: ticket.state.column === 'review',
    investigate: ticket.kind === 'investigate',
    held: ticket.hold !== null,
    canStart,
    ended,
    canContinue,
    paused: pausedByUser || pausedByLimit === true,
    working: agentStatus === 'working',
    queued: agentStatus === 'queued',
    waitingOnYou: agentStatus === 'waiting_on_you',
    settingUp: settingUp === true,
    hasActiveRole: runOpen && activeRole !== undefined,
    canRunSetup,
    canUpdate,
    conflicts,
    canMerge,
    canMakeTicket: canPromote,
    // Start is in the panel only while the Conversation tab shows it.
    emptyPanel: emptyPanel && tab === 'conversation',
    threadLoaded: thread !== null
  })

  /** What each action is called and does; a button and a More item share it, so they can't drift apart. */
  const specs: Partial<Record<ActionId, { label: string; hint?: string; disabled: boolean; run: () => void; attrs?: Record<string, string> }>> = {
    start: { label: 'Start', disabled: busy || moving, run: start },
    startAgain: { label: 'Start again', disabled: busy || moving, run: start },
    stop: { label: 'Stop', disabled: busy, run: () => void control('agent.stop', 'Could not stop') },
    pause: { label: 'Pause', disabled: busy, run: () => void control('agent.pause', 'Could not pause') },
    resume: { label: 'Resume', disabled: busy, run: () => void control('agent.resume', 'Could not resume') },
    continue: { label: 'Continue', disabled: busy, run: () => void control('agent.continue', 'Could not continue') },
    merge: {
      label: ticket.kind === 'investigate' ? 'Merge report PR' : ticket.pr ? 'Merge PR' : `Merge into ${base}`,
      disabled: busy || moving,
      run: () => setMerging(true)
    },
    updateFromMain: {
      label: `Update from ${base}`,
      hint: `Merge the newest ${base} into the branch`,
      disabled: busy || moving || startingSetup,
      run: () => setUpdating(true),
      attrs: { 'data-update-from-main': conflicts ? 'conflicts' : 'behind' }
    },
    makeTicket: { label: 'Make a ticket from this report', disabled: busy, run: () => setPromoting(true) },
    archive: { label: 'Archive', disabled: busy || moving, run: () => void setArchived(true), attrs: { 'data-archive-toggle': '' } },
    restore: { label: 'Restore', disabled: busy || moving, run: () => void setArchived(false), attrs: { 'data-archive-toggle': '' } },
    runSettings: { label: 'Run settings…', disabled: moving, run: () => setSettingsOpen(true) },
    rerunSetup: {
      label: `Re-run setup (${workspace?.setupCommand ?? ''})`,
      hint: 'Only while no agent is working',
      disabled: busy || moving || startingSetup,
      run: runSetup
    },
    skip: { label: `Skip to ${ticket.skipTo ?? 'next role'}`, disabled: busy, run: () => setSkipping(true) },
    replace: { label: 'Replace…', disabled: busy, run: () => void replace() },
    unhold: { label: 'Unhold', disabled: busy, run: () => void guarded(() => invoke('ticket.unhold', ticket.id), 'Could not unhold') },
    delete: { label: 'Delete…', disabled: busy || moving, run: () => setDeleting(true), attrs: { 'data-delete-ticket': '' } }
  }

  function actionButton(id: ActionId, primary: boolean): ReactElement | null {
    const spec = specs[id]
    if (!spec) return null
    const button = (
      <Button
        key={id}
        size="compact-sm"
        {...(primary ? {} : id === 'updateFromMain' && conflicts ? CONFLICT_LOOK : { variant: 'default' })}
        disabled={spec.disabled}
        onClick={spec.run}
        {...spec.attrs}
      >
        {spec.label}
      </Button>
    )
    return id === 'merge' ? (
      <Tooltip key={id} label={`Update from ${base} first: this branch conflicts with ${base}`} disabled={!conflicts}>
        {button}
      </Tooltip>
    ) : (
      button
    )
  }

  function moreItem(id: ActionId): ReactElement | null {
    if (id === 'move') return <Fragment key={id}>{moveMenu.item}</Fragment>
    if (id === 'hold') return <Fragment key={id}>{holdMenu.item}</Fragment>
    const spec = specs[id]
    if (!spec) return null
    return (
      <Fragment key={id}>
        {id === 'delete' && <Menu.Divider />}
        <Menu.Item
          disabled={spec.disabled}
          onClick={spec.run}
          color={id === 'delete' ? 'var(--mainbus-danger)' : undefined}
          {...spec.attrs}
        >
          <Text size="sm" c="inherit" style={id === 'rerunSetup' ? { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 320 } : undefined}>
            {spec.label}
          </Text>
          {spec.hint && (
            <Text size="xs" c="var(--mainbus-text-muted)">
              {spec.hint}
            </Text>
          )}
        </Menu.Item>
      </Fragment>
    )
  }

  const kindLabel = ticket.kind === 'investigate' ? 'Investigate' : 'Change'
  const settingsName = mine ? null : runSettingsName(ticket)
  const header = (
    <Stack gap={4} px="md" py="sm" style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
      <Group gap="sm" align="flex-start" wrap="nowrap" justify="space-between">
        <Stack gap={4} miw={0}>
          {back}
          <Title order={2} size="h3" tabIndex={-1} style={{ outline: 'none' }}>
            {ticket.title}
          </Title>
          <Group gap="xs" align="center" data-meta-line>
            {mine ? (
              <YouBadge />
            ) : (
              <>
                {ticket.outcome ? <WontDoBadge /> : <PhaseChip state={ticket.state} label={ticket.state.phase === 'not_started' ? COLUMNS[ticket.state.column] : undefined} />}
                <PausedChip state={ticket.state} />
                <QueuedChip state={ticket.state} />
                <SettingUpChip state={ticket.state} />
              </>
            )}
            {mine && ticket.outcome && <WontDoBadge />}
            <HoldChip hold={ticket.hold} />
            {!mine && <StuckChip stuck={ticket.stuck} />}
            <FreshnessChip freshness={ticket.freshness} done={ticket.manualColumn === 'done'} />
            <Text size="sm" c="var(--mainbus-text-muted)">
              {[`#${ticket.number}`, kindLabel, settingsName].filter(Boolean).join(' · ')}
            </Text>
            {ticket.pr && <PrLink pr={ticket.pr} size="sm" />}
            {handoff && handoff.summary !== null && (
              <Text size="sm" c="var(--mainbus-text-muted)">
                {`${handoff.role} handed off ${relativeTime(handoff.at)}`}
              </Text>
            )}
            {ticket.archivedAt !== null && (
              <Badge variant="light" color="gray" size="sm" radius="sm" tt="none">
                Archived
              </Badge>
            )}
          </Group>
        </Stack>
        {viewing === null && (
        <Group gap="sm" wrap="nowrap" style={{ flexShrink: 0 }} data-ticket-actions>
          {narrow && showSummary && (
            <Button
              size="compact-sm"
              variant="default"
              data-details-toggle
              aria-expanded={detailsOpen}
              aria-controls={DETAILS_ID}
              onClick={onToggleDetails}
            >
              Details
            </Button>
          )}
          {actions.primary && actionButton(actions.primary, true)}
          {actions.secondary && actionButton(actions.secondary, false)}
          {actions.more.length > 0 && (
            <Menu position="bottom-end" withinPortal>
              <Menu.Target>
                <Button ref={moreRef} size="compact-sm" variant="default" disabled={moveMenu.moving}>
                  More
                </Button>
              </Menu.Target>
              <Menu.Dropdown>{actions.more.map(moreItem)}</Menu.Dropdown>
            </Menu>
          )}
        </Group>
        )}
      </Group>
      {ticket.state.pausedByLimit && ticket.state.summary && (
        <Text size="sm" c="dimmed">
          {ticket.state.summary}
        </Text>
      )}
      {ticket.reportFileError !== null && ticket.state.column === 'review' && <ReportFileFailure ticket={ticket} />}
      {ticket.prError !== null && ticket.state.column === 'review' && <PrFailure ticket={ticket} />}
      {!mine && <StuckEvidence stuck={ticket.stuck} />}
      {ticket.outcome && (
        <Text size="sm" c="dimmed">
          {"Closed as Won't do"}
          {ticket.outcome.reason !== null && ':'}
        </Text>
      )}
      {ticket.outcome && <WontDoReason outcome={ticket.outcome} />}
      {ticket.state.column === 'done' && (
        <Text size="sm" c="dimmed">
          Done tickets are read-only. Move it back to Ready to change it.
        </Text>
      )}
      {ticket.archivedAt !== null && (
        <Text size="sm" c="dimmed">
          This ticket is archived. Restore puts it back in Done.
        </Text>
      )}
    </Stack>
  )

  const conversation = (
    <>
      {!mine && <LineupStrip roles={ticket.lineup} />}
      {mine && thread && thread.events.length === 0 ? (
        <Center flex={1} mih={0} p="md">
          <Text size="sm" c="dimmed">
            No agent works on this ticket. Hand it to agents to start a conversation.
          </Text>
        </Center>
      ) : emptyPanel ? (
        <NobodyWorking
          workspaceName={workspace?.name ?? 'workspace'}
          roles={ticket.lineup.map((r) => r.name)}
          busy={busy || moving}
          onStart={start}
          onRunSettings={() => setSettingsOpen(true)}
        />
      ) : thread ? (
        <Thread events={thread.events} decisions={thread.decisions} runs={thread.runs} onViewRun={viewRun} fold />
      ) : (
        <Center flex={1}>
          <Loader />
        </Center>
      )}
      {/* Always mounted, so a screen reader announces the line when it appears, politely. */}
      <div role="status">
        {agentStatus === 'working' && activeRole && thread && (
          <Group gap="xs" px="md" py={4} data-live-line>
            <Loader size={12} type="dots" aria-hidden />
            <Text size="sm" c="dimmed" fs="italic">
              {liveLine(thread.events, activeRole.name, ticket.worktreePath)}
            </Text>
          </Group>
        )}
      </div>
    </>
  )

  const panel = { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } as const
  const scrolling = { ...panel, overflowY: 'auto', position: 'relative' } as const

  /** Goes to a tab, and to the run's thread when `runId` is given (the Activity links). */
  function showRun(runId: string): void {
    setPicked('conversation')
    viewRun(runId)
  }

  const summary = (
    <BriefSummary
      ticket={ticket}
      readOnly={isDone}
      onAddWords={() => {
        setPicked('brief')
        setTimeout(() => document.querySelector<HTMLElement>('[aria-label="Add to your words"]')?.focus(), 50)
      }}
      onEditSpec={() => {
        setPicked('brief')
        setSpecEditRequest((n) => n + 1)
      }}
      onShowBrief={() => setPicked('brief')}
    />
  )

  return (
    <>
      {header}
      {moveMenu.dialogs}
      {holdMenu.dialogs}
      <RunSettingsModal
        opened={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        ticket={ticket}
        editable={runSettingsEditable(ticket.state) && !busy && !isDone}
      />
      <DeleteTicketModal
        ticket={ticket}
        opened={deleting}
        onClose={() => {
          setDeleting(false)
          setTimeout(() => moreRef.current?.focus(), 0)
        }}
      />
      <PromoteModal opened={promoting && canPromote} ticketId={ticket.id} onClose={() => setPromoting(false)} />
      <StartBlockedModal
        opened={askingStart && canStart}
        open={openBlocked}
        onClose={() => setAskingStart(false)}
        onStart={() => {
          setAskingStart(false)
          void control('agent.start', 'Could not start', true)
        }}
      />
      <MergeModal opened={merging && canMerge} ticket={ticket} onClose={() => setMerging(false)} />
      <UpdateFromMainModal
        opened={updating && canUpdate}
        base={ticket.freshness?.baseBranch ?? 'main'}
        behind={ticket.freshness?.behind ?? 0}
        openRole={runOpen ? (activeRole?.name ?? 'role') : null}
        onClose={() => setUpdating(false)}
        onUpdate={updateFromMain}
      />
      <SkipModal
        opened={skipping && runOpen && activeRole !== undefined}
        role={activeRole?.name ?? ''}
        next={ticket.skipTo}
        onClose={() => setSkipping(false)}
        onSkip={skip}
      />
      <Tabs
        value={tab}
        onChange={(v) => v && setPicked(v as TicketTab)}
        keepMounted={false}
        activateTabWithKeyboard
        style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
      >
        <Tabs.List px="md" aria-label="Ticket" data-ticket-tabs>
          <Tabs.Tab value="outcome" data-ticket-tab="outcome">
            {TAB_LABELS.outcome}
          </Tabs.Tab>
          <Tabs.Tab value="conversation" data-ticket-tab="conversation">
            {TAB_LABELS.conversation}
            {runCount > 0 && (
              <Text span size="sm" c="var(--mainbus-text-muted)">
                {` (${runCount} ${runCount === 1 ? 'run' : 'runs'})`}
              </Text>
            )}
          </Tabs.Tab>
          <Tabs.Tab value="brief" data-ticket-tab="brief">
            {TAB_LABELS.brief}
          </Tabs.Tab>
          <Tabs.Tab value="usage" data-ticket-tab="usage">
            {TAB_LABELS.usage}
            {usageLabel !== '' && (
              <Text span size="sm" c="var(--mainbus-text-muted)">
                {` (${usageLabel})`}
              </Text>
            )}
          </Tabs.Tab>
        </Tabs.List>
        <Flex flex={1} mih={0} pos="relative">
          <Flex direction="column" flex={1} miw={0} mih={0}>
            <Tabs.Panel value="outcome" style={panel}>
              <OutcomeTab
                ticket={ticket}
                events={thread?.events ?? []}
                runs={thread?.runs ?? {}}
                busy={busy || moving}
                onMarkDone={markDone}
                onHandToAgents={handToAgents}
                onShowConversation={() => setPicked('conversation')}
              />
            </Tabs.Panel>
            <Tabs.Panel value="conversation" style={panel}>
              {viewing !== null && thread ? <PreviousRunView runId={viewing} thread={thread} onBack={() => setViewing(null)} /> : conversation}
            </Tabs.Panel>
            <Tabs.Panel value="brief" style={scrolling}>
              <ContextPane ticket={ticket} specEditRequest={specEditRequest} />
            </Tabs.Panel>
            <Tabs.Panel value="usage" style={scrolling}>
              <Stack gap="lg" p="md" maw={760} style={{ overflowWrap: 'anywhere' }}>
                <UsageSection events={thread?.events ?? []} runs={thread?.runs ?? NO_RUNS} defaultOpen />
                <TimeSection ticketId={ticket.id} events={thread?.events ?? []} runs={thread?.runs ?? NO_RUNS} defaultOpen time={hasRuns ? time : null} />
                <Activity ticket={ticket} events={thread?.events ?? []} decisions={thread?.decisions ?? []} runs={thread?.runs} onViewRun={showRun} />
              </Stack>
            </Tabs.Panel>
            {/* One reply box for the page, so its draft survives a change of tab; hidden on the tabs that have no conversation. */}
            {viewing === null && (
              <Box p="md" data-reply-box style={{ borderTop: '1px solid var(--mantine-color-default-border)', display: replyShown ? undefined : 'none' }}>
                {isDone ? (
                  <Text size="sm" c="dimmed">
                    {ticket.outcome ? "This ticket was closed as Won't do." : 'This ticket is done.'}
                  </Text>
                ) : mine ? (
                  <Text size="sm" c="dimmed">
                    No agent works on this ticket. Hand it to agents to message one.
                  </Text>
                ) : (
                  <Composer
                    onSend={send}
                    onAttach={attach}
                    label={reply.label}
                    labelNote={reply.note}
                    placeholder={composerPlaceholder}
                    sendLabel={reply.sendLabel}
                  />
                )}
              </Box>
            )}
          </Flex>
          {showSummary && (!narrow || detailsOpen) && (
            <>
              {!narrow && <ContextResizeHandle side="right" width={contextWidth} max={contextMax} onChange={onContextWidthChange} />}
              <Box
                id={DETAILS_ID}
                w={narrow ? `min(${DEFAULT_CONTEXT_WIDTH}px, 100%)` : contextWidth}
                mih={0}
                tabIndex={narrow ? -1 : undefined}
                ref={detailsRef}
                onKeyDown={(e) => {
                  if (narrow && e.key === 'Escape') {
                    e.stopPropagation()
                    onCloseDetails()
                    document.querySelector<HTMLElement>('[data-details-toggle]')?.focus()
                  }
                }}
                style={{
                  flexShrink: 0,
                  overflowY: 'auto',
                  borderLeft: '1px solid var(--mantine-color-default-border)',
                  outline: 'none',
                  // A containing block, so absolutely positioned descendants (the visually hidden dictation status) are clipped here, not extending Main's scroll height.
                  position: 'relative',
                  ...(narrow
                    ? { position: 'absolute', top: 0, bottom: 0, right: 0, zIndex: 20, background: 'var(--mantine-color-body)', boxShadow: 'var(--mantine-shadow-md)' }
                    : {})
                }}
              >
                {summary}
              </Box>
            </>
          )}
        </Flex>
      </Tabs>
    </>
  )
}

const NO_RUNS: Record<string, never> = {}

/** In place of an empty thread: nobody has worked this ticket yet, and how to start. */
function NobodyWorking({
  workspaceName,
  roles,
  busy,
  onStart,
  onRunSettings
}: {
  workspaceName: string
  roles: string[]
  busy: boolean
  onStart: () => void
  onRunSettings: () => void
}): ReactElement {
  return (
    // mih 0 and its own scrolling, so a short window scrolls this panel and the composer stays on screen.
    <Center flex={1} mih={0} p="md" data-nobody-working style={{ overflowY: 'auto', position: 'relative' }}>
      <Stack align="center" gap="sm" maw={460} ta="center">
        <Title order={3} size="h4">
          Nobody is working on this yet
        </Title>
        <Text c="dimmed">
          {`Starting runs the ${workspaceName} lineup: ${roles.join(' → ')}. Change which roles run, and their models, in Run settings.`}
        </Text>
        <Group gap="sm" justify="center">
          <Button disabled={busy} onClick={onStart}>
            Start
          </Button>
          <Button variant="default" disabled={busy} onClick={onRunSettings}>
            Run settings…
          </Button>
        </Group>
        <Text size="xs" c="dimmed">
          Past runs on this ticket appear in the activity timeline.
        </Text>
      </Stack>
    </Center>
  )
}

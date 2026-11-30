import { Anchor, Badge, Group, Loader, Paper, Text, UnstyledButton, VisuallyHidden } from '@mantine/core'
import { useReducedMotion } from '@mantine/hooks'
import { memo, useEffect, useState, type ReactElement, type ReactNode } from 'react'
import type { Phase, PullRequest, TicketState } from '../../../shared/domain'
import { waitingLabel } from '../../../shared/hold'
import { agentsMayAct } from '../../../shared/owner'
import { queuedLabel } from '../../../shared/queue'
import type { BoardTicket } from '../store'
import { AgentBadge } from './AgentBadge'
import { BoardAnswer } from './BoardAnswer'
import { BlockedChip } from './BlockedChip'
import { HoldChip } from './HoldChip'
import { RunSettingsChip } from './RunSettingsChip'
import { FreshnessChip } from './FreshnessChip'
import { StuckChip } from './StuckChip'
import { WRAPPING_CHIP } from './chipStyles'
import { WontDoBadge, WontDoReason } from './WontDoBadge'
import { YouBadge } from './YouBadge'
import classes from './TicketCard.module.css'

const PHASE_LABELS: Partial<Record<Phase, string>> = {
  not_started: 'Not started',
  implementing: 'Implementing',
  reviewing: 'Reviewing',
  waiting_on_you: 'Waiting on you',
  ready_for_review: 'Ready for review',
  done: 'Done'
}

/** "Not started" for the MVP phases, title case for any other (planning, testing). */
export function phaseLabel(phase: Phase): string {
  return (
    PHASE_LABELS[phase] ??
    phase
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
  )
}

interface Chip {
  color: string
  variant: 'light' | 'filled' | 'outline'
  /** Drawn before the label, so the state doesn't rest on colour alone. */
  symbol: string
  label: string
}

function chipFor({ phase, agentStatus, deferredUntil }: TicketState): Chip {
  // Only deferred decisions: the person isn't needed until the date.
  if (deferredUntil !== null) {
    return { color: 'gray', variant: 'light', symbol: '–', label: waitingLabel(deferredUntil, new Date()) }
  }
  if (agentStatus === 'failed') {
    return { color: 'dark', variant: 'filled', symbol: '✕', label: `Failed in ${phaseLabel(phase)}` }
  }
  if (phase === 'waiting_on_you') return { color: 'needs', variant: 'filled', symbol: '◆', label: phaseLabel(phase) }
  if (phase === 'planning' || phase === 'implementing' || phase === 'testing' || phase === 'reviewing') {
    return { color: 'working', variant: 'light', symbol: '•', label: phaseLabel(phase) }
  }
  const symbol = phase === 'done' ? '✓' : phase === 'ready_for_review' ? '○' : '–'
  return { color: 'gray', variant: 'outline', symbol, label: phaseLabel(phase) }
}

/**
 * The phase chip, led by a symbol: ◆ filled orange when the person is needed, • light blue while an agent works,
 * ✕ dark when it failed, and an outline otherwise.
 */
export function PhaseChip({ state }: { state: TicketState }): ReactElement {
  const chip = chipFor(state)
  return (
    // Sentence case, and the text wraps rather than being cut off: in a narrow column the state must stay readable.
    <Badge
      data-phase-chip
      color={chip.color}
      variant={chip.variant}
      size="sm"
      radius="sm"
      {...WRAPPING_CHIP}
    >
      <span aria-hidden>{chip.symbol} </span>
      <span>{chip.label}</span>
    </Badge>
  )
}

/** "Paused", beside the phase chip, while the user or the usage limit has paused the active role. */
export function PausedChip({ state }: { state: TicketState }): ReactElement | null {
  if (!state.pausedByUser && !state.pausedByLimit) return null
  return (
    <Badge color="gray" variant="outline" size="sm" radius="sm" {...WRAPPING_CHIP}>
      Paused
    </Badge>
  )
}

/** "Setting up…", beside the phase chip, while Mainbus runs the workspace's setup command in the ticket's folder. */
export function SettingUpChip({ state }: { state: TicketState }): ReactElement | null {
  if (!state.settingUp) return null
  return (
    <Badge color="gray" variant="outline" size="sm" radius="sm" leftSection={<Loader size={8} color="gray" />} {...WRAPPING_CHIP}>
      Setting up…
    </Badge>
  )
}

/** "Queued · 2nd", beside the phase chip, while every agent slot is in use and the ticket's agent waits for one. */
export function QueuedChip({ state }: { state: TicketState }): ReactElement | null {
  if (state.agentStatus !== 'queued') return null
  return (
    <Badge color="gray" variant="outline" size="sm" radius="sm" {...WRAPPING_CHIP}>
      {queuedLabel(state.queuePosition)}
    </Badge>
  )
}

/** "PR #N", opening the pull request in the user's browser (the main process sends new windows there). */
export function PrLink({ pr, size = 'xs' }: { pr: PullRequest; size?: 'xs' | 'sm' }): ReactElement {
  return (
    <Anchor
      href={pr.url}
      target="_blank"
      rel="noopener noreferrer"
      size={size}
      // Inside a card, the link opens the PR, not the ticket.
      onClick={(e) => e.stopPropagation()}
    >
      PR #{pr.number}
    </Anchor>
  )
}

interface Props {
  ticket: BoardTicket
  /** True while the card has been moved to Done and the engine is still removing its worktree. */
  cleaningUp?: boolean
  /** When Mainbus last changed the card's column, phase or agent status (ms); it is outlined for a few seconds after. */
  changedAt?: number
  onOpen: (id: string) => void
  /** The card's drag handle, shown beside its number. */
  handle?: ReactNode
}

/** How long the outline fades, and how long it stays for people who prefer reduced motion. */
export const FADE_MS = 4000
export const STILL_MS = 1200

/** Whether the "recently changed" outline is still showing; it ends on its own, and a remount shows what is left. */
function useRecentlyChanged(changedAt: number | undefined, duration: number): boolean {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    setNow(Date.now())
    if (changedAt === undefined) return
    const left = changedAt + duration - Date.now()
    if (left <= 0) return
    const timer = setTimeout(() => setNow(Date.now()), left + 1)
    return () => clearTimeout(timer)
  }, [changedAt, duration])
  return changedAt !== undefined && now < changedAt + duration
}

/**
 * A board card: number, title and phase chip, a badge when an agent filed the ticket, a link to its pull request
 * once there is one, and in Needs you a one-line summary and an Answer control for a pending decision.
 */
export const TicketCard = memo(function TicketCard({ ticket, cleaningUp = false, changedAt, onOpen, handle }: Props): ReactElement {
  const { state } = ticket
  const source = ticket.intent[0]?.source
  const reducedMotion = useReducedMotion()
  const duration = reducedMotion ? STILL_MS : FADE_MS
  const recent = useRecentlyChanged(changedAt, duration)
  // The user's own ticket: no agent works on it, so the agent-only chips stay off.
  const mine = !agentsMayAct(ticket)

  return (
    // A click on the card's empty area opens the ticket too, as a pointer convenience; the title is the control.
    <Paper
      data-ticket-card={ticket.id}
      data-owner={mine ? 'human' : undefined}
      withBorder
      p="sm"
      // Narrow sides: in a narrow column the title keeps room for its 44 px hit area beside the handle.
      px={6}
      radius="md"
      shadow="xs"
      // Orange border when the person is needed; a dashed one when the agent failed; otherwise one that shows on the lane.
      bd={
        state.agentStatus === 'failed'
          ? '1px dashed var(--mainbus-color-strong-border)'
          : state.column === 'needs_you'
            ? '1px solid var(--mantine-color-needs-6)'
            : '1px solid var(--mainbus-color-card-border)'
      }
      className={recent ? (reducedMotion ? classes.recentStill : classes.recent) : undefined}
      data-recently-changed={recent ? (reducedMotion ? 'still' : 'fade') : undefined}
      // Resumes the fade where it was when the card is shown again part-way through.
      style={{
        cursor: 'pointer',
        // A thick accent on the left edge besides the badge, so it shows without color too; after `bd`, so it wins.
        ...(mine ? { borderLeftWidth: 4, borderLeftColor: 'var(--mainbus-color-yours)' } : {}),
        ...(recent && !reducedMotion ? { animationDelay: `-${Date.now() - changedAt!}ms` } : {})
      }}
      onClick={() => onOpen(ticket.id)}
    >
      {/* The number and the handle share a row, the handle at the right and level with the number. */}
      <Group gap="xs" wrap="nowrap" justify="space-between" align="center">
        <Text size="xs" c="dimmed">
          #{ticket.number}
        </Text>
        {handle}
      </Group>
      {/*
        The title has the card's full width, except for a right gutter as wide as the part of the handle's 44 px hit area
        that reaches left of the handle (22 px from its centre, plus half its 18 px width), so a long title wraps before
        it and the two hit areas never overlap.
      */}
      <UnstyledButton
        data-card-title={ticket.id}
        mb={6}
        style={{ display: 'block', textAlign: 'left', marginRight: 31, minWidth: 0 }}
        onClick={(e) => {
          e.stopPropagation()
          onOpen(ticket.id)
        }}
      >
        <Text fw={500} size="sm">
          {(ticket.outcome !== null || mine) && (
            <VisuallyHidden>{`#${ticket.number}, ${[ticket.outcome !== null ? "won't do" : null, mine ? 'yours' : null].filter(Boolean).join(', ')}: `}</VisuallyHidden>
          )}
          {ticket.title}
        </Text>
      </UnstyledButton>
      <Group gap="xs">
        {ticket.outcome !== null && <WontDoBadge />}
        {!mine && ticket.outcome === null && <PhaseChip state={state} />}
        {!mine && <PausedChip state={state} />}
        {!mine && <QueuedChip state={state} />}
        {!mine && <SettingUpChip state={state} />}
        <HoldChip hold={ticket.hold} />
        <BlockedChip blockedBy={ticket.blockedBy} done={ticket.manualColumn === 'done'} />
        {!mine && <RunSettingsChip ticket={ticket} />}
        {!mine && <StuckChip stuck={ticket.stuck} />}
        <FreshnessChip freshness={ticket.freshness} done={ticket.manualColumn === 'done'} />
        {mine && <YouBadge />}
        {ticket.kind === 'investigate' && (
          <Badge color="gray" variant="outline" size="sm" radius="sm" {...WRAPPING_CHIP}>
            Investigate
          </Badge>
        )}
        {source && <AgentBadge source={source} />}
        {ticket.pr && <PrLink pr={ticket.pr} />}
        {cleaningUp && (
          <Badge color="gray" variant="outline" size="sm" radius="sm" leftSection={<Loader size={8} color="gray" />}>
            Cleaning up…
          </Badge>
        )}
      </Group>
      {ticket.outcome !== null && (
        <div style={{ marginTop: 6 }}>
          <WontDoReason outcome={ticket.outcome} lineClamp={2} />
        </div>
      )}
      {(state.column === 'needs_you' || state.pausedByLimit) && state.summary && (
        <Text size="xs" c="dimmed" mt={6} lineClamp={1}>
          {state.summary}
        </Text>
      )}
      {state.column === 'needs_you' && <BoardAnswer decisions={ticket.pendingDecisions} />}
    </Paper>
  )
})

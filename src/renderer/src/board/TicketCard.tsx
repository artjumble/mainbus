import { Anchor, Badge, Group, Loader, Paper, Text, UnstyledButton, VisuallyHidden } from '@mantine/core'
import { useReducedMotion } from '@mantine/hooks'
import { memo, useEffect, useState, type ReactElement, type ReactNode } from 'react'
import type { PullRequest, TicketState } from '../../../shared/domain'
import { waitingLabel } from '../../../shared/hold'
import { agentsMayAct } from '../../../shared/owner'
import { queuedLabel } from '../../../shared/queue'
import type { BoardTicket } from '../store'
import { BoardAnswer } from './BoardAnswer'
import { cardMeta, phaseLabel, type MetaTone } from './cardMeta'
import { WontDoReason } from './WontDoBadge'
import { WRAPPING_CHIP } from './chipStyles'
import classes from './TicketCard.module.css'

export { phaseLabel }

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
export function PhaseChip({ state, label }: { state: TicketState; label?: string }): ReactElement {
  const chip = { ...chipFor(state), ...(label !== undefined ? { label } : {}) }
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

const TONE_COLOR: Record<MetaTone, string | undefined> = {
  attention: 'var(--mainbus-attention-text)',
  human: 'var(--mainbus-human)',
  muted: 'var(--mainbus-text-muted)',
  default: undefined
}

/** A padlock, drawn in the text's own color; the phrase beside it carries the meaning. */
function LockIcon(): ReactElement {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ flexShrink: 0 }}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

/**
 * A board card: the title, then one meta line, `#id · Kind`, a pull request link once there is one, and at most one
 * state phrase. A blocked ticket has a dashed border; in Needs you the card also has a one-line summary and an Answer control.
 */
export const TicketCard = memo(function TicketCard({ ticket, cleaningUp = false, changedAt, onOpen, handle }: Props): ReactElement {
  const { state } = ticket
  const reducedMotion = useReducedMotion()
  const duration = reducedMotion ? STILL_MS : FADE_MS
  const recent = useRecentlyChanged(changedAt, duration)
  // The user's own ticket: no agent works on it.
  const mine = !agentsMayAct(ticket)
  const meta = cardMeta(ticket, { cleaningUp })
  const kind = ticket.kind === 'investigate' ? 'Investigate' : 'Change'

  return (
    // A click on the card's empty area opens the ticket too, as a pointer convenience; the title is the control.
    <Paper
      data-ticket-card={ticket.id}
      data-owner={mine ? 'human' : undefined}
      data-blocked={meta.blocked ? '' : undefined}
      withBorder
      p="sm"
      // Narrow sides: in a narrow column the title keeps room for its 44 px hit area beside the handle.
      px={6}
      radius="md"
      shadow="xs"
      // Orange border when the person is needed; dashed when blocked; a solid strong one after a failure; otherwise one that shows on the lane.
      bd={
        meta.blocked
          ? '1px dashed var(--mainbus-color-strong-border)'
          : state.agentStatus === 'failed'
            ? '1px solid var(--mainbus-color-strong-border)'
            : state.column === 'needs_you'
              ? '1px solid var(--mainbus-attention-border)'
              : '1px solid var(--mainbus-color-card-border)'
      }
      className={recent ? (reducedMotion ? classes.recentStill : classes.recent) : undefined}
      data-recently-changed={recent ? (reducedMotion ? 'still' : 'fade') : undefined}
      // Resumes the fade where it was when the card is shown again part-way through.
      style={{
        cursor: 'pointer',
        ...(meta.blocked ? { background: 'var(--mainbus-bg)' } : {}),
        // A thick accent on the left edge, so a human-owned card shows without color too; after `bd`, so it wins.
        ...(mine ? { borderLeftWidth: 4, borderLeftColor: 'var(--mainbus-human)' } : {}),
        ...(recent && !reducedMotion ? { animationDelay: `-${Date.now() - changedAt!}ms` } : {})
      }}
      onClick={() => onOpen(ticket.id)}
    >
      {/* The title and the handle share a row; the gap keeps the title's hit area clear of the handle's 44 px one. */}
      <Group gap={14} wrap="nowrap" justify="space-between" align="flex-start">
        <UnstyledButton
          data-card-title={ticket.id}
          style={{ display: 'block', textAlign: 'left', minWidth: 0, flex: 1, scrollMarginTop: 'var(--card-scroll-margin, 0px)' }}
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
        {handle}
      </Group>
      <Text size="xs" mt={6} c="var(--mainbus-text-muted)" data-card-meta>
        {`#${ticket.number} · ${kind}`}
        {ticket.pr && (
          <>
            {' · '}
            <PrLink pr={ticket.pr} />
          </>
        )}
        {meta.phrase !== null && (
          <>
            {' · '}
            <Text span inherit fw={meta.tone === 'attention' ? 600 : undefined} c={TONE_COLOR[meta.tone]} data-card-phrase style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {meta.icon === 'lock' && <LockIcon />}
              {meta.icon === 'loader' && <Loader size={8} color="gray" aria-hidden />}
              {meta.icon === 'x' && <span aria-hidden>✕ </span>}
              {meta.phrase}
            </Text>
          </>
        )}
      </Text>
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

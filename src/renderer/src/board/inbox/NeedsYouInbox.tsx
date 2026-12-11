import { Anchor, Box, Button, Group, Paper, Stack, Text, Title, UnstyledButton } from '@mantine/core'
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import type { NeedsYouItem, PermissionItem, QuestionItem, StuckItem } from '../../../../shared/needsYou'
import { approvedSummary } from '../../../../shared/autoApprovals'
import { permissionRequestOf } from '../../../../shared/permissionRequest'
import { invoke } from '../../api'
import { useMainbus } from '../../store'
import { showAgentError } from '../../thread/agentError'
import { LaterMenu } from '../../thread/LaterMenu'
import { DictationTextarea } from '../../voice/DictationTextarea'
import { asOwnChange } from '../ownChanges'
import { ageLabel } from './age'

/** Every button in the inbox is at least 44 px tall (rule 31), and its label wraps rather than clips. */
const BUTTON_STYLES = { root: { height: 'auto', minHeight: 44 }, label: { whiteSpace: 'normal' } } as const

/** The id the Needs you band has, which links to it scroll to and focus. */
export const INBOX_ID = 'needs-you-inbox'

/** Re-renders once a minute, so the ages move on. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

const KIND_LABEL = { permission: 'PERMISSION', question: 'QUESTION', stuck: 'LOOKS STUCK' } as const

/**
 * What a card does to answer: runs `act` as the user's own change on the card's ticket, says what happened, and
 * reports whether it went through. `busy` disables the card's buttons meanwhile.
 */
function useAnswer(item: NeedsYouItem, onGone: () => void): { busy: boolean; answer: (said: string, act: () => Promise<unknown>) => Promise<boolean> } {
  const [busy, setBusy] = useState(false)
  async function answer(said: string, act: () => Promise<unknown>): Promise<boolean> {
    if (busy) return false
    setBusy(true)
    try {
      await asOwnChange(item.ticketId, act)
      useMainbus.getState().announce(`${said} on #${item.number}`)
      onGone()
      return true
    } catch (err) {
      showAgentError(err, 'Could not send your answer')
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, answer }
}

function Card({ item, now, children, later }: { item: NeedsYouItem; now: number; children: ReactNode; later?: ReactNode }): ReactElement {
  const openTicket = useMainbus((s) => s.openTicket)
  const age = ageLabel(item.createdAt, now)
  return (
    <Paper
      withBorder
      p="sm"
      radius="md"
      data-needs-card={item.kind}
      data-item-id={item.id}
      bg="var(--mainbus-surface)"
      style={{ borderColor: 'var(--mainbus-attention-border)', minWidth: 0 }}
    >
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap" gap="xs" align="center">
          <Text size="xs" fw={700} c="var(--mainbus-attention-text)" style={{ minWidth: 0 }}>
            {`${KIND_LABEL[item.kind]} · `}
            <Anchor
              component="button"
              type="button"
              size="xs"
              fw={700}
              c="var(--mainbus-attention-text)"
              aria-label={`Open ticket #${item.number} ${item.title}`}
              onClick={() => openTicket(item.ticketId)}
              style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, verticalAlign: 'middle' }}
            >
              {`#${item.number}`}
            </Anchor>
            {` · ${item.role}${age ? ` · ${age}` : ''}`}
          </Text>
          {later}
        </Group>
        {children}
      </Stack>
    </Paper>
  )
}

/** One line of the monospace box, with the full text a click away (rule A3: the thing decided is never hidden). */
function CommandBox({ text }: { text: string }): ReactElement {
  const [open, setOpen] = useState(false)
  return (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <Box
        data-needs-command
        title={text}
        ff="monospace"
        px="xs"
        py={6}
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 12,
          background: 'var(--mainbus-surface-sunken)',
          borderRadius: 'var(--mantine-radius-sm)',
          ...(open ? { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })
        }}
      >
        {text}
      </Box>
      <UnstyledButton
        aria-expanded={open}
        aria-label="Show full command"
        onClick={() => setOpen((o) => !o)}
        style={{ minHeight: 32, minWidth: 32, fontSize: 12, color: 'var(--mantine-color-anchor)' }}
      >
        <span aria-hidden>{open ? '▴' : '▾'}</span>
      </UnstyledButton>
    </Group>
  )
}

function PermissionCardItem({ item, now, onGone }: { item: PermissionItem; now: number; onGone: () => void }): ReactElement {
  const { busy, answer } = useAnswer(item, onGone)
  const request = permissionRequestOf(item)
  const send = (choice: 'allow_once' | 'always_allow' | 'deny', said: string) =>
    void answer(said, () => invoke('decision.answer', item.decisionId, { kind: 'permission', choice }, 'board'))
  const shown = request ? (request.command ?? request.path ?? (request.input && Object.keys(request.input).length > 0 ? JSON.stringify(request.input) : null)) : null
  return (
    <Card item={item} now={now} later={<LaterMenu text decision={{ id: item.decisionId, ticketId: item.ticketId }} onDeferred={onGone} />}>
      {request ? (
        <Text size="sm" fw={600}>
          {`${item.title} ${request.command !== null ? 'wants to run' : request.path !== null ? 'wants to edit' : `wants to use ${request.tool}`}`}
        </Text>
      ) : (
        <Text size="sm" fw={600} style={{ whiteSpace: 'pre-wrap' }}>
          {item.question}
        </Text>
      )}
      {shown !== null && <CommandBox text={shown} />}
      {request?.reason && (
        <Text size="xs" c="dimmed" lineClamp={2} title={request.reason}>
          {request.reason}
        </Text>
      )}
      <Group gap="xs">
        <Button styles={BUTTON_STYLES} disabled={busy} onClick={() => send('allow_once', 'Allowed once')}>
          Allow once
        </Button>
        {item.actions.includes('always_allow') && (
          <Button variant="default" styles={BUTTON_STYLES} disabled={busy} onClick={() => send('always_allow', 'Always allowed here')}>
            Always allow here
          </Button>
        )}
        <Button variant="default" styles={BUTTON_STYLES} disabled={busy} onClick={() => send('deny', 'Denied')}>
          Deny
        </Button>
      </Group>
    </Card>
  )
}

/** A reply box with Send and Cancel, under a card's buttons. */
function ReplyBox({
  label,
  initial,
  busy,
  onSend,
  onCancel
}: {
  label: string
  initial: string
  busy: boolean
  onSend: (text: string) => void
  onCancel: () => void
}): ReactElement {
  const [text, setText] = useState(initial)
  return (
    <Stack gap="xs">
      <DictationTextarea label={label} autosize minRows={2} maxRows={6} value={text} onValueChange={setText} data-autofocus />
      <Group gap="xs">
        <Button styles={BUTTON_STYLES} disabled={busy || text.trim() === ''} onClick={() => onSend(text.trim())}>
          Send
        </Button>
        <Button variant="default" styles={BUTTON_STYLES} disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </Group>
    </Stack>
  )
}

function QuestionCardItem({ item, now, onGone }: { item: QuestionItem; now: number; onGone: () => void }): ReactElement {
  const { busy, answer } = useAnswer(item, onGone)
  const [replying, setReplying] = useState(false)
  return (
    <Card item={item} now={now} later={<LaterMenu text decision={{ id: item.decisionId, ticketId: item.ticketId }} onDeferred={onGone} />}>
      <Text size="xs" c="dimmed" lineClamp={1} title={item.title}>
        {item.title}
      </Text>
      <Text size="sm" fw={600} style={{ whiteSpace: 'pre-wrap' }}>
        {item.question}
      </Text>
      <Group gap="xs">
        {item.options.map((option, index) => (
          <Button
            key={index}
            variant={item.recommended === index ? 'filled' : 'default'}
            styles={BUTTON_STYLES}
            disabled={busy}
            onClick={() => void answer(`Answered "${option}"`, () => invoke('decision.answer', item.decisionId, { kind: 'option', index }, 'board'))}
          >
            {option}
          </Button>
        ))}
        {!replying && (
          <Button variant="subtle" styles={BUTTON_STYLES} disabled={busy} onClick={() => setReplying(true)}>
            Reply…
          </Button>
        )}
      </Group>
      {replying && (
        <ReplyBox
          label={`Reply to the ${item.role}`}
          initial=""
          busy={busy}
          onCancel={() => setReplying(false)}
          onSend={(text) => void answer('Replied', () => invoke('agent.send', item.ticketId, text))}
        />
      )}
    </Card>
  )
}

function StuckCardItem({ item, now, onGone }: { item: StuckItem; now: number; onGone: () => void }): ReactElement {
  const { busy, answer } = useAnswer(item, onGone)
  const [editing, setEditing] = useState(false)
  return (
    <Card item={item} now={now}>
      <Text size="xs" c="dimmed" lineClamp={1} title={item.title}>
        {item.title}
      </Text>
      <Stack gap={0}>
        {item.evidence.map((line, i) => (
          <Text key={i} size="xs" c="dimmed" ff="monospace" style={{ whiteSpace: 'pre-wrap' }}>
            {line}
          </Text>
        ))}
      </Stack>
      <Text size="sm">The orchestrator suggests telling it:</Text>
      <Text size="sm" fs="italic" fw={500} style={{ whiteSpace: 'pre-wrap' }} data-redirect-message>
        {`“${item.message}”`}
      </Text>
      <Group gap="xs">
        <Button styles={BUTTON_STYLES} disabled={busy} onClick={() => void answer('Sent', () => invoke('proposal.confirm', item.proposalId))}>
          Send it
        </Button>
        {!editing && (
          <Button variant="default" styles={BUTTON_STYLES} disabled={busy} onClick={() => setEditing(true)}>
            Edit first
          </Button>
        )}
        <Button variant="default" styles={BUTTON_STYLES} disabled={busy} onClick={() => void answer('Ignored', () => invoke('proposal.reject', item.proposalId))}>
          Ignore
        </Button>
      </Group>
      {editing && (
        <ReplyBox
          label={`Message to the ${item.role}`}
          initial={item.message}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSend={(message) => void answer('Sent', () => invoke('proposal.confirm', item.proposalId, { message }))}
        />
      )}
    </Card>
  )
}

/** The empty band: one 40 px line with a muted summary. */
function EmptyInbox(): ReactElement {
  const working = useMainbus((s) => s.workspaces.find((w) => w.id === s.workspace?.id)?.working ?? 0)
  const approved = useMainbus((s) => s.approved)
  const openApprovals = useMainbus((s) => s.openApprovals)
  const now = useNow()
  // The times, not a count, so the number ages out each minute without another read.
  const lastHour = approved.recent.filter((at) => now - new Date(at).getTime() < 3_600_000).length
  return (
    <Group
      id={INBOX_ID}
      component="section"
      aria-label="Needs you"
      tabIndex={-1}
      gap="xs"
      h={40}
      px="sm"
      wrap="nowrap"
      data-needs-you-empty
      style={{ border: '1px solid var(--mainbus-success-border)', borderRadius: 'var(--mantine-radius-md)', background: 'var(--mainbus-success-subtle)' }}
    >
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden style={{ flexShrink: 0 }}>
        <circle cx="9" cy="9" r="9" fill="var(--mainbus-success)" />
        <path d="M5 9.3l2.7 2.5L13 6.3" stroke="var(--mainbus-surface)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <Text size="sm" fw={700}>
        Nothing needs you
      </Text>
      <Text size="sm" c="dimmed" truncate style={{ minWidth: 0 }}>
        {working > 0 ? `${working} ${working === 1 ? 'agent' : 'agents'} working` : 'No agents working'}
        {lastHour > 0 ? ` · ${approvedSummary(lastHour)}` : ''}
      </Text>
      {approved.total > 0 ? (
        <Anchor component="button" type="button" size="sm" onClick={openApprovals} ml="auto" style={{ flexShrink: 0 }}>
          See what was approved
        </Anchor>
      ) : null}
    </Group>
  )
}

/**
 * The board's Needs you inbox: a band under the header with one card per thing an agent waits on, oldest first, each
 * with its full content and its answers on the card (rules A3, A4). Empty, it is one quiet line.
 */
export function NeedsYouInbox(): ReactElement {
  const items = useMainbus((s) => s.needsYou)
  const now = useNow()
  const band = useRef<HTMLElement>(null)
  // After a card leaves, focus goes to the next card's first button (or the band), not to the page.
  const refocus = useRef<number | null>(null)
  const goneFrom = (index: number) => () => {
    refocus.current = index
  }
  useEffect(() => {
    const index = refocus.current
    if (index === null) return
    const cards = band.current?.querySelectorAll<HTMLElement>('[data-needs-card]')
    refocus.current = null
    const next = cards?.[Math.min(index, (cards?.length ?? 0) - 1)]
    const target = next?.querySelector<HTMLElement>('button:not(:disabled)') ?? band.current
    target?.focus()
  }, [items])

  if (items.length === 0) return <EmptyInbox />
  return (
    <Box
      id={INBOX_ID}
      ref={band}
      component="section"
      aria-label="Needs you"
      tabIndex={-1}
      data-needs-you-band
      style={{ outline: 'none' }}
    >
      <Group gap="xs" mb="xs" align="baseline">
        <Title order={3} size="h5" c="var(--mainbus-attention-text)">
          {`Needs you · ${items.length}`}
        </Title>
        <Text size="xs" c="dimmed">
          Agents waiting on your answer
        </Text>
      </Group>
      {/* At most 3 columns, fewer when the band is narrow: a card is never narrower than its three buttons need. */}
      <Box
        style={{
          display: 'grid',
          gap: 'var(--mantine-spacing-sm)',
          alignItems: 'start',
          gridTemplateColumns: 'repeat(auto-fill, minmax(max(360px, calc((100% - 2 * var(--mantine-spacing-sm)) / 3)), 1fr))'
        }}
      >
        {items.map((item, index) =>
          item.kind === 'permission' ? (
            <PermissionCardItem key={item.id} item={item} now={now} onGone={goneFrom(index)} />
          ) : item.kind === 'question' ? (
            <QuestionCardItem key={item.id} item={item} now={now} onGone={goneFrom(index)} />
          ) : (
            <StuckCardItem key={item.id} item={item} now={now} onGone={goneFrom(index)} />
          )
        )}
      </Box>
    </Box>
  )
}

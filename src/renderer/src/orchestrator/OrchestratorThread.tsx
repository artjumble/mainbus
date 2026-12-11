import { Badge, Box, Button, Collapse, Group, Loader, Paper, Stack, Text, UnstyledButton } from '@mantine/core'
import { memo, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { TicketEdit, TicketReorder } from '../../../shared/domain'
import type { StoredEvent } from '../../../shared/events'
import type { Proposal } from '../../../shared/proposals'
import { CodeBlock } from '../code/CodeBlock'
import { ROW_BADGE } from '../rowBadgeStyles'
import { EventRow, RoleTag, eventKey, type ToolResult } from '../thread/Thread'
import { ThinkingBlock } from '../thread/ThinkingBlock'
import { summariseTools } from '../thread/toolSummary'
import { OrchestratorText, TurnTextContext, type TurnContext } from './OrchestratorText'
import { isLongAnswer } from './longAnswer'
import { stepText } from './stepText'
import { buildTurns, earlierFold, formatDuration, messageCount, proposalIds, type Turn } from './turns'

const NEAR_BOTTOM_PX = 48

interface Props {
  events: StoredEvent[]
  proposals: Record<string, Proposal>
  edits: Record<string, TicketEdit>
  reorders: Record<string, TicketReorder>
  reveal?: { id: string; n: number } | null
}

/**
 * The orchestrator's conversation: each turn has one ORCHESTRATOR label, one folded row for its work, and its answer.
 * Older turns fold into "Earlier": the session's own compaction summary when Mainbus saw one, otherwise just the
 * turns before the last eight.
 */
export function OrchestratorThread({ events, proposals, edits, reorders, reveal = null }: Props): ReactElement {
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const { turns, compactions } = useMemo(() => buildTurns(events), [events])
  const fold = useMemo(() => earlierFold(turns, compactions), [turns, compactions])
  const earlier = turns.slice(0, fold.at)
  const recent = turns.slice(fold.at)
  // A card that has to be seen (revealed, or waiting for an answer) is never left inside the fold.
  const needsSight = useMemo(() => {
    const ids = proposalIds(earlier)
    return ids.some((id) => id === reveal?.id || proposals[id]?.status === 'pending')
  }, [earlier, reveal, proposals])

  useEffect(() => {
    const el = scroller.current
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [events, proposals, edits, reorders])

  useEffect(() => {
    const content = scroller.current?.firstElementChild
    if (!content) return
    const observer = new ResizeObserver(() => {
      const el = scroller.current
      if (el && atBottom.current) el.scrollTop = el.scrollHeight
    })
    observer.observe(content)
    return () => observer.disconnect()
  }, [])

  const revealed = useRef(0)
  useEffect(() => {
    if (!reveal || reveal.n === revealed.current) return
    const card = scroller.current?.querySelector(`[data-proposal-id="${CSS.escape(reveal.id)}"]`)
    if (!card) return
    revealed.current = reveal.n
    card.scrollIntoView?.({ block: 'nearest' })
  }, [reveal, events, proposals, needsSight])

  function onScroll(): void {
    const el = scroller.current
    if (el) atBottom.current = el.scrollHeight - el.clientHeight - el.scrollTop <= NEAR_BOTTOM_PX
  }

  return (
    <Box ref={scroller} onScroll={onScroll} style={{ flex: 1, minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'hidden', position: 'relative' }}>
      <Stack gap="sm" p="md" style={{ minWidth: 0 }}>
        {earlier.length > 0 && <Earlier turns={earlier} summary={fold.summary} forceOpen={needsSight} proposals={proposals} edits={edits} reorders={reorders} />}
        {recent.map((turn) => (
          <TurnView key={turn.key} turn={turn} proposals={proposals} edits={edits} reorders={reorders} />
        ))}
      </Stack>
    </Box>
  )
}

/** "Earlier: N messages · summarized": the session's summary of them, or the folded turns themselves. */
function Earlier({ turns, summary, forceOpen, proposals, edits, reorders }: { turns: Turn[]; summary: string | undefined; forceOpen: boolean; proposals: Record<string, Proposal>; edits: Record<string, TicketEdit>; reorders: Record<string, TicketReorder> }): ReactElement {
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const n = messageCount(turns)
  const shown = open || forceOpen
  const raw = summary === undefined || all || forceOpen
  return (
    <Stack gap={6} data-earlier>
      <UnstyledButton aria-expanded={shown} onClick={() => setOpen(!shown)} px="xs" py={6} style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 'var(--mantine-radius-sm)' }}>
        <Group gap="xs" wrap="nowrap">
          <Text size="xs" c="dimmed" aria-hidden>
            {shown ? '▾' : '▸'}
          </Text>
          <Text size="sm" c="dimmed">{`Earlier: ${n} ${n === 1 ? 'message' : 'messages'}${summary !== undefined ? ' · summarized' : ''}`}</Text>
        </Group>
      </UnstyledButton>
      {shown && summary !== undefined && (
        <Paper withBorder p="sm" radius="md" data-earlier-summary>
          <Text size="xs" c="dimmed" fw={600} mb={4}>
            Summary from the session&apos;s compaction
          </Text>
          <OrchestratorText text={summary} />
        </Paper>
      )}
      {shown && summary !== undefined && !raw && (
        <Button variant="subtle" size="compact-sm" onClick={() => setAll(true)} style={{ alignSelf: 'flex-start' }}>
          {`Show all ${n} messages`}
        </Button>
      )}
      {shown && raw && turns.map((turn) => <TurnView key={turn.key} turn={turn} proposals={proposals} edits={edits} reorders={reorders} />)}
    </Stack>
  )
}

const rowProps = (stored: StoredEvent, proposals: Record<string, Proposal>, edits: Record<string, TicketEdit>, reorders: Record<string, TicketReorder>): Parameters<typeof EventRow>[0] => {
  const { event } = stored
  return {
    event,
    role: 'Orchestrator',
    runId: stored.runId,
    onViewRun: undefined,
    readOnly: false,
    toolGroupStart: false,
    handoffLabel: undefined,
    result: undefined,
    joined: false,
    decision: undefined,
    proposal: event.kind === 'proposal' ? proposals[event.proposalId] : undefined,
    edit: event.kind === 'ticket_edited' ? edits[event.editId] : undefined,
    reorder: event.kind === 'tickets_reordered' ? reorders[event.reorderId] : undefined
  }
}

const TurnView = memo(function TurnView({ turn, proposals, edits, reorders }: { turn: Turn; proposals: Record<string, Proposal>; edits: Record<string, TicketEdit>; reorders: Record<string, TicketReorder> }): ReactElement {
  const context = useMemo<TurnContext>(() => {
    const tickets: Record<number, string> = {}
    for (const { event } of [...turn.extras, ...turn.answer]) {
      if (event.kind === 'tickets_created') for (const t of event.tickets) tickets[t.number] = event.workspaceId
      else if (event.kind === 'ticket_edited') tickets[event.ticket.number] = event.workspaceId
    }
    return { workspaceId: null, tickets }
  }, [turn.extras, turn.answer])
  const speaks = turn.work.length + turn.answer.length + turn.extras.length > 0
  // The answer and the cards keep the order they came in.
  const body = [...turn.answer, ...turn.extras].sort((a, b) => a.seq - b.seq || a.runId.localeCompare(b.runId))
  return (
    <Stack gap="sm" style={{ minWidth: 0 }} data-turn={turn.key}>
      {turn.opener.map((s) => (
        <EventRow key={eventKey(s)} {...rowProps(s, proposals, edits, reorders)} />
      ))}
      {speaks && (
        <TurnTextContext.Provider value={context}>
          <Stack gap={4} style={{ minWidth: 0 }}>
            <RoleTag role="Orchestrator" />
            {turn.work.length > 0 || turn.running ? <WorkRow turn={turn} /> : null}
            {body.map((s) =>
              s.event.kind === 'message' ? (
                <Answer key={eventKey(s)} text={s.event.text} partial={s.event.partial === true} />
              ) : (
                <EventRow key={eventKey(s)} {...rowProps(s, proposals, edits, reorders)} />
              )
            )}
          </Stack>
        </TurnTextContext.Provider>
      )}
    </Stack>
  )
})

/** An answer: its first lines when it is long, with Show full answer. */
function Answer({ text, partial }: { text: string; partial: boolean }): ReactElement {
  const [full, setFull] = useState(false)
  const long = isLongAnswer(text, partial)
  return (
    <Box data-event="message" data-partial={partial ? 'true' : undefined} style={{ minWidth: 0 }}>
      <Box
        data-clamped={long && !full ? 'true' : undefined}
        style={
          long && !full
            ? { maxHeight: '12.5em', overflow: 'hidden', maskImage: 'linear-gradient(#000 70%, transparent)', WebkitMaskImage: 'linear-gradient(#000 70%, transparent)' }
            : undefined
        }
      >
        <OrchestratorText text={text} />
      </Box>
      {long && (
        <Button variant="subtle" size="compact-sm" aria-expanded={full} onClick={() => setFull(!full)}>
          {full ? 'Show less' : 'Show full answer'}
        </Button>
      )}
    </Box>
  )
}

function pairResults(turn: Turn): Map<string, ToolResult> {
  const results = new Map<string, ToolResult>()
  for (const { event } of turn.work) if (event.kind === 'tool_result') results.set(event.id, event)
  return results
}

/** One folded row for everything the orchestrator did before answering: `▸ Worked 9s · read 2 files, searched the code`. */
function WorkRow({ turn }: { turn: Turn }): ReactElement {
  const [opened, setOpened] = useState(false)
  const results = useMemo(() => pairResults(turn), [turn])
  const calls = turn.work.flatMap((s) => (s.event.kind === 'tool_call' ? [{ name: s.event.name, input: s.event.input, id: s.event.id }] : []))
  const failed = [...results.values()].some((r) => !r.ok)
  const lead = turn.running ? 'Working' : `Worked ${formatDuration(Math.max(0, Date.parse(turn.endedAt ?? '') - Date.parse(turn.startedAt ?? '')) || 0)}`
  const tools = summariseTools(calls)
  const summary = tools === '' ? lead : `${lead} · ${tools.charAt(0).toLowerCase()}${tools.slice(1)}`
  return (
    <Paper withBorder radius="sm" data-event="work_row">
      <UnstyledButton w="100%" px="xs" py={6} aria-expanded={opened} onClick={() => setOpened(!opened)}>
        <Group gap="xs" wrap="nowrap">
          <Text size="xs" c="dimmed" aria-hidden>
            {opened ? '▾' : '▸'}
          </Text>
          <Text size="sm" c="dimmed" truncate style={{ flex: 1, minWidth: 0 }}>
            {summary}
          </Text>
          {turn.running && <Loader size={12} type="dots" />}
          {failed && (
            <Badge color="needs" variant="light" size="sm" data-failed-tag {...ROW_BADGE}>
              Failed
            </Badge>
          )}
        </Group>
      </UnstyledButton>
      <Collapse expanded={opened} keepMounted={false}>
        <Stack gap={6} p="xs" pt={0}>
          {turn.work.map((s) => {
            const { event } = s
            if (event.kind === 'tool_call') return <Step key={eventKey(s)} name={event.name} input={event.input} result={results.get(event.id)} />
            if (event.kind === 'tool_result') return calls.some((c) => c.id === event.id) ? null : <Step key={eventKey(s)} name="Tool" input={undefined} result={event} />
            if (event.kind === 'thinking') return <ThinkingBlock key={eventKey(s)} text={event.text} durationMs={event.durationMs} partial={event.partial} />
            if (event.kind === 'message') return <Text key={eventKey(s)} size="sm" c="dimmed">{`Said: "${event.text.length > 160 ? `${event.text.slice(0, 159)}…` : event.text}"`}</Text>
            if (event.kind === 'notice') return <Text key={eventKey(s)} size="xs" c="dimmed">{event.text}</Text>
            return null
          })}
        </Stack>
      </Collapse>
    </Paper>
  )
}

function inputText(input: unknown): string {
  try {
    const text = JSON.stringify(input, null, 2) ?? String(input)
    return text.length > 4000 ? `${text.slice(0, 4000)}\n…` : text
  } catch {
    return String(input)
  }
}

/** One step in words, with its raw input behind Details. */
function Step({ name, input, result }: { name: string; input: unknown; result: ToolResult | undefined }): ReactElement {
  const [details, setDetails] = useState(false)
  return (
    <Stack gap={2} data-step>
      <Group gap="xs" wrap="nowrap" align="baseline">
        <Text size="sm" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          {stepText(name, input)}
        </Text>
        {result && !result.ok && <Text size="xs" c="danger">Failed</Text>}
        <Button variant="subtle" size="compact-xs" aria-expanded={details} onClick={() => setDetails(!details)} style={{ flexShrink: 0 }}>
          Details
        </Button>
      </Group>
      {details && (
        <Stack gap={4}>
          <CodeBlock code={inputText(input)} language="json" label="Input" copyLabel="Copy input" />
          <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{result ? result.summary : 'Running…'}</Text>
        </Stack>
      )}
    </Stack>
  )
}


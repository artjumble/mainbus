import { Anchor, Badge, Box, Button, Checkbox, Code, Group, List, Stack, Text, Timeline, Title } from '@mantine/core'
import { DictationTextarea } from '../voice/DictationTextarea'
import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import { ANSWERED_VIA_PHRASES, type BranchFreshness, type Criterion, type Decision, type TicketRef } from '../../../shared/domain'
import type { StoredEvent, ThreadRun } from '../../../shared/events'
import { agentsMayAct } from '../../../shared/owner'
import { stuckHeadline } from '../../../shared/stuck'
import { describeEdit } from '../../../shared/ticketEdit'
import { invoke } from '../api'
import { AttachmentsSection } from '../attachments/Attachments'
import { AgentBadge } from '../board/AgentBadge'
import { BlockedByPicker } from './BlockedByPicker'
import { showError } from '../notify'
import { useMainbus, type BoardTicket } from '../store'
import { systemLocale } from '../systemLocale'
import { PERMISSION_ANSWERS } from '../thread/PermissionCard'
import { AgentText } from '../thread/Thread'
import { VerdictTag } from './VerdictTag'
import { mergedText } from '../../../shared/merge'
import { doneReviewedText } from '../../../shared/doneReview'

interface Props {
  ticket: BoardTicket
  events: StoredEvent[]
  decisions: Decision[]
  /** The runs the events belong to, by id: they name the role of each. */
  runs?: Record<string, ThreadRun>
  /** Opens a run's thread on its own, read-only; the timeline's "View run" and "View previous run" links use it. */
  onViewRun?: (runId: string) => void
}

/** The Brief tab: what an agent filed and what the person asked for, the spec, criteria, images, blockers, labels and branch. */
export function ContextPane({ ticket, specEditRequest = 0 }: { ticket: BoardTicket; /** Counts up each time the spec's Edit is asked for from elsewhere. */ specEditRequest?: number }): ReactElement {
  // A Done ticket is read-only: its controls are hidden or disabled until it is moved back.
  const readOnly = ticket.state.column === 'done'
  return (
    // Long unbroken text (a path, URL or hash) wraps instead of widening the column; the property is inherited.
    <Stack gap="lg" p="md" maw={760} style={{ overflowWrap: 'anywhere' }}>
      <Promotion ticket={ticket} />
      <YourWords ticket={ticket} readOnly={readOnly} />
      <Spec ticket={ticket} readOnly={readOnly} editRequest={specEditRequest} />
      <InvestigationReport ticket={ticket} />
      <Criteria ticket={ticket} readOnly={readOnly} />
      <Section title="Attachments">
        <AttachmentsSection ticket={ticket} readOnly={readOnly} />
      </Section>
      <BlockedBy ticket={ticket} readOnly={readOnly} />
      <Labels labels={ticket.labels} />
      <Branch ticket={ticket} />
    </Stack>
  )
}

export function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <Box component="section" aria-label={title}>
      <Title order={3} size="xs" tt="uppercase" lts="0.04em" c="dimmed" mb={6}>
        {title}
      </Title>
      {children}
    </Box>
  )
}

function YourWords({ ticket, readOnly }: { ticket: BoardTicket; readOnly: boolean }): ReactElement {
  const [adding, setAdding] = useState('')
  const [saving, setSaving] = useState(false)

  async function add(): Promise<void> {
    if (adding.trim() === '' || saving) return
    setSaving(true)
    try {
      await invoke('ticket.appendIntent', ticket.id, adding)
      setAdding('')
    } catch (err) {
      showError(err, 'Could not add to your words')
    } finally {
      setSaving(false)
    }
  }

  // Index in the whole intent: the first entry is the original, later ones say when they were added.
  const entries = ticket.intent.map((entry, i) => ({ entry, i }))
  const yours = entries.filter(({ entry }) => !entry.source)
  const agents = entries.filter(({ entry }) => entry.source)

  return (
    <>
      {agents.length > 0 && (
        <Section title="From an agent">
          <Stack gap="xs">
            {agents.map(({ entry, i }) => (
              <Box key={`${entry.at}:${i}`}>
                <Group gap="xs" mb={4}>
                  {entry.source && <AgentBadge source={entry.source} />}
                  {i > 0 && <Added at={entry.at} />}
                </Group>
                <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                  {entry.text}
                </Text>
              </Box>
            ))}
          </Stack>
        </Section>
      )}
      <Section title="Your words">
        <Stack gap="xs">
          {yours.length === 0 && (
            <Text size="sm" c="dimmed">
              You haven't added your own words yet.
            </Text>
          )}
          {yours.map(({ entry, i }) => (
            <Box key={`${entry.at}:${i}`}>
              {i > 0 && <Added at={entry.at} />}
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                {entry.text}
              </Text>
            </Box>
          ))}
          {!readOnly && (
            <>
              <DictationTextarea
                aria-label="Add to your words"
                placeholder="Add to your words"
                autosize
                minRows={2}
                maxRows={6}
                value={adding}
                onValueChange={setAdding}
              />
              <Button w="fit-content" size="compact-sm" disabled={adding.trim() === ''} loading={saving} onClick={() => void add()}>
                Add
              </Button>
            </>
          )}
        </Stack>
      </Section>
    </>
  )
}

/** The link between an Investigate ticket and the Change ticket promoted from its report, from either side. */
function Promotion({ ticket }: { ticket: BoardTicket }): ReactElement | null {
  const openTicket = useMainbus((s) => s.openTicket)
  const { from, to } = ticket.promotion
  const link = (label: string, other: TicketRef) =>
    other.deleted ? (
      <Text size="sm">{`${label} #${other.number} (deleted)`}</Text>
    ) : (
    <Text size="sm">
      {`${label} `}
      <Anchor component="button" type="button" size="sm" onClick={() => openTicket(other.id)}>
        {`#${other.number} ${other.title}`}
      </Anchor>
      {other.archived ? ' (archived)' : ''}
    </Text>
    )
  if (!from && !to) return null
  return (
    <Section title="Report and ticket">
      <Stack gap={2}>
        {from && link('Made from the report of', from)}
        {to && link('Ticket made from this report:', to)}
      </Stack>
    </Section>
  )
}

/** The report the Change ticket was promoted from; the agents get it too. */
function InvestigationReport({ ticket }: { ticket: BoardTicket }): ReactElement | null {
  if (ticket.kind !== 'change' || !ticket.report) return null
  return (
    <Section title="Investigation report">
      <AgentText text={ticket.report} />
    </Section>
  )
}

function Added({ at }: { at: string }): ReactElement {
  return (
    <Text size="xs" c="dimmed" component="time" dateTime={at}>
      {new Date(at).toLocaleString(systemLocale())}
    </Text>
  )
}

function Spec({ ticket, readOnly, editRequest }: { ticket: BoardTicket; readOnly: boolean; editRequest: number }): ReactElement {
  // null means "no edit in progress": the read view shows the ticket's spec.
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const dirty = draft !== null && draft !== ticket.spec

  useEffect(() => {
    if (editRequest > 0 && !readOnly) setDraft((d) => d ?? ticket.spec)
    // Only a new request opens the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest])

  async function save(): Promise<void> {
    if (draft === null || saving) return
    if (!dirty) {
      setDraft(null)
      return
    }
    setSaving(true)
    try {
      await invoke('ticket.update', ticket.id, { spec: draft })
      setDraft(null)
    } catch (err) {
      showError(err, 'Could not save the spec')
    } finally {
      setSaving(false)
    }
  }

  if (draft === null) {
    return (
      <Section title="Spec">
        <Stack gap="xs">
          {ticket.spec.trim() === '' ? (
            <Text size="sm" c="var(--mainbus-text-muted)">
              No spec
            </Text>
          ) : (
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} data-spec-read>
              {ticket.spec}
            </Text>
          )}
          {!readOnly && (
            <Button w="fit-content" size="compact-sm" variant="default" onClick={() => setDraft(ticket.spec)}>
              Edit
            </Button>
          )}
        </Stack>
      </Section>
    )
  }
  return (
    <Stack gap="xs">
      <DictationTextarea label="Spec" autosize minRows={3} maxRows={14} value={draft} onValueChange={setDraft} autoFocus />
      <Group gap="xs">
        <Button size="compact-sm" disabled={!dirty} loading={saving} onClick={() => void save()}>
          Save spec
        </Button>
        <Button size="compact-sm" variant="default" disabled={saving} onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </Group>
    </Stack>
  )
}

/** The ticket's acceptance criteria as tickable checkboxes; saved as soon as one is ticked. Shared by the side pane and a human ticket's panel. */
export function CriteriaChecklist({ ticket, readOnly, verdicts = false }: { ticket: BoardTicket; readOnly: boolean; /** A verdict tag (and its reason) beside each criterion. */ verdicts?: boolean }): ReactElement {
  async function toggle(position: number, checked: boolean): Promise<void> {
    const criteria: Criterion[] = ticket.criteria.map((c) => (c.position === position ? { ...c, checked } : c))
    try {
      await invoke('ticket.update', ticket.id, { criteria })
    } catch (err) {
      showError(err, 'Could not update the criteria')
    }
  }

  return (
    <Stack gap={6} style={{ overflowWrap: 'anywhere' }}>
      {ticket.criteria.map((c) => (
        <Group key={c.position} gap="xs" wrap="nowrap" align="flex-start" justify="space-between">
          <Checkbox
            label={c.text}
            checked={c.checked}
            disabled={readOnly}
            onChange={(e) => void toggle(c.position, e.currentTarget.checked)}
            style={{ minWidth: 0 }}
          />
          {verdicts && <VerdictTag criterion={c} />}
        </Group>
      ))}
    </Stack>
  )
}

function Criteria({ ticket, readOnly }: { ticket: BoardTicket; readOnly: boolean }): ReactElement | null {
  // A human ticket shows them in its own panel, once: two live checkboxes per criterion would confuse screen readers.
  if (ticket.criteria.length === 0 || !agentsMayAct(ticket)) return null
  return (
    <Section title="Acceptance criteria">
      <CriteriaChecklist ticket={ticket} readOnly={readOnly} verdicts />
    </Section>
  )
}

/** The tickets that should be Done first; changed at any time, and saved as soon as it changes. */
function BlockedBy({ ticket, readOnly }: { ticket: BoardTicket; readOnly: boolean }): ReactElement {
  const saved = ticket.blockedBy.map((b) => b.id)
  const openTicket = useMainbus((s) => s.openTicket)
  // What was picked while saving; null when the saved list shows.
  const [picked, setPicked] = useState<string[] | null>(null)

  async function change(ids: string[]): Promise<void> {
    setPicked(ids)
    try {
      await invoke('ticket.setBlockedBy', ticket.id, ids)
    } catch (err) {
      showError(err, 'Could not change what blocks the ticket')
    } finally {
      setPicked(null)
    }
  }

  return (
    <Section title="Blocked by">
      <BlockedByPicker ticketId={ticket.id} value={picked ?? saved} onChange={(ids) => void change(ids)} disabled={readOnly} blockers={ticket.blockedBy} />
      {/* The picker's pills aren't links; these open a blocker, archived or not. */}
      {ticket.blockedBy.length > 0 && (
        <Stack gap={2} mt="xs" component="ul" aria-label="Blockers" style={{ listStyle: 'none', padding: 0, margin: 0, marginTop: 'var(--mantine-spacing-xs)' }}>
          {ticket.blockedBy.map((b) => (
            <li key={b.id}>
              <Anchor component="button" type="button" size="sm" ta="left" style={{ overflowWrap: 'anywhere' }} onClick={() => openTicket(b.id)}>
                {`#${b.number} ${b.title}`}
              </Anchor>
              <Text span size="sm" c="dimmed">
                {b.wontDo ? (b.archived ? " (Won't do, archived)" : " (Won't do)") : b.archived ? ' (Archived)' : b.done ? ' (Done)' : ''}
              </Text>
            </li>
          ))}
        </Stack>
      )}
    </Section>
  )
}

function Labels({ labels }: { labels: string[] }): ReactElement | null {
  if (labels.length === 0) return null
  return (
    <Section title="Labels">
      <Group gap="xs">
        {labels.map((label) => (
          <Badge key={label} variant="light" color="gray" radius="sm">
            {label}
          </Badge>
        ))}
      </Group>
    </Section>
  )
}

/** The ticket's own branch, set once a run has created it: the branch to review and merge. */
function Branch({ ticket }: { ticket: BoardTicket }): ReactElement | null {
  const { branch, freshness } = ticket
  if (branch === null) return null
  return (
    <Section title="Branch">
      <Code>{branch}</Code>
      {ticket.manualColumn !== 'done' && freshness && <Freshness freshness={freshness} />}
    </Section>
  )
}

/** How far the branch is behind the newest base, and the files a merge would conflict in. */
function Freshness({ freshness }: { freshness: BranchFreshness }): ReactElement {
  return (
    <Stack gap={4} mt={6} data-freshness-details>
      <Text size="sm">
        {freshness.behind === 0
          ? `Up to date with ${freshness.base}.`
          : `${freshness.behind} commit${freshness.behind === 1 ? '' : 's'} behind ${freshness.base}.`}
      </Text>
      {freshness.conflicts.length > 0 && (
        <>
          <Text size="sm">Merging it conflicts in:</Text>
          <List size="sm" spacing={2} listStyleType="disc">
            {freshness.conflicts.map((file) => (
              <List.Item key={file}>
                <Code>{file}</Code>
              </List.Item>
            ))}
          </List>
        </>
      )}
      {freshness.fetchError !== null && (
        <Text size="xs" c="dimmed">
          {`Couldn't fetch the newest ${freshness.baseBranch}: ${freshness.fetchError}`}
        </Text>
      )}
    </Stack>
  )
}

interface Entry {
  at: string
  title: string
  detail?: string
  /** Where the entry leads: the run or the proposal it is about. */
  links?: { label: string; onClick: () => void }[]
}

const MAX_DETAIL = 160

function clip(text: string): string {
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL)}…` : text
}

/** The time of day, with the date first when it isn't today: "14:05", "Nov 2, 14:05". */
export function entryTime(at: string, now = new Date()): string {
  const d = new Date(at)
  const time = d.toLocaleTimeString(systemLocale(), { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString(systemLocale(), { month: 'short', day: 'numeric' })}, ${time}`
}

interface Context {
  ticket: BoardTicket
  workspaceName: string
  runs: Record<string, ThreadRun>
}

/** Who made the ticket, as the first line of its Activity. */
export function createdByText(ticket: BoardTicket): string {
  const first = ticket.intent[0]
  return first?.source
    ? `Filed by ${first.source.agent}`
    : first?.via === 'orchestrator'
      ? 'Created by the orchestrator at your request'
      : 'Created by you'
}

/**
 * What happened to the ticket, oldest first: who created it, runs starting, handoffs, replacements, stops and the
 * person's answers.
 */
function activityEntries(events: StoredEvent[], decisions: Decision[], go: Go, { ticket, workspaceName, runs }: Context): Entry[] {
  const created = createdByText(ticket)
  const entries: Entry[] = [{ at: ticket.createdAt, title: created }]
  // The ticket runs seen so far: each role's run is its own run, but only the first of a ticket run is "started".
  const seen = new Set<string>()
  // The role a replacement is waiting to start, and what each run was last stuck on.
  let replacing: string | null = null
  const stuckOn = new Map<string, string>()
  for (const { runId, seq, at, event } of events) {
    if (seq === 0) continue
    const role = runs[runId]?.role
    const startedRun = runs[runId]?.ticketRunId ?? runId
    if (replacing && !seen.has(runId)) {
      seen.add(runId)
      entries.push({ at, title: `New ${replacing} started from the plan` })
      replacing = null
    } else if (!seen.has(startedRun)) {
      entries.push({ at, title: `Started with the ${workspaceName} lineup` })
    }
    seen.add(runId)
    seen.add(startedRun)
    if (event.kind === 'handoff') {
      const by = role ? `${role} handed off` : 'Handed off'
      entries.push({
        at,
        title: event.skipped ? 'Skipped (summary generated by Mainbus)' : event.to ? `${by} to the ${event.to}` : by,
        detail: clip(event.summary)
      })
    }
    else if (event.kind === 'report') entries.push({ at, title: 'Submitted a report', detail: clip(event.markdown) })
    else if (event.kind === 'stopped') entries.push({ at, title: 'Stopped' })
    else if (event.kind === 'stuck') {
      const headline = stuckHeadline(event.rule, event.count)
      stuckOn.set(runId, headline)
      const title =
        event.change === 'opened'
          ? `${event.role} looks stuck: ${headline} (detected by Mainbus)`
          : event.change === 'escalated'
            ? `${event.role} still looks stuck: ${headline}, needs a closer look (detected by Mainbus)`
            : `${event.role} still looks stuck after the redirect: ${headline} (detected by Mainbus)`
      entries.push({ at, title, links: [go.run('View run', runId)] })
    } else if (event.kind === 'redirected') {
      entries.push({
        at,
        title: `Redirected ${event.role}: ${clip(event.text)} (suggested by the orchestrator, confirmed by you)`,
        ...(event.proposalId ? { links: [go.proposal(event.proposalId)] } : {})
      })
    } else if (event.kind === 'replaced') {
      const by =
        event.suggestedBy === 'orchestrator'
          ? 'Suggested by orchestrator, confirmed by you'
          : event.suggestedBy === 'user'
            ? 'Suggested by you with Replace…, confirmed by you'
            : 'Confirmed by you'
      replacing = event.role
      const headline = stuckOn.get(runId)
      entries.push({
        at,
        title: `${event.role} replaced${headline ? `: ${headline}` : ''}`,
        detail: by,
        links: [go.run('View previous run', runId), ...(event.proposalId ? [go.proposal(event.proposalId)] : [])]
      })
    } else if (event.kind === 'merged') {
      entries.push({
        at,
        title: mergedText(event),
        ...(event.proposalId ? { links: [go.proposal(event.proposalId)] } : {})
      })
    } else if (event.kind === 'done_reviewed') {
      entries.push({ at, title: doneReviewedText(event.followUps), links: event.proposalIds.map((id) => go.proposal(id)) })
    } else if (event.kind === 'stuck_failed') {
      const times = event.replacements === 1 ? 'once' : `${event.replacements} times`
      entries.push({ at, title: `${event.role} marked Failed: stuck again after being replaced ${times} (by Mainbus)`, links: [go.run('View run', runId)] })
    }
  }
  for (const edit of ticket.edits) {
    const what = describeEdit(edit.fields, edit.userWords, 'your words')
    entries.push({ at: edit.at, title: `Edited by the orchestrator at your request: ${what}` })
    if (edit.undoneAt !== null) entries.push({ at: edit.undoneAt, title: 'Undone', detail: `The orchestrator's edit: ${what}` })
  }
  for (const note of ticket.dependencyNotes) {
    const numbers = note.blockers.map((b) => `#${b.number}`).join(', ')
    entries.push(
      note.kind === 'unblocked'
        ? { at: note.at, title: `Unblocked: ${numbers} ${note.blockers.length === 1 ? 'is' : 'are'} Done` }
        : note.kind === 'blocker_removed'
          ? { at: note.at, title: `${numbers} was closed as Won't do, and you removed it as a blocker` }
          : { at: note.at, title: `Started while blocked by ${numbers} (${note.via === 'proposal' ? 'you confirmed the start anyway' : 'you chose to start anyway'})` }
    )
  }
  if (ticket.outcome) {
    entries.push({ at: ticket.outcome.at, title: "Closed as Won't do", ...(ticket.outcome.reason === null ? {} : { detail: ticket.outcome.reason }) })
  }
  for (const change of ticket.ownerChanges) {
    entries.push({ at: change.at, title: change.owner === 'human' ? 'Marked as yours' : 'Handed to agents' })
  }
  for (const d of decisions) {
    if (d.status !== 'answered' || !d.answeredAt || !d.answer) continue
    if (d.answer.kind === 'message') {
      entries.push({ at: d.answeredAt, title: `Decision: ${clip(d.question)} → answered in a message (you)`, detail: d.answer.text })
      continue
    }
    const answer =
      d.answer.kind === 'option'
        ? (d.options[d.answer.index] ?? `option ${d.answer.index + 1}`)
        : PERMISSION_ANSWERS[d.answer.choice]
    const from = d.answeredVia ? `you, ${ANSWERED_VIA_PHRASES[d.answeredVia]}` : 'you'
    entries.push({
      at: d.answeredAt,
      title: `Decision: ${clip(d.question)} → ${answer} (${from})`,
      ...(d.answer.note ? { detail: d.answer.note } : {})
    })
  }
  // Array sort is stable, so entries with the same time keep the order above.
  return entries.sort((a, b) => a.at.localeCompare(b.at))
}

/** Builds the timeline's links: to a run's thread, and to a proposal's card in the orchestrator panel. */
interface Go {
  run(label: string, runId: string): { label: string; onClick: () => void }
  proposal(id: string): { label: string; onClick: () => void }
}

const NO_RUNS: Record<string, ThreadRun> = {}

/** What has happened to the ticket, oldest first, with links to the runs and proposals involved. */
export function Activity({ ticket, events, decisions, runs = NO_RUNS, onViewRun }: Props): ReactElement {
  const revealProposal = useMainbus((s) => s.revealProposal)
  const workspaceName = useMainbus((s) => s.workspace?.name ?? 'workspace')
  const go: Go = {
    run: (label, runId) => ({ label, onClick: () => onViewRun?.(runId) }),
    proposal: (id) => ({ label: 'View proposal', onClick: () => revealProposal(id) })
  }
  const entries = activityEntries(events, decisions, go, { ticket, workspaceName, runs })
  return (
    <Section title="Activity">
      <Timeline role="list" bulletSize={12} lineWidth={2} active={entries.length - 1}>
        {entries.map((entry, i) => (
          <Timeline.Item key={i} role="listitem" title={entry.title}>
            {entry.detail && (
              <Text size="sm" c="dimmed">
                {entry.detail}
              </Text>
            )}
            <Text size="xs" c="dimmed" component="time" dateTime={entry.at}>
              {entryTime(entry.at)}
            </Text>
            {entry.links && (
              <Group gap="sm">
                {entry.links.map((link) => (
                  <Anchor key={link.label} component="button" type="button" size="xs" onClick={link.onClick}>
                    {link.label}
                  </Anchor>
                ))}
              </Group>
            )}
          </Timeline.Item>
        ))}
      </Timeline>
    </Section>
  )
}

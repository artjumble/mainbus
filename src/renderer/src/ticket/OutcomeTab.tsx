import { Anchor, Box, Button, Group, Paper, Stack, Text, Title } from '@mantine/core'
import { useState, type ReactElement } from 'react'
import { isAutoAllowedNotice } from '../../../shared/autoAllowed'
import type { StoredEvent, ThreadRun } from '../../../shared/events'
import { agentsMayAct } from '../../../shared/owner'
import type { BoardTicket } from '../store'
import { AgentText } from '../thread/Thread'
import { summariseTools } from '../thread/toolSummary'
import { VerdictTag } from './VerdictTag'
import { YoursPanel } from './YoursPanel'
import { relativeTime } from './ticketTabs'

/**
 * The latest hand-off of the ticket (who wrote it, what it said and when), with the latest report. An investigation ends
 * with a report and may have no hand-off: then only the report is there.
 */
export function latestHandoff(
  events: StoredEvent[],
  runs: Record<string, ThreadRun>
): { role: string; summary: string | null; at: string; report: string | null } | null {
  let found: { role: string; summary: string; at: string } | null = null
  let report: { role: string; at: string; markdown: string } | null = null
  for (const { runId, at, event } of events) {
    const role = runs[runId]?.role ?? 'Agent'
    if (event.kind === 'handoff') found = { role, summary: event.summary, at }
    else if (event.kind === 'report') report = { role, at, markdown: event.markdown }
  }
  if (found) return { ...found, report: report?.markdown ?? null }
  return report && { role: report.role, summary: null, at: report.at, report: report.markdown }
}

/** What the last ticket run did, in a line: its tool calls summed up, and how many requests unattended mode allowed. */
export function lastRunSummary(events: StoredEvent[], runs: Record<string, ThreadRun>): { tools: string; allowed: number } | null {
  let last: string | null = null
  for (const { runId } of events) {
    const run = runs[runId]
    if (run) last = run.ticketRunId
  }
  if (last === null) return null
  const calls: { name: string; input: unknown }[] = []
  let allowed = 0
  for (const { runId, event } of events) {
    if (runs[runId]?.ticketRunId !== last) continue
    if (event.kind === 'tool_call') calls.push({ name: event.name, input: event.input })
    else if (isAutoAllowedNotice(event)) allowed++
  }
  if (calls.length === 0 && allowed === 0) return null
  return { tools: calls.length > 0 ? summariseTools(calls) : '', allowed }
}

function Card({ title, children, label }: { title: string; children: React.ReactNode; label?: string }): ReactElement {
  return (
    <Paper withBorder p="md" radius="md" component="section" aria-label={label ?? title}>
      <Title order={3} size="h5" mb="xs">
        {title}
      </Title>
      {children}
    </Paper>
  )
}

/** The Outcome tab: the last hand-off, each criterion's verdict, and a line on the last run. */
export function OutcomeTab({
  ticket,
  events,
  runs,
  busy,
  onMarkDone,
  onHandToAgents,
  onShowConversation
}: {
  ticket: BoardTicket
  events: StoredEvent[]
  runs: Record<string, ThreadRun>
  busy: boolean
  onMarkDone: () => Promise<void>
  onHandToAgents: () => Promise<boolean>
  onShowConversation: () => void
}): ReactElement {
  const [fullReport, setFullReport] = useState(false)
  if (!agentsMayAct(ticket)) {
    return <YoursPanel ticket={ticket} busy={busy} onMarkDone={onMarkDone} onHandToAgents={onHandToAgents} />
  }
  const handoff = latestHandoff(events, runs)
  const last = lastRunSummary(events, runs)
  const lastLine =
    last &&
    [
      last.tools !== '' ? `Last run: ${last.tools}` : null,
      last.allowed > 0 ? `${last.allowed} low-risk ${last.allowed === 1 ? 'prompt' : 'prompts'} allowed by unattended mode` : null
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    // mih 0 and its own scrolling, so a short window scrolls this panel and the reply box stays on screen.
    <Box flex={1} mih={0} p="md" data-outcome style={{ overflowY: 'auto', position: 'relative', overflowWrap: 'anywhere' }}>
      <Stack gap="md" maw={760}>
        <Card title={handoff ? `${handoff.summary === null ? 'Report' : 'Hand-off'} from the ${handoff.role}` : 'Hand-off'}>
          {handoff ? (
            <Stack gap="xs">
              {handoff.summary !== null && <AgentText text={handoff.summary} />}
              {handoff.report !== null && ticket.kind === 'investigate' && (
                <Stack gap={4}>
                  <Box style={fullReport ? undefined : { maxHeight: 120, overflow: 'hidden' }} data-report-folded={fullReport ? undefined : ''}>
                    <AgentText text={handoff.report} />
                  </Box>
                  <Anchor component="button" type="button" size="sm" style={{ alignSelf: 'flex-start' }} aria-expanded={fullReport} onClick={() => setFullReport((f) => !f)}>
                    {fullReport ? 'Show less' : 'Show full report'}
                  </Anchor>
                </Stack>
              )}
              <Text size="xs" c="var(--mainbus-text-muted)">
                {`Handed off ${relativeTime(handoff.at)}`}
              </Text>
            </Stack>
          ) : (
            <Text size="sm" c="var(--mainbus-text-muted)">
              No role has handed off yet.
            </Text>
          )}
        </Card>
        {ticket.criteria.length > 0 && (
          <Card title="Acceptance criteria">
            <Stack gap={8} component="ul" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {ticket.criteria.map((c) => (
                <li key={c.position}>
                  <Group gap="xs" wrap="nowrap" align="flex-start">
                    <VerdictTag criterion={c} />
                    <Text size="sm" style={{ minWidth: 0 }}>
                      {c.text}
                      {c.verdict?.reason ? <Text span c="var(--mainbus-text-muted)">{` · ${c.verdict.reason}`}</Text> : null}
                    </Text>
                  </Group>
                </li>
              ))}
            </Stack>
          </Card>
        )}
        {lastLine && (
          <Group gap="sm" data-last-run>
            <Text size="sm" c="var(--mainbus-text-muted)">
              {lastLine}
            </Text>
            <Button variant="subtle" size="compact-sm" onClick={onShowConversation}>
              Show conversation
            </Button>
          </Group>
        )}
      </Stack>
    </Box>
  )
}

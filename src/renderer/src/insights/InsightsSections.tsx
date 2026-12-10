import { Box, Group, Paper, Stack, Table, Text, Tooltip } from '@mantine/core'
import type { ReactElement } from 'react'
import { categoryLine, formatMinutes, TIME_CATEGORIES, type WorkspaceTimeReport } from '../../../shared/timeBreakdown'
import { modelLabel } from '../../../shared/models'
import { COST_LABEL, formatAgentTime, formatCost, formatTokens, NOT_RECORDED, type UsageTotals } from '../../../shared/usageTotals'
import { TimeBar, TimeLegend } from '../ticket/TimeBar'
import { SectionTitle } from './parts'

export interface NamedReport {
  id: string
  name: string
  report: WorkspaceTimeReport
}

function Empty({ label, title, children }: { label: string; title: string; children: string }): ReactElement {
  return (
    <Box component="section" aria-label={label}>
      <Stack gap={4}>
        <SectionTitle>{title}</SectionTitle>
        <Text size="sm" c="dimmed">
          {children}
        </Text>
      </Stack>
    </Box>
  )
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }): ReactElement {
  return (
    <Paper withBorder p="sm" style={{ flex: '1 1 150px', minWidth: 0 }}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="xl" fw={700}>
        {value}
      </Text>
      {note && (
        <Text size="xs" c="dimmed">
          {note}
        </Text>
      )}
    </Paper>
  )
}

function waiting(r: WorkspaceTimeReport): number {
  return r.byCategory.permission + r.byCategory.question
}

function waitingText(r: WorkspaceTimeReport): string {
  return r.totalMs === 0 ? '0 s' : `${formatMinutes(waiting(r))} (${Math.round((waiting(r) / r.totalMs) * 100)}%)`
}

export function SummarySection({ report, byWorkspace, onPick }: { report: WorkspaceTimeReport; byWorkspace: NamedReport[] | null; onPick: (id: string) => void }): ReactElement {
  if (report.ticketCount === 0) return <Empty label="Summary" title="Summary">No ticket has reached Review in this range.</Empty>
  return (
    <Box component="section" aria-label="Summary">
      <Stack gap="sm">
        <SectionTitle>Summary</SectionTitle>
        <Group gap="sm" align="stretch" wrap="wrap">
          <Tile label="Cost" value={formatCost(report.usage?.costUsd ?? null)} note={`${report.ticketCount} ${report.ticketCount === 1 ? 'ticket' : 'tickets'}`} />
          <Tile label="Agent time" value={formatMinutes(report.totalMs)} note={`${formatMinutes(report.averageMs)} per ticket`} />
          <Tile label="Waiting on you" value={waitingText(report)} />
          <Tile label="Median to Review" value={report.medianToReviewMs === null ? 'Unknown' : formatMinutes(report.medianToReviewMs)} />
        </Group>
        {byWorkspace && (
          <Table aria-label="By workspace" highlightOnHover verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Workspace</Table.Th>
                <Table.Th ta="right">Tickets</Table.Th>
                <Table.Th ta="right">Cost</Table.Th>
                <Table.Th ta="right">Time</Table.Th>
                <Table.Th ta="right">Waiting on you</Table.Th>
                <Table.Th ta="right">Median to Review</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {byWorkspace.map((w) => (
                <Table.Tr key={w.id}>
                  <Table.Td>
                    <Text component="button" type="button" size="sm" c="var(--mantine-primary-color-filled)" onClick={() => onPick(w.id)} aria-label={`Show ${w.name}`} style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left' }}>
                      {w.name}
                    </Text>
                  </Table.Td>
                  <Table.Td ta="right">{w.report.ticketCount}</Table.Td>
                  <Table.Td ta="right">{formatCost(w.report.usage?.costUsd ?? null)}</Table.Td>
                  <Table.Td ta="right">{formatMinutes(w.report.totalMs)}</Table.Td>
                  <Table.Td ta="right">{waitingText(w.report)}</Table.Td>
                  <Table.Td ta="right">{w.report.medianToReviewMs === null ? 'Unknown' : formatMinutes(w.report.medianToReviewMs)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Box>
  )
}

function UsageRow({ label, usage, bold }: { label: string; usage: UsageTotals | null; bold?: boolean }): ReactElement {
  const fw = bold ? 700 : undefined
  if (!usage) {
    return (
      <Table.Tr>
        <Table.Td fw={fw}>{label}</Table.Td>
        <Table.Td colSpan={6} c="dimmed">
          {NOT_RECORDED}
        </Table.Td>
      </Table.Tr>
    )
  }
  return (
    <Table.Tr>
      <Table.Td fw={fw}>{label}</Table.Td>
      <Table.Td ta="right" fw={fw}>{formatTokens(usage.inputTokens)}</Table.Td>
      <Table.Td ta="right" fw={fw}>{formatTokens(usage.outputTokens)}</Table.Td>
      <Table.Td ta="right" fw={fw}>{formatTokens(usage.cacheReadTokens)}</Table.Td>
      <Table.Td ta="right" fw={fw}>{formatTokens(usage.cacheWriteTokens)}</Table.Td>
      <Table.Td ta="right" fw={fw}>{usage.turns > 0 ? usage.turns : '–'}</Table.Td>
      <Table.Td ta="right" fw={fw}>{usage.costUsd === null ? 'n/a' : formatCost(usage.costUsd)}</Table.Td>
    </Table.Tr>
  )
}

export function UsageCostSection({ report, orchestrator }: { report: WorkspaceTimeReport; orchestrator?: UsageTotals | null }): ReactElement {
  if (report.ticketCount === 0 && !orchestrator) return <Empty label="Usage and cost" title="Usage and cost">No usage in this range.</Empty>
  return (
    <Box component="section" aria-label="Usage and cost">
      <Stack gap="sm">
        <SectionTitle>Usage and cost</SectionTitle>
        {report.ticketCount > 0 && (
          <Table aria-label="Usage by role" withRowBorders verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Role</Table.Th>
                <Table.Th ta="right">Input</Table.Th>
                <Table.Th ta="right">Output</Table.Th>
                <Table.Th ta="right">Cache read</Table.Th>
                <Table.Th ta="right">Cache write</Table.Th>
                <Table.Th ta="right">Turns</Table.Th>
                <Table.Th ta="right">Cost</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {report.usageByRole.map((r) => (
                <UsageRow key={r.role} label={r.role} usage={r.usage} />
              ))}
              {report.mainbusUsage && <UsageRow label="Mainbus calls" usage={report.mainbusUsage} />}
              <UsageRow label="Total" usage={report.usage} bold />
            </Table.Tbody>
          </Table>
        )}
        <Text size="xs" c="dimmed">
          {report.usage && report.usage.models.length > 0 ? `Models: ${report.usage.models.map(modelLabel).join(', ')}. ` : ''}
          {COST_LABEL}.
        </Text>
        {orchestrator !== undefined && (
          <Text size="sm">
            Orchestrator (all workspaces):{' '}
            {orchestrator
              ? `${formatTokens(orchestrator.inputTokens)} input, ${formatTokens(orchestrator.outputTokens)} output, ${formatTokens(orchestrator.cacheReadTokens)} cache read, ${formatTokens(orchestrator.cacheWriteTokens)} cache write; ${orchestrator.turns} turns, ${formatAgentTime(orchestrator.agentMs)}; ${orchestrator.costUsd === null ? 'no cost estimate' : formatCost(orchestrator.costUsd)}. Not limited by the ticket range.`
              : NOT_RECORDED}
          </Text>
        )}
      </Stack>
    </Box>
  )
}

export function WhereTimeGoesSection({ report }: { report: WorkspaceTimeReport }): ReactElement {
  if (report.ticketCount === 0) return <Empty label="Where time goes" title="Where time goes">No ticket has reached Review in this range.</Empty>
  return (
    <Box component="section" aria-label="Where time goes">
      <Stack gap="sm">
        <SectionTitle>Where time goes</SectionTitle>
        <Text size="sm">
          {report.ticketCount} {report.ticketCount === 1 ? 'ticket' : 'tickets'} · {formatMinutes(report.totalMs)} in total · {formatMinutes(report.averageMs)} on average · median{' '}
          {report.medianToReviewMs === null ? 'unknown' : formatMinutes(report.medianToReviewMs)} from the first start to Review
        </Text>
        <TimeBar label="All tickets" byCategory={report.byCategory} totalMs={report.totalMs} />
        <TimeLegend byCategory={report.byCategory} />
        <Table aria-label="Time by category" withRowBorders={false} verticalSpacing={2}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Category</Table.Th>
              <Table.Th ta="right">Total</Table.Th>
              <Table.Th ta="right">Average per ticket</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {TIME_CATEGORIES.filter((c) => report.byCategory[c.id] > 0).map((c) => (
              <Table.Tr key={c.id}>
                <Table.Td>{c.label}</Table.Td>
                <Table.Td ta="right">{formatMinutes(report.byCategory[c.id])}</Table.Td>
                <Table.Td ta="right">{formatMinutes(report.averages[c.id])}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Table aria-label="Time by role" withRowBorders={false} verticalSpacing={2}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Role</Table.Th>
              <Table.Th ta="right">Total</Table.Th>
              <Table.Th ta="right">Average where it ran</Table.Th>
              <Table.Th>Mostly</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {report.roles.map((r) => (
              <Table.Tr key={r.role}>
                <Table.Td>{r.role}</Table.Td>
                <Table.Td ta="right">{formatMinutes(r.totalMs)}</Table.Td>
                <Table.Td ta="right">{formatMinutes(r.totalMs / Math.max(1, r.tickets))}</Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {categoryLine(r.byCategory).split(', ').slice(0, 3).join(', ')}
                  </Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Stack>
    </Box>
  )
}

export function LongestCommandsSection({ report }: { report: WorkspaceTimeReport }): ReactElement {
  if (report.commands.length === 0) return <Empty label="Longest commands" title="Longest commands">No commands were timed in this range.</Empty>
  return (
    <Box component="section" aria-label="Longest commands">
      <Stack gap="sm">
        <SectionTitle>Longest commands</SectionTitle>
        <Table aria-label="Longest commands in total" withRowBorders verticalSpacing={4} style={{ tableLayout: 'fixed' }}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Command</Table.Th>
              <Table.Th ta="right" w={90}>Times run</Table.Th>
              <Table.Th ta="right" w={100}>Total time</Table.Th>
              <Table.Th ta="right" w={150}>Waited for approval</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {report.commands.map((c) => (
              <Table.Tr key={c.command}>
                <Table.Td>
                  <Tooltip label={c.command} multiline maw={560} withinPortal>
                    <Text size="sm" ff="monospace" tabIndex={0} truncate="end" style={{ outlineOffset: 2 }}>
                      {c.command}
                    </Text>
                  </Tooltip>
                </Table.Td>
                <Table.Td ta="right">{c.count}</Table.Td>
                <Table.Td ta="right">{formatMinutes(c.ms)}</Table.Td>
                <Table.Td ta="right">{c.waitedMs > 0 ? formatMinutes(c.waitedMs) : '–'}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Stack>
    </Box>
  )
}

import { Anchor, Box, Button, Group, NativeSelect, ScrollArea, Stack, Tabs, Text, TextInput, Title } from '@mantine/core'
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { type UsageTotals } from '../../../shared/usageTotals'
import { timeReportCsv, workspaceTimeReport, type WorkspaceTimeReport } from '../../../shared/timeBreakdown'
import { invoke } from '../api'
import { showError } from '../notify'
import { useMainbus } from '../store'
import { BaseTestHealthSection } from './BaseTestHealth'
import { LongestCommandsSection, SummarySection, UsageCostSection, WhereTimeGoesSection, type NamedReport } from './InsightsSections'

type Range = '10' | '25' | '50' | 'dates'
const ALL = 'all'

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'workspace'
}

/** Downloads the text as a file through a link, since the renderer cannot write files itself. */
function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** Usage, cost, where time goes, the longest commands and the base branch's test health, for one workspace or all. */
export function InsightsView(): ReactElement {
  const workspaces = useMainbus((s) => s.workspaces)
  const developer = useMainbus((s) => s.developerFeatures)
  const focusedId = useMainbus((s) => s.workspace?.id ?? null)
  const focusedCommands = useMainbus((s) => s.workspace?.testCommands)
  const closeInsights = useMainbus((s) => s.closeInsights)
  const openSettings = useMainbus((s) => s.openSettings)
  const focusWorkspace = useMainbus((s) => s.focusWorkspace)
  const [tab, setTab] = useState<string>(focusedId ?? ALL)
  const [range, setRange] = useState<Range>('10')
  const [since, setSince] = useState('')
  const [until, setUntil] = useState('')
  const [reports, setReports] = useState<NamedReport[] | null>(null)
  const [orchestrator, setOrchestrator] = useState<UsageTotals | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => headingRef.current?.focus(), [])

  const isAll = tab === ALL
  const targets = useMemo(() => (isAll ? workspaces : workspaces.filter((w) => w.id === tab)), [isAll, workspaces, tab])
  const targetKey = targets.map((t) => t.id).join('\u0000')

  useEffect(() => {
    if (range === 'dates' && !since && !until) {
      setReports(null)
      return
    }
    let live = true
    const opts = range === 'dates' ? { ...(since ? { since } : {}), ...(until ? { until } : {}) } : { last: Number(range) }
    setReports(null)
    Promise.all(targets.map(async (w) => ({ id: w.id, name: w.name, report: await invoke('workspace.timeReport', opts, w.id) })))
      .then((r) => live && setReports(r))
      .catch((err) => showError(err, 'Could not work out the insights'))
    return () => {
      live = false
    }
    // `targetKey` stands for the target list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, range, since, until])

  useEffect(() => {
    if (!isAll) return
    let live = true
    invoke('orchestrator.usage')
      .then((u) => live && setOrchestrator(u))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [isAll])

  const report: WorkspaceTimeReport | null = useMemo(() => {
    if (reports === null) return null
    if (reports.length === 1) return reports[0]!.report
    return workspaceTimeReport(reports.flatMap((r) => r.report.tickets))
  }, [reports])

  const scopeName = isAll ? 'all' : slug(targets[0]?.name ?? '')
  const exportCsv = (): void => {
    if (!report) return
    download(`mainbus-insights-${scopeName}-${new Date().toISOString().slice(0, 10)}.csv`, timeReportCsv(report))
  }

  async function editTests(id: string): Promise<void> {
    try {
      // The settings pages read the focused workspace.
      if (id !== focusedId) await focusWorkspace(id)
      openSettings('setup')
    } catch (err) {
      showError(err, 'Could not switch workspace')
    }
  }

  const testWorkspaces = targets.map((w) => ({ id: w.id, name: w.name, commandCount: (w.id === focusedId && focusedCommands ? focusedCommands : w.testCommands).length }))

  return (
    <Stack gap="md" px="md" py="md" maw={960} w="100%">
      <Anchor component="button" type="button" size="sm" onClick={closeInsights} style={{ alignSelf: 'flex-start' }}>
        ← Back to the board
      </Anchor>
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Stack gap={0}>
          <Title order={2} size={22} tabIndex={-1} ref={headingRef} style={{ outline: 'none' }}>
            Insights
          </Title>
          <Text size="sm" c="dimmed">
            Over tickets that reached Review. Costs are API-equivalent, not billed on your Claude plan.
          </Text>
        </Stack>
        <Button variant="default" size="sm" onClick={exportCsv} disabled={!report || report.ticketCount === 0} style={{ flexShrink: 0 }}>
          Export CSV
        </Button>
      </Group>

      <Tabs value={tab} onChange={(v) => v && setTab(v)} keepMounted={false}>
        <ScrollArea type="auto" scrollbarSize={6}>
          <Tabs.List aria-label="Workspace" style={{ flexWrap: 'nowrap' }}>
            {workspaces.map((w) => (
              <Tabs.Tab key={w.id} value={w.id} style={{ whiteSpace: 'nowrap' }}>
                {w.name}
              </Tabs.Tab>
            ))}
            <Tabs.Tab value={ALL} style={{ whiteSpace: 'nowrap' }}>
              All workspaces
            </Tabs.Tab>
          </Tabs.List>
        </ScrollArea>
      </Tabs>

      <Group gap="sm" align="flex-end">
        <NativeSelect
          label="Tickets"
          aria-label="Tickets"
          value={range}
          onChange={(e) => setRange(e.currentTarget.value as Range)}
          data={[
            { value: '10', label: 'Last 10' },
            { value: '25', label: 'Last 25' },
            { value: '50', label: 'Last 50' },
            { value: 'dates', label: 'Pick dates' }
          ]}
        />
        {range === 'dates' && (
          <>
            <TextInput type="date" label="From" value={since} onChange={(e) => setSince(e.currentTarget.value)} />
            <TextInput type="date" label="To" value={until} onChange={(e) => setUntil(e.currentTarget.value)} />
          </>
        )}
        {isAll && range !== 'dates' && (
          <Text size="sm" c="dimmed" pb={6}>
            The last {range} in each workspace.
          </Text>
        )}
      </Group>

      {report === null ? (
        <Text size="sm" c="dimmed">
          {range === 'dates' ? 'Pick a first or last day.' : 'Working it out…'}
        </Text>
      ) : (
        <Stack gap="xl">
          <SummarySection report={report} byWorkspace={isAll ? reports : null} onPick={setTab} />
          <UsageCostSection report={report} orchestrator={isAll ? orchestrator : undefined} />
          <WhereTimeGoesSection report={report} />
          <LongestCommandsSection report={report} />
        </Stack>
      )}
      {developer && <BaseTestHealthSection workspaces={testWorkspaces} all={isAll} onEdit={(id) => void editTests(id)} />}
      <Box h="md" />
    </Stack>
  )
}

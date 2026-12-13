import { Anchor, Badge, Box, Button, Group, Stack, Table, Text } from '@mantine/core'
import { useEffect, useState, type ReactElement } from 'react'
import type { BaseTestCommandResult, BaseTestsView, KnownFailure } from '../../../shared/domain'
import { invoke, onEngineEvent } from '../api'
import { showError } from '../notify'
import { systemLocale } from '../systemLocale'
import { SectionTitle } from './parts'

function seconds(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

function outcome(r: BaseTestCommandResult): string {
  if (r.timedOut) return 'timed out'
  if (r.failures.length > 0) return `${r.failures.length} failing`
  return r.exitCode === 0 ? 'passed' : `failed (exit code ${r.exitCode ?? 'none'})`
}

function resultOf(view: BaseTestsView): string {
  const s = view.summary
  if (s === null) return 'No run yet'
  if (s.error !== null) return "Couldn't run"
  return s.knownFailures.length === 0 ? 'All passed' : `${s.knownFailures.length} known ${s.knownFailures.length === 1 ? 'failure' : 'failures'}`
}

function FailureLine({ f }: { f: KnownFailure }): ReactElement {
  return (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <Text size="sm" ff="monospace" style={{ wordBreak: 'break-word' }}>
        {f.command}: {f.test ?? 'the command failed and named no failing test'}
      </Text>
      {f.intermittent && (
        <Badge variant="light" color="gray" style={{ flexShrink: 0 }}>
          intermittent, {f.failedRuns} of {f.ofRuns} runs
        </Badge>
      )}
    </Group>
  )
}

/** The latest run of one workspace: when, where, each command's result and the known failures. */
function Latest({ view }: { view: BaseTestsView }): ReactElement {
  const summary = view.summary
  if (summary === null) return <Text size="sm" c="dimmed">No run has finished yet.</Text>
  return (
    <Stack gap={4}>
      <Text size="sm">
        Last run {new Date(summary.at).toLocaleString(systemLocale())} on {summary.baseRef} at {summary.baseSha.slice(0, 7)}
      </Text>
      {summary.error !== null && (
        <Text size="sm" c="red">
          Mainbus couldn't run the tests: {summary.error}
        </Text>
      )}
      {view.results.map((r) => (
        <Text key={r.name} size="sm" c="dimmed">
          {r.name}: {outcome(r)} ({seconds(r.durationMs)})
        </Text>
      ))}
      <Text size="sm" fw={500}>
        Known failures
      </Text>
      {summary.knownFailures.length === 0 ? (
        <Text size="sm" c="dimmed">
          {summary.error === null ? 'All passed.' : 'None known from earlier runs.'}
        </Text>
      ) : (
        summary.knownFailures.map((f) => <FailureLine key={`${f.command}\u0000${f.test ?? ''}`} f={f} />)
      )}
    </Stack>
  )
}

function useBaseTests(ids: string[]): Record<string, BaseTestsView | undefined> {
  const [views, setViews] = useState<Record<string, BaseTestsView | undefined>>({})
  const key = ids.join('\u0000')
  useEffect(() => {
    let live = true
    const load = (id: string): void => {
      invoke('workspace.baseTests', id)
        .then((v) => live && setViews((cur) => ({ ...cur, [id]: v })))
        .catch(() => {})
    }
    for (const id of ids) load(id)
    const off = onEngineEvent((e) => {
      if (e.type === 'baseTests.changed' && ids.includes(e.workspaceId)) load(e.workspaceId)
    })
    return () => {
      live = false
      off?.()
    }
    // `key` stands for the list of ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return views
}

export interface TestWorkspace {
  id: string
  name: string
  commandCount: number
}

/** The newest base-branch run, whatever the ticket range; one row per workspace under All workspaces. */
export function BaseTestHealthSection({ workspaces, all, onEdit }: { workspaces: TestWorkspace[]; all: boolean; onEdit: (id: string) => void }): ReactElement {
  const views = useBaseTests(workspaces.map((w) => w.id))
  const [expanded, setExpanded] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  async function runNow(id: string): Promise<void> {
    setStarting(true)
    try {
      await invoke('workspace.runBaseTests', id)
    } catch (err) {
      showError(err, 'Could not run the base branch tests')
    } finally {
      setStarting(false)
    }
  }

  const note = (
    <Text size="sm" c="dimmed">
      The latest run, so the ticket range doesn't apply.
    </Text>
  )

  if (!all) {
    const w = workspaces[0]
    if (!w) return <Box component="section" aria-label="Base branch test health"><SectionTitle>Base branch test health</SectionTitle></Box>
    const view = views[w.id]
    const running = view?.running ?? null
    return (
      <Box component="section" aria-label="Base branch test health">
        <Stack gap="sm">
          <SectionTitle>Base branch test health</SectionTitle>
          {w.commandCount === 0 ? (
            <Text size="sm" c="dimmed">
              No test commands are set for this workspace.{' '}
              <Anchor component="button" type="button" size="sm" onClick={() => onEdit(w.id)}>
                Edit test commands
              </Anchor>
            </Text>
          ) : (
            <>
              {note}
              {view ? <Latest view={view} /> : <Text size="sm" c="dimmed">Loading…</Text>}
              <Group>
                <Button variant="default" size="compact-sm" loading={starting || running !== null} onClick={() => void runNow(w.id)}>
                  Run base tests now
                </Button>
                {running !== null && (
                  <Text size="sm" c="dimmed" role="status">
                    Running on {running.baseSha.slice(0, 7)}
                    {running.command ? ` (${running.command})` : ''}…
                  </Text>
                )}
                {running === null && view?.waitingForAgents && (
                  <Text size="sm" c="dimmed" role="status">
                    Waiting for agents to finish
                  </Text>
                )}
                <Anchor component="button" type="button" size="sm" onClick={() => onEdit(w.id)}>
                  Edit test commands
                </Anchor>
              </Group>
            </>
          )}
        </Stack>
      </Box>
    )
  }

  const withTests = workspaces.filter((w) => w.commandCount > 0)
  return (
    <Box component="section" aria-label="Base branch test health">
      <Stack gap="sm">
        <SectionTitle>Base branch test health</SectionTitle>
        {withTests.length === 0 ? (
          <Text size="sm" c="dimmed">No workspace has test commands.</Text>
        ) : (
          <>
            {note}
            <Table aria-label="Base branch tests by workspace" withRowBorders verticalSpacing={4}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Workspace</Table.Th>
                  <Table.Th>Last run</Table.Th>
                  <Table.Th>Result</Table.Th>
                  <Table.Th aria-label="Details" />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {withTests.map((w) => {
                  const view = views[w.id]
                  const open = expanded === w.id
                  return [
                    <Table.Tr key={w.id}>
                      <Table.Td>{w.name}</Table.Td>
                      <Table.Td>{view?.summary ? new Date(view.summary.at).toLocaleString(systemLocale()) : view ? 'Never' : '…'}</Table.Td>
                      <Table.Td>{view ? resultOf(view) : '…'}</Table.Td>
                      <Table.Td ta="right">
                        <Anchor component="button" type="button" size="sm" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} details for ${w.name}`} onClick={() => setExpanded(open ? null : w.id)}>
                          {open ? 'Hide' : 'Details'}
                        </Anchor>
                      </Table.Td>
                    </Table.Tr>,
                    open && view ? (
                      <Table.Tr key={`${w.id}-open`}>
                        <Table.Td colSpan={4}>
                          <Latest view={view} />
                        </Table.Td>
                      </Table.Tr>
                    ) : null
                  ]
                })}
              </Table.Tbody>
            </Table>
          </>
        )}
      </Stack>
    </Box>
  )
}

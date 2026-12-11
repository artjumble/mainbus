import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke } from '../api'
import type { BaseTestsView } from '../../../shared/domain'
import { ticketTime, workspaceTimeReport, type WorkspaceTimeReport } from '../../../shared/timeBreakdown'
import { useMainbus } from '../store'
import { expectNoAxeViolations, renderWithMantine, workspace } from '../test-utils'
import { InsightsView } from './InsightsView'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(() => () => {}), openFolder: vi.fn() }))
const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>

const T0 = Date.UTC(2026, 0, 1, 10)
const iso = (min: number): string => new Date(T0 + min * 60_000).toISOString()
const usageEvent = { kind: 'usage', models: { 'claude-sonnet-4-5': { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.3 } }, durationMs: 60_000, inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.3 } as const

function report(workspaceName = 'mainbus', title = 'Add login'): WorkspaceTimeReport {
  const time = ticketTime({
    runs: [{ id: 'b', ticketRunId: 't1', role: 'Implementer', startedAt: iso(0), endedAt: iso(40) }],
    events: [
      { runId: 'b', seq: 1, at: iso(5), event: { kind: 'tool_call', id: 'x', name: 'Bash', input: { command: 'pnpm test' } } },
      { runId: 'b', seq: 2, at: iso(35), event: { kind: 'tool_result', id: 'x', ok: true, summary: '' } },
      { runId: 'b', seq: 3, at: iso(36), event: usageEvent }
    ],
    decisions: [],
    ticketRuns: [{ id: 't1', status: 'done', endedAt: iso(40) }],
    now: T0
  })
  return workspaceTimeReport([{ ticketId: 'x', number: 7, title, time, workspaceId: 'w1', workspaceName }])
}

let reports: Record<string, WorkspaceTimeReport>
let baseView: BaseTestsView
const w2 = { ...workspace, id: 'w2', name: 'other', testCommands: [] }
const w1 = { ...workspace, testCommands: [{ name: 'Unit', command: 'x', format: 'plain' as const }] }

beforeEach(() => {
  reports = { w1: report(), w2: workspaceTimeReport([]) }
  baseView = {
    summary: {
      baseRef: 'origin/main',
      baseSha: 'abcdef1234567890',
      at: '2026-11-07T16:57:28.486Z',
      error: null,
      commands: [{ name: 'Unit', exitCode: 1, timedOut: false, failing: 2 }],
      knownFailures: [
        { command: 'Unit', test: 'math > divides', failedRuns: 3, ofRuns: 10, intermittent: true, inLatest: true, exitCode: 1 },
        { command: 'Unit', test: 'math > adds', failedRuns: 10, ofRuns: 10, intermittent: false, inLatest: true, exitCode: 1 }
      ]
    },
    results: [{ name: 'Unit', command: 'x', format: 'vitest-json', exitCode: 1, timedOut: false, durationMs: 2300, failures: ['math > adds', 'math > divides'], tail: [], note: null }],
    runs: 4,
    running: null,
    waitingForAgents: false
  }
  mockInvoke.mockReset()
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'workspace.timeReport') return reports[args[1] as string]
    if (command === 'workspace.baseTests') return baseView
    if (command === 'orchestrator.usage') return null
    return undefined
  })
  useMainbus.setState({ workspace: w1, workspaces: [w1, w2] as never, insightsOpen: true, developerFeatures: true })
})

test('Developer features off: Base branch test health is not shown', async () => {
  useMainbus.setState({ developerFeatures: false })
  renderWithMantine(<InsightsView />)
  expect(await screen.findByText(/1 ticket · 40 min in total/)).toBeVisible()
  expect(screen.getByRole('region', { name: 'Summary' })).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Base branch test health' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Run base tests now' })).not.toBeInTheDocument()
})

test('opens on the focused workspace with its sections, and asks for the last 10 first', async () => {
  const { container } = renderWithMantine(<InsightsView />)
  expect(await screen.findByText(/1 ticket · 40 min in total/)).toBeVisible()
  expect(mockInvoke).toHaveBeenCalledWith('workspace.timeReport', { last: 10 }, 'w1')
  expect(screen.getByRole('tab', { name: 'mainbus' })).toHaveAttribute('aria-selected', 'true')
  for (const name of ['Summary', 'Usage and cost', 'Where time goes', 'Longest commands', 'Base branch test health'])
    expect(screen.getByRole('region', { name })).toBeInTheDocument()
  expect(screen.getByRole('table', { name: 'Usage by role' })).toHaveTextContent('Implementer')
  expect(screen.getByRole('table', { name: 'Usage by role' })).toHaveTextContent('$0.30')
  expect(screen.getByRole('table', { name: 'Longest commands in total' })).toHaveTextContent('pnpm test')
  await expectNoAxeViolations(container)
})

test('switching the range asks for the last 25', async () => {
  renderWithMantine(<InsightsView />)
  await screen.findByText(/median/)
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Tickets' }), '25')
  expect(mockInvoke).toHaveBeenLastCalledWith('workspace.timeReport', { last: 25 }, 'w1')
})

test('All workspaces combines them, lists each in a table, and a row picks its tab', async () => {
  reports.w2 = report('other', 'Second')
  renderWithMantine(<InsightsView />)
  await screen.findByText(/1 ticket · /)
  await userEvent.click(screen.getByRole('tab', { name: 'All workspaces' }))
  expect(await screen.findByText(/2 tickets · /)).toBeVisible()
  const table = screen.getByRole('table', { name: 'By workspace' })
  expect(within(table).getAllByRole('row')).toHaveLength(3)
  expect(screen.getByText(/Orchestrator \(all workspaces\)/)).toBeVisible()
  await userEvent.click(within(table).getByRole('button', { name: 'Show other' }))
  expect(screen.getByRole('tab', { name: 'other' })).toHaveAttribute('aria-selected', 'true')
  // Switching the tab doesn't change the focused workspace.
  expect(useMainbus.getState().workspace?.id).toBe('w1')
})

test('Export CSV downloads one row per agent run, with cost and minutes per category', async () => {
  const blobs: Blob[] = []
  URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), 'blob:x')) as unknown as typeof URL.createObjectURL
  URL.revokeObjectURL = vi.fn()
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  renderWithMantine(<InsightsView />)
  await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }))
  expect(click).toHaveBeenCalled()
  const text = await new Promise<string>((resolve) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.readAsText(blobs[0]!)
  })
  const lines = text.trim().split('\r\n')
  expect(lines).toHaveLength(2)
  expect(lines[0]).toMatch(/^workspace,ticket,title,run,role,agent_run_id,.*cost_usd.*minutes_tests/)
  expect(lines[1]).toMatch(/^mainbus,#7,Add login,1,Implementer,b,/)
  expect(lines[1]).toContain('0.3000')
  click.mockRestore()
})

test('says so when no ticket reached Review, and exports nothing', async () => {
  reports.w1 = workspaceTimeReport([])
  renderWithMantine(<InsightsView />)
  expect((await screen.findAllByText('No ticket has reached Review in this range.')).length).toBeGreaterThan(0)
  expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
})

test('base branch tests: the intermittent tag is neutral, run now and edit commands work', async () => {
  renderWithMantine(<InsightsView />)
  const region = await screen.findByRole('region', { name: 'Base branch test health' })
  expect(await within(region).findByText(/Last run .* on origin\/main at abcdef1/)).toBeInTheDocument()
  expect(within(region).getByText('Unit: 2 failing (2.3 s)')).toBeInTheDocument()
  expect(within(region).getByText('Unit: math > divides')).toBeInTheDocument()
  const tag = within(region).getByText('intermittent, 3 of 10 runs')
  const badge = tag.closest('.mantine-Badge-root') as HTMLElement
  expect(badge.getAttribute('style')).toContain('gray')
  expect(badge.getAttribute('style')).not.toMatch(/yellow|orange/)
  await userEvent.click(within(region).getByRole('button', { name: 'Run base tests now' }))
  expect(mockInvoke).toHaveBeenCalledWith('workspace.runBaseTests', 'w1')
  await userEvent.click(within(region).getByRole('button', { name: 'Edit test commands' }))
  expect(useMainbus.getState().settingsPage).toBe('setup')
})

test('Back to the board closes Insights', async () => {
  renderWithMantine(<InsightsView />)
  await userEvent.click(screen.getByRole('button', { name: '← Back to the board' }))
  expect(useMainbus.getState().insightsOpen).toBe(false)
})

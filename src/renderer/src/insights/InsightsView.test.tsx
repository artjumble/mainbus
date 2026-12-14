import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { invoke } from '../api'
import type { BaseTestsView } from '../../../shared/domain'
import { ticketTime, workspaceTimeReport, type TimedTicket, type WorkspaceTimeReport } from '../../../shared/timeBreakdown'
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
    if (command === 'workspace.timeReportTickets') return reports[args[1] as string]!.tickets.map((t) => t.ticketId)
    if (command === 'workspace.ticketTimes') return reports[args[1] as string]!.tickets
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
  expect(mockInvoke).toHaveBeenCalledWith('workspace.timeReportTickets', { last: 10 }, 'w1')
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
  expect(mockInvoke).toHaveBeenCalledWith('workspace.timeReportTickets', { last: 25 }, 'w1')
})

/** `count` timed tickets with ids `${prefix}0…`, all copies of the one in `report()`. */
function many(prefix: string, count: number): TimedTicket[] {
  const one = report().tickets[0]!
  return Array.from({ length: count }, (_, i) => ({ ...one, ticketId: `${prefix}${i}`, number: i + 1 }))
}

/** Mocks the two report commands: the ids come at once, and each batch of times waits until the test answers it. */
function deferBatches(ticketsFor: (opts: { last?: number; since?: string }, workspaceId: string) => TimedTicket[]) {
  const known = new Map<string, TimedTicket>()
  const pending: { ids: string[]; answer: () => Promise<void> }[] = []
  const base = mockInvoke.getMockImplementation() as (command: string, ...args: unknown[]) => Promise<unknown>
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'workspace.timeReportTickets') {
      const tickets = ticketsFor(args[0] as { last?: number; since?: string }, args[1] as string)
      for (const t of tickets) known.set(t.ticketId, t)
      return tickets.map((t) => t.ticketId)
    }
    if (command === 'workspace.ticketTimes') {
      const ids = args[0] as string[]
      return new Promise<TimedTicket[]>((resolve) => {
        pending.push({ ids, answer: () => act(async () => resolve(ids.map((id) => known.get(id)!))) })
      })
    }
    return base(command, ...args)
  })
  return pending
}

test('shows progress as tickets done out of the total, then the report', async () => {
  const pending = deferBatches(() => many('a', 25))
  renderWithMantine(<InsightsView />)
  expect(await screen.findByText('Working it out… 0 of 25 tickets')).toHaveAttribute('role', 'status')
  await pending[0]!.answer()
  expect(screen.getByText('Working it out… 10 of 25 tickets')).toBeVisible()
  await pending[1]!.answer()
  expect(screen.getByText('Working it out… 20 of 25 tickets')).toBeVisible()
  await pending[2]!.answer()
  expect(screen.getByText(/25 tickets · /)).toBeVisible()
  expect(screen.queryByText(/Working it out/)).not.toBeInTheDocument()
  expect(pending.map((p) => p.ids.length)).toEqual([10, 10, 5])
})

test('a date range shows progress, not the prompt to pick a day', async () => {
  const pending = deferBatches((opts) => (opts.since ? many('d', 60) : []))
  renderWithMantine(<InsightsView />)
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Tickets' }), 'dates')
  expect(screen.getByText('Pick a first or last day.')).toBeVisible()
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } })
  expect(await screen.findByText('Working it out… 0 of 60 tickets')).toBeVisible()
  for (let i = 0; i < 6; i++) await pending[i]!.answer()
  expect(screen.getByText(/60 tickets · /)).toBeVisible()
})

test('All workspaces sums the progress over them', async () => {
  const pending = deferBatches((_, id) => many(id, id === 'w1' ? 12 : 8))
  useMainbus.setState({ workspace: null })
  renderWithMantine(<InsightsView />)
  expect(await screen.findByText('Working it out… 0 of 20 tickets')).toBeVisible()
  await pending[0]!.answer()
  await pending[1]!.answer()
  expect(screen.getByText('Working it out… 12 of 20 tickets')).toBeVisible()
  await pending[2]!.answer()
  expect(screen.getByText(/20 tickets · /)).toBeVisible()
})

test("changing the range mid-load shows only the new range's progress and result", async () => {
  const pending = deferBatches((opts) => (opts.last === 10 ? many('old', 30) : many('new', 15)))
  renderWithMantine(<InsightsView />)
  await screen.findByText('Working it out… 0 of 30 tickets')
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Tickets' }), '25')
  expect(await screen.findByText('Working it out… 0 of 15 tickets')).toBeVisible()
  await pending[0]!.answer()
  expect(screen.getByText('Working it out… 0 of 15 tickets')).toBeVisible()
  expect(screen.queryByText(/of 30 tickets/)).not.toBeInTheDocument()
  await pending[1]!.answer()
  await pending[2]!.answer()
  expect(screen.getByText(/15 tickets · /)).toBeVisible()
  // The old load asked for no further batch.
  expect(pending.map((p) => p.ids[0])).toEqual(['old0', 'new0', 'new10'])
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

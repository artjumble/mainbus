import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { NeedsYouItem, PermissionItem, QuestionItem, StuckItem } from '../../../../shared/needsYou'
import { invoke } from '../../api'
import { useMainbus } from '../../store'
import { expectNoAxeViolations, renderWithMantine, workspace } from '../../test-utils'
import { NeedsYouInbox } from './NeedsYouInbox'

vi.mock('../../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), isSetupRequired: () => false }))
const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

const NOW = Date.now()
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()

const permission: PermissionItem = {
  kind: 'permission',
  id: 'd1',
  decisionId: 'd1',
  workspaceId: 'w1',
  ticketId: 't1',
  number: 1,
  title: 'Add login',
  role: 'Implementer',
  createdAt: ago(9),
  actions: ['allow_once', 'always_allow', 'deny', 'later'],
  question: 'x',
  request: { role: 'Implementer', tool: 'Bash', command: 'pnpm exec vitest run src/auth.test.ts', path: null, input: null, reason: 'Run the tests' }
}
const question: QuestionItem = {
  kind: 'question',
  id: 'd2',
  decisionId: 'd2',
  workspaceId: 'w1',
  ticketId: 't2',
  number: 2,
  title: 'Pick a store',
  role: 'Planner',
  createdAt: ago(5),
  actions: ['option', 'reply', 'later'],
  question: 'Which database?',
  options: ['SQLite', 'Postgres'],
  recommended: 1
}
const stuck: StuckItem = {
  kind: 'stuck',
  id: 'p3',
  proposalId: 'p3',
  episodeId: 'e1',
  agentRunId: 'r1',
  workspaceId: 'w1',
  ticketId: 't3',
  number: 3,
  title: 'Fix timeouts',
  role: 'Implementer',
  createdAt: ago(1),
  actions: ['send_it', 'edit_first', 'ignore'],
  evidence: ['Bash failed 5 times: npm test'],
  reason: null,
  message: 'Check the shared fixtures.'
}

function show(...items: NeedsYouItem[]): void {
  useMainbus.setState({ ...initial, workspace, needsYou: items }, true)
}

beforeEach(() => {
  mockInvoke.mockReset()
  mockInvoke.mockResolvedValue(undefined)
})

const card = (kind: string): HTMLElement => document.querySelector<HTMLElement>(`[data-needs-card="${kind}"]`)!

test('shows each kind in the given order, with its label line, under a heading with the count', () => {
  show(permission, question, stuck)
  renderWithMantine(<NeedsYouInbox />)
  expect(screen.getByRole('heading', { level: 3, name: 'Needs you · 3' })).toBeInTheDocument()
  const cards = [...document.querySelectorAll('[data-needs-card]')]
  expect(cards.map((c) => c.getAttribute('data-needs-card'))).toEqual(['permission', 'question', 'stuck'])
  expect(card('permission')).toHaveTextContent('PERMISSION · #1 · Implementer · 9 min')
  expect(card('question')).toHaveTextContent('QUESTION · #2 · Planner · 5 min')
  expect(card('stuck')).toHaveTextContent('LOOKS STUCK · #3 · Implementer · 1 min')
  expect(within(card('permission')).getByText('Add login wants to run')).toBeInTheDocument()
  expect(card('permission').querySelector('[data-needs-command]')).toHaveAttribute('title', 'pnpm exec vitest run src/auth.test.ts')
  expect(within(card('stuck')).getByText('The orchestrator suggests telling it:')).toBeInTheDocument()
  expect(within(card('stuck')).getByText('“Check the shared fixtures.”')).toBeInTheDocument()
})

test('the ticket number opens the ticket', async () => {
  show(permission)
  renderWithMantine(<NeedsYouInbox />)
  await userEvent.click(screen.getByRole('button', { name: 'Open ticket #1 Add login' }))
  expect(useMainbus.getState().currentTicketId).toBe('t1')
})

test('Allow once, Always allow here and Deny answer the permission from the board', async () => {
  show(permission)
  renderWithMantine(<NeedsYouInbox />)
  await userEvent.click(screen.getByRole('button', { name: 'Allow once' }))
  expect(mockInvoke).toHaveBeenCalledWith('decision.answer', 'd1', { kind: 'permission', choice: 'allow_once' }, 'board')
  await userEvent.click(screen.getByRole('button', { name: 'Always allow here' }))
  expect(mockInvoke).toHaveBeenCalledWith('decision.answer', 'd1', { kind: 'permission', choice: 'always_allow' }, 'board')
  await userEvent.click(screen.getByRole('button', { name: 'Deny' }))
  expect(mockInvoke).toHaveBeenCalledWith('decision.answer', 'd1', { kind: 'permission', choice: 'deny' }, 'board')
})

test('Always allow here is hidden when the request does not offer it', () => {
  show({ ...permission, actions: ['allow_once', 'deny', 'later'] })
  renderWithMantine(<NeedsYouInbox />)
  expect(screen.queryByRole('button', { name: 'Always allow here' })).not.toBeInTheDocument()
})

test('the full command is a toggle away', async () => {
  show(permission)
  renderWithMantine(<NeedsYouInbox />)
  const toggle = screen.getByRole('button', { name: 'Show full command' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
})

test('Later puts the permission off', async () => {
  show(permission)
  renderWithMantine(<NeedsYouInbox />)
  await userEvent.click(screen.getByRole('button', { name: 'Later' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Tomorrow' }))
  expect(mockInvoke).toHaveBeenCalledWith('decision.defer', 'd1', expect.any(String))
})

test('an option answers the question, and Reply sends a message to the agent', async () => {
  show(question)
  renderWithMantine(<NeedsYouInbox />)
  await userEvent.click(screen.getByRole('button', { name: 'Postgres' }))
  expect(mockInvoke).toHaveBeenCalledWith('decision.answer', 'd2', { kind: 'option', index: 1 }, 'board')
  await userEvent.click(screen.getByRole('button', { name: 'Reply…' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Reply to the Planner' }), 'Neither, use files')
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(mockInvoke).toHaveBeenCalledWith('agent.send', 't2', 'Neither, use files')
})

test('Send it, Edit first and Ignore act on the stuck suggestion', async () => {
  show(stuck)
  renderWithMantine(<NeedsYouInbox />)
  await userEvent.click(screen.getByRole('button', { name: 'Send it' }))
  expect(mockInvoke).toHaveBeenCalledWith('proposal.confirm', 'p3')
  await userEvent.click(screen.getByRole('button', { name: 'Ignore' }))
  expect(mockInvoke).toHaveBeenCalledWith('proposal.reject', 'p3')
  await userEvent.click(screen.getByRole('button', { name: 'Edit first' }))
  const box = screen.getByRole('textbox', { name: 'Message to the Implementer' })
  expect(box).toHaveValue('Check the shared fixtures.')
  await userEvent.clear(box)
  await userEvent.type(box, 'Look at test/shared.')
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(mockInvoke).toHaveBeenCalledWith('proposal.confirm', 'p3', { message: 'Look at test/shared.' })
})

test('with nothing waiting and nothing approved it is one quiet line, with no link and no approval text', () => {
  show()
  useMainbus.setState({ workspaces: [{ id: workspace.id, working: 2 } as never] })
  renderWithMantine(<NeedsYouInbox />)
  expect(screen.getByText('Nothing needs you')).toBeInTheDocument()
  expect(screen.getByText('2 agents working')).toBeInTheDocument()
  expect(screen.queryByText(/approved/i)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'See what was approved' })).not.toBeInTheDocument()
  expect(screen.queryByRole('heading')).not.toBeInTheDocument()
})

test('it summarizes the last hour of approvals and links to the log', async () => {
  show()
  useMainbus.setState({ workspaces: [{ id: workspace.id, working: 0 } as never], approved: { recent: [ago(1), ago(5), ago(30)], total: 12 } })
  renderWithMantine(<NeedsYouInbox />)
  expect(screen.getByText(/No agents working · Unattended approved 3 low-risk prompts in the last hour/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'See what was approved' }))
  expect(useMainbus.getState().approvalsOpen).toBe(true)
})

test('approvals older than an hour are not counted, but the link stays for the log', () => {
  show()
  useMainbus.setState({ workspaces: [{ id: workspace.id, working: 1 } as never], approved: { recent: [ago(90)], total: 1 } })
  renderWithMantine(<NeedsYouInbox />)
  expect(screen.queryByText(/Unattended approved/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'See what was approved' })).toBeInTheDocument()
})

test('the count ages out as the hour passes', () => {
  vi.useFakeTimers()
  try {
    const at = new Date().toISOString()
    show()
    useMainbus.setState({ workspaces: [{ id: workspace.id, working: 0 } as never], approved: { recent: [at], total: 1 } })
    renderWithMantine(<NeedsYouInbox />)
    expect(screen.getByText(/Unattended approved 1 low-risk prompt in the last hour/)).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(61 * 60_000)
    })
    expect(screen.queryByText(/Unattended approved/)).not.toBeInTheDocument()
  } finally {
    vi.useRealTimers()
  }
})

test('the ages move on', () => {
  vi.useFakeTimers()
  try {
    show({ ...question, createdAt: new Date().toISOString() })
    renderWithMantine(<NeedsYouInbox />)
    expect(card('question')).toHaveTextContent('· now')
    act(() => {
      vi.advanceTimersByTime(3 * 60_000)
    })
    expect(card('question')).toHaveTextContent('· 3 min')
  } finally {
    vi.useRealTimers()
  }
})

test('the band and the empty line have no axe violations', async () => {
  show(permission, question, stuck)
  const { unmount } = renderWithMantine(<NeedsYouInbox />)
  await expectNoAxeViolations()
  unmount()
  show()
  const { unmount: unmount2 } = renderWithMantine(<NeedsYouInbox />)
  await expectNoAxeViolations()
  unmount2()
  useMainbus.setState({ approved: { recent: [ago(2)], total: 4 } })
  renderWithMantine(<NeedsYouInbox />)
  await expectNoAxeViolations()
})

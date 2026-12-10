import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AllowRule } from '../../../shared/domain'
import { invoke } from '../api'
import { expectNoAxeViolations, renderWithMantine } from '../test-utils'
import { PermissionsSettings } from './PermissionsSettings'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))
vi.mock('../notify', () => ({ showError: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>

const rule = (id: string, toolName: string, pattern: string | null): AllowRule => ({ id, workspaceId: 'w1', toolName, pattern })

let rules: AllowRule[]

beforeEach(() => {
  mockInvoke.mockReset()
  rules = [rule('1', 'Bash', 'git status'), rule('2', 'Bash', '=pnpm install'), rule('3', 'Edit', null)]
  mockInvoke.mockImplementation(async (command: string) => {
    if (command === 'allowRules.list') return rules
    return undefined
  })
})

const tables = (): HTMLElement[] => screen.getAllByRole('table')

test('groups the rules by tool, with a count, and says what each matches', async () => {
  renderWithMantine(<PermissionsSettings opened />)
  await screen.findByText('Bash · 2')
  expect(screen.getByText('Edit · 1')).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Always allowed in this workspace' })).toBeInTheDocument()
  expect(tables()).toHaveLength(2)
  expect(within(tables()[0]!).getByText('Commands starting with this')).toBeInTheDocument()
  expect(within(tables()[0]!).getByText('This exact command')).toBeInTheDocument()
  expect(within(tables()[1]!).getByText('Any use')).toBeInTheDocument()
})

test('search narrows the table, and an empty result offers Clear search', async () => {
  renderWithMantine(<PermissionsSettings opened />)
  await screen.findByText('Bash · 2')
  await userEvent.type(screen.getByRole('textbox', { name: 'Search always-allowed rules' }), 'pnpm')
  expect(screen.queryByText('git status')).not.toBeInTheDocument()
  expect(screen.getByText('pnpm install')).toBeInTheDocument()
  expect(screen.queryByText('Edit · 1')).not.toBeInTheDocument()

  await userEvent.type(screen.getByRole('textbox', { name: 'Search always-allowed rules' }), ' zzz')
  expect(screen.getByText('No rule matches.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(screen.getByText('git status')).toBeInTheDocument()
})

test('the filter shows only one-off exact commands, and counts them', async () => {
  renderWithMantine(<PermissionsSettings opened />)
  await screen.findByText('Bash · 2')
  await userEvent.click(screen.getByRole('radio', { name: 'One-off exact commands (1)' }))
  expect(screen.getByText('pnpm install')).toBeInTheDocument()
  expect(screen.queryByText('git status')).not.toBeInTheDocument()
  expect(screen.queryByText('Edit · 1')).not.toBeInTheDocument()
})

test('Remove removes the rule and its row', async () => {
  renderWithMantine(<PermissionsSettings opened />)
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Bash: pnpm install (exact)' }))
  expect(mockInvoke).toHaveBeenCalledWith('allowRules.remove', '2')
  await vi.waitFor(() => expect(screen.queryByText('pnpm install')).not.toBeInTheDocument())
  expect(screen.getByText('Bash · 1')).toBeInTheDocument()
})

test('with no rules it says nothing is always allowed yet', async () => {
  rules = []
  renderWithMantine(<PermissionsSettings opened />)
  expect(await screen.findByText(/Nothing is always allowed yet/)).toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
})

test('has no axe violations', async () => {
  renderWithMantine(<PermissionsSettings opened />)
  await screen.findByText('Bash · 2')
  await expectNoAxeViolations()
})

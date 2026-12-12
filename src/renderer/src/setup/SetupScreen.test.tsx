import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SetupCheck } from '../../../shared/domain'
import { invoke } from '../api'
import { useMainbus } from '../store'
import { expectNoAxeViolations, renderWithMantine } from '../test-utils'
import { SetupScreen } from './SetupScreen'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

const claudeFine = { ok: true, path: 'claude', version: '2.1.0' } as const
const gitFine = { ok: true, version: '2.50.0' } as const
const claudeBad = (reason: 'not_found' | 'not_logged_in' | 'restart_required') => ({ ok: false, reason, detail: 'some detail' }) as const

const STATES = {
  'claude missing': { ok: false, claude: claudeBad('not_found'), git: gitFine },
  'logged out': { ok: false, claude: claudeBad('not_logged_in'), git: gitFine },
  'git missing': { ok: false, claude: claudeFine, git: { ok: false, detail: 'git was not found' } },
  'restart needed': { ok: false, claude: claudeBad('restart_required'), git: gitFine }
} satisfies Record<string, SetupCheck>

function show(state: keyof typeof STATES): void {
  useMainbus.setState({ ...initial, setup: STATES[state] }, true)
  renderWithMantine(<SetupScreen />)
}

/** Each row's text, which starts with its state in words. */
const rows = (): string[] =>
  within(screen.getByRole('list', { name: 'What Mainbus needs' }))
    .getAllByRole('listitem')
    .map((row) => row.textContent!)

beforeEach(() => mockInvoke.mockReset())

test('a missing claude is marked, with a link to the official setup docs, and the login is not checked yet', () => {
  show('claude missing')
  expect(rows()).toEqual([
    'Missing: Claude Code installedInstall Claude Code: https://code.claude.com/docs/en/setup',
    'Not checked yet: Signed in to Claude Code',
    'Done: Git installed'
  ])
  const link = screen.getByRole('link', { name: /setup/i })
  expect(link).toHaveAttribute('href', 'https://code.claude.com/docs/en/setup')
  expect(link).toHaveAttribute('target', '_blank')
  expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
  expect(screen.getByText('some detail')).toBeInTheDocument()
  expect(screen.queryByText(/npm install/)).not.toBeInTheDocument()
})

test('a missing login says to run claude auth login yourself', () => {
  show('logged out')
  expect(rows()).toEqual([
    'Done: Claude Code installed',
    'Missing: Signed in to Claude CodeRun claude auth login in a terminal. Mainbus never signs in for you.',
    'Done: Git installed'
  ])
  expect(screen.getByText('claude auth login').tagName).toBe('CODE')
})

test('a missing git says where to get it and to restart', () => {
  show('git missing')
  expect(rows()[2]).toBe('Missing: Git installedInstall Git: https://git-scm.com/downloads, then restart Mainbus.')
  expect(screen.getByRole('link', { name: 'https://git-scm.com/downloads' })).toBeInTheDocument()
  expect(screen.getByText('git was not found')).toBeInTheDocument()
})

test('asks for a restart once Claude was fixed after launch', () => {
  show('restart needed')
  expect(rows()).toEqual(['Done: Claude Code installed', 'Done: Signed in to Claude Code', 'Done: Git installed'])
  expect(screen.getByText('Restart Mainbus to use Claude Code.')).toBeInTheDocument()
})

test('Check again re-runs the setup check', async () => {
  show('claude missing')
  mockInvoke.mockResolvedValue(STATES['logged out'])
  await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
  expect(mockInvoke).toHaveBeenCalledWith('setup.check')
  expect(await screen.findByText('claude auth login')).toBeInTheDocument()
})

test.each(Object.keys(STATES) as (keyof typeof STATES)[])('the %s screen has no axe violations', async (state) => {
  show(state)
  await expectNoAxeViolations()
})

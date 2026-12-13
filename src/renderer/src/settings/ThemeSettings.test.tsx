import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { THEMES, type ThemeId, type ThemeScheme } from '../../../shared/domain'
import { invoke } from '../api'
import { expectNoAxeViolations, renderWithMantine } from '../test-utils'
import { themes } from '../theme'
import { ThemeSettings } from './ThemeSettings'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn() }))
vi.mock('../notify', () => ({ showError: vi.fn() }))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>

let storedTheme: ThemeId

beforeEach(() => {
  mockInvoke.mockReset()
  storedTheme = 'light'
  const settings = () => ({ maxAgents: 3, whenClosed: 'untilAgentsFinish', orchestratorWebAccess: true, theme: storedTheme })
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'settings.get') return settings()
    if (command === 'settings.setTheme') {
      storedTheme = args[0] as ThemeId
      return settings()
    }
    return undefined
  })
})

const rgb = (hex: string): string => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`

const names = (scheme: ThemeScheme): string[] => THEMES.filter((t) => t.scheme === scheme).map((t) => t.name)

async function openList(name: string): Promise<HTMLElement> {
  const box = await screen.findByRole('combobox', { name })
  await vi.waitFor(() => expect(box).toBeEnabled())
  await userEvent.click(box)
  return await screen.findByRole('listbox')
}

test('does not load anything while the settings are closed', () => {
  renderWithMantine(<ThemeSettings opened={false} />)
  expect(mockInvoke).not.toHaveBeenCalled()
})

test('the theme is Light by default, in one picker with no Match Windows switch', async () => {
  renderWithMantine(<ThemeSettings opened />)
  const box = await screen.findByRole('combobox', { name: 'Theme' })
  await vi.waitFor(() => expect(box).toHaveValue('Light'))
  expect(screen.getAllByRole('combobox')).toHaveLength(1)
  expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  expect(screen.queryByText(/Match Windows|When Windows/)).not.toBeInTheDocument()
})

test('the picker lists every theme, grouped Light and Dark, each with a hidden swatch', async () => {
  renderWithMantine(<ThemeSettings opened />)
  const list = await openList('Theme')
  const light = within(list).getByRole('group', { name: 'Light' })
  const dark = within(list).getByRole('group', { name: 'Dark' })
  expect(within(light).getAllByRole('option').map((o) => o.textContent?.replace(/, light$/, ''))).toEqual(names('light'))
  expect(within(dark).getAllByRole('option').map((o) => o.textContent?.replace(/, dark$/, ''))).toEqual(names('dark'))
  expect(within(list).getByRole('option', { name: 'Night Owl, dark' })).toBeInTheDocument()
  const swatches = [...list.querySelectorAll<HTMLElement>('[data-theme-swatch]')]
  expect(swatches.map((s) => s.dataset['themeSwatch']).sort()).toEqual(THEMES.map((t) => t.id).sort())
  for (const s of swatches) {
    expect(s).toHaveAttribute('aria-hidden', 'true')
    expect(s.children).toHaveLength(5)
  }
  const nightOwl = list.querySelector<HTMLElement>('[data-theme-swatch="night-owl"]')!
  const fills = [...nightOwl.children].map((c) => getComputedStyle(c).backgroundColor)
  const t = themes['night-owl']
  expect(fills).toEqual([t.palette.ground, t.palette.surface, t.palette.text, t.colors.working[6], t.colors.needs[6]].map(rgb))
  await expectNoAxeViolations()
})

test('typing filters the themes by name', async () => {
  renderWithMantine(<ThemeSettings opened />)
  await openList('Theme')
  const box = screen.getByRole('combobox', { name: 'Theme' })
  await userEvent.clear(box)
  await userEvent.keyboard('owl')
  expect(screen.getAllByRole('option')).toHaveLength(2)
  await userEvent.clear(box)
  await userEvent.keyboard('zzz')
  expect(await screen.findByText('No theme matches')).toBeInTheDocument()
})

test('choosing a theme saves it, and shows its credit', async () => {
  renderWithMantine(<ThemeSettings opened />)
  await openList('Theme')
  expect(screen.queryByText(/Sarah Drasner/)).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('option', { name: 'Night Owl, dark' }))
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('settings.setTheme', 'night-owl'))
  expect(screen.getByRole('combobox', { name: 'Theme' })).toHaveValue('Night Owl')
  expect(await screen.findByText(/Sarah Drasner \(MIT\)/)).toBeInTheDocument()
})

test('the keyboard picks a theme: type, arrow, Enter', async () => {
  renderWithMantine(<ThemeSettings opened />)
  await openList('Theme')
  await userEvent.clear(screen.getByRole('combobox', { name: 'Theme' }))
  await userEvent.keyboard('night{ArrowDown}{Enter}')
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('settings.setTheme', 'night-owl'))
})

test('Escape closes the list without saving', async () => {
  renderWithMantine(<ThemeSettings opened />)
  await openList('Theme')
  await userEvent.keyboard('{Escape}')
  await vi.waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
  expect(mockInvoke).not.toHaveBeenCalledWith('settings.setTheme', expect.anything())
})

test('shows the stored theme', async () => {
  storedTheme = 'night-owl'
  renderWithMantine(<ThemeSettings opened />)
  await vi.waitFor(() => expect(screen.getByRole('combobox', { name: 'Theme' })).toHaveValue('Night Owl'))
})

test('a theme that cannot be saved goes back to the one before', async () => {
  renderWithMantine(<ThemeSettings opened />)
  const box = await screen.findByRole('combobox', { name: 'Theme' })
  await vi.waitFor(() => expect(box).toHaveValue('Light'))
  const list = await openList('Theme')
  mockInvoke.mockImplementationOnce(async () => {
    throw new Error('disk full')
  })
  await userEvent.click(within(list).getByRole('option', { name: 'Dark, dark' }))
  await vi.waitFor(() => expect(box).toHaveValue('Light'))
  expect(storedTheme).toBe('light')
})

import { act, render, screen } from '@testing-library/react'
import type { EngineEvent } from '../../shared/api'
import { GROUND } from '../../shared/domain'
import { onEngineEvent } from './api'
import { ThemedProvider } from './ThemedProvider'

vi.mock('./api', () => ({ onEngineEvent: vi.fn() }))

let emit: (e: EngineEvent) => void = () => {}

beforeEach(() => {
  vi.mocked(onEngineEvent).mockImplementation((l) => {
    emit = l
    return () => {
      emit = () => {}
    }
  })
})

const scheme = (): string | null => document.documentElement.getAttribute('data-mantine-color-scheme')
const themeId = (): string | undefined => document.documentElement.dataset['mainbusTheme']
/** The CSS Mantine injected for the theme in use. */
const injectedCss = (): string => [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n')

test('starts in the stored theme', () => {
  render(<ThemedProvider initial="dark" env="test"><p>board</p></ThemedProvider>)
  expect(screen.getByText('board')).toBeInTheDocument()
  expect(scheme()).toBe('dark')
  expect(themeId()).toBe('dark')
})

test('a change to the setting applies at once, and back again', () => {
  render(<ThemedProvider initial="light" env="test"><p>board</p></ThemedProvider>)
  expect(scheme()).toBe('light')
  act(() => emit({ type: 'theme.changed', theme: 'dark' }))
  expect(scheme()).toBe('dark')
  act(() => emit({ type: 'theme.changed', theme: 'light' }))
  expect(scheme()).toBe('light')
  expect(themeId()).toBe('light')
})

test('Night Owl applies at once: a dark scheme, painted in its own ground', () => {
  render(<ThemedProvider initial="light" env="test"><p>board</p></ThemedProvider>)
  act(() => emit({ type: 'theme.changed', theme: 'night-owl' }))
  expect(themeId()).toBe('night-owl')
  expect(scheme()).toBe('dark')
  expect(injectedCss()).toContain(`--mantine-color-body: ${GROUND['night-owl']}`)
  act(() => emit({ type: 'theme.changed', theme: 'light-owl' }))
  expect(themeId()).toBe('light-owl')
  expect(scheme()).toBe('light')
  expect(injectedCss()).toContain(`--mantine-color-body: ${GROUND['light-owl']}`)
})

test('the Windows setting does not change the theme', () => {
  const realMatchMedia = window.matchMedia
  window.matchMedia = ((query: string) => ({ matches: query === '(prefers-color-scheme: dark)', media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia
  try {
    render(<ThemedProvider initial="light" env="test"><p>board</p></ThemedProvider>)
    expect(scheme()).toBe('light')
    expect(themeId()).toBe('light')
  } finally {
    window.matchMedia = realMatchMedia
  }
})

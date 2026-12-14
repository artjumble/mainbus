// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'
import { systemLocale } from './systemLocale'

const reported = (systemLanguage?: string) => {
  window.mainbus = { systemLanguage } as typeof window.mainbus
}

afterEach(() => {
  delete (window as Partial<Window>).mainbus
})

test('is the language the main process reported', () => {
  reported('de-DE')
  expect(systemLocale()).toBe('de-DE')
  expect(new Date(2026, 2, 1).toLocaleDateString(systemLocale(), { month: 'long' })).toBe('März')
})

test.each([undefined, '', 'C', 'not a locale'])('is left to the default for %j', (language) => {
  reported(language)
  expect(systemLocale()).toBeUndefined()
})

test('is left to the default with no bridge', () => {
  expect(systemLocale()).toBeUndefined()
})

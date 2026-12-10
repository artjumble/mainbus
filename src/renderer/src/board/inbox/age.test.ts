import { describe, expect, it } from 'vitest'
import { ageLabel } from './age'

const NOW = Date.parse('2026-12-09T12:00:00Z')

describe('ageLabel', () => {
  it('reads now, minutes, hours and days', () => {
    expect(ageLabel('2026-12-09T11:59:40Z', NOW)).toBe('now')
    expect(ageLabel('2026-12-09T11:56:00Z', NOW)).toBe('4 min')
    expect(ageLabel('2026-12-09T09:30:00Z', NOW)).toBe('2 h')
    expect(ageLabel('2026-12-06T11:00:00Z', NOW)).toBe('3 d')
  })

  it('never goes negative and survives a bad date', () => {
    expect(ageLabel('2026-12-09T12:05:00Z', NOW)).toBe('now')
    expect(ageLabel('nope', NOW)).toBe('')
  })
})

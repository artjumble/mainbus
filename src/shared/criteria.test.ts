import { describe, expect, it } from 'vitest'
import { effectiveVerdict } from './criteria'

describe('effectiveVerdict', () => {
  it('uses the verdict when set', () => {
    expect(effectiveVerdict({ checked: false, verdict: { verdict: 'partly', reason: 'x' } })).toBe('partly')
    expect(effectiveVerdict({ checked: true, verdict: { verdict: 'not_met', reason: 'x' } })).toBe('not_met')
  })
  it('counts a tick with no verdict as Met', () => {
    expect(effectiveVerdict({ checked: true })).toBe('met')
    expect(effectiveVerdict({ checked: true, verdict: null })).toBe('met')
  })
  it('is null when neither', () => {
    expect(effectiveVerdict({ checked: false, verdict: null })).toBeNull()
  })
})

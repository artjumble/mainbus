import { describe, expect, it } from 'vitest'
import { developerFromEnv } from './developer'

describe('developerFromEnv', () => {
  it('is on only for MAINBUS_DEVELOPER=1', () => {
    expect(developerFromEnv({ MAINBUS_DEVELOPER: '1' })).toBe(true)
    expect(developerFromEnv({})).toBe(false)
    expect(developerFromEnv({ MAINBUS_DEVELOPER: '0' })).toBe(false)
    expect(developerFromEnv({ MAINBUS_DEVELOPER: 'true' })).toBe(false)
  })
})

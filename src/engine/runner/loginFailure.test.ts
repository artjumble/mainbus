import { describe, expect, test } from 'vitest'
import { isLoginFailure, isLoginFailureText, isUsageLimitText } from './usageLimit'

describe('recognizing a failed login', () => {
  test('the expired-login wording is a login failure and not a usage limit', () => {
    const text = 'Failed to authenticate: this login reached its time limit'
    expect(isLoginFailureText(text)).toBe(true)
    expect(isUsageLimitText(text)).toBe(false)
  })

  test('usage limits and ordinary errors are not login failures', () => {
    for (const text of ['Claude AI usage limit reached', "You've hit your limit · resets 3pm", 'boom', 'rate limited']) {
      expect(isLoginFailureText(text)).toBe(false)
    }
    expect(isLoginFailureText(undefined)).toBe(false)
  })

  test('a turn the SDK marked loginFailed counts whatever its text says; a successful turn never does', () => {
    expect(isLoginFailure({ kind: 'turn_end', ok: false, error: 'boom', loginFailed: true })).toBe(true)
    expect(isLoginFailure({ kind: 'turn_end', ok: false, error: 'invalid api key' })).toBe(true)
    expect(isLoginFailure({ kind: 'turn_end', ok: false, error: 'boom' })).toBe(false)
    expect(isLoginFailure({ kind: 'turn_end', ok: true })).toBe(false)
  })
})

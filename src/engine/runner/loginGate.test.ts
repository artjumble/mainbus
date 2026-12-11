import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineEvent } from '../../shared/api'
import { LOGIN_RESUME_TEXT } from '../../shared/login'
import { FakeClock } from '../holds/clock'
import type { StoredLoginExpired } from '../store/settings'
import { LoginGate } from './loginGate'
import { eventually } from '../testWait'

const START = new Date('2026-11-02T09:00:00.000Z')
const CHECK_MS = 60_000

let clock: FakeClock
let stored: StoredLoginExpired | null
let events: EngineEvent[]
let loggedIn: boolean

function makeGate() {
  const runner = {
    pauseForUsageLimit: vi.fn((_id: string | null) => {}),
    releaseLimitPaused: vi.fn(async (_text: string) => {}),
    limitPausedCount: vi.fn(async () => 2)
  }
  const restored = vi.fn(async () => {})
  const check = vi.fn(async () => loggedIn)
  const gate = new LoginGate({
    settings: { loginExpired: async () => stored, setLoginExpired: async (v) => void (stored = v) },
    clock,
    emit: (e) => events.push(e),
    check,
    checkMs: CHECK_MS,
    runner,
    restored
  })
  return { gate, runner, restored, check }
}

beforeEach(() => {
  clock = new FakeClock(START)
  stored = null
  events = []
  loggedIn = false
})

describe('LoginGate', () => {
  it('pauses the agents, stores the state and keeps one `since` across repeated failures', async () => {
    const { gate, runner } = makeGate()
    gate.failed('r1')
    const since = stored?.since
    gate.failed('r2')
    await eventually(() => expect(stored).toMatchObject({ statusSaw: true }))
    expect(runner.pauseForUsageLimit).toHaveBeenCalledTimes(2)
    expect(stored?.since).toBe(since)
    expect(gate.isExpired()).toBe(true)
    expect(gate.pauseReason()).toMatch(/login/i)
    expect(gate.nextCheckAt()).not.toBeNull()
  })

  it('a failing check and then a passing one end it: agents are released with the login text and `restored` runs', async () => {
    const { gate, runner, restored } = makeGate()
    gate.failed('r1')
    await eventually(() => expect(stored?.statusSaw).toBe(true))
    loggedIn = true
    await clock.advance(CHECK_MS)
    await eventually(() => expect(gate.isExpired()).toBe(false))
    expect(runner.releaseLimitPaused).toHaveBeenCalledWith(LOGIN_RESUME_TEXT)
    expect(restored).toHaveBeenCalledTimes(1)
    expect(stored).toBeNull()
    expect(events.at(-1)).toEqual({ type: 'login.changed', state: { kind: 'ok' } })
  })

  it('a check that passes from the start does not end it on the timer, but the button does', async () => {
    loggedIn = true
    const { gate, runner } = makeGate()
    gate.failed('r1')
    await clock.advance(CHECK_MS * 3)
    expect(gate.isExpired()).toBe(true)
    expect(runner.releaseLimitPaused).not.toHaveBeenCalled()
    expect(await gate.recheck()).toEqual({ kind: 'ok' })
    expect(runner.releaseLimitPaused).toHaveBeenCalledTimes(1)
  })

  it('the button while still signed out keeps it expired', async () => {
    const { gate, runner } = makeGate()
    gate.failed('r1')
    expect(await gate.recheck()).toMatchObject({ kind: 'expired', paused: 2 })
    expect(runner.releaseLimitPaused).not.toHaveBeenCalled()
  })

  it('a turn that got through ends it', async () => {
    const { gate, runner } = makeGate()
    gate.failed('r1')
    gate.gotThrough()
    await eventually(() => expect(runner.releaseLimitPaused).toHaveBeenCalledTimes(1))
    expect(gate.isExpired()).toBe(false)
  })

  it('the stored state is read on load and checked on start', async () => {
    stored = { since: START.toISOString(), statusSaw: true }
    loggedIn = true
    const { gate, runner } = makeGate()
    await gate.load()
    expect(gate.isExpired()).toBe(true)
    await gate.start()
    expect(gate.isExpired()).toBe(false)
    expect(runner.releaseLimitPaused).toHaveBeenCalledTimes(1)
  })
})

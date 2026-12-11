import { describe, expect, test } from 'vitest'
import { bringBack, openOnLaunch, type ModeWindow } from './windowMode'

function fakeWindow(minimized = false): { win: ModeWindow; calls: string[] } {
  const calls: string[] = []
  const win: ModeWindow = {
    isMinimized: () => minimized,
    restore: () => void calls.push('restore'),
    show: () => void calls.push('show'),
    showInactive: () => void calls.push('showInactive'),
    focus: () => void calls.push('focus'),
    maximize: () => void calls.push('maximize')
  }
  return { win, calls }
}

describe('bringBack', () => {
  test('normally restores a minimized window, shows and focuses it', () => {
    const { win, calls } = fakeWindow(true)
    bringBack(win, null)
    expect(calls).toEqual(['restore', 'show', 'focus'])
  })
  test('normally does not restore a window that is not minimized', () => {
    const { win, calls } = fakeWindow(false)
    bringBack(win, null)
    expect(calls).toEqual(['show', 'focus'])
  })
  test('an inactive window is shown without focus', () => {
    const { win, calls } = fakeWindow(true)
    bringBack(win, 'inactive')
    expect(calls).toEqual(['showInactive'])
  })
  test('a hidden (off-screen) window is shown without focus too', () => {
    const { win, calls } = fakeWindow(true)
    bringBack(win, 'hidden')
    expect(calls).toEqual(['showInactive'])
  })
})

describe('openOnLaunch', () => {
  test('normally maximizes only when asked', () => {
    const asked = fakeWindow()
    openOnLaunch(asked.win, { mode: null, maximize: true })
    expect(asked.calls).toEqual(['maximize'])
    const not = fakeWindow()
    openOnLaunch(not.win, { mode: null, maximize: false })
    expect(not.calls).toEqual([])
  })
  test('inactive shows without focus and never maximizes', () => {
    const { win, calls } = fakeWindow()
    openOnLaunch(win, { mode: 'inactive', maximize: true })
    expect(calls).toEqual(['showInactive'])
  })
  test('hidden shows without focus and never maximizes', () => {
    const { win, calls } = fakeWindow()
    openOnLaunch(win, { mode: 'hidden', maximize: true })
    expect(calls).toEqual(['showInactive'])
  })
})

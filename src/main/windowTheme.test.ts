import { describe, expect, it } from 'vitest'
import { GROUND } from '../shared/domain'
import { WindowTheme, windowBackground, type NativeThemePort, type ThemedWindow } from './windowTheme'

class FakeNativeTheme implements NativeThemePort {
  themeSource: NativeThemePort['themeSource'] = 'system'
}

class FakeWindow implements ThemedWindow {
  background: string | null = null
  destroyed = false
  setBackgroundColor(c: string): void {
    this.background = c
  }
  isDestroyed(): boolean {
    return this.destroyed
  }
}

describe('windowBackground', () => {
  it.each([
    ['light', GROUND.light],
    ['dark', GROUND.dark],
    ['night-owl', GROUND['night-owl']],
    ['light-owl', GROUND['light-owl']]
  ] as const)('%s paints %s', (theme, expected) => {
    expect(windowBackground(theme)).toBe(expected)
  })
})

describe('WindowTheme', () => {
  it("sets the native theme source to the theme's scheme, so the frame and menus agree, and paints the window", () => {
    const native = new FakeNativeTheme()
    const win = new FakeWindow()
    const theme = new WindowTheme(native, () => win)

    theme.apply('light')
    expect(native.themeSource).toBe('light')
    expect(win.background).toBe(GROUND.light)
    expect(theme.background()).toBe(GROUND.light)

    theme.apply('dark')
    expect(native.themeSource).toBe('dark')
    expect(win.background).toBe(GROUND.dark)

    theme.apply('night-owl')
    expect(native.themeSource).toBe('dark')
    expect(win.background).toBe(GROUND['night-owl'])

    theme.apply('light-owl')
    expect(native.themeSource).toBe('light')
    expect(win.background).toBe(GROUND['light-owl'])
  })

  it('gives a new window the ground of the theme before it has loaded anything', () => {
    const theme = new WindowTheme(new FakeNativeTheme(), () => null)
    expect(theme.background()).toBe(GROUND.light)
    theme.apply('dark')
    expect(theme.background()).toBe(GROUND.dark)
    theme.apply('night-owl')
    expect(theme.background()).toBe(GROUND['night-owl'])
  })

  it('leaves a closed window alone', () => {
    const win = new FakeWindow()
    const theme = new WindowTheme(new FakeNativeTheme(), () => win)
    win.destroyed = true
    theme.apply('dark')
    expect(win.background).toBeNull()
  })
})

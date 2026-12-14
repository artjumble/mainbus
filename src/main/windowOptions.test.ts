import { expect, test } from 'vitest'
import { mainWindowOptions, minimumWindowSize } from './windowOptions'

test('the window gets the app icon', () => {
  expect(mainWindowOptions({ preload: 'p.cjs', icon: 'C:\\icons\\mainbus-256.png', background: null }).icon).toBe('C:\\icons\\mainbus-256.png')
})

test('the background is set only when the scheme is known', () => {
  expect(mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: '#011627' }).backgroundColor).toBe('#011627')
  expect(mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: null })).not.toHaveProperty('backgroundColor')
})

test('the page stays sandboxed behind the preload', () => {
  expect(mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: null }).webPreferences).toEqual({
    preload: 'p.cjs',
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true
  })
})

test("the system language goes to the preload as a process argument", () => {
  const o = mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: null, systemLanguage: 'de-DE' })
  expect(o.webPreferences?.additionalArguments).toEqual(['--mainbus-system-language=de-DE'])
})

test('with no test mode the options are exactly the normal ones', () => {
  const normal = {
    width: 1280,
    height: 800,
    title: 'Mainbus',
    icon: 'i.png',
    autoHideMenuBar: true,
    webPreferences: { preload: 'p.cjs', contextIsolation: true, nodeIntegration: false, sandbox: true }
  }
  expect(mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: null })).toStrictEqual(normal)
  expect(mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: null, testMode: null })).toStrictEqual(normal)
})

test('the hidden test mode puts the window off-screen and off the taskbar; inactive does not', () => {
  const hidden = mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: null, testMode: 'hidden' })
  expect(hidden).toMatchObject({ x: -10000, y: -10000, skipTaskbar: true })
  const inactive = mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: null, testMode: 'inactive' })
  expect(inactive).not.toHaveProperty('x')
  expect(inactive).not.toHaveProperty('skipTaskbar')
})

test.each(['hidden', 'inactive'] as const)('the %s test mode creates a window that is not shown yet, with background throttling off', (testMode) => {
  const o = mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: null, testMode })
  expect(o.show).toBe(false)
  expect(o.webPreferences).toEqual({ preload: 'p.cjs', contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false })
})

test('a test size is the content size, and may be larger than the screen', () => {
  const o = mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: null, testSize: { width: 1024, height: 649 } })
  expect(o).toMatchObject({ width: 1024, height: 649, useContentSize: true, enableLargerThanScreen: true })
  const normal = mainWindowOptions({ preload: 'p.cjs', icon: 'i.png', background: null })
  expect(normal).toMatchObject({ width: 1280, height: 800 })
  expect(normal).not.toHaveProperty('useContentSize')
})

test.each([
  ['a large screen', { width: 2560, height: 1400 }, { width: 1280, height: 800 }],
  ['1920x1080 at 150%', { width: 1280, height: 690 }, { width: 1280, height: 690 }],
  ['1366x768', { width: 1366, height: 728 }, { width: 1280, height: 728 }],
  ['the macOS runner', { width: 1024, height: 677 }, { width: 1024, height: 677 }]
])('the minimum window size on %s never exceeds its usable area', (_name, workArea, expected) => {
  expect(minimumWindowSize(workArea)).toEqual(expected)
})

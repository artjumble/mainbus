import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { makeRepo } from './artboardHelpers'

const root = path.resolve(import.meta.dirname, '..')

// Other specs keep a window with a 1280×800 content size on every OS; MAINBUS_TEST_MAXIMIZED=1 asks for the normal, maximized launch, which also has the minimum window size.
test('the main window opens maximized, and the window and the tray use the app icon', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-icon-'))
  let app: ElectronApplication | undefined
  try {
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    delete env['ELECTRON_RUN_AS_NODE']
    app = await electron.launch({
      args: ['.'],
      cwd: root,
      env: {
        ...env,
        MAINBUS_HOME: path.join(tmp, 'home'),
        MAINBUS_RUNTIME: 'fake:e2e/fixtures/artboard-detail-by-role.json',
        MAINBUS_TEST_REPO: makeRepo(tmp, 'web-app'),
        MAINBUS_TEST_MAXIMIZED: '1',
        // This checks the real maximized launch, which needs a normal window: Windows activates a maximized window, so this one launch takes focus.
        MAINBUS_E2E_WINDOW: 'normal'
      }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'Add workspace' })).toBeVisible()
    await expect.poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isMaximized())).toBe(true)
    // The window can't be made smaller than 1280×800, or than the screen's usable area where that is smaller (the macOS runner).
    // Polled: the macOS runner's usable area can change by a few pixels just after launch, and the app follows it.
    let minimum = { width: 0, height: 0 }
    await expect
      .poll(async () => {
        const read = await app!.evaluate(({ BrowserWindow, screen }) => {
          const win = BrowserWindow.getAllWindows()[0]!
          const work = screen.getDisplayMatching(win.getBounds()).workAreaSize
          const [width, height] = win.getMinimumSize()
          return { width: width!, height: height!, work }
        })
        minimum = { width: read.width, height: read.height }
        return { width: read.width - Math.min(1280, read.work.width), height: read.height - Math.min(800, read.work.height) }
      })
      .toEqual({ width: 0, height: 0 })
    const shrunk = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!
      win.unmaximize()
      win.setSize(900, 700)
      const [width, height] = win.getSize()
      win.maximize()
      return { width, height }
    })
    expect(shrunk.width).toBeGreaterThanOrEqual(minimum.width)
    expect(shrunk.height).toBeGreaterThanOrEqual(minimum.height)
    await expect.poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isMaximized())).toBe(true)
    // Each window was given the 256 px app icon from resources/icons, and Electron can load it.
    const icons = await app.evaluate(({ BrowserWindow, nativeImage }) => {
      const given = (globalThis as { __mainbusWindowIcons?: Record<number, string> }).__mainbusWindowIcons ?? {}
      return BrowserWindow.getAllWindows().map((win) => {
        const file = given[win.id] ?? ''
        return { file: file.replaceAll('\\', '/'), size: file ? nativeImage.createFromPath(file).getSize() : null }
      })
    })
    expect(icons).toEqual([{ file: expect.stringMatching(/\/resources\/icons\/mainbus-256\.png$/), size: { width: 256, height: 256 } }])
    // The tray started: it is exposed only once its icon, built from the glyph PNGs, is in place.
    await expect.poll(() => app!.evaluate(() => Boolean((globalThis as { __mainbusTray?: unknown }).__mainbusTray))).toBe(true)
    // The page has its favicon.
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', /favicon\.ico$/)
  } finally {
    await app?.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // Windows can hold a file briefly after the app quits.
    }
  }
})

// The serial project launches visible but inactive, with background throttling off (e2e/windowMode.ts).
test('a serial launch is visible without taking focus, and background throttling is off', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-inactive-'))
  let app: ElectronApplication | undefined
  try {
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    delete env['ELECTRON_RUN_AS_NODE']
    app = await electron.launch({
      args: ['.'],
      cwd: root,
      env: {
        ...env,
        MAINBUS_HOME: path.join(tmp, 'home'),
        MAINBUS_RUNTIME: 'fake:e2e/fixtures/artboard-detail-by-role.json',
        MAINBUS_TEST_REPO: makeRepo(tmp, 'web-app')
      }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'Add workspace' })).toBeVisible()
    await expect.poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(true)
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getBackgroundThrottling())).toBe(false)
    // A window manager on Linux or macOS may focus a newly mapped window; Windows' SW_SHOWNOACTIVATE doesn't.
    if (process.platform === 'win32') {
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFocused())).toBe(false)
    }
  } finally {
    await app?.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // Windows can hold a file briefly after the app quits.
    }
  }
})

// The test window has a known content size whatever the screen is (on macOS CI the display is only 1024×768).
for (const [size, want] of [
  [null, { width: 1280, height: 800 }],
  ['1024x649', { width: 1024, height: 649 }]
] as const) {
  test(`a test launch has a ${want.width}×${want.height} content size${size ? ' when asked' : ' by default'}`, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-size-'))
    let app: ElectronApplication | undefined
    try {
      const env: Record<string, string> = {}
      for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
      delete env['ELECTRON_RUN_AS_NODE']
      app = await electron.launch({
        args: ['.'],
        cwd: root,
        env: {
          ...env,
          MAINBUS_HOME: path.join(tmp, 'home'),
          MAINBUS_RUNTIME: 'fake:e2e/fixtures/artboard-detail-by-role.json',
          MAINBUS_TEST_REPO: makeRepo(tmp, 'web-app'),
          ...(size ? { MAINBUS_TEST_WINDOW_SIZE: size } : {})
        }
      })
      const page = await app.firstWindow()
      await expect(page.getByRole('button', { name: 'Add workspace' })).toBeVisible()
      // At a display scale like 150% the window's size is rounded to whole device pixels, so a CSS pixel or two may differ.
      await expect
        .poll(() => page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })))
        .toEqual({ width: expect.closeTo(want.width, -1), height: expect.closeTo(want.height, -1) })
    } finally {
      await app?.close().catch(() => {})
      try {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // Windows can hold a file briefly after the app quits.
      }
    }
  })
}

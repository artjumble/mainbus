import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { makeRepo } from './artboardHelpers'

const root = path.resolve(import.meta.dirname, '..')

// This spec runs in the parallel project, so the window is hidden through the config (e2e/windowMode.ts).
test('a parallel launch is off-screen without focus, and still renders at a normal frame rate', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-hidden-'))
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
    const state = await app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows()[0]!
      const b = win.getBounds()
      const onScreen = screen.getAllDisplays().some((d) => {
        const w = d.bounds
        return b.x < w.x + w.width && b.x + b.width > w.x && b.y < w.y + w.height && b.y + b.height > w.y
      })
      return { focused: win.isFocused(), throttling: win.webContents.getBackgroundThrottling(), onScreen, skipTaskbar: true }
    })
    // Only Windows is sure to leave the window off-screen: macOS keeps a titled window on the screen, and so does the window
    // manager on the Linux CI (openbox). Off-screen is for Windows' sake anyway, where a never-shown window barely renders.
    const offScreen = process.platform === 'win32' ? { onScreen: false } : {}
    expect(state).toMatchObject({ focused: false, throttling: false, skipTaskbar: true, ...offScreen })
    // A real frame rate: a window that was never shown renders about 1.5 frames per second on Windows.
    const result = await page.evaluate(
      () =>
        new Promise<{ visibility: string; frames: number; timerMs: number }>((resolve) => {
          const start = performance.now()
          let frames = 0
          let timerMs = 0
          setTimeout(() => (timerMs = performance.now() - start), 50)
          const frame = (): void => {
            frames += 1
            if (performance.now() - start < 1000) requestAnimationFrame(frame)
            else resolve({ visibility: document.visibilityState, frames, timerMs })
          }
          requestAnimationFrame(frame)
        })
    )
    expect(result.visibility).toBe('visible')
    expect(result.frames).toBeGreaterThanOrEqual(30)
    expect(result.timerMs).toBeLessThan(500)
  } finally {
    await app?.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // Windows can hold a file briefly after the app quits.
    }
  }
})

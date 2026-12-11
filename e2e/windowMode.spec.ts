import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { makeRepo } from './artboardHelpers'

const root = path.resolve(import.meta.dirname, '..')

// This spec runs in the parallel project, so the window is hidden through the config (e2e/windowMode.ts).
test('a parallel launch is hidden, and timers and animation frames still run', async () => {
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
    const state = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!
      return { visible: win.isVisible(), focused: win.isFocused(), throttling: win.webContents.getBackgroundThrottling() }
    })
    expect(state).toEqual({ visible: false, focused: false, throttling: false })
    const page_ = await page.evaluate(
      () =>
        new Promise<{ visibility: string; frames: number; timer: boolean }>((resolve) => {
          let frames = 0
          let timer = false
          const frame = (): void => {
            frames += 1
            if (frames < 2) requestAnimationFrame(frame)
            else if (timer) resolve({ visibility: document.visibilityState, frames, timer })
          }
          setTimeout(() => {
            timer = true
            if (frames >= 2) resolve({ visibility: document.visibilityState, frames, timer })
          }, 50)
          requestAnimationFrame(frame)
        })
    )
    expect(page_).toEqual({ visibility: 'visible', frames: 2, timer: true })
  } finally {
    await app?.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // Windows can hold a file briefly after the app quits.
    }
  }
})

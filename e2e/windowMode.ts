import { _electron as electron, test } from '@playwright/test'

/**
 * How the app's window shows in each Playwright project (MAINBUS_E2E_WINDOW, read by src/main/testHooks.ts):
 *   hidden   the `parallel` project: the window is shown but far off-screen, off the taskbar and without focus, so nobody sees it. A window never shown (or hidden) renders at ~1.5 fps on Windows (#260), so it can't be hidden for real. Background throttling is off, so timers, requestAnimationFrame
 *            and CSS animations keep running and the page keeps reporting visible. macOS and the Linux CI's window manager
 *            (openbox) move the window back onto the screen.
 *   inactive the `serial` project: the window is visible (hover, screenshots) but is shown without taking the keyboard.
 * The project's `metadata.e2eWindow` sets it for every launch here, so no spec sets it. A spec's own value wins, and so
 * does the shell's: `MAINBUS_E2E_WINDOW=normal pnpm e2e` makes every window behave as the app normally does.
 *
 * Installed like launchRetry, by playwright.config.ts in the runner and in each worker. Scripts that run outside the
 * Playwright test runner (e2e/artboards.config.ts, scripts/site) don't install it and keep today's visible window.
 */
const MARK = Symbol.for('mainbus.windowMode')

export function installWindowMode(): void {
  const target = electron as unknown as Record<symbol, unknown> & { launch: typeof electron.launch }
  if (target[MARK]) return
  target[MARK] = true
  const original = target.launch.bind(electron)
  target.launch = (options) => {
    let mode: unknown
    try {
      mode = (test.info().project.metadata as { e2eWindow?: unknown } | undefined)?.e2eWindow
    } catch {
      // No test is running (the runner process): leave the environment alone.
    }
    if (typeof mode !== 'string') return original(options)
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(options?.env ?? process.env)) if (v !== undefined) env[k] = v
    if (!('MAINBUS_E2E_WINDOW' in env)) env['MAINBUS_E2E_WINDOW'] = mode
    return original({ ...options, env })
  }
}

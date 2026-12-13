import path from 'node:path'

/**
 * `MAINBUS_TEST_REPO` is the repo the folder picker answers without showing the folder dialog, so an end-to-end
 * test can drive the app. It may list several folders, separated by the platform's path delimiter: the picker
 * answers them in order, then the last again. Like the fake runtime it is honored only when MAINBUS_HOME is
 * set, and only alongside a fake runtime (`MAINBUS_RUNTIME=fake:...`), so a stray variable can never skip
 * the dialog in a normal install. Null when not honored.
 */
export function testReposFromEnv(env: NodeJS.ProcessEnv): string[] | null {
  const fake = env['MAINBUS_RUNTIME']?.startsWith('fake:') ?? false
  if (!env['MAINBUS_HOME'] || !fake) return null
  const repos = (env['MAINBUS_TEST_REPO'] ?? '').split(path.delimiter).filter((r) => r !== '')
  return repos.length > 0 ? repos : null
}

/**
 * `MAINBUS_FAKE_CLOCK` (`now`, or an ISO time) is when a fake clock starts, so an end-to-end test can move the
 * time on and have holds released at their date. Honored on the same terms as `MAINBUS_TEST_REPO`: only with
 * MAINBUS_HOME set and a fake runtime. Null when not honored.
 */
export function testClockStartFromEnv(env: NodeJS.ProcessEnv, now: Date = new Date()): Date | null {
  const value = env['MAINBUS_FAKE_CLOCK']
  const fake = env['MAINBUS_RUNTIME']?.startsWith('fake:') ?? false
  if (!env['MAINBUS_HOME'] || !fake || !value) return null
  if (value === 'now') return now
  const start = new Date(value)
  return Number.isNaN(start.getTime()) ? null : start
}

/**
 * Whether the tray runs in test mode: toasts are recorded instead of shown, and the tray is exposed to the test
 * (`__mainbusTray` in the main process). Honored on the same terms as `MAINBUS_TEST_REPO`: only with MAINBUS_HOME set
 * and a fake runtime, so a normal install never swaps its notifications for a recorder.
 */
export function trayTestHookFromEnv(env: NodeJS.ProcessEnv): boolean {
  const fake = env['MAINBUS_RUNTIME']?.startsWith('fake:') ?? false
  return Boolean(env['MAINBUS_HOME']) && fake
}

/**
 * `MAINBUS_TEST_QUIT_GRACE_MS` shortens the wait before "keep running until agents finish" quits, so an end-to-end test
 * can see it happen. A whole number of milliseconds above zero, honored only in a scripted test run. Null otherwise.
 */
export function testQuitGraceFromEnv(env: NodeJS.ProcessEnv): number | null {
  if (!trayTestHookFromEnv(env)) return null
  const value = env['MAINBUS_TEST_QUIT_GRACE_MS'] ?? ''
  return /^[1-9]\d*$/.test(value) ? Number(value) : null
}

/**
 * The content size of the main window in a scripted test run (MAINBUS_HOME set and a fake runtime): 1280×800 on every
 * OS, or `MAINBUS_TEST_WINDOW_SIZE=WxH` when that is valid, so results don't depend on the runner's screen. Null outside
 * a test run.
 */
export function testWindowSizeFromEnv(env: NodeJS.ProcessEnv): { width: number; height: number } | null {
  if (!trayTestHookFromEnv(env)) return null
  const match = /^(\d{3,5})x(\d{3,5})$/.exec(env['MAINBUS_TEST_WINDOW_SIZE'] ?? '')
  return match ? { width: Number(match[1]), height: Number(match[2]) } : { width: 1280, height: 800 }
}

/**
 * Whether the main window opens maximized. It always does, except in a scripted test run (MAINBUS_HOME set and a
 * fake runtime), which keeps the fixed 1280×800 content size its layouts are written for unless `MAINBUS_TEST_MAXIMIZED=1`
 * asks for the normal launch, which also applies the minimum window size (1280×800, or the screen's usable area if smaller).
 */
export function launchMaximizedFromEnv(env: NodeJS.ProcessEnv): boolean {
  return !trayTestHookFromEnv(env) || env['MAINBUS_TEST_MAXIMIZED'] === '1'
}

/** How a scripted test run shows the main window: not at all (`hidden`), or visible without taking focus (`inactive`). */
export type TestWindowMode = 'hidden' | 'inactive'

/**
 * `MAINBUS_E2E_WINDOW=hidden|inactive`: the main window opens hidden, or shown without taking the keyboard, and in both
 * cases with background throttling off, so timers and animations keep running. `normal`, unset or anything else is null:
 * today's behavior. Honored on the same terms as `MAINBUS_TEST_REPO`: only with MAINBUS_HOME set and a fake runtime.
 */
export function testWindowModeFromEnv(env: NodeJS.ProcessEnv): TestWindowMode | null {
  if (!trayTestHookFromEnv(env)) return null
  const value = env['MAINBUS_E2E_WINDOW']
  return value === 'hidden' || value === 'inactive' ? value : null
}

/**
 * Whether voice dictation runs with a fake transcriber and Chromium's fake microphone (`MAINBUS_TEST_VOICE=fake`), so an
 * end-to-end test can dictate without a real microphone or a model download. Honored on the same terms as
 * `MAINBUS_TEST_REPO`: only with MAINBUS_HOME set and a fake runtime.
 */
export function voiceFakeFromEnv(env: NodeJS.ProcessEnv): boolean {
  return trayTestHookFromEnv(env) && env['MAINBUS_TEST_VOICE'] === 'fake'
}

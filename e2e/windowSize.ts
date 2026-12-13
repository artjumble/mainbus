import type { ElectronApplication, Page } from '@playwright/test'

/**
 * The content size of the small-window runs: the macOS CI runner's display is 1024×768 with a 1024×677 work area, less the
 * title bar. Other runs use the app's own test size (1280×800 content, on every OS).
 */
export const SMALL_WINDOW = '1024x649'

/** The window sizes a spec runs at: the standard one (null) and the small one. */
export const WINDOW_SIZES: Array<string | null> = [null, SMALL_WINDOW]

/** The part of a test's title that names a small window. */
export function sizeSuffix(size: string | null): string {
  return size ? ` (${size} window)` : ''
}

/** The env entry that sets the window's content size for a launch. */
export function sizeEnv(size: string | null): Record<string, string> {
  return size ? { MAINBUS_TEST_WINDOW_SIZE: size } : {}
}

/**
 * Resizes the running app's window and returns the content size it got. Off macOS a size larger than the screen's work
 * area is capped to it. macOS keeps the asked size (test windows have `enableLargerThanScreen`): the CI runner's
 * 1024×674 work area is below the app's 1280×800 minimum, so capping there would test a layout no user can have.
 */
export async function resizeContent(app: ElectronApplication, width: number, height: number): Promise<{ width: number; height: number }> {
  return app.evaluate(
    ({ BrowserWindow, screen }, [w, h]) => {
      const win = BrowserWindow.getAllWindows()[0]!
      const area = screen.getPrimaryDisplay().workAreaSize
      const cap = process.platform !== 'darwin'
      win.setContentSize(cap ? Math.min(w!, area.width) : w!, cap ? Math.min(h!, area.height) : h!)
      const [gotWidth, gotHeight] = win.getContentSize()
      return { width: gotWidth!, height: gotHeight! }
    },
    [width, height]
  )
}

/** Closes the side pane that {@link openDetailsIfNarrow} opened, so it doesn't cover the conversation. */
export async function closeDetailsIfNarrow(page: Page): Promise<void> {
  const details = page.getByRole('button', { name: 'Details', exact: true })
  if ((await details.count()) > 0 && (await details.getAttribute('aria-expanded')) === 'true') await details.click()
}

/** In a narrow ticket view the side pane (your words, spec, activity) is behind a Details button: opens it. */
export async function openDetailsIfNarrow(page: Page): Promise<void> {
  const details = page.getByRole('button', { name: 'Details', exact: true })
  if ((await details.count()) > 0 && (await details.getAttribute('aria-expanded')) === 'false') await details.click()
}

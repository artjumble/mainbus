import type { BrowserWindowConstructorOptions } from 'electron'
import type { TestWindowMode } from './testHooks'

/**
 * The main window's options. `icon` is the app icon (appIcon.ts), for the window and its taskbar button: without it,
 * `pnpm dev` shows Electron's own icon. `background`, when known, is the ground of the chosen scheme, so a dark window
 * shows no white before the page has painted.
 */
export function mainWindowOptions(o: {
  preload: string
  icon: string
  background: string | null
  /** End-to-end tests only: the content size, which may be larger than the screen (macOS), so a runner's screen doesn't matter. */
  testSize?: { width: number; height: number } | null
  /**
   * End-to-end tests only: the window is created hidden, and Chromium's background throttling is off, so the page keeps
   * reporting visible and keeps painting (paintWhenInitiallyHidden is already true by default) and timers, requestAnimationFrame
   * and CSS animations keep running. An `inactive` window is then shown by windowMode.ts without taking focus.
   */
  testMode?: TestWindowMode | null
}): BrowserWindowConstructorOptions {
  return {
    width: o.testSize?.width ?? 1280,
    height: o.testSize?.height ?? 800,
    ...(o.testSize ? { useContentSize: true, enableLargerThanScreen: true } : {}),
    title: 'Mainbus',
    icon: o.icon,
    autoHideMenuBar: true,
    ...(o.background ? { backgroundColor: o.background } : {}),
    ...(o.testMode ? { show: false } : {}),
    webPreferences: {
      preload: o.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      ...(o.testMode ? { backgroundThrottling: false } : {})
    }
  }
}

/** The smallest the main window can be made (docs/design/REDESIGN-SPEC.md section 3). */
export const MIN_WINDOW = { width: 1280, height: 800 }

/** The minimum window size on a screen: MIN_WINDOW, but never more than the screen's usable area, so a smaller screen can still show the whole window. */
export function minimumWindowSize(workArea: { width: number; height: number }): { width: number; height: number } {
  return { width: Math.min(MIN_WINDOW.width, workArea.width), height: Math.min(MIN_WINDOW.height, workArea.height) }
}

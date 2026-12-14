import type { BrowserWindowConstructorOptions } from 'electron'
import { SYSTEM_LANGUAGE_ARG } from '../shared/api'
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
  /** The OS display language, which the preload hands to the page (`MainbusApi.systemLanguage`). */
  systemLanguage?: string
  /** End-to-end tests only: the content size, which may be larger than the screen (macOS), so a runner's screen doesn't matter. */
  testSize?: { width: number; height: number } | null
  /**
   * End-to-end tests only: the window is created not shown, with Chromium's background throttling off, and windowMode.ts then
   * shows it without taking focus (showInactive). `hidden` also puts it far off-screen and off the taskbar. A window that is
   * never shown, or is hidden, paints at about 1.5 frames per second on Windows even with throttling off (measured in #260),
   * which stalls transitions and Playwright's stability checks, so the page needs a shown widget to render at a normal rate.
   * macOS and some window managers (openbox, on the Linux CI) move the window back onto the screen.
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
    ...(o.testMode === 'hidden' ? { x: -10000, y: -10000, skipTaskbar: true } : {}),
    webPreferences: {
      preload: o.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      ...(o.systemLanguage ? { additionalArguments: [SYSTEM_LANGUAGE_ARG + o.systemLanguage] } : {}),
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

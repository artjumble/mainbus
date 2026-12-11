import type { BrowserWindow } from 'electron'
import type { TestWindowMode } from './testHooks'

export type ModeWindow = Pick<BrowserWindow, 'isMinimized' | 'restore' | 'show' | 'showInactive' | 'focus' | 'maximize'>

/**
 * Called right after the window is created. Normally the constructor has shown it already, so this only maximizes when
 * asked. In a test mode it never maximizes (on Windows that activates the window) and shows the window without focus:
 * `hidden` is off-screen (see windowOptions.ts), so nobody sees it, but Chromium still renders it at a normal frame rate.
 */
export function openOnLaunch(win: ModeWindow, o: { mode: TestWindowMode | null; maximize: boolean }): void {
  if (o.mode) win.showInactive()
  else if (o.mode === null && o.maximize) win.maximize()
}

/**
 * Brings the window back for the tray, a notification, a second instance or the menu: restores, shows and focuses it.
 * In a test mode it only shows it without focus (which also restores a minimized window), and the `hidden` window stays off-screen.
 */
export function bringBack(win: ModeWindow, mode: TestWindowMode | null): void {
  if (mode) {
    win.showInactive()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

import type { BrowserWindow } from 'electron'
import type { TestWindowMode } from './testHooks'

export type ModeWindow = Pick<BrowserWindow, 'isMinimized' | 'restore' | 'show' | 'showInactive' | 'focus' | 'maximize'>

/**
 * Called right after the window is created. Normally the constructor has shown it already, so this only maximizes when
 * asked. In a test mode it never maximizes (on Windows that activates the window, and on a hidden one it shows it):
 * `inactive` shows the window without focus, `hidden` leaves it hidden.
 */
export function openOnLaunch(win: ModeWindow, o: { mode: TestWindowMode | null; maximize: boolean }): void {
  if (o.mode === 'inactive') win.showInactive()
  else if (o.mode === null && o.maximize) win.maximize()
}

/**
 * Brings the window back for the tray, a notification, a second instance or the menu: restores, shows and focuses it.
 * In `inactive` test mode it only shows it without focus (which also restores a minimized window); in `hidden` it does nothing.
 */
export function bringBack(win: ModeWindow, mode: TestWindowMode | null): void {
  if (mode === 'hidden') return
  if (mode === 'inactive') {
    win.showInactive()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

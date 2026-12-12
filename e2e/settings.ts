import { expect, type Locator, type Page } from '@playwright/test'
import { animationsSettled } from './waits'

/** The pages of the Settings window, by the name in its side menu. */
export type SettingsSection =
  | 'Appearance'
  | 'Orchestrator'
  | 'Agents'
  | 'Voice input'
  | 'Ticket folders'
  | 'Window and tray'
  | 'Updates'
  | 'Developer'
  | 'General'
  | 'Lineup'
  | 'Setup'
  | 'Setup and tests'
  | 'Permissions'

/**
 * Opens the Settings window from the rail's Settings button, goes to the page, and returns the dialog. Without a page
 * it stays on the one the window opens on (the last one shown, or Appearance).
 */
export async function openSettings(page: Page, section?: SettingsSection): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  // The overlay is there from the moment it starts opening, before the dialog itself shows.
  let open = (await dialog.isVisible()) || (await page.locator('.mantine-Modal-overlay').count()) > 0
  if (open) {
    // Fully shown, it is open. One that was just closed is still fading out, and must go before it is opened again.
    open = await expect(dialog)
      .toHaveCSS('opacity', '1', { timeout: 2000 })
      .then(() => true)
      .catch(() => false)
    if (!open) await dialog.waitFor({ state: 'hidden' })
  }
  if (!open) {
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Settings' }).click()
    await dialog.waitFor()
  }
  if (section) await showSettingsPage(page, section)
  return dialog
}

/** For a window that something else is opening (such as a rail menu's Settings item): waits for it, then goes to the page. */
export async function showSettingsPage(page: Page, section: SettingsSection): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.waitFor()
  // A click while the window is still fading in can land on a moving or covered button.
  await expect(dialog).toHaveCSS('opacity', '1')
  // Opacity reaches 1 before the Modal's transform transition ends; wait until nothing in the window still moves.
  await animationsSettled(dialog)
  await dialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: section, exact: true }).click()
  await dialog.getByRole('heading', { level: 2, name: section, exact: true }).waitFor()
  return dialog
}

/** Closes the Settings window with Escape and waits until it is gone, so that opening it again starts from a closed window. */
export async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'hidden' })
}

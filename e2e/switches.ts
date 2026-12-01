import { expect, type Locator } from '@playwright/test'

/**
 * Turns a settings switch on from the keyboard. Locator.check() clicks the middle of the switch input, which covers the
 * whole row; with a wider font (Linux) the middle lands on the row's About button, which intercepts the click.
 */
export async function switchOn(toggle: Locator): Promise<void> {
  if (await toggle.isChecked()) return
  await toggle.focus()
  await toggle.press('Space')
  await expect(toggle).toBeChecked()
}

import type { Locator } from '@playwright/test'

/**
 * Turns a settings switch on with a click near the left of its row, over the label text. Locator.check() clicks the
 * middle of the switch input, which covers the whole row; with a wider font (Linux) the middle lands on the row's
 * About button, which intercepts the click.
 */
export async function switchOn(toggle: Locator): Promise<void> {
  await toggle.check({ position: { x: 60, y: 22 } })
}

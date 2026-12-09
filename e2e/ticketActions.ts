import type { Page } from '@playwright/test'

/**
 * Chooses an item of the ticket page's More menu; with `subItem`, the item opens a submenu (Move to…, Hold (don't start)…)
 * and the sub-item is chosen from it.
 */
export async function chooseFromMore(page: Page, item: string | RegExp, subItem?: string | RegExp): Promise<void> {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
  if (subItem !== undefined) await page.getByRole('menuitem', { name: subItem }).click()
}

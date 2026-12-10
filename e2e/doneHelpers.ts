import { expect, type Page } from '@playwright/test'

/** The `Done N · Archive N` link at the end of Review. Done is no lane: this and the search are how its tickets are reached. */
export const doneLink = (page: Page) => page.locator('[data-done-link]')

/** Opens a Done ticket the way the board offers it: search for it, then its link under the search box. */
export async function openDoneTicket(page: Page, title: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Search tickets' }).fill(title)
  await page.getByTestId('done-hint').getByRole('button', { name: new RegExp(title) }).click()
  await expect(page.getByRole('heading', { name: title, level: 2 })).toBeVisible()
}

/** Back from a ticket to the board, with the search that found it cleared. */
export async function backAndClearSearch(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^← .* board$/ }).click()
  const clear = page.getByRole('button', { name: 'Clear search' })
  if ((await clear.count()) > 0) await clear.click()
}

import { expect, type Locator, type Page } from '@playwright/test'

export type TicketTab = 'Outcome' | 'Conversation' | 'Brief' | 'Usage and time'

/** The ticket page's reply box: the one message box of the page, whichever role it names (its label says who gets the message). */
export function replyBox(page: Page): Locator {
  return page.locator('[data-reply-box] textarea')
}

/**
 * Sends the first message of a ticket that has not started. The box keeps the text until the start is done (worktree,
 * setup and the first launch), which takes seconds under load, so the wait is for the box to clear, not the default 5 s.
 */
export async function sendFirstMessage(page: Page, text: string): Promise<void> {
  await replyBox(page).fill(text)
  await page.getByRole('main').getByRole('button', { name: 'Send' }).click()
  await expect(replyBox(page)).toHaveValue('', { timeout: 30_000 })
}

/** The tab with this name (the labels also carry a count: "Conversation (2 runs)"). */
export function ticketTab(page: Page, name: TicketTab): Locator {
  return page.getByRole('tab', { name: new RegExp(`^${name}`) })
}

/** Opens a tab of the ticket page and waits for it to be selected. */
export async function openTab(page: Page, name: TicketTab): Promise<void> {
  const tab = ticketTab(page, name)
  await tab.click()
  await tab.and(page.locator('[aria-selected="true"]')).waitFor()
}

/** Like {@link openTab}, but leaves the tab alone when it is already selected. */
export async function showTab(page: Page, name: TicketTab): Promise<void> {
  if ((await ticketTab(page, name).getAttribute('aria-selected')) !== 'true') await openTab(page, name)
}

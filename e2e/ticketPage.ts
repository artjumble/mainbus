import type { Locator, Page } from '@playwright/test'

export type TicketTab = 'Outcome' | 'Conversation' | 'Brief' | 'Usage and time'

/** The ticket page's reply box: the one message box of the page, whichever role it names (its label says who gets the message). */
export function replyBox(page: Page): Locator {
  return page.locator('[data-reply-box] textarea')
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

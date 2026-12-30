/// <reference lib="dom" />
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { BoardTicket } from '../../src/shared/api'
import type { Decision, Workspace } from '../../src/shared/domain'
import { demoScript, makeDemoRepos, TICKETS, type WorkspaceKey } from './demoSeed'
import { advance, capturer, checkSizes, encode, encodeGuide, invoke, launchDemo, type Capturer, type Clip } from './shots'

/**
 * `pnpm site:screenshots`: builds the fictional demo board with FakeRuntime, a temporary data home and two throwaway
 * repositories, tells its story once, and captures each scene for the marketing site in the Light theme, then
 * encodes them into site/img (and deletes the images it didn't make). The user guide's pictures go into docs/guide/img:
 * three of those scenes, and the `guide-` ones, which are only for the guide. Never touches the user's data home, board or repositories.
 */

const MIN = 60_000

test('the marketing site screenshots, from the demo board', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-site-'))
  let app: ElectronApplication | undefined
  let shot: Capturer | undefined
  try {
    const repos = makeDemoRepos(tmp)
    const script = path.join(tmp, 'demo-script.json')
    // The usage limit at the end resets two hours from now, as the banner will say.
    fs.writeFileSync(script, JSON.stringify(demoScript(Math.floor(Date.now() / 1000) + 2 * 60 * 60), null, 2))
    // The engine's clock starts a little back: the scripts of #1, #11 and #12 move it on about 45 minutes (the clock ends 3 ahead of real time), and at the stuck
    // check it must be a few minutes past the real time #5's folder was made, or the detector takes its files for still changing.
    const launched = await launchDemo({ tmp, script, repos: [repos['acme-web'], repos['field-notes']], clockStart: new Date(Date.now() - 42 * MIN) })
    app = launched.app
    const page = launched.page
    shot = await capturer(page, tmp)

    // Both workspaces, acme-web in front.
    // Opened through the bridge, as the Add workspace dialog would once the folder is picked.
    await page.getByRole('button', { name: 'Add workspace' }).waitFor()
    await invoke(page, 'workspace.open', repos['field-notes'])
    await invoke(page, 'workspace.open', repos['acme-web'])
    await page.getByRole('navigation', { name: 'Workspaces' }).waitFor()
    await invoke(page, 'settings.setMaxAgents', 10)
    // A ticket reaching Done wakes the orchestrator for a review: the demo's orchestrator only plays its two scripted turns.
    await invoke(page, 'settings.setReviewDone', { on: false })
    const workspaces = await invoke<Workspace[]>(page, 'workspace.list')
    expect(workspaces.map((w) => w.name).sort()).toEqual(['acme-web', 'field-notes'])
    const wsId = (key: WorkspaceKey): string => workspaces.find((w) => w.name === key)!.id
    await focus(page, 'acme-web')

    // Every ticket first, so the numbers are fixed.
    const ids: Record<string, string> = {}
    for (const key of ['acme-web', 'field-notes'] as const) {
      for (const t of TICKETS[key]) {
        const created = await invoke<{ id: string; number: number }>(
          page,
          'ticket.create',
          { title: t.title, intent: t.intent, spec: t.spec, criteria: t.criteria, labels: t.labels, column: t.column, ...(t.kind ? { kind: t.kind } : {}), ...(t.owner ? { owner: t.owner } : {}) },
          wsId(key)
        )
        expect(created.number).toBe(t.n)
        ids[`${key}#${t.n}`] = created.id
      }
    }
    const id = (key: string): string => ids[key]!
    const board = async (key: WorkspaceKey): Promise<BoardTicket[]> => (await invoke<{ tickets: BoardTicket[] }>(page, 'board.get', wsId(key))).tickets
    const ticketOf = async (key: string): Promise<BoardTicket> => {
      const [ws, n] = key.split('#') as [WorkspaceKey, string]
      return (await board(ws)).find((t) => t.number === Number(n))!
    }
    const threadHas = async (key: string, text: string): Promise<boolean> =>
      JSON.stringify((await invoke<{ events: unknown[] }>(page, 'thread.get', id(key))).events).includes(text)
    const until = (what: string, check: () => Promise<boolean>, timeout = 60_000) => expect.poll(check, { message: what, timeout }).toBe(true)

    // 1. The time tickets run alone, one after another, while their scripts move the clock on, so Insights has real minutes in it.
    for (const key of ['acme-web#1', 'acme-web#11', 'acme-web#12']) {
      await invoke(page, 'agent.start', id(key))
      await until(`${key} reaches Review`, async () => (await ticketOf(key)).state.column === 'review', 120_000)
    }

    // 2. The rest of the board: Done, a hold with a date.
    for (const key of ['acme-web#11', 'acme-web#12', 'field-notes#4']) await invoke(page, 'ticket.move', id(key), 'done')
    await invoke(page, 'ticket.hold', id('acme-web#10'), { until: daysFromNow(9, 9), reason: 'Waiting for the CDN contract to be signed.' })

    // 3. The orchestrator drafts tickets, while its panel has nothing else to show.
    const panel = page.getByRole('complementary', { name: 'Orchestrator' })
    const box = panel.getByRole('textbox', { name: 'Message the orchestrator' })
    await box.fill('We’re adding gift cards next. Read the checkout code and draft the tickets for it.')
    await box.press('Enter')
    const drafts = panel.getByRole('group', { name: /^Proposal: Create 3 tickets/ })
    await expect(drafts).toBeVisible({ timeout: 30_000 })
    // From the request down: the request, what it read, and the drafts.
    await panel.getByText('We’re adding gift cards next.').evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await shot('orchestrator')

    // 4. The agents.
    for (const key of ['acme-web#2', 'acme-web#3', 'acme-web#4', 'acme-web#5', 'acme-web#6', 'field-notes#1', 'field-notes#2']) {
      await invoke(page, 'agent.start', id(key))
    }
    await until('#2 is back with its Reviewer', () => threadHas('acme-web#2', 'Checking the new log line'))
    await until('#3 asks', async () => (await ticketOf('acme-web#3')).pendingDecisions.length === 1)
    await until('#4 asks to push', async () => (await ticketOf('acme-web#4')).pendingDecisions.length === 1)
    await until('#6 asks', async () => (await ticketOf('acme-web#6')).pendingDecisions.length === 1)
    await until('#5 fails five times', async () => JSON.stringify((await invoke<{ events: unknown[] }>(page, 'thread.get', id('acme-web#5'))).events).split('received 19.988999999999997').length > 5)
    await until('field-notes #1 reports', async () => (await ticketOf('field-notes#1')).state.column === 'review')
    await until('field-notes #2 is planning', () => threadHas('field-notes#2', 'Reading how notes are stored.'))
    // Later…: #6's question comes back next Monday.
    const deferred = (await invoke<{ decisions: Decision[] }>(page, 'thread.get', id('acme-web#6'))).decisions.find((d) => d.status === 'pending')!
    await invoke(page, 'decision.defer', deferred.id, nextMonday())

    // 5. The stuck agent: the detector's next checks find the same command failing, and the orchestrator is woken.
    await advance(app, 3 * MIN)
    // The redirect is a card in the board's Needs you inbox; the panel points to it.
    await expect(page.getByText('The orchestrator suggests telling it:')).toBeVisible({ timeout: 30_000 })
    // From here on the panel shows its latest: the redirect, not the drafts further up.
    const latest = panel.getByText('I’ve proposed one corrective message', { exact: false })
    shot.prepare = () => latest.evaluate((el) => el.scrollIntoView({ block: 'end' }))

    await openTicket(page, 'Fix the flaky cart total test')
    await expect(page.locator('[data-stuck-evidence]').first()).toBeVisible()
    await shot('stuck-redirect')

    // 6. The lineup: the Reviewer handed #2 back once, and is checking it again. Its criteria are in the context pane.
    await openTicket(page, 'Retry failed payment webhooks')
    await expect(page.locator('[data-event="handoff"]').first()).toBeVisible()
    await shot('ticket-lineup')

    // 7. Merge…: what it will do, shown on #1 in Review. Never confirmed: Cancel closes it.
    await openTicket(page, 'Show delivery estimates at checkout')
    await page.getByRole('button', { name: 'Merge into main' }).first().click()
    const mergeDialog = page.getByRole('dialog')
    await expect(mergeDialog).toBeVisible()
    await expect(mergeDialog.getByRole('button', { name: /^Merge/ }).first()).toBeEnabled({ timeout: 30_000 })
    await shot('merge')
    await mergeDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(mergeDialog).toBeHidden()

    // 8. The investigation in field-notes.
    await focus(page, 'field-notes')
    await openTicket(page, 'Why do offline edits go missing after sync?')
    await expect(page.getByRole('button', { name: 'Make a ticket from this report' }).first()).toBeVisible()
    await shot('investigate')

    await backToBoard(page)
    await focus(page, 'acme-web')

    // 9. The hero: the whole board, with the Needs you inbox above its lanes.
    // The suggested redirect is set aside, so the inbox holds the question and the push and the lanes show under it.
    await page.getByRole('button', { name: 'Ignore' }).click()
    await expect(page.getByText('The orchestrator suggests telling it:')).toBeHidden()
    await shot('board')
    // The Needs you showcase crops this same shot: a question, and a push waiting for a yes.
    await expect(page.getByRole('button', { name: /Allow once/ }).first()).toBeVisible()

    // 10. The rail open with what each workspace is doing beside its tile: the pointer is on the rail while it is captured.
    const rail = page.getByRole('navigation', { name: 'Workspaces' })
    const scrollPanel = shot.prepare
    shot.prepare = async () => {
      await rail.getByRole('button', { name: /^field-notes/ }).hover()
      await expect(rail).toHaveAttribute('data-expanded', 'true')
      await expect(rail.locator('[data-rail-status]').first()).toBeVisible()
      await scrollPanel?.()
    }
    await shot('workspaces')
    shot.prepare = scrollPanel
    await page.mouse.move(720, 4)
    await expect(rail).toHaveAttribute('data-expanded', 'false')

    // For the guide: the inbox with the question and the push, without the empty grid column beside them.
    const blur = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await blur()
    await shot('guide-needs-you', async () => {
      const band = await boxOf(page.locator('[data-needs-you-band]'))
      const cards = await Promise.all((await page.locator('[data-needs-card]').all()).map(boxOf))
      expect(cards).toHaveLength(2)
      return pad({ ...band, width: Math.max(...cards.map((c) => c.x + c.width)) - band.x }, 12)
    })

    // For the guide: the New ticket dialog, filled in. Closed without creating the ticket.
    await page.getByRole('button', { name: 'New ticket', exact: true }).click()
    const newTicket = page.getByRole('dialog', { name: 'New ticket in acme-web' })
    await newTicket.getByRole('textbox', { name: 'Title' }).fill('Show when a product is out of stock')
    await newTicket
      .getByRole('textbox', { name: 'In your words' })
      .fill('People add things to the cart and only find out at checkout that they’re sold out. Say so on the product page, and don’t let them add it.')
    await blur()
    await square(newTicket)
    await shot('guide-new-ticket', () => boxOf(newTicket))
    await page.keyboard.press('Escape')
    await expect(newTicket).toBeHidden()
    expect((await board('acme-web')).length).toBe(TICKETS['acme-web'].length)

    // 11. Insights: the last week, for every workspace.
    await rail.getByRole('button', { name: 'Insights' }).click()
    await expect(page.getByRole('heading', { name: 'Insights', level: 2 })).toBeVisible()
    await page.getByRole('tab', { name: 'acme-web' }).click()
    await page.getByLabel('Tickets', { exact: true }).selectOption('dates')
    await page.getByLabel('From', { exact: true }).fill(isoDay(-7))
    await page.getByLabel('To', { exact: true }).fill(isoDay(0))
    // Filling leaves the field focused with a part of the date highlighted.
    await page.getByLabel('To', { exact: true }).blur()
    await expect(page.getByLabel('To', { exact: true })).not.toBeFocused()
    await expect(page.getByRole('region', { name: 'Where time goes' })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('region', { name: 'Usage and cost' })).toBeVisible()
    await page.mouse.move(720, 4)
    await expect(rail).toHaveAttribute('data-expanded', 'false')
    await shot('insights')
    await page.getByRole('button', { name: '← Back to the board' }).click()
    await expect(page.locator('[data-lane]').first()).toBeVisible()

    // 13. Last, the fleet's limits on the smaller board: room for one agent, so a new start is Queued, then the usage limit.
    await focus(page, 'field-notes')
    await invoke(page, 'settings.setMaxAgents', 1)
    await invoke(page, 'agent.start', id('field-notes#3'))
    await until('field-notes #3 is queued', async () => (await ticketOf('field-notes#3')).state.queuePosition === 1)
    await invoke(page, 'agent.send', id('field-notes#2'), 'Go ahead with the plan.')
    await expect(page.getByText(/Usage limit reached/).first()).toBeVisible({ timeout: 30_000 })
    await shot('usage-cap')

    // For the guide: the Permissions page, with a few rules. Every marketing scene is taken, so the usage limit is lifted:
    // #4's agent carries on, and everything its resumed script asks for is always allowed.
    await invoke(page, 'settings.setMaxAgents', 10)
    await invoke(page, 'usage.resumeNow')
    await focus(page, 'acme-web')
    for (let i = 0; i < 4; i++) {
      await until('#4 asks', async () => (await ticketOf('acme-web#4')).pendingDecisions.length === 1)
      const asked = (await ticketOf('acme-web#4')).pendingDecisions[0]!.id
      await invoke(page, 'decision.answer', asked, { kind: 'permission', choice: 'always_allow' }, 'board')
      await until('the answer is taken', async () => (await ticketOf('acme-web#4')).pendingDecisions.every((d) => d.id !== asked))
    }
    await rail.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Permissions' }).click()
    await expect(settings.getByRole('table', { name: 'WebFetch rules' })).toBeVisible()
    await page.mouse.move(720, 4)
    await blur()
    await square(settings)
    // The dialog down to its last table and out to its right edge: the rest of it is empty.
    await shot('guide-permissions', async () => {
      const dialog = await boxOf(settings)
      const last = await boxOf(settings.getByRole('table').last())
      const nav = await boxOf(settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button').last())
      return { ...dialog, width: last.x + last.width + 24 - dialog.x, height: Math.max(last.y + last.height, nav.y + nav.height) + 24 - dialog.y }
    })
  } finally {
    await app?.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // A temp folder left behind is harmless.
    }
  }

  // Encoded only once the app is closed, from what was captured.
  const guideOnly = shot!.taken.filter((slug) => slug.startsWith('guide-'))
  await encode(shot!.taken.filter((slug) => !guideOnly.includes(slug)), 'board')
  await encodeGuide(['board', 'ticket-lineup', 'merge', ...guideOnly])
  checkSizes()
})

async function focus(page: Page, name: string): Promise<void> {
  const rail = page.getByRole('navigation', { name: 'Workspaces' })
  await rail.getByRole('button', { name: new RegExp(`^${name}`) }).click()
  await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible()
  // Off the rail, so it closes again.
  await page.mouse.move(720, 4)
  await expect(rail).toHaveAttribute('data-expanded', 'false')
}

async function openTicket(page: Page, title: string): Promise<void> {
  if (!(await page.getByRole('heading', { name: title }).isVisible())) {
    if (await page.getByRole('main').getByRole('button', { name: /← .* board$/ }).isVisible()) await backToBoard(page)
    await page.getByRole('button', { name: new RegExp(escape(title)) }).first().click()
  }
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
}

async function boxOf(locator: Locator): Promise<Clip> {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box!
}

/** Squares a dialog's corners, so that a capture cropped to it shows none of what is behind. */
async function square(dialog: Locator): Promise<void> {
  await dialog.evaluate((el) => (el as HTMLElement).style.setProperty('border-radius', '0'))
}

/** `box` with `by` pixels more on every side. */
function pad(box: Clip, by: number): Clip {
  return { x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by }
}

async function backToBoard(page: Page): Promise<void> {
  await page.getByRole('main').getByRole('button', { name: /← .* board$/ }).click()
  await expect(page.locator('[data-lane]').first()).toBeVisible()
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The date `days` from today, as the date inputs write it (YYYY-MM-DD, local). */
function isoDay(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** `days` from today at `hour` o'clock, as ISO. */
function daysFromNow(days: number, hour: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  d.setHours(hour, 0, 0, 0)
  return d.toISOString()
}

/** Next Monday (at least two days away) at 09:00, as ISO. */
function nextMonday(): string {
  const d = new Date()
  d.setDate(d.getDate() + 2)
  while (d.getDay() !== 1) d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return d.toISOString()
}

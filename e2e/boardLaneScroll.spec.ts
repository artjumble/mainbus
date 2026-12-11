import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { expectFullHeightLanes, makeRepo, useTheme } from './artboardHelpers'

/**
 * Every lane is the same height and its list scrolls on its own, so with Backlog expanded and scrolled to its last
 * card, that card can be dragged into Ready (which stays in sight), and holding a card near a lane's top or bottom edge
 * scrolls that lane. At 1280x800 and a large window, in a light and a dark theme. FakeRuntime, a temporary MAINBUS_HOME
 * and a throwaway repo.
 */

const root = path.resolve(import.meta.dirname, '..')
const THEMES = ['light', 'night-owl'] as const
const SIZES = [
  { name: '1280x800', env: null },
  { name: 'large', env: '1920x1080' }
] as const
const BACKLOG_CARDS = 24

const invoke = <T = { id: string }>(page: Page, command: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ([c, a]) =>
      (globalThis as unknown as { mainbus: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }).mainbus.invoke(
        c as string,
        ...(a as unknown[])
      ) as Promise<T>,
    [command, args] as const
  )

async function withBoard(size: (typeof SIZES)[number], theme: (typeof THEMES)[number], body: (page: Page) => Promise<void>): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
  let app: ElectronApplication | undefined
  try {
    const repo = makeRepo(tmp, 'repo')
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    delete env['ELECTRON_RUN_AS_NODE']
    app = await electron.launch({
      args: ['.'],
      cwd: root,
      env: {
        ...env,
        MAINBUS_HOME: path.join(tmp, 'home'),
        MAINBUS_RUNTIME: 'fake:e2e/fixtures/needs-you-column-by-role.json',
        MAINBUS_TEST_REPO: repo,
        ...(size.env ? { MAINBUS_TEST_WINDOW_SIZE: size.env } : {})
      }
    })
    const page = await app.firstWindow()
    await addWorkspace(page)
    await useTheme(page, theme)
    await body(page)
  } finally {
    await app?.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // A temp folder left behind is harmless.
    }
  }
}

const lane = (page: Page, name: string): Locator => page.getByRole('region', { name, exact: true })
const listOf = (page: Page, name: string): Locator => lane(page, name).locator('[data-lane-scroll]')

/** Backlog holds many tickets, expanded, and Ready one. */
async function fill(page: Page): Promise<void> {
  for (let i = 1; i <= BACKLOG_CARDS; i++) await invoke(page, 'ticket.create', { title: `Backlog card ${i}`, intent: `Backlog card ${i}`, spec: '', criteria: [], labels: [], column: 'backlog' })
  await invoke(page, 'ticket.create', { title: 'Ready card', intent: 'Ready card', spec: '', criteria: [], labels: [], column: 'ready' })
  await expect(lane(page, 'Backlog').getByTestId('column-count')).toHaveText(String(BACKLOG_CARDS))
  await lane(page, 'Backlog').getByRole('button', { name: /^Show \d+ more$/ }).click()
  await expect(lane(page, 'Backlog').getByRole('button', { name: 'Show fewer' })).toBeVisible()
  const backlog = listOf(page, 'Backlog')
  await expect.poll(() => backlog.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100)
}

const mainScrollTop = (page: Page): Promise<number> => page.getByTestId('main-scroll').evaluate((el) => el.scrollTop)

for (const size of SIZES) {
  for (const theme of THEMES) {
    test(`the last card of a long Backlog scrolls to the bottom and drags into Ready, which stays in sight (${size.name}, ${theme})`, async () => {
      await withBoard(size, theme, async (page) => {
        await fill(page)
        await expectFullHeightLanes(page)
        const backlog = listOf(page, 'Backlog')
        await backlog.evaluate((el) => el.scrollTo(0, el.scrollHeight))
        const last = lane(page, 'Backlog').getByRole('button', { name: new RegExp(`Backlog card ${BACKLOG_CARDS}\\b`) })
        await expect(last).toBeInViewport()
        await expect(lane(page, 'Ready')).toBeInViewport({ ratio: 1 })
        expect(await mainScrollTop(page)).toBe(0)

        const from = (await last.boundingBox())!
        const ready = (await lane(page, 'Ready').boundingBox())!
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
        await page.mouse.down()
        await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 5 })
        await page.mouse.move(ready.x + ready.width / 2, ready.y + 120, { steps: 15 })
        // The lanes are in sight the whole time, and the page hasn't scrolled.
        await expect(lane(page, 'Ready')).toBeInViewport({ ratio: 1 })
        expect(await mainScrollTop(page)).toBe(0)
        await page.mouse.up()
        await expect(lane(page, 'Ready').getByRole('button', { name: new RegExp(`Backlog card ${BACKLOG_CARDS}\\b`) })).toBeVisible()
        expect(await mainScrollTop(page)).toBe(0)
      })
    })
  }
}

test('holding a card near a lane\'s bottom or top edge scrolls that lane', async () => {
  await withBoard(SIZES[0], 'light', async (page) => {
    await fill(page)
    const backlog = listOf(page, 'Backlog')
    await backlog.evaluate((el) => el.scrollTo(0, 0))

    // The Ready card, held near Backlog's bottom edge: Backlog scrolls down.
    const card = lane(page, 'Ready').getByRole('button', { name: /Ready card/ })
    const from = (await card.boundingBox())!
    const box = (await backlog.boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 5 })
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 16, { steps: 15 })
    await expect.poll(() => backlog.evaluate((el) => el.scrollTop)).toBeGreaterThan(50)
    // Near the top edge, it scrolls back up.
    const down = await backlog.evaluate((el) => el.scrollTop)
    await page.mouse.move(box.x + box.width / 2, box.y + 16, { steps: 15 })
    await expect.poll(() => backlog.evaluate((el) => el.scrollTop)).toBeLessThan(down)
    expect(await mainScrollTop(page)).toBe(0)
    await page.mouse.up()
    await expect(lane(page, 'Backlog').getByRole('button', { name: /Ready card/ })).toBeVisible()
  })
})

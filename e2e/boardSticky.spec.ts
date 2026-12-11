/// <reference lib="dom" />
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { createTicket, makeRepo } from './artboardHelpers'

/**
 * The header (search, Unattended, New ticket) and the column titles stay at the top: the page doesn't scroll, each
 * lane's list does, under its title, and a card scrolled into view isn't under the title. FakeRuntime, a temporary
 * MAINBUS_HOME and a throwaway repo.
 */

const root = path.resolve(import.meta.dirname, '..')
const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true })

test('on the empty board every column title and count lines up on one line', async () => {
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
        MAINBUS_TEST_REPO: repo
      }
    })
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 640))
    await addWorkspace(page)
    // The placeholder lanes are aria-hidden, so read them from the DOM: the vertical centre of each count, and of each title.
    await expect(page.locator('[data-lane]')).toHaveCount(4)
    const centres = await page.evaluate(() => {
      const mid = (el: Element): number => {
        const b = el.getBoundingClientRect()
        return b.top + b.height / 2
      }
      return Array.from(document.querySelectorAll('[data-lane]')).flatMap((lane) => {
        const count = lane.querySelector('[data-testid="column-count"]')
        const horizontal = lane.querySelector('h3')?.style.writingMode !== 'vertical-rl'
        const h3 = lane.querySelector('h3')
        return [count ? mid(count) : null, horizontal && h3 ? mid(h3) : null].filter((y): y is number => y !== null)
      })
    })
    expect(centres.length).toBeGreaterThanOrEqual(8)
    for (const y of centres) expect(Math.abs(y - centres[0]!)).toBeLessThanOrEqual(1)
    // Tighter than the line above: the counts' tops must agree to the sub-pixel, so a 1 px offset shows.
    const tops = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-lane] [data-testid="column-count"]')).map(
        (el) => el.getBoundingClientRect().top
      )
    )
    expect(tops).toHaveLength(4)
    for (const y of tops) expect(Math.abs(y - tops[0]!)).toBeLessThan(0.5)
  } finally {
    await app?.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // A temp folder left behind is harmless.
    }
  }
})

test('the header and the column titles stay at the top while a lane scrolls, and a focused card is not under the title', async () => {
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
        MAINBUS_TEST_REPO: repo
      }
    })
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 640))
    await addWorkspace(page)
    for (let i = 1; i <= 8; i++) await createTicket(page, { title: `Sticky card ${i}` })
    await expect(column(page, 'Backlog').getByTestId('column-count')).toHaveText('8')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // Backlog shows five cards: creating the sixth opened the rest, so the lane is tall.
    await expect(column(page, 'Backlog').getByRole('button', { name: 'Show fewer' })).toBeVisible()

    const scroller = page.getByTestId('main-scroll')
    const header = page.getByTestId('board-header')
    const list = column(page, 'Backlog').locator('[data-lane-scroll]')
    const title = column(page, 'Backlog').getByRole('heading', { name: 'Backlog' })
    await expect.poll(() => list.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(50)
    await list.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(50)

    // The page itself stays put: the header and every title are in sight, each title in line with its count.
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0)
    await expect(page.getByRole('textbox', { name: 'Search tickets' })).toBeInViewport()
    await expect(page.getByRole('button', { name: 'New ticket' })).toBeInViewport()
    const h = (await header.boundingBox())!
    const t = (await title.boundingBox())!
    expect(t.y).toBeGreaterThanOrEqual(h.y + h.height - 1)
    const centre = async (loc: ReturnType<Page['locator']>): Promise<number> => {
      const b = (await loc.boundingBox())!
      return b.y + b.height / 2
    }
    for (const name of ['Backlog', 'Ready', 'In progress', 'Review']) {
      await expect(column(page, name).getByRole('heading', { name })).toBeInViewport()
      const heading = await centre(column(page, name).getByRole('heading', { name }))
      const count = await centre(column(page, name).getByTestId('column-count'))
      expect(Math.abs(heading - count)).toBeLessThanOrEqual(1)
    }

    // A card focused from below stops under the title, not behind it.
    const first = column(page, 'Backlog').getByRole('button', { name: /Sticky card 1/ })
    await first.focus()
    await expect(first).toBeInViewport()
    const cardBox = (await first.boundingBox())!
    const titleBox = (await title.boundingBox())!
    expect(cardBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1)
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0)

    // Dragging the last card to Ready still moves it.
    await list.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    const last = column(page, 'Backlog').getByRole('button', { name: /Sticky card 8/ })
    const from = (await last.boundingBox())!
    const ready = (await column(page, 'Ready').boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 5 })
    await page.mouse.move(ready.x + ready.width / 2, ready.y + 120, { steps: 15 })
    await page.mouse.up()
    await expect(column(page, 'Ready').getByRole('button', { name: /Sticky card 8/ })).toBeVisible()
  } finally {
    await app?.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // A temp folder left behind is harmless.
    }
  }
})

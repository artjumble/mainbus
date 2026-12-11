/// <reference lib="dom" />
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { createTicket, expectFullHeightLanes, makeRepo } from './artboardHelpers'

/**
 * The board's lanes are all the same height, down to the bottom of the board area, and take a drop anywhere in the
 * track; a long lane's list scrolls on its own, not the page. FakeRuntime, a temporary MAINBUS_HOME and a throwaway repo; never the
 * user's board or data home.
 */

const root = path.resolve(import.meta.dirname, '..')
const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true })

async function withBoard(size: { width: number; height: number }, body: (page: Page) => Promise<void>): Promise<void> {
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
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [size.width, size.height])
    await addWorkspace(page)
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

test('a card dropped low in a lane with few cards moves to that lane', async () => {
  await withBoard({ width: 1440, height: 960 }, async (page) => {
    await createTicket(page, { title: 'Drop me low' })
    const card = column(page, 'Backlog').getByRole('button', { name: /Drop me low/ })
    await expect(card).toBeVisible()
    // The dialog gone, and the columns still (they move as the panel settles), before pressing the card.
    await expect(page.getByRole('dialog')).toHaveCount(0)
    let last: string | undefined
    await expect
      .poll(async () => {
        const box = JSON.stringify(await column(page, 'Ready').boundingBox())
        const still = box === last
        last = box
        return still
      })
      .toBe(true)
    const { board } = await expectFullHeightLanes(page)

    // Near the lane's bottom, far below anything in it (Ready has only its placeholder).
    const ready = (await column(page, 'Ready').boundingBox())!
    const placeholder = (await column(page, 'Ready').getByText('Drop a ticket here to queue it').boundingBox())!
    const from = (await card.boundingBox())!
    const to = { x: ready.x + ready.width / 2, y: board.bottom - 20 }
    expect(to.y).toBeGreaterThan(placeholder.y + placeholder.height + 300)
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 5 })
    await page.mouse.move(to.x, to.y, { steps: 15 })
    await page.screenshot({ path: test.info().outputPath('dragging-low.png') })
    // The lane runs down to where the card is, so the drop lands in it.
    expect((await column(page, 'Ready').boundingBox())!.height).toBeGreaterThan(to.y - ready.y)
    // Highlighted while the card is over it.
    await expect(column(page, 'Ready')).toHaveCSS('background-color', await laneTint(page, '--mantine-color-working-0'))
    await page.mouse.up()
    await expect(column(page, 'Ready').getByRole('button', { name: /Drop me low/ })).toBeVisible()
    await expect(column(page, 'Backlog').getByRole('button', { name: /Drop me low/ })).toHaveCount(0)
    await expect(column(page, 'Ready')).toHaveCSS('background-color', await laneTint(page, '--mainbus-surface-sunken'))
  })
})

test('a lane with more cards than fit scrolls its own list, and the lanes and the page keep their height', async () => {
  await withBoard({ width: 1440, height: 640 }, async (page) => {
    for (let i = 1; i <= 8; i++) await createTicket(page, { title: `Card number ${i}`, column: 'ready' })
    await expect(column(page, 'Ready').getByTestId('column-count')).toHaveText('8')
    const before = await expectFullHeightLanes(page)
    const scroll = await page.evaluate(() => {
      const list = document.getElementById('column-ready')!.closest('section')!.querySelector('[data-lane-scroll]')!
      const doc = document.querySelector('[data-testid="main-scroll"]')!
      return { list: list.scrollHeight - list.clientHeight, page: doc.scrollHeight - doc.clientHeight }
    })
    expect(scroll.list).toBeGreaterThan(50)
    expect(scroll.page).toBeLessThanOrEqual(1)
    // Scrolled to the last card, its title is still in sight and the lanes keep their height.
    const last = column(page, 'Ready').getByRole('button', { name: /Card number/ }).last()
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport()
    await expect(column(page, 'Ready').getByRole('heading', { name: 'Ready' })).toBeInViewport()
    const after = await expectFullHeightLanes(page)
    expect(after.board.top).toBeCloseTo(before.board.top, 0)
  })
})

/** The colour a CSS variable resolves to, as getComputedStyle reports a background. */
function laneTint(page: Page, variable: string): Promise<string> {
  return page.evaluate((v) => {
    const probe = document.createElement('div')
    probe.style.backgroundColor = `var(${v})`
    document.body.appendChild(probe)
    const color = getComputedStyle(probe).backgroundColor
    probe.remove()
    return color
  }, variable)
}

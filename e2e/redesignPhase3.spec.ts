import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { laneLayout, makeRepo, useTheme } from './artboardHelpers'
import { expectNoAxeViolations } from './axe'
import { doneLink } from './doneHelpers'

/**
 * Redesign phase 3, the board layout: two header rows (name, path, fleet text, Unattended, New ticket; then search and
 * All / Mine / Agents'), lanes that end at their content (an empty one is 120 px with a hint, Backlog stops at five
 * cards), the `Done N · Archive N` link, and the 64 px rail of 40 px tiles with a ring and a count badge. At 1280x800
 * and a large window, in a light and a dark theme. FakeRuntime, a temporary MAINBUS_HOME and a throwaway repo.
 */

const root = path.resolve(import.meta.dirname, '..')
const THEMES = ['light', 'night-owl'] as const
const SIZES = [
  { name: '1280x800', env: null },
  { name: 'large', env: '1920x1080' }
] as const

const invoke = <T = { id: string }>(page: Page, command: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ([c, a]) =>
      (globalThis as unknown as { mainbus: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }).mainbus.invoke(
        c as string,
        ...(a as unknown[])
      ) as Promise<T>,
    [command, args] as const
  )

async function expectNoSideScroll(page: Page): Promise<void> {
  const over = await page.evaluate(() => {
    const main = document.querySelector('[data-testid="main-scroll"]') as HTMLElement | null
    return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: main ? main.scrollWidth - main.clientWidth : 0 }
  })
  expect(over).toEqual({ page: 0, main: 0 })
}

const rectOf = async (loc: ReturnType<Page['locator']>): Promise<{ x: number; y: number; width: number; height: number }> => (await loc.boundingBox())!

for (const size of SIZES) {
  for (const theme of THEMES) {
    test(`the board layout: header rows, content-sized lanes, the Done link and the rail tiles (${size.name}, ${theme})`, async () => {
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
            MAINBUS_RUNTIME: 'fake:e2e/fixtures/needs-you-inbox-by-role.json',
            MAINBUS_TEST_REPO: repo,
            ...(size.env ? { MAINBUS_TEST_WINDOW_SIZE: size.env } : {})
          }
        })
        const page = await app.firstWindow()
        await addWorkspace(page)
        await useTheme(page, theme)
        // The OS may clamp a large window to its screen: everything is measured against the width the page really has.
        const innerWidth = await page.evaluate(() => window.innerWidth)
        if (size.env) test.info().annotations.push({ type: 'window', description: `large asked, innerWidth ${innerWidth}` })
        else expect(innerWidth).toBeGreaterThanOrEqual(1200)
        const column = (name: string) => page.getByRole('region', { name, exact: true })

        // Seven Backlog tickets, and one of the user's own, which goes Review → Done by its menu.
        for (let i = 1; i <= 7; i++) await invoke(page, 'ticket.create', { title: `Backlog card ${i}`, intent: `Backlog card ${i}`, spec: '', criteria: [], labels: [], column: 'backlog' })
        const mine = await invoke(page, 'ticket.create', { title: 'Mine to finish', intent: 'Mine to finish', spec: '', criteria: [], labels: [], column: 'ready' })
        await invoke(page, 'ticket.setOwner', mine.id, 'human')
        await expect(column('Backlog').getByTestId('column-count')).toHaveText('7')

        // Header row 1: the name and path, the fleet text, Unattended with its second line, New ticket.
        const header = page.getByTestId('board-header')
        const row1 = page.getByTestId('board-header-main')
        const row2 = page.getByTestId('board-filter-row')
        await expect(row1.getByRole('heading', { level: 2, name: 'repo' })).toBeVisible()
        await expect(row1.getByText(path.join(tmp, 'repo'))).toBeVisible()
        await expect(page.locator('[data-fleet]')).toHaveText(/^\d+ working · \d+ idle$/)
        await expect(page.getByTestId('unattended-status')).toHaveText('Starts Ready tickets, approves low-risk prompts')
        // Header row 2: the search box (about 280 px), then All / Mine / Agents'.
        const search = page.getByRole('textbox', { name: 'Search tickets' })
        await expect(row2).toBeVisible()
        const r1 = await rectOf(row1)
        const r2 = await rectOf(row2)
        expect(r2.y).toBeGreaterThanOrEqual(r1.y + r1.height - 1)
        const s = await rectOf(search)
        expect(Math.abs(s.width - 280)).toBeLessThanOrEqual(4)
        const seg = await rectOf(page.getByRole('radiogroup', { name: 'Show tickets' }).or(page.getByRole('group', { name: 'Show tickets' })).first())
        expect(seg.x).toBeGreaterThanOrEqual(s.x + s.width - 1)
        expect(Math.abs(seg.y + seg.height / 2 - (s.y + s.height / 2))).toBeLessThanOrEqual(6)
        // Both are drawn about 32 px tall and level with each other, and the search box keeps its 44 px pointer target
        // (the input itself; its frame is the wrapper's ::before).
        expect(s.height).toBeGreaterThanOrEqual(44)
        expect(Math.abs(seg.height - 32)).toBeLessThanOrEqual(2)
        const frame = await search.evaluate((el) => {
          const r = el.parentElement!.getBoundingClientRect()
          const f = getComputedStyle(el.parentElement!, '::before')
          return { top: r.top + parseFloat(f.top), height: parseFloat(f.height) }
        })
        expect(Math.abs(frame.height - 32)).toBeLessThanOrEqual(2)
        expect(Math.abs(frame.top - seg.y)).toBeLessThanOrEqual(2)
        // The hit area takes no room: the row is as tall as the controls.
        expect(Math.abs((await rectOf(row2)).height - 32)).toBeLessThanOrEqual(2)
        await expect(row2.getByText('All', { exact: true })).toBeVisible()
        await expect(row2.getByText('Mine', { exact: true })).toBeVisible()
        await expect(row2.getByText("Agents'", { exact: true })).toBeVisible()
        // The controls of row 1 don't overlap, and nothing scrolls sideways.
        const boxes = [
          await rectOf(row1.getByRole('heading', { level: 2 })),
          await rectOf(page.locator('[data-fleet]')),
          await rectOf(row1.getByRole('switch', { name: 'Unattended' })),
          await rectOf(page.getByTestId('unattended-status')),
          await rectOf(row1.getByRole('button', { name: 'New ticket' }))
        ]
        const leftToRight = boxes.filter((_, i) => i !== 2).sort((a, b) => a.x - b.x)
        for (let i = 1; i < leftToRight.length; i++) expect(leftToRight[i]!.x).toBeGreaterThanOrEqual(leftToRight[i - 1]!.x + leftToRight[i - 1]!.width - 1)
        expect(boxes[4]!.x + boxes[4]!.width).toBeLessThanOrEqual(innerWidth)
        await expectNoSideScroll(page)
        expect((await rectOf(header)).width).toBeLessThanOrEqual(innerWidth)

        // Lanes: an empty one is 120 px with its hint; each ends at its content, not at the window's bottom.
        for (const [name, hint] of [
          ['In progress', 'Drop a ticket here to start it'],
          ['Review', 'Finished work waits here for you']
        ] as const) {
          await expect(column(name).getByText(hint)).toBeVisible()
          expect(Math.abs((await rectOf(column(name))).width - 120)).toBeLessThanOrEqual(1)
        }
        const layout = await laneLayout(page)
        expect(layout.lanes).toHaveLength(4)
        expect(layout.lanes[2]!.bottom).toBeLessThan(layout.board.bottom - 100)

        // Backlog: five cards, then Show 2 more.
        await expect(column('Backlog').getByRole('button', { name: /^Backlog card/ })).toHaveCount(5)
        await expect(column('Backlog').getByRole('button', { name: 'Show 2 more' })).toBeVisible()
        await page.screenshot({ path: test.info().outputPath(`board-${size.name}-${theme}.png`) })

        // Move to Review, then to Done, by the card menu: the link reads Done 1 · Archive 0 and opens Finished tickets.
        await column('Ready').getByRole('button', { name: /Mine to finish/ }).click({ button: 'right' })
        await page.getByRole('menuitem', { name: 'Move to Review', exact: true }).click()
        await expect(column('Review').getByText('Mine to finish')).toBeVisible()
        await expect(doneLink(page)).toHaveCount(0)
        await column('Review').getByRole('button', { name: /Mine to finish/ }).click({ button: 'right' })
        await page.getByRole('menuitem', { name: 'Move to Done', exact: true }).click()
        await expect(column('Review').getByText('Mine to finish')).toHaveCount(0)
        await expect(doneLink(page)).toHaveText('Done 1 · Archive 0')
        // Even in the empty 120 px Review lane the link wraps rather than being clipped.
        const link = await rectOf(doneLink(page))
        const lane = await rectOf(column('Review'))
        expect(link.x + link.width).toBeLessThanOrEqual(lane.x + lane.width + 0.5)
        expect(await doneLink(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await expect.poll(() => page.evaluate(() => document.activeElement?.hasAttribute('data-done-link'))).toBe(true)
        // Searching for it offers a link that opens it.
        await search.fill('Mine to finish')
        await page.getByTestId('done-hint').getByRole('button', { name: /Mine to finish/ }).click()
        await expect(page.getByRole('heading', { name: 'Mine to finish', level: 2 })).toBeVisible()
        await page.getByRole('button', { name: /^← .* board$/ }).click()
        await page.getByRole('button', { name: 'Clear search' }).click()
        await doneLink(page).click()
        await expect(page.getByRole('heading', { name: 'Finished tickets', level: 2 })).toBeVisible()
        await page.getByRole('button', { name: /^← .* board$/ }).click()

        // The rail: 64 px, 40 px tiles, a ring on the selected one, and an orange count after a permission prompt.
        const rail = page.getByRole('navigation', { name: 'Workspaces' })
        // The 64 px navbar, less its 1 px border.
        await expect.poll(async () => Math.round((await rectOf(rail)).width)).toBeGreaterThanOrEqual(63)
        expect((await rectOf(rail)).width).toBeLessThanOrEqual(64)
        const tile = rail.locator('[data-initials]').first()
        const t = await rectOf(tile)
        expect(Math.round(t.width)).toBe(40)
        expect(Math.round(t.height)).toBe(40)
        await expect(tile).not.toHaveCSS('box-shadow', 'none')
        for (const name of ['Add workspace', 'Insights', 'Settings']) expect((await rectOf(rail.getByRole('button', { name }))).height).toBeGreaterThanOrEqual(44)
        // Collapsed, each label sits under its icon.
        for (const name of ['Add workspace', 'Insights', 'Settings']) {
          const button = rail.getByRole('button', { name })
          const icon = await rectOf(button.locator('svg'))
          const label = await rectOf(button.locator('span[aria-hidden]'))
          expect(label.y).toBeGreaterThanOrEqual(icon.y + icon.height - 1)
          expect(label.x + label.width).toBeLessThanOrEqual((await rectOf(rail)).x + (await rectOf(rail)).width)
        }
        await expect(rail.getByRole('button', { name: 'Add workspace' })).toContainText('Add')
        await expect(rail.getByRole('button', { name: 'Settings' })).toContainText('Settings')

        // Ticket #1 is the one the fixture has ask for a permission when its first message arrives.
        await column('Backlog').getByRole('button', { name: /Backlog card 1$/ }).click()
        await page.getByRole('textbox', { name: /^Message the Planner/ }).fill('Please start')
        await page.getByRole('button', { name: 'Send and start' }).click()
        await expect(page.locator('[data-event="permission"]')).toContainText('git status --short')
        await page.getByRole('button', { name: /^← .* board$/ }).click()
        const badge = rail.locator('[data-needs-you]')
        await expect(badge).toHaveText('1')
        await expect(badge).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        // It agrees with the inbox.
        await expect(page.getByRole('region', { name: 'Needs you' }).getByRole('heading', { name: 'Needs you · 1' })).toBeVisible()
        await page.screenshot({ path: test.info().outputPath(`permission-${size.name}-${theme}.png`) })

        // Hovering opens the rail over the board, showing the name.
        await rail.hover()
        await expect(rail).toHaveAttribute('data-expanded', 'true')
        await expect.poll(async () => (await rectOf(rail)).width).toBeGreaterThan(150)
        await expect(rail).toContainText('repo')
        await page.mouse.move(innerWidth / 2, 300)
        await expect(rail).toHaveAttribute('data-expanded', 'false')

        await expectNoSideScroll(page)
        await expectNoAxeViolations(page, `board, ${size.name}, ${theme}`)
      } finally {
        await app?.close().catch(() => undefined)
        try {
          fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
        } catch {
          // A temp folder left behind is harmless.
        }
      }
    })
  }
}

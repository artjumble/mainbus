import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { makeRepo, useTheme } from './artboardHelpers'
import { expectNoAxeViolations } from './axe'
import { doneLink } from './doneHelpers'

const root = path.resolve(import.meta.dirname, '..')
const THEMES = ['light', 'night-owl'] as const

const invoke = <T = { id: string }>(page: Page, command: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ([c, a]) =>
      (globalThis as unknown as { mainbus: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }).mainbus.invoke(
        c as string,
        ...(a as unknown[])
      ) as Promise<T>,
    [command, args] as const
  )

// Redesign phase 7: Finished tickets. Tabs with counts, the filter row, the note, month groups, rows with Restore on
// hover or focus, and the selection bar. Sizes: the minimum window and a large one; two themes.
test('Finished tickets: tabs, filters, the note, month groups, Restore on hover and the selection bar', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
  let app: ElectronApplication | undefined
  try {
    const repo = makeRepo(tmp, 'web-app')
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    delete env['ELECTRON_RUN_AS_NODE']
    app = await electron.launch({
      args: ['.'],
      cwd: root,
      env: { ...env, MAINBUS_HOME: path.join(tmp, 'home'), MAINBUS_RUNTIME: 'fake:e2e/fixtures/handoff.json', MAINBUS_TEST_REPO: repo }
    })
    const page = await app.firstWindow()
    await addWorkspace(page)

    // Five Done tickets: two archived, one Won't do, one on the board with labels.
    const make = (title: string, labels: string[] = []): Promise<{ id: string }> =>
      invoke(page, 'ticket.create', { title, intent: title, spec: '', criteria: ['Proof'], labels, column: 'ready' })
    const finish = async (id: string): Promise<void> => {
      await invoke(page, 'ticket.move', id, 'done')
    }
    const a = await make('Fix the login form', ['ui'])
    const b = await make('Speed up search', ['perf'])
    const c = await make('Drop the old export')
    const d = await make('Write the guide', ['docs'])
    for (const t of [a, b, c, d]) await finish(t.id)
    await invoke(page, 'ticket.wontDo', c.id, { reason: 'Replaced by the new export' })
    await invoke(page, 'ticket.archive', [a.id, c.id])
    await expect(doneLink(page)).toHaveText('Done 2 · Archive 2')

    const sizes = [
      { name: '1280x800', width: 1280, height: 800 },
      { name: 'large', width: 1920, height: 1080 }
    ]
    for (const size of sizes) {
      const fit = await app.evaluate(({ BrowserWindow, screen }, [w, h]) => {
        const area = screen.getPrimaryDisplay().workAreaSize
        const width = Math.min(w!, area.width)
        const height = Math.min(h!, area.height)
        BrowserWindow.getAllWindows()[0]!.setContentSize(width, height)
        return { width, height }
      }, [size.width, size.height])
      for (const theme of THEMES) {
        await useTheme(page, theme)
        const where = `${size.name} (${fit.width}x${fit.height}), ${theme}`
        await doneLink(page).click()
        await expect(page.getByRole('heading', { name: 'Finished tickets', level: 2 }), where).toBeVisible()
        await expect(page.getByRole('tab', { name: 'On the board 2' })).toHaveAttribute('aria-selected', 'true')
        await expect(page.getByRole('tab', { name: 'Archived 2' })).toBeVisible()
        await expect(page.getByRole('tab', { name: 'All' })).toBeVisible()
        await expect(page.getByText('Archived tickets still count as done for blockers and usage')).toBeVisible()
        await expect(page.getByRole('heading', { level: 3 })).toHaveText(/^Finished in /)

        // The filter row is one row, with nothing scrolling sideways.
        const row = page.getByTestId('finished-filter-row')
        for (const name of ['Search finished tickets']) await expect(page.getByRole('textbox', { name })).toBeVisible()
        for (const name of ['Outcome: any', 'Kind: any', 'Label: any', 'Finished: any time']) await expect(row.getByRole('button', { name })).toBeVisible()
        const tops = await row.evaluate((el) => Array.from(el.children).map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2)))
        // At 1280 the main area is too narrow for six controls: the row wraps there, but never scrolls sideways.
        if (size.name === 'large') expect(new Set(tops).size, `the filter row is one row, ${where}`).toBe(1)
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        expect(over, where).toBe(0)

        // Restore shows on hover only, and only for archived rows.
        await page.getByRole('tab', { name: 'All' }).click()
        const restore = page.getByRole('button', { name: /^Restore #/ })
        await expect(restore).toHaveCount(2)
        const first = restore.first()
        await page.mouse.move(0, 0)
        await expect(first).toHaveCSS('opacity', '0')
        await first.locator('xpath=ancestor::li').hover()
        await expect(first).toHaveCSS('opacity', '1')

        // Every row has the same trailing slot, so the date column lines up between archived and on-board rows.
        const slotLefts = await page.locator('[data-finished-action-slot]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)))
        expect(slotLefts.length, where).toBeGreaterThan(2)
        expect(new Set(slotLefts).size, `the action slot lines up on every row, ${where}`).toBe(1)
        // Restore is keyboard reachable and shows on focus.
        await page.mouse.move(0, 0)
        await first.focus()
        await expect(first).toHaveCSS('opacity', '1')

        // The selection bar: an on-board row alone offers no Restore.
        await page.getByRole('checkbox', { name: /^Select #.* Write the guide$/ }).check()
        await expect(page.getByText('1 selected')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Restore to board' })).toHaveCount(0)
        await page.getByRole('checkbox', { name: /^Select #.* Fix the login form$/ }).check()
        await expect(page.getByRole('button', { name: 'Restore to board' })).toBeVisible()

        // The Outcome filter, then the 7-day date filter.
        await row.getByRole('button', { name: 'Outcome: any' }).click()
        await page.getByRole('menuitem', { name: "Won't do" }).click()
        await expect(page.getByRole('button', { name: /^#\d+ Drop the old export/ })).toBeVisible()
        await expect(page.getByRole('button', { name: /^#\d+ Write the guide/ })).toHaveCount(0)
        await row.getByRole('button', { name: 'Outcome: Won\'t do' }).click()
        await page.getByRole('menuitem', { name: 'Any' }).click()
        await row.getByRole('button', { name: 'Finished: any time' }).click()
        await page.getByRole('radio', { name: 'Last 7 days' }).click()
        await expect(row.getByRole('button', { name: 'Finished: last 7 days' })).toBeVisible()
        await expect(page.getByRole('button', { name: /^#\d+ Write the guide/ })).toBeVisible()

        // Settled, then axe and a screenshot.
        await page.waitForTimeout(500)
        await expectNoAxeViolations(page, `Finished tickets, ${where}`)
        await page.screenshot({ path: test.info().outputPath(`finished-${size.name}-${theme}.png`) })

        // Back to the board, with its filters forgotten for the next round.
        await page.getByRole('button', { name: /^← .* board$/ }).click()
        await expect(doneLink(page)).toBeVisible()
      }
    }
  } finally {
    await app?.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

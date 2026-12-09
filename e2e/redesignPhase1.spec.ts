import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { makeRepo, useTheme } from './artboardHelpers'
import { expectNoAxeViolations } from './axe'
import { chooseFromMore } from './ticketActions'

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

/** The old words and chips that must not show on any screen again. */
const GONE = [/\bPromote\b/, /Custom run/, /Source: Local/, /Run setup again/]

async function expectNoOldWords(page: Page): Promise<void> {
  const text = (await page.getByRole('main').innerText()) + (await page.locator('body').innerText())
  for (const word of GONE) expect(text).not.toMatch(word)
}

async function expectNoSideScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

/** Every card's meta line, and its state phrase, reads at 4.5:1 or better against what is behind it (a blocked card has its own fill). */
async function expectCardMetaContrast(page: Page, where: string): Promise<void> {
  const ratios = await page.evaluate(() => {
    const parse = (c: string): [number, number, number, number] => {
      const m = c.match(/[\d.]+/g)!.map(Number)
      return [m[0]!, m[1]!, m[2]!, m[3] ?? 1]
    }
    const lum = ([r, g, b]: number[]): number => {
      const f = (v: number): number => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!)
    }
    const backdrop = (el: Element): [number, number, number, number] => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor)
        if (c[3] > 0.99) return c
      }
      return [255, 255, 255, 1]
    }
    return Array.from(document.querySelectorAll('[data-ticket-card] [data-card-meta], [data-ticket-card] [data-card-phrase]')).map((el) => {
      const fg = parse(getComputedStyle(el).color)
      const bg = backdrop(el)
      const [a, b] = [lum(fg), lum(bg)]
      return { text: el.textContent, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }
    })
  })
  expect(ratios.length, `card meta lines, ${where}`).toBeGreaterThan(0)
  for (const r of ratios) expect(r.ratio, `"${r.text}" on ${where}`).toBeGreaterThanOrEqual(4.5)
}

// Redesign phase 1: the cards' meta line and the ticket page's one-primary-action header, at the minimum window and a large one, in a light and a dark theme.
test('cards have a meta line with blocked and human styles; the ticket page has one primary action and More, in two sizes and two themes', async () => {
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
      env: { ...env, MAINBUS_HOME: path.join(tmp, 'home'), MAINBUS_RUNTIME: 'fake:e2e/fixtures/ask-then-handoff-by-role.json', MAINBUS_TEST_REPO: repo }
    })
    const page = await app.firstWindow()
    await addWorkspace(page)

    const make = (title: string, column = 'ready'): Promise<{ id: string }> =>
      invoke(page, 'ticket.create', { title, intent: title, spec: '', criteria: ['Proof'], labels: [], column })
    const first = await make('Build the API')
    const second = await make('Use the API')
    await invoke(page, 'ticket.setBlockedBy', second.id, [first.id])
    const mine = await make('Write the post')
    await invoke(page, 'ticket.setOwner', mine.id, 'human')

    const sizes = [
      { name: '1280x800', width: 1280, height: 800 },
      { name: 'large', width: 1920, height: 1080 }
    ]
    for (const size of sizes) {
      // A large window is capped to the screen's work area.
      const fit = await app.evaluate(({ BrowserWindow, screen }, [w, h]) => {
        const area = screen.getPrimaryDisplay().workAreaSize
        const width = Math.min(w!, area.width)
        const height = Math.min(h!, area.height)
        BrowserWindow.getAllWindows()[0]!.setContentSize(width, height)
        return { width, height }
      }, [size.width, size.height])
      for (const theme of THEMES) {
        const where = `${size.name} (${fit.width}x${fit.height}), ${theme}`
        await useTheme(page, theme)

        // The board.
        const blocked = page.locator(`[data-ticket-card="${second.id}"]`)
        await expect(blocked).toBeVisible()
        await expect(blocked.locator('[data-card-meta]')).toHaveText(/^#2 · Change · Waits on #1$/)
        await expect(blocked.locator('[data-card-phrase] svg')).toBeVisible()
        expect(await blocked.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('dashed')
        const human = page.locator(`[data-ticket-card="${mine.id}"]`)
        await expect(human.locator('[data-card-meta]')).toHaveText(/^#3 · Change · Yours to do$/)
        await expect(page.locator(`[data-ticket-card="${first.id}"] [data-card-meta]`)).toHaveText(/^#1 · Change$/)
        await expect(page.getByText('Not started')).toHaveCount(0)
        await expectNoOldWords(page)
        await expectNoSideScroll(page)
        await expectCardMetaContrast(page, where)

        // A ticket that can start: Start is the one filled button; More lists Delete… last.
        await page.getByRole('button', { name: 'Build the API' }).click()
        await expect(page.getByRole('heading', { name: 'Build the API' })).toBeVisible()
        await expectNoOldWords(page)
        await expectNoSideScroll(page)
        const actions = page.locator('[data-ticket-actions]')
        // Nobody has worked on it: the panel in place of the thread offers Start and Run settings, so the header has only More.
        await expect(actions.getByRole('button')).toHaveText(['More'])
        await expect(page.locator('[data-nobody-working]').getByRole('button', { name: 'Start', exact: true })).toBeVisible()
        expect(await actions.locator('button[data-variant="filled"]').count()).toBeLessThanOrEqual(1)
        const title = await page.getByRole('heading', { name: 'Build the API' }).boundingBox()
        const more = await actions.getByRole('button', { name: 'More' }).boundingBox()
        expect(title!.x + title!.width).toBeLessThanOrEqual(more!.x + 1)
        await page.getByRole('button', { name: 'More', exact: true }).click()
        await expect(page.getByRole('menuitem', { name: 'Delete…' })).toBeVisible()
        const items = await page.getByRole('menuitem').allInnerTexts()
        expect(items.at(-1)).toMatch(/^Delete…/)
        // The menu fades in; floating surfaces are outside the landmarks, so only the rules that apply to them (Mantine's own focus sentinel in every menu fails aria-required-children, so that one is left out).
        await expect(page.getByRole('menu')).toHaveCSS('opacity', '1')
        await expectNoAxeViolations(page, `a ticket page with More open, ${where}`, ['color-contrast', 'label-content-name-mismatch'])
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: /^← .* board$/ }).click()
      }
    }

    // The human-owned ticket's page: no primary action; More has Move to… (with Owner), Hold and Delete….
    await page.getByRole('button', { name: /yours: Write the post/ }).click()
    await expect(page.locator('[data-ticket-actions]').getByRole('button')).toHaveText(['More'])
    await chooseFromMore(page, 'Move to…')
    await expect(page.getByRole('menuitem', { name: 'Mine' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Hand to agents' })).toBeVisible()
  } finally {
    await app?.close().catch(() => undefined)
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { makeRepo, useTheme } from './artboardHelpers'
import { expectNoAxeViolations } from './axe'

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

// Redesign phase 6: the New ticket dialog. Two switches with help, two required fields, More options with chips, and the
// Create and Create and start buttons. Sizes: the minimum window and a large one; two themes.
test('the New ticket dialog: switches, required fields, More options and the two create buttons', async () => {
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
    const column = (name: string) => page.getByRole('region', { name, exact: true })
    const dialog = page.getByRole('dialog', { name: /New ticket/ })
    const more = dialog.getByRole('button', { name: 'More options', exact: true })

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
        await page.getByRole('button', { name: 'New ticket' }).first().click()
        await expect(dialog.getByText('New ticket in web-app'), where).toBeVisible()
        await expect(dialog.getByText('Who does it')).toBeVisible()
        await expect(dialog.getByText('What kind')).toBeVisible()
        await expect(dialog.getByText('Agents work it through the lineup')).toBeVisible()
        await expect(dialog.getByText(/change code on the ticket's own branch/)).toBeVisible()
        await expect(dialog.getByText('Kept exactly as you write it. Agents read this first.')).toBeVisible()
        await expect(more).toHaveAttribute('aria-expanded', 'false')
        await expect(dialog.getByRole('button', { name: 'Column: Backlog' })).toBeVisible()
        // No side scroll, and both footer buttons inside the window.
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        expect(over, where).toBe(0)
        for (const name of ['Create', 'Create and start']) {
          const box = await dialog.getByRole('button', { name, exact: true }).boundingBox()
          expect(box!.y + box!.height, `${name}, ${where}`).toBeLessThanOrEqual(fit.height)
          expect(box!.x + box!.width, `${name}, ${where}`).toBeLessThanOrEqual(fit.width)
        }
        // The dialog eases in; axe reads colors mid-fade otherwise.
        await page.waitForTimeout(500)
        await expectNoAxeViolations(page, `${where}, collapsed`)
        await more.click()
        await expect(dialog.getByLabel('Column')).toBeVisible()
        await expect(more).toHaveAttribute('aria-expanded', 'true')
        await page.waitForTimeout(500)
        await expectNoAxeViolations(page, `${where}, expanded`)
        await dialog.getByRole('button', { name: 'Close' }).click()
        await expect(dialog).toHaveCount(0)
      }
    }

    // Me hides Create and start.
    await page.getByRole('button', { name: 'New ticket' }).first().click()
    await expect(dialog.getByRole('button', { name: 'Create and start' })).toBeVisible()
    await dialog.getByText('Me', { exact: true }).click()
    await expect(dialog.getByText(/A task you do yourself/)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Create and start' })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Close' }).click()

    // Create puts the ticket in Backlog and starts nothing.
    await page.getByRole('button', { name: 'New ticket' }).first().click()
    await dialog.getByLabel('Title').fill('Plain ticket')
    await dialog.getByLabel('In your words').fill('Just keep it')
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(column('Backlog').getByText('Plain ticket')).toBeVisible()

    // Create and start starts it: it leaves Backlog.
    await page.getByRole('button', { name: 'New ticket' }).first().click()
    await dialog.getByLabel('Title').fill('Started ticket')
    await dialog.getByLabel('In your words').fill('Start it now')
    await dialog.getByRole('button', { name: 'Create and start' }).click()
    await expect(page.getByRole('button', { name: /Started ticket/ })).toBeVisible()
    await expect(column('Backlog').getByText('Started ticket')).toHaveCount(0, { timeout: 30_000 })

    // An open blocker asks first.
    const blocker = await invoke(page, 'ticket.create', { title: 'Blocker', intent: 'Blocker', spec: '', criteria: [], labels: [], column: 'backlog', kind: 'change' })
    expect(blocker.id).toBeTruthy()
    // The Blocked by chip opens More options and focuses its picker while the section is still sliding open. At this size
    // the picker lands below the visible part of the dialog; its list must still show, with no wait before the click.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 960))
    await page.getByRole('button', { name: 'New ticket' }).first().click()
    await dialog.getByRole('button', { name: 'Blocked by', exact: true }).click()
    await page.getByRole('option', { name: /Blocker/ }).click()
    await expect(dialog.getByText(/^#\d+ Blocker$/)).toBeVisible()
    // The dialog keeps its draft after Close, so take the pick back for the steps below.
    await page.getByRole('option', { name: /Blocker/ }).click()
    await expect(dialog.getByText(/^#\d+ Blocker$/)).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toHaveCount(0)

    await page.getByRole('button', { name: 'New ticket' }).first().click()
    await dialog.getByLabel('Title').fill('Waiting ticket')
    await dialog.getByLabel('In your words').fill('Wait for it')
    await more.click()
    await dialog.getByRole('combobox', { name: /Blocked by/ }).click()
    await page.getByRole('option', { name: /Blocker/ }).click()
    await dialog.getByRole('combobox', { name: /Blocked by/ }).press('Escape')
    await dialog.getByRole('button', { name: 'Create and start' }).click()
    const ask = page.getByRole('dialog', { name: 'Blocked ticket' })
    await expect(ask).toContainText('Start anyway?')
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('button', { name: /Waiting ticket/ })).toHaveCount(0)
  } finally {
    await app?.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

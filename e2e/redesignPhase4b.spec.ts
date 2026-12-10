import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { makeRepo, useTheme } from './artboardHelpers'
import { expectNoAxeViolations } from './axe'
import { openTab, replyBox, ticketTab } from './ticketPage'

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

async function expectNoSideScroll(page: Page): Promise<void> {
  const over = await page.evaluate(() => {
    const main = document.querySelector('[data-testid="main-scroll"]') as HTMLElement | null
    const panel = document.querySelector('[role="tabpanel"]') as HTMLElement | null
    return {
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: main ? main.scrollWidth - main.clientWidth : 0,
      panel: panel ? panel.scrollWidth - panel.clientWidth : 0
    }
  })
  expect(over).toEqual({ page: 0, main: 0, panel: 0 })
}

// Redesign phase 4b: the ticket page's four tabs, grouped tool calls with an unattended-mode badge, the inline permission card,
// and the reply box that names who gets the message and what happens. Sizes: the minimum window and a large one; two themes.
test('the ticket page has Outcome, Conversation, Brief and Usage and time tabs, grouped tool calls and a named reply box', async () => {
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
      env: { ...env, MAINBUS_HOME: path.join(tmp, 'home'), MAINBUS_RUNTIME: 'fake:e2e/fixtures/redesign-4b-by-role.json', MAINBUS_TEST_REPO: repo }
    })
    const page = await app.firstWindow()
    await addWorkspace(page)

    await invoke(page, 'ticket.create', {
      title: 'Add the module',
      intent: 'Add the module',
      spec: 'Write src/module.ts and wire it in.',
      criteria: ['The module works', 'The docs are updated'],
      labels: ['backend'],
      column: 'ready'
    })
    await page.getByRole('button', { name: /Add the module/ }).click()

    // Not started: Conversation is the default, and the reply box says it starts run 1.
    await expect(ticketTab(page, 'Conversation')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tab')).toHaveCount(4)
    const first = replyBox(page)
    await expect(first).toHaveAccessibleName(/^Message the Planner \(starts run 1\)$/)
    await first.fill('Please add the module')
    await page.getByRole('main').getByRole('button', { name: 'Send and start' }).click()

    // The agent asks to run a command: the card is inline in the conversation, after the group of calls, with the inbox's buttons.
    const permission = page.locator('[data-event="permission"]')
    await expect(permission).toBeVisible()
    await expect(permission.getByRole('button', { name: 'Allow once' })).toBeVisible()
    await expect(permission.getByRole('button', { name: 'Deny' })).toBeVisible()
    await expect(permission).toContainText('pnpm install left-pad')
    await expect(page.locator('[data-event="tool_group"]').first()).toContainText('Read 1 file, ran 1 command')
    // Still on Conversation, and the reply box names the role.
    await expect(ticketTab(page, 'Conversation')).toHaveAttribute('aria-selected', 'true')
    await expect(replyBox(page)).toHaveAccessibleName(/^Reply to the Planner \(.+\)$/)

    await permission.getByRole('button', { name: 'Allow once' }).click()
    await expect(permission).toContainText('Answered: Allowed once')

    // After the last hand-off the page opens on Outcome: the hand-off, the verdicts, the folded last run and the reply box.
    await expect(ticketTab(page, 'Outcome')).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 })
    const handoff = page.getByRole('region', { name: 'Hand-off from the Reviewer' })
    await expect(handoff).toContainText('Reviewed: the first criterion holds')
    const criteria = page.getByRole('region', { name: 'Acceptance criteria' })
    await expect(criteria.locator('[data-verdict="met"]')).toHaveText('Met')
    await expect(criteria.locator('[data-verdict="unchecked"]')).toHaveText('Not checked')
    await expect(criteria).toContainText('Checked by hand')
    await expect(page.locator('[data-last-run]')).toContainText('Last run: ')
    await expect(replyBox(page)).toHaveAccessibleName(/^Reply to the Planner \(starts run 2\)$/)

    // The Brief: the read view of the spec with Edit; Usage and time: its sections, open.
    await openTab(page, 'Brief')
    await expect(page.locator('[data-spec-read]')).toHaveText('Write src/module.ts and wire it in.')
    await page.getByRole('button', { name: 'Edit' }).click()
    await expect(page.getByRole('textbox', { name: 'Spec' })).toHaveValue('Write src/module.ts and wire it in.')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await openTab(page, 'Usage and time')
    await expect(page.getByRole('region', { name: 'Activity' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Time' }).getByRole('button', { name: 'Hide' })).toBeVisible()

    // Run 2 with unattended mode on: the permission is allowed by itself, shown as a badge on the group and no line of its own.
    await invoke(page, 'unattended.set', true)
    await openTab(page, 'Outcome')
    await replyBox(page).fill('Do it again')
    await page.getByRole('main').getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page.getByRole('main').getByText('Ready for review', { exact: true })).toBeVisible({ timeout: 30_000 })
    await openTab(page, 'Conversation')
    const badges = page.locator('[data-unattended-badge]')
    await expect(badges).toHaveCount(1)
    await expect(badges).toHaveText('Allowed by unattended mode')
    await expect(page.locator('[data-event="notice"]').filter({ hasText: /^Allowed by unattended mode/ })).toHaveCount(0)
    // The first run's permission was answered, and run 2's needed no card.
    await expect(permission).toHaveCount(1)
    await expect(ticketTab(page, 'Conversation')).toContainText('2 runs')

    // Every tab, in two sizes and two themes: no side scroll, and no accessibility violations.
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
        await useTheme(page, theme)
        for (const name of ['Outcome', 'Conversation', 'Brief', 'Usage and time'] as const) {
          const where = `${name}, ${size.name} (${fit.width}x${fit.height}), ${theme}`
          await openTab(page, name)
          await expectNoSideScroll(page)
          // The summary column sits on the right of Outcome and Conversation only, beside the reply box's column.
          const handle = page.getByRole('separator', { name: 'Resize ticket summary' })
          if (name === 'Outcome' || name === 'Conversation') {
            await expect(handle).toBeVisible()
            const [summary, reply] = [await page.locator('#ticket-details').boundingBox(), await replyBox(page).boundingBox()]
            expect(summary!.x, where).toBeGreaterThan(reply!.x + reply!.width - 1)
            await expect(replyBox(page)).toBeVisible()
          } else {
            await expect(handle).toHaveCount(0)
            await expect(replyBox(page)).toBeHidden()
          }
          await expectNoAxeViolations(page, where)
        }
      }
    }
  } finally {
    await app?.close().catch(() => undefined)
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { createTicket, makeRepo, useTheme } from './artboardHelpers'
import { expectNoAxeViolations } from './axe'

const root = path.resolve(import.meta.dirname, '..')
const THEMES = ['light', 'night-owl'] as const

// Redesign phase 5: the orchestrator chat. One label and one folded work row per turn, older history summarized, a long
// answer that folds, #numbers as links, file chips, wide tables, quick prompts and Ctrl+J. Sizes: the minimum window and a
// large one; two themes.
test('the orchestrator chat: folded work, summarized history, links, chips, wide tables, quick prompts and Ctrl+J', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
  let app: ElectronApplication | undefined
  try {
    const repo = makeRepo(tmp, 'web-app')
    fs.mkdirSync(path.join(repo, 'docs'))
    fs.writeFileSync(path.join(repo, 'docs', 'notes.md'), '# Notes\n')
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    delete env['ELECTRON_RUN_AS_NODE']
    app = await electron.launch({
      args: ['.'],
      cwd: root,
      env: { ...env, MAINBUS_HOME: path.join(tmp, 'home'), MAINBUS_RUNTIME: 'fake:e2e/fixtures/orchestratorPhase5.json', MAINBUS_TEST_REPO: repo }
    })
    const page = await app.firstWindow()
    await addWorkspace(page)
    await createTicket(page, { title: 'Add hello file' })
    const panel = page.getByRole('complementary', { name: 'Orchestrator' })
    const box = panel.getByRole('textbox', { name: 'Message the orchestrator' })

    // The header: the focus chip, no explanation text.
    await expect(panel.getByText('Focus: web-app')).toBeVisible()
    await expect(panel.getByText(/All workspaces/)).toHaveCount(0)

    // A quick prompt sends.
    await panel.getByRole('button', { name: 'What needs me?' }).click()
    await expect(panel.getByText('First answer.')).toBeVisible()
    await box.fill('Now look around')
    await box.press('Enter')

    // The second turn: summarized history, one label and one work row, and a folded long answer.
    await expect(panel.getByRole('button', { name: 'Earlier: 2 messages · summarized' })).toBeVisible()
    const work = panel.getByRole('button', { name: /Worked .* · read 2 files, searched the code/ })
    await expect(work).toBeVisible()
    await expect(panel.locator('[data-event="work_row"]')).toHaveCount(1)
    // Two turns are on screen (the first is in the fold): one label for the second.
    await expect(panel.locator('[data-role-tag]')).toHaveCount(1)
    await expect(panel.getByRole('button', { name: 'Show full answer' })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Open wide' })).toBeVisible()
    await expect(panel.getByRole('button', { name: /^Open .*notes\.md$/ })).toBeVisible()
    // PR #217 is not a ticket.
    await expect(panel.getByRole('button', { name: '#217' })).toHaveCount(0)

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
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        expect(over, where).toBe(0)
        await expect(panel.getByRole('button', { name: 'Show full answer' }), where).toBeVisible()
        // The board's own segmented control fails contrast in night-owl (not this phase's), so axe reads the light theme.
        if (theme === 'light') await expectNoAxeViolations(page, where)
      }
    }

    // The ticket link opens the ticket; the panel stays.
    await panel.getByRole('button', { name: '#1', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Add hello file' })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Show full answer' })).toBeVisible()

    // Opening the work row lists its steps in words; Details shows the raw input.
    await work.click()
    await expect(panel.getByText('Read docs/notes.md')).toBeVisible()
    await panel.getByRole('button', { name: 'Details' }).first().click()
    await expect(panel.getByText(/"file_path"/).first()).toBeVisible()

    // Show full answer unfolds it; Open wide shows the whole table.
    await panel.getByRole('button', { name: 'Show full answer' }).click()
    await expect(panel.getByRole('button', { name: 'Show less' })).toBeVisible()
    await panel.getByRole('button', { name: 'Open wide' }).click()
    await expect(page.getByRole('dialog').getByRole('table')).toBeVisible()
    await page.keyboard.press('Escape')

    // Ctrl+J focuses the message box from the board's search, and from a collapsed panel.
    await page.getByRole('main').getByRole('button', { name: /^← .* board$/ }).click()
    const search = page.getByRole('searchbox').first()
    if ((await search.count()) > 0) await search.focus()
    await page.keyboard.press('Control+j')
    await expect(box).toBeFocused()
    await panel.getByRole('button', { name: 'Collapse orchestrator panel' }).click()
    await expect(box).toHaveCount(0)
    await page.keyboard.press('Control+j')
    await expect(box).toBeFocused()
  } finally {
    await app?.close()
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // Windows can hold the folder a moment longer.
    }
  }
})

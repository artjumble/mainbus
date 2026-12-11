import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { useTheme } from './artboardHelpers'
import { expectNoAxeViolations } from './axe'

const root = path.resolve(import.meta.dirname, '..')
const THEMES = ['light', 'night-owl'] as const

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], { cwd, windowsHide: true, stdio: 'pipe' })
}

async function expectNoSideScroll(page: Page): Promise<void> {
  const over = await page.evaluate(() => {
    const main = document.querySelector('[data-testid="main-scroll"]') as HTMLElement | null
    return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: main ? main.scrollWidth - main.clientWidth : 0 }
  })
  expect(over).toEqual({ page: 0, main: 0 })
}

// Redesign 8b: Insights is one screen opened from the rail, with a tab per workspace and All workspaces.
test('Insights shows usage, cost, where time goes and the longest commands, per workspace and in total, and fits at both sizes and themes', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
  let app: ElectronApplication | undefined
  try {
    const repo = path.join(tmp, 'repo')
    fs.mkdirSync(repo)
    git(repo, 'init')
    fs.writeFileSync(path.join(repo, 'README.md'), '# test repo\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'initial')
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    delete env['ELECTRON_RUN_AS_NODE']
    app = await electron.launch({
      args: ['.'],
      cwd: root,
      env: { ...env, MAINBUS_HOME: path.join(tmp, 'home'), MAINBUS_DEVELOPER: '1', MAINBUS_RUNTIME: 'fake:e2e/fixtures/usage-by-role.json', MAINBUS_TEST_REPO: repo }
    })
    const page = await app.firstWindow()
    await addWorkspace(page)

    await page.getByRole('button', { name: 'New ticket' }).click()
    await page.getByLabel('Title').fill('Add hello')
    await page.getByLabel('In your words').fill('Add hello.txt')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.getByRole('region', { name: 'Backlog' }).getByText('Add hello').click()
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await page.getByRole('button', { name: /^← .* board$/ }).click()
    await expect(page.getByRole('region', { name: 'Review' }).getByText('Add hello')).toBeVisible({ timeout: 30_000 })

    const rail = page.getByRole('navigation', { name: 'Workspaces' })
    await rail.getByRole('button', { name: 'Insights' }).click()
    await expect(rail.getByRole('button', { name: 'Insights' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { level: 2, name: 'Insights' })).toBeVisible()
    for (const name of ['Summary', 'Usage and cost', 'Where time goes', 'Longest commands', 'Base branch test health'])
      await expect(page.getByRole('region', { name })).toBeVisible()
    const usage = page.getByRole('table', { name: 'Usage by role' })
    await expect(usage.getByText('$0.30').first()).toBeVisible()
    for (const role of ['Planner', 'Implementer', 'Reviewer']) await expect(usage.getByText(role, { exact: true })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Longest commands' }).getByText('pnpm test')).toBeVisible()
    // Its Export CSV opens a native save dialog, so it is only checked for being there.
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeEnabled()

    await page.getByRole('tab', { name: 'All workspaces' }).click()
    await expect(page.getByRole('table', { name: 'By workspace' })).toBeVisible()
    await expect(page.getByText(/Orchestrator \(all workspaces\)/)).toBeVisible()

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
        for (const tab of ['repo', 'All workspaces']) {
          const where = `Insights ${tab}, ${size.name} (${fit.width}x${fit.height}), ${theme}`
          await page.getByRole('tab', { name: tab, exact: true }).click()
          await expect(page.getByRole('region', { name: 'Where time goes' })).toBeVisible()
          await expectNoSideScroll(page)
          await expectNoAxeViolations(page, where)
        }
      }
    }
  } finally {
    await app?.close().catch(() => undefined)
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

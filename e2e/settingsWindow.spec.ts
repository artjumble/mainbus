import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { replyBox, sendFirstMessage } from './ticketPage'
import { expectNoAxeViolations } from './axe'
import { useTheme } from './artboardHelpers'
import { openSettings, showSettingsPage, type SettingsSection } from './settings'
import { animationsSettled } from './waits'

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], { cwd, windowsHide: true, stdio: 'pipe' })
}

async function launch(home: string, repo: string, developer = true): Promise<{ app: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  delete env['ELECTRON_RUN_AS_NODE']
  const app = await electron.launch({
    args: ['.'],
    cwd: root,
    env: {
      ...env,
      MAINBUS_HOME: home,
      // Base branch tests are a Developer feature; a default launch (developer false) hides them.
      MAINBUS_DEVELOPER: developer ? '1' : '',
      // The Implementer asks for a permission; answering "Always allow" adds a rule to the workspace.
      MAINBUS_RUNTIME: 'fake:e2e/fixtures/ask-then-handoff-by-role.json',
      MAINBUS_TEST_REPO: repo
    }
  })
  return { app, page: await app.firstWindow() }
}

function makeRepo(tmp: string): string {
  const repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  git(repo, 'init', '-b', 'main')
  fs.writeFileSync(path.join(repo, 'README.md'), '# test repo\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'initial')
  git(repo, 'branch', 'feature/x')
  return repo
}

function cleanUp(tmp: string): void {
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch {
    // A temp folder left behind is harmless.
  }
}

const PAGES: SettingsSection[] = [
  'Appearance',
  'Orchestrator',
  'Agents',
  'Voice input',
  'Ticket folders',
  'Window and tray',
  'Updates',
  'Developer',
  'General',
  'Lineup',
  'Setup and tests',
  'Permissions'
]

test('Settings: opens from Ctrl+, and the rail, saves on change with no Save button, and the permissions table searches, filters and removes', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
  let app: ElectronApplication | undefined
  try {
    const repo = makeRepo(tmp)
    let page: Page
    ;({ app, page } = await launch(path.join(tmp, 'home'), repo))
    await addWorkspace(page)

    // Ctrl+, opens the one window (on the page it showed last), and Esc closes it.
    await page.keyboard.press('ControlOrMeta+,')
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { level: 2, name: 'Appearance' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await openSettings(page, 'General')

    // Changing the base branch saves at once, says so, and survives closing and reopening.
    const base = dialog.getByRole('combobox', { name: /^Base branch/ })
    await expect(base).toHaveValue('main')
    await base.click()
    await page.getByRole('option', { name: 'feature/x' }).click()
    await expect(dialog.getByRole('status')).toHaveText('Saved')
    await expect(dialog.getByRole('button', { name: /^Save/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await openSettings(page, 'General')
    await expect(dialog.getByRole('combobox', { name: /^Base branch/ })).toHaveValue(/^feature\/x/)
    await page.keyboard.press('Escape')

    // One permission is always allowed, from answering a request.
    await page.getByRole('button', { name: 'New ticket' }).click()
    await page.getByLabel('Title').fill('Add hello file')
    await page.getByLabel('In your words').fill('Add hello.txt')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.getByRole('button', { name: /Add hello file/ }).click()
    await sendFirstMessage(page, 'Please add hello.txt')
    // The Planner hands off and the Implementer is the one waiting for a message; sending earlier would reach the Planner.
    await expect(replyBox(page)).toHaveAccessibleName(/ the Implementer/)
    await replyBox(page).fill('Go ahead')
    await page.getByRole('main').getByRole('button', { name: 'Send' }).click()
    const question = page.locator('[data-event="decision"]')
    await question.getByRole('radio').first().check()
    await question.getByRole('button', { name: 'Answer' }).click()
    await page.locator('[data-event="permission"]').getByRole('button', { name: 'Always allow in this workspace' }).click()
    await expect(page.getByText('Ready for review', { exact: true })).toBeVisible()

    await openSettings(page, 'Permissions')
    await expect(dialog.getByRole('heading', { name: 'Always allowed in this workspace' })).toBeVisible()
    const tables = dialog.getByRole('table')
    await expect(tables).toHaveCount(1)
    await animationsSettled(page)
    await expectNoAxeViolations(page, 'the Permissions page')

    // Search narrows it; a search with no match says so and clears.
    const search = dialog.getByRole('textbox', { name: 'Search always-allowed rules' })
    await search.fill('zzz-no-such-rule')
    await expect(dialog.getByText('No rule matches.')).toBeVisible()
    await expect(tables).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Clear search' }).click()
    await expect(tables).toHaveCount(1)

    // The filter for one-off exact commands, then all rules again.
    await dialog.getByText(/^One-off exact commands \(\d+\)$/).click()
    await expect(dialog.getByRole('radio', { name: /^One-off exact commands/ })).toBeChecked()
    await dialog.getByText('All rules', { exact: true }).click()
    await expect(dialog.getByRole('radio', { name: 'All rules' })).toBeChecked()
    await expect(tables).toHaveCount(1)

    // Removing the rule leaves the empty state.
    await dialog.getByRole('button', { name: /^Remove / }).click()
    await expect(dialog.getByText(/Nothing is always allowed yet/)).toBeVisible()
    await expect(dialog.getByRole('status')).toHaveText('Saved')
  } finally {
    await app?.close().catch(() => {})
    cleanUp(tmp)
  }
})

for (const [width, height] of [
  [1280, 800],
  [1700, 1000]
] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`Settings at ${width}x${height}, ${theme}: every page fits without horizontal scroll, its labels on one line, with no axe violations`, async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
      let app: ElectronApplication | undefined
      try {
        const repo = makeRepo(tmp)
        let page: Page
        ;({ app, page } = await launch(path.join(tmp, 'home'), repo))
        await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height])
        if (theme !== 'light') await useTheme(page, theme)
        await addWorkspace(page)

        for (const section of PAGES) {
          const dialog = await openSettings(page, section)
          await animationsSettled(page)
          const fit = await dialog.evaluate((el) => {
            const body = el.querySelector('nav')!.nextElementSibling as HTMLElement
            const box = el.getBoundingClientRect()
            return {
              horizontal: body.scrollWidth > body.clientWidth + 1,
              inWindow: box.left >= 0 && box.right <= window.innerWidth && box.top >= 0 && box.bottom <= window.innerHeight,
              pageScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth
            }
          })
          expect(fit, `${section} fits`).toEqual({ horizontal: false, inWindow: true, pageScroll: false })
          const labels = await dialog.locator('label').evaluateAll((all) =>
            all
              .filter((l) => l.querySelector('button[aria-label^="About "]'))
              .map((l) => {
                const text = l.querySelector('button')!.previousElementSibling as HTMLElement
                return { name: text.textContent ?? '', oneLine: text.getBoundingClientRect().height < parseFloat(getComputedStyle(text).lineHeight) * 1.5 }
              })
          )
          for (const l of labels) expect(l.oneLine, `${section}: ${l.name} is one line`).toBe(true)
          await expectNoAxeViolations(page, `the ${section} page at ${width}x${height} (${theme})`)
        }
      } finally {
        await app?.close().catch(() => {})
        cleanUp(tmp)
      }
    })
  }
}

test('Settings: a default launch hides base branch tests, and the Developer switch shows them at once', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
  let app: ElectronApplication | undefined
  try {
    const repo = makeRepo(tmp)
    let page: Page
    ;({ app, page } = await launch(path.join(tmp, 'home'), repo, false))
    await addWorkspace(page)

    const dialog = await openSettings(page, 'Setup')
    await expect(dialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Setup and tests' })).toHaveCount(0)
    await expect(dialog.getByRole('region', { name: 'Base branch tests' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Insights' }).click()
    await expect(page.getByRole('region', { name: 'Summary' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Base branch test health' })).toHaveCount(0)

    await openSettings(page, 'Developer')
    const developer = dialog.getByRole('switch', { name: /^Developer features/ })
    await expect(developer).toBeEnabled()
    await developer.check({ force: true })
    await expect(dialog.getByRole('status')).toHaveText('Saved')
    await showSettingsPage(page, 'Setup and tests')
    await expect(dialog.getByRole('region', { name: 'Base branch tests' })).toBeVisible()
  } finally {
    await app?.close().catch(() => {})
    cleanUp(tmp)
  }
})

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { useTheme } from './artboardHelpers'
import { expectNoAxeViolations } from './axe'

/**
 * The Needs you inbox on the board (redesign phase 2b): a permission, a question and a stuck-agent suggestion are
 * answered from the board, in both themes, at the app's 1280 x 800 window. Each request shows only in the inbox and in
 * the ticket's conversation; the orchestrator panel has a one-line pointer, and only while the board isn't in view.
 * FakeRuntime, a temporary MAINBUS_HOME and a throwaway repository.
 */

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], {
    cwd,
    windowsHide: true,
    stdio: 'pipe'
  })
}

async function expectNoSideScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

const TITLES = ['Alpha', 'Beta', 'Gamma']

for (const theme of ['light', 'night-owl'] as const) {
  test(`a permission, a question and a stuck suggestion are answered from the board's Needs you inbox, and appear only there and in the ticket (${theme})`, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
    let app: ElectronApplication | undefined
    try {
      const home = path.join(tmp, 'home')
      const repo = path.join(tmp, 'repo')
      fs.mkdirSync(repo)
      git(repo, 'init', '-b', 'main')
      fs.writeFileSync(path.join(repo, 'README.md'), '# test repo\n')
      git(repo, 'add', '.')
      git(repo, 'commit', '-m', 'initial')

      const env: Record<string, string> = {}
      for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
      delete env['ELECTRON_RUN_AS_NODE']
      app = await electron.launch({
        args: ['.'],
        cwd: root,
        env: {
          ...env,
          MAINBUS_HOME: home,
          MAINBUS_RUNTIME: 'fake:e2e/fixtures/needs-you-inbox-by-role.json',
          MAINBUS_TEST_REPO: repo,
          // The engine's time (and the stuck detector's checks) stand still until the test moves them.
          MAINBUS_FAKE_CLOCK: 'now'
        }
      })
      const page: Page = await app.firstWindow()
      await addWorkspace(page)
      await useTheme(page, theme)

      // Three tickets, each started by its first message: #1 asks permission, #2 asks a question, #3 repeats a failing command.
      for (const title of TITLES) {
        await page.getByRole('button', { name: 'New ticket' }).click()
        await page.getByLabel('Title').fill(title)
        await page.getByLabel('In your words').fill('Add hello.txt')
        await page.getByRole('button', { name: 'Create', exact: true }).click()
        await page.getByRole('button', { name: new RegExp(title) }).click()
        await page.getByLabel('First message (starts the lineup)').fill('Please start')
        await page.getByRole('main').getByRole('button', { name: 'Send' }).click()
        if (title === 'Alpha') await expect(page.locator('[data-event="permission"]')).toContainText('git status --short')
        if (title === 'Beta') await expect(page.locator('[data-event="decision"]')).toContainText('Where should hello.txt go?')
        if (title === 'Gamma') await expect(page.getByText('Error: test timed out after 5000ms').first()).toBeVisible()
        await page.getByRole('button', { name: /^← .* board$/ }).click()
      }

      // The stuck detector's next check finds Gamma's command failing five times in a row; the orchestrator suggests a message.
      await app.evaluate(async () => {
        const clock = (globalThis as { __mainbusClock?: { advance(ms: number): Promise<void> } }).__mainbusClock
        if (!clock) throw new Error('The fake clock is not on')
        await clock.advance(3 * 60 * 1000)
      })
      await page.getByRole('button', { name: /Gamma/ }).first().click()
      await expect(page.locator('[data-stuck-chip]').first()).toBeVisible()
      await page.getByRole('button', { name: /^← .* board$/ }).click()
      const panel = page.getByRole('complementary', { name: 'Orchestrator' })
      const box = panel.getByRole('textbox', { name: 'Message the orchestrator' })
      await box.fill('Gamma looks stuck.')
      await box.press('Enter')

      // The band: three cards, oldest first, each with its full content and answers.
      const inbox = page.getByRole('region', { name: 'Needs you' })
      await expect(inbox.getByRole('heading', { name: 'Needs you · 3' })).toBeVisible()
      const cards = inbox.locator('[data-needs-card]')
      await expect(cards).toHaveCount(3)
      await expect(cards.nth(0)).toContainText('PERMISSION · #1')
      await expect(cards.nth(1)).toContainText('QUESTION · #2')
      await expect(cards.nth(2)).toContainText('LOOKS STUCK · #3')
      await expect(cards.nth(0)).toContainText('git status --short && git log --oneline -5')
      await expect(cards.nth(1)).toContainText('Where should hello.txt go?')
      await expect(cards.nth(2)).toContainText('Timeouts are ruled out; check the shared fixtures instead.')

      // On the board, the panel holds no decision cards and no pointer.
      await expect(panel.getByRole('button', { name: 'Allow once' })).toHaveCount(0)
      await expect(panel.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0)
      await expect(panel.getByRole('region', { name: 'Waiting on you' })).toHaveCount(0)
      await expect(panel.locator('[data-needs-you-pointer]')).toHaveCount(0)
      // The count is the same on the rail.
      await expect(page.getByRole('navigation', { name: 'Workspaces' })).toContainText('3')

      // Every button of the inbox is at least 44 px tall; the band fits without a side scroll or axe violations.
      for (const button of await inbox.getByRole('button').all()) {
        if ((await button.getAttribute('aria-label')) === 'Show full command') continue
        const size = (await button.boundingBox())!
        expect(size.height, await button.innerText()).toBeGreaterThanOrEqual(43.5)
      }
      await expectNoSideScroll(page)
      await expectNoAxeViolations(page, `the board with the Needs you inbox (${theme})`)

      // The ticket's conversation is the second place: the card is there, and the panel points to the board.
      await page.getByRole('button', { name: 'Open ticket #1 Alpha' }).click()
      await expect(page.locator('[data-event="permission"]').getByRole('button', { name: 'Allow once' })).toBeVisible()
      await expect(panel.locator('[data-needs-you-pointer]')).toContainText('3 waiting in Needs you')
      await expect(panel.getByRole('button', { name: 'Allow once' })).toHaveCount(0)
      await page.getByRole('button', { name: /^← .* board$/ }).click()
      await expect(inbox.locator('[data-needs-card]')).toHaveCount(3)

      // Each kind answered from the board, and the agent hears it.
      await cards.nth(0).getByRole('button', { name: 'Allow once' }).click()
      await expect(inbox.locator('[data-needs-card]')).toHaveCount(2)
      await inbox.locator('[data-needs-card="question"]').getByRole('button', { name: 'docs folder' }).click()
      await expect(inbox.locator('[data-needs-card]')).toHaveCount(1)
      await inbox.locator('[data-needs-card="stuck"]').getByRole('button', { name: 'Send it' }).click()

      // Nothing left: one quiet line, no side scroll, no axe violations.
      await expect(page.getByText('Nothing needs you')).toBeVisible()
      await expect(inbox.locator('[data-needs-card]')).toHaveCount(0)
      await expectNoSideScroll(page)
      await expectNoAxeViolations(page, `the board with an empty Needs you inbox (${theme})`)

      for (const [title, said] of [
        ['Alpha', 'Ran the command, carrying on.'],
        ['Beta', 'Got your answer, planning it.'],
        ['Gamma', 'Checking the shared fixtures; that was the problem.']
      ] as const) {
        await page.getByRole('region', { name: 'In progress' }).getByText(title).click()
        await expect(page.getByText(said)).toHaveCount(1)
        await page.getByRole('button', { name: /^← .* board$/ }).click()
      }
    } finally {
      await app?.close().catch(() => {})
      try {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // A temp folder left behind is harmless.
      }
    }
  })
}

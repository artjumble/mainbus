import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { openTab, replyBox } from './ticketPage'

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], {
    cwd,
    windowsHide: true,
    stdio: 'pipe'
  })
}

const TITLES = ['Alpha', 'Beta', 'Gamma']

test('a decision shows in two places, the Needs you inbox on the board and the thread of the ticket: answered in either, it resolves in both, and the agent hears each once', async () => {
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
      env: { ...env, MAINBUS_HOME: home, MAINBUS_RUNTIME: 'fake:e2e/fixtures/board-answer-by-role.json', MAINBUS_TEST_REPO: repo }
    })
    const page: Page = await app.firstWindow()
    await addWorkspace(page)

    // Three tickets, each started; each Planner asks where the file goes.
    for (const title of TITLES) {
      await page.getByRole('button', { name: 'New ticket' }).click()
      await page.getByLabel('Title').fill(title)
      await page.getByLabel('In your words').fill('Add hello.txt')
      await page.getByRole('button', { name: 'Create', exact: true }).click()
      await page.getByRole('button', { name: new RegExp(title) }).click()
      await replyBox(page).fill('Please add hello.txt')
      await page.getByRole('main').getByRole('button', { name: 'Send' }).click()
      await expect(page.locator('[data-event="decision"]')).toContainText('Where should hello.txt go?')
      await page.getByRole('button', { name: /^← .* board$/ }).click()
    }

    const inbox = page.getByRole('region', { name: 'Needs you' })
    const inboxCard = (title: string) => inbox.locator('[data-needs-card]').filter({ has: page.getByRole('button', { name: new RegExp(`Open ticket #\\d+ ${title}`) }) })
    for (const title of TITLES) await expect(inboxCard(title)).toBeVisible()
    // The orchestrator panel doesn't repeat them: it holds no card.
    await expect(page.getByRole('complementary', { name: 'Orchestrator' }).locator('[data-event="waiting-decision"]')).toHaveCount(0)

    /** Resolved in both places: gone from the inbox, answered in the thread, heard once. */
    async function expectResolved(title: string, answeredFrom: string): Promise<void> {
      await expect(inboxCard(title)).toHaveCount(0)
      await page.getByRole('region', { name: 'In progress' }).getByText(title).click()
      await expect(page.locator('[data-event="decision"]')).toContainText('✓ Answered: docs folder')
      await expect(page.getByText('Got your answer, planning it.')).toHaveCount(1)
      // The Activity is on the Usage and time tab.
      await openTab(page, 'Usage and time')
      await expect(page.getByText(`Decision: Where should hello.txt go? → docs folder (you, from ${answeredFrom})`)).toHaveCount(1)
      await page.getByRole('button', { name: /^← .* board$/ }).click()
    }

    // 1. The inbox: the full question and its options are on the card, so one click answers.
    await expect(inboxCard('Alpha').getByText('Where should hello.txt go?')).toBeVisible()
    await inboxCard('Alpha').getByRole('button', { name: 'docs folder' }).click()
    await expectResolved('Alpha', 'the board')

    // 2. The ticket's thread. The inbox follows when the ticket is open too, and the panel only points to it.
    await page.getByRole('button', { name: new RegExp('Beta') }).first().click()
    await expect(page.getByRole('complementary', { name: 'Orchestrator' }).locator('[data-needs-you-pointer]')).toContainText('2 waiting in Needs you')
    await page.locator('[data-event="decision"]').getByRole('radio', { name: /docs folder/ }).check()
    await page.locator('[data-event="decision"]').getByRole('button', { name: 'Answer', exact: true }).click()
    await expect(page.locator('[data-event="decision"]')).toContainText('✓ Answered: docs folder')
    await page.getByRole('button', { name: /^← .* board$/ }).click()
    await expectResolved('Beta', 'the thread')

    // 3. Gamma, once more from the inbox: the last card leaves a quiet line.
    await inboxCard('Gamma').getByRole('button', { name: 'docs folder' }).click()
    await expectResolved('Gamma', 'the board')
    await expect(page.getByText('Nothing needs you')).toBeVisible()
  } finally {
    await app?.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // A temp folder left behind is harmless.
    }
  }
})

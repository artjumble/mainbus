import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { openTab } from './ticketPage'

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], {
    cwd,
    windowsHide: true,
    stdio: 'pipe'
  })
}

async function launch(home: string, repo: string): Promise<{ app: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  delete env['ELECTRON_RUN_AS_NODE']
  const app = await electron.launch({
    args: ['.'],
    cwd: root,
    env: {
      ...env,
      MAINBUS_HOME: home,
      MAINBUS_RUNTIME: 'fake:e2e/fixtures/install-then-handoff.json',
      MAINBUS_TEST_REPO: repo
    }
  })
  const page = await app.firstWindow()
  return { app, page }
}

async function createReadyTicket(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: 'New ticket' }).click()
  await page.getByLabel('Title').fill(title)
  await page.getByLabel('In your words').fill(title)
  await page.getByRole('button', { name: 'More options', exact: true }).click()
  await page.getByLabel('Column').selectOption('ready')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Ready' }).getByText(title)).toBeVisible()
}

test('unattended mode works through Ready, allows what is not a hard stop, and is back on after a restart', async () => {
  let tmp: string | null = null
  let session: { app: ElectronApplication; page: Page } | null = null
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
    const home = path.join(tmp, 'home')
    const repo = path.join(tmp, 'repo')
    fs.mkdirSync(repo)
    git(repo, 'init')
    fs.writeFileSync(path.join(repo, 'README.md'), '# test repo\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'initial')

    session = await launch(home, repo)
    let { page } = session
    await addWorkspace(page)

    await createReadyTicket(page, 'First queued ticket')
    await createReadyTicket(page, 'Second queued ticket')
    const status = page.getByTestId('unattended-status')
    await expect(status).toHaveText('Starts Ready tickets, approves low-risk prompts')

    // Switch it on: both tickets are worked through and land in Review, then the mode stays on and waits.
    await page.getByRole('switch', { name: 'Unattended' }).check()
    const review = page.getByRole('region', { name: 'Review' })
    await expect(review.getByText('First queued ticket')).toBeVisible()
    await expect(review.getByText('Second queued ticket')).toBeVisible()
    await expect(status).toHaveText('Waiting for Ready tickets')
    await expect(page.getByRole('switch', { name: 'Unattended' })).toBeChecked()

    // A ticket that arrives in Ready is started at once (too soon, perhaps, to be seen in Ready).
    await page.getByRole('button', { name: 'New ticket' }).click()
    await page.getByLabel('Title').fill('Third queued ticket')
    await page.getByLabel('In your words').fill('Third queued ticket')
    await page.getByRole('button', { name: 'More options', exact: true }).click()
    await page.getByLabel('Column').selectOption('ready')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(review.getByText('Third queued ticket')).toBeVisible()
    await expect(status).toHaveText('Waiting for Ready tickets')

    // The install was allowed without a card, and the thread says so.
    await review.getByText('First queued ticket').click()
    await openTab(page, 'Conversation')
    await expect(page.getByText('Allowed by unattended mode: Implementer wants to run `npm install left-pad`')).toBeVisible()
    await expect(page.locator('[data-event="permission"]')).toHaveCount(0)

    // The mode is remembered: it is on again after a restart.
    await session.app.close()
    session = await launch(home, repo)
    ;({ page } = session)
    await expect(page.getByRole('region', { name: 'Review' }).getByText('First queued ticket')).toBeVisible()
    await expect(page.getByRole('switch', { name: 'Unattended' })).toBeChecked()
    await expect(page.getByTestId('unattended-status')).not.toHaveText('Starts Ready tickets, approves low-risk prompts')

    // The board's empty inbox line sums up what Unattended approved, and links to the read-only log.
    await expect(page.getByText(/Unattended approved \d+ low-risk prompts? in the last hour/)).toBeVisible()
    await page.getByRole('button', { name: 'See what was approved' }).click()
    await expect(page.getByRole('heading', { name: 'Approved by Unattended' })).toBeVisible()
    const rows = page.getByRole('row').filter({ hasText: 'npm install left-pad' })
    await expect(rows.filter({ hasText: 'Implementer' }).first()).toBeVisible()
    expect(await rows.count()).toBeGreaterThanOrEqual(3)
    await expect(page.getByRole('button', { name: /^(Allow|Deny|Remove)/ })).toHaveCount(0)
    // A ticket's link opens its conversation; Back returns to the log.
    await page.getByRole('button', { name: /^Open the conversation of #\d+ First queued ticket/ }).first().click()
    await expect(page.getByText('Allowed by unattended mode: Implementer wants to run `npm install left-pad`')).toBeVisible()
    await page.getByRole('button', { name: '← Approved by Unattended' }).click()
    await expect(page.getByRole('heading', { name: 'Approved by Unattended' })).toBeVisible()
  } finally {
    await session?.app.close().catch(() => {})
    if (tmp) {
      try {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // A temp folder left behind is harmless.
      }
    }
  }
})

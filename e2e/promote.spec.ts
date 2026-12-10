import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { openTab } from './ticketPage'

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], {
    cwd,
    windowsHide: true,
    stdio: 'pipe',
    encoding: 'utf8'
  })
}

/** A temp folder with a throwaway repo and a Mainbus home of its own. */
function makeRepo(): { tmp: string; home: string; repo: string } {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
  const repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.name', 'Mainbus E2E')
  git(repo, 'config', 'user.email', 'e2e@mainbus.test')
  fs.writeFileSync(path.join(repo, 'README.md'), '# test repo\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'initial')
  return { tmp, home: path.join(tmp, 'home'), repo }
}

async function launch(home: string, repo: string, script: string): Promise<{ app: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  delete env['ELECTRON_RUN_AS_NODE']
  const app = await electron.launch({
    args: ['.'],
    cwd: root,
    env: { ...env, MAINBUS_HOME: home, MAINBUS_RUNTIME: `fake:${script}`, MAINBUS_TEST_REPO: repo }
  })
  const page = await app.firstWindow()
  await addWorkspace(page)
  return { app, page }
}

test("an Investigate ticket's report is promoted into a Change ticket in Ready with the same words and the report; the original is Done", async () => {
  const { tmp, home, repo } = makeRepo()
  let app: ElectronApplication | undefined
  try {
    let page: Page
    ;({ app, page } = await launch(home, repo, 'e2e/fixtures/investigate-by-role.json'))
    await page.getByRole('button', { name: 'New ticket' }).click()
    await page.getByRole('dialog', { name: /New ticket/ }).getByText('Investigate', { exact: true }).click()
    await page.getByLabel('Title').fill('Why is login slow')
    await page.getByLabel('In your words').fill('Find out why login is slow')
    await page.getByRole('button', { name: 'Create', exact: true }).click()

    // The new ticket shows its Investigate badge in Backlog.
    await expect(page.getByRole('region', { name: 'Backlog' }).getByText(/· Investigate$/)).toBeVisible()
    await page.getByRole('button', { name: /Why is login slow/ }).click()
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(page.getByText('Ready for review', { exact: true })).toBeVisible()
    // A handed-off ticket opens on Outcome, which holds the report; the thread, with the report under it, is on Conversation.
    await expect(page.getByRole('region', { name: /^(Hand-off|Report) from the/ }).getByRole('heading', { name: 'Findings' })).toBeVisible()
    await openTab(page, 'Conversation')
    await expect(page.getByRole('region', { name: 'Report' }).getByRole('heading', { name: 'Findings' })).toBeVisible()
    // The thread is still there above the report.
    await expect(page.getByText('Investigator: reading the code.')).toBeVisible()

    // The ticket sits in Review on the board; reopen it to promote.
    await page.getByRole('button', { name: /^← .* board$/ }).click()
    await expect(page.getByRole('region', { name: 'Review' }).getByText('Why is login slow')).toBeVisible()
    await page.getByRole('region', { name: 'Review' }).getByRole('button', { name: /Why is login slow/ }).click()

    await page.getByRole('button', { name: 'Make a ticket from this report', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Make a ticket from this report' })
    // The fake runtime's summary stands in for the drafted spec. The line saying where the report is saved in the repo
    // follows it once that commit has landed, which can be before or after the dialog opens.
    await expect(dialog.getByLabel('Spec')).toHaveValue(/^A summary the fake runtime wrote\.(\n\nThe investigation's report is saved in the repo as .+)?$/)
    await dialog.getByLabel('Title').fill('Speed up login')
    await dialog.getByRole('button', { name: 'Make ticket', exact: true }).click()
    await expect(dialog).toBeHidden()

    // The original is Done and now links to the new ticket (on the Brief tab).
    await openTab(page, 'Brief')
    await expect(page.getByText('Ticket made from this report:')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Make a ticket from this report', exact: true })).toHaveCount(0)

    await page.getByRole('button', { name: /^← .* board$/ }).click()
    // Done is a narrow strip: its cards show while it is hovered.
    await page.getByRole('region', { name: 'Done' }).hover()
    await expect(page.getByRole('region', { name: 'Done' }).getByText('Why is login slow')).toBeVisible()
    const ready = page.getByRole('region', { name: 'Ready' })
    await expect(ready.getByText('Speed up login')).toBeVisible()

    // The new ticket has the same words and the report, and links back.
    await ready.getByRole('button', { name: /Speed up login/ }).click()
    await expect(page.getByRole('region', { name: 'Your words' }).getByText('Find out why login is slow')).toBeVisible()
    await openTab(page, 'Brief')
    await expect(page.getByRole('region', { name: 'Investigation report' }).getByRole('heading', { name: 'Findings' })).toBeVisible()
    await expect(page.getByText('Made from the report of')).toBeVisible()

    // And back on the original.
    await page.getByRole('button', { name: /#1 Why is login slow/ }).click()
    await openTab(page, 'Brief')
    await expect(page.getByText('Ticket made from this report:')).toBeVisible()
    // Nothing was committed to the repo's main branch.
    expect(git(repo, 'log', '--format=%s', 'main').trim()).toBe('initial')
  } finally {
    await app?.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
  }
})

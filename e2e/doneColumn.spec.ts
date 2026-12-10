import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'

/**
 * Done is no lane: a ticket moved to Done from its card menu leaves its lane, counts in the `Done N · Archive N` link
 * at the end of Review, and has its folder cleaned up.
 * FakeRuntime, a temporary MAINBUS_HOME and a throwaway repo; never the user's board or data home.
 */

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], {
    cwd,
    windowsHide: true,
    stdio: 'pipe'
  })
}

// One app for the whole file, run in order: each test makes its own ticket (its own title).
test.describe.configure({ mode: 'serial' })

let tmp: string
let home: string
let app: ElectronApplication | undefined
let page: Page

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
  home = path.join(tmp, 'home')
  const repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  git(repo, 'init', '-b', 'main')
  fs.writeFileSync(path.join(repo, 'README.md'), '# test repo\n')
  // Like a real project: installed packages are ignored, so they don't count as uncommitted work.
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'initial')
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  delete env['ELECTRON_RUN_AS_NODE']
  // Every role hands off at once, and the window is at board size.
  app = await electron.launch({
    args: ['.'],
    cwd: root,
    env: { ...env, MAINBUS_HOME: home, MAINBUS_RUNTIME: 'fake:e2e/fixtures/handoff.json', MAINBUS_TEST_REPO: repo }
  })
  page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 960))
  await addWorkspace(page)
})

test.afterAll(async () => {
  await app?.close().catch(() => {})
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch {
    // A temp folder left behind is harmless.
  }
})

/** Creates a ticket and starts it; each role hands off at once, so it lands in Review, with its worktree. */
async function ticketInReview(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: 'New ticket' }).click()
  await page.getByLabel('Title').fill(title)
  await page.getByLabel('In your words').fill(`Words for ${title}`)
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('button', { name: new RegExp(title) }).click()
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(page.getByText('Ready for review', { exact: true })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /^← .* board$/ }).click()
  await expect(page.getByRole('region', { name: 'Review', exact: true }).getByText(title)).toBeVisible()
}

/** The ticket worktrees under the data home's `work` folder, one folder per workspace. */
function worktrees(home: string): string[] {
  const work = path.join(home, 'work')
  if (!fs.existsSync(work)) return []
  return fs.readdirSync(work).flatMap((ws) => fs.readdirSync(path.join(work, ws)).map((t) => path.join(ws, t)))
}

const review = (page: Page) => page.getByRole('region', { name: 'Review', exact: true })
const doneLink = (page: Page) => page.locator('[data-done-link]')
/** How many tickets the Done link counts; no link (no Done ticket, nothing archived) is none. */
const doneCount = async (page: Page): Promise<number> => {
  if ((await doneLink(page).count()) === 0) return 0
  return Number(/^Done (\d+)/.exec((await doneLink(page).textContent()) ?? '')?.[1] ?? 0)
}
const cleaning = (page: Page) => page.getByTestId('done-working')

test('Move to Done from the card menu: the card leaves Review, the Done link counts it, focus goes to the link, the folder is cleaned up', async () => {
  const doneBefore = await doneCount(page)
  await ticketInReview(page, 'Ship one')
  expect(worktrees(home)).toHaveLength(1)
  await review(page).getByRole('button', { name: /Ship one/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to Done' }).click()
  await expect(review(page).getByText('Ship one')).toHaveCount(0)
  await expect(doneLink(page)).toHaveText(new RegExp(`^Done ${doneBefore + 1} · Archive \\d+$`))
  await expect(doneLink(page)).toBeFocused()
  await expect(cleaning(page)).toHaveCount(0, { timeout: 30_000 })
  await expect.poll(() => worktrees(home)).toEqual([])
  // Done has no lane: the ticket is found by search, which links to it.
  await page.getByRole('textbox', { name: 'Search tickets' }).fill('Ship one')
  await page.getByTestId('done-hint').getByRole('button', { name: /Ship one/ }).click()
  await expect(page.getByRole('heading', { name: 'Ship one' })).toBeVisible()
  await page.getByRole('button', { name: /^← .* board$/ }).click()
  await page.getByRole('button', { name: 'Clear search' }).click()
})

test('a ticket whose folder holds a deep node_modules tree moves to Done and the folder is gone', async () => {
  await ticketInReview(page, 'Deep tree')
  const [folder] = worktrees(home)
  const base = path.join(home, 'work', folder!, 'node_modules', '.pnpm')
  // Paths past the 260 characters Windows allows by default, as pnpm's store makes under a long folder name.
  for (let i = 0; i < 30; i++) {
    const deep = path.join(base, `package-${i}-${'x'.repeat(80)}@1.0.0`, 'node_modules', `package-${i}-${'y'.repeat(80)}`, 'dist')
    fs.mkdirSync(deep, { recursive: true })
    for (let j = 0; j < 5; j++) fs.writeFileSync(path.join(deep, `file-${j}.js`), 'x')
  }
  const doneBefore = await doneCount(page)

  await review(page).getByRole('button', { name: /Deep tree/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to Done' }).click()
  await expect(doneLink(page)).toHaveText(new RegExp(`^Done ${doneBefore + 1} `))
  await expect(cleaning(page)).toHaveCount(0, { timeout: 60_000 })
  await expect.poll(() => worktrees(home), { timeout: 30_000 }).toEqual([])
})

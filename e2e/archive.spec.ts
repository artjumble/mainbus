import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { backAndClearSearch, doneLink, openDoneTicket } from './doneHelpers'
import { openTab } from './ticketPage'

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], {
    cwd,
    windowsHide: true,
    stdio: 'pipe'
  })
}

/**
 * A Done ticket is archived from its view, found again through Finished tickets, the board search (`#1`) and a blocker
 * link, and restored to Done. FakeRuntime, a temporary MAINBUS_HOME and a throwaway repo.
 */
test('archive a Done ticket, find it three ways, and restore it to Done', async () => {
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
      env: { ...env, MAINBUS_HOME: home, MAINBUS_RUNTIME: 'fake:e2e/fixtures/handoff.json', MAINBUS_TEST_REPO: repo }
    })
    const page: Page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 960))
    await addWorkspace(page)
    const column = (name: string) => page.getByRole('region', { name, exact: true })
    const backToBoard = () => page.getByRole('button', { name: /^← .* board$/ }).click()
    const ticketHeading = (title: string) => page.getByRole('heading', { name: title, level: 2 })

    // #1 goes to Done; #2 is blocked by it.
    await page.getByRole('button', { name: 'New ticket' }).click()
    await page.getByLabel('Title').fill('Old job')
    await page.getByLabel('In your words').fill('Old job')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.getByRole('button', { name: /Old job/ }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Move to Done' }).click()
    await expect(doneLink(page)).toHaveText('Done 1 · Archive 0')

    // Created through the API: the blocker picker is not what this test is about.
    const oldJob = await page.evaluate(async () => {
      const api = (globalThis as unknown as { mainbus: { invoke: (c: string, ...a: unknown[]) => Promise<{ id: string; number: number; title: string }[]> } }).mainbus
      return (await api.invoke('board.get') as unknown as { tickets: { id: string; title: string }[] }).tickets.find((t) => t.title === 'Old job')!.id
    })
    await page.evaluate(async (blocker) => {
      const api = (globalThis as unknown as { mainbus: { invoke: (c: string, ...a: unknown[]) => Promise<{ id: string }> } }).mainbus
      const second = await api.invoke('ticket.create', { title: 'Second job', intent: 'Second job', spec: '', criteria: [], labels: [], column: 'backlog' })
      await api.invoke('ticket.setBlockedBy', second.id, [blocker])
    }, oldJob)
    await expect(column('Backlog').getByText('Second job')).toBeVisible()

    // Archive #1 from its own view: it leaves the board, and its view says so.
    await openDoneTicket(page, 'Old job')
    await page.getByRole('button', { name: 'Archive', exact: true }).click()
    await expect(page.getByText('Archived', { exact: true })).toBeVisible()
    await expect(page.getByText('This ticket is archived. Restore puts it back in Done.')).toBeVisible()
    await backAndClearSearch(page)
    await expect(doneLink(page)).toHaveText('Done 0 · Archive 1')

    // Found through Finished tickets (on the Archived tab, as nothing is left on the board), under a month heading.
    await doneLink(page).click()
    await expect(page.getByRole('heading', { name: 'Finished tickets', level: 2 })).toBeVisible()
    await expect(page.getByRole('heading', { level: 3 })).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 3 })).toHaveText(/^Finished in /)
    await expect(page.getByRole('tab', { name: 'Archived 1' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: '#1 Old job', exact: true })).toBeVisible()
    // Restore shows when the row is hovered.
    const restoreOne = page.getByRole('button', { name: 'Restore #1 Old job' })
    await page.mouse.move(0, 0)
    await expect(restoreOne).toHaveCSS('opacity', '0')
    await page.getByRole('button', { name: '#1 Old job', exact: true }).hover()
    await expect(restoreOne).toHaveCSS('opacity', '1')
    await backToBoard()

    // Found through the board search: #1 offers to open it, and Enter does.
    const search = page.getByRole('textbox', { name: 'Search tickets' })
    await search.fill('#1')
    await expect(page.getByText('#1 Old job is archived.')).toBeVisible()
    await search.press('Enter')
    await expect(ticketHeading('Old job')).toBeVisible()
    await backToBoard()
    await search.fill('')

    // Found through a blocker link on #2.
    await page.getByRole('button', { name: /Second job/ }).click()
    await openTab(page, 'Brief')
    await page.getByRole('list', { name: 'Blockers' }).getByRole('button', { name: '#1 Old job', exact: true }).click()
    await expect(ticketHeading('Old job')).toBeVisible()
    await expect(page.getByText('Archived', { exact: true })).toBeVisible()
    await backToBoard()

    // The ticket's back link returns to Finished tickets, on the same tab.
    await doneLink(page).click()
    await page.getByRole('button', { name: '#1 Old job', exact: true }).click()
    await page.getByRole('button', { name: '← Finished tickets' }).click()
    await expect(page.getByRole('tab', { name: 'Archived 1' })).toHaveAttribute('aria-selected', 'true')

    // Restore it with the selection bar: back on the board.
    await page.getByRole('checkbox', { name: 'Select #1 Old job' }).check()
    await expect(page.getByText('1 selected')).toBeVisible()
    await page.getByRole('button', { name: 'Restore to board' }).click()
    await expect(page.getByText('Nothing is archived yet.')).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Search finished tickets' })).toBeFocused()
    // On the All tab it is there, on the board: selecting it offers no Restore.
    await page.getByRole('tab', { name: 'All' }).click()
    await page.getByRole('checkbox', { name: 'Select #1 Old job' }).check()
    await expect(page.getByText('1 selected')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Restore to board' })).toHaveCount(0)
    await backToBoard()
    await expect(doneLink(page)).toHaveText('Done 1 · Archive 0')
  } finally {
    await app?.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

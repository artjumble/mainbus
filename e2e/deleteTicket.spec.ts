import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { chooseFromMore } from './ticketActions'

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], {
    cwd,
    windowsHide: true,
    stdio: 'pipe'
  })
}

/**
 * Delete… then "Delete permanently instead": a second step that lists what goes, needs a choice about the tickets the ticket
 * blocks, deletes it for good, frees them, and never gives its number to a new ticket. FakeRuntime, a temporary home, a throwaway repo.
 */
test('Delete permanently: two steps, a choice about dependents, and the number is not reused', async () => {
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

    const create = async (title: string, blockedBy?: string): Promise<void> => {
      await page.getByRole('button', { name: 'New ticket' }).click()
      await page.getByLabel('Title').fill(title)
      await page.getByLabel('In your words').fill(title)
      if (blockedBy) {
        await page.getByRole('button', { name: 'More options', exact: true }).click()
        await page.getByLabel('Column').selectOption('ready')
        await page.getByRole('combobox', { name: /Blocked by/ }).click()
        await page.getByRole('option', { name: blockedBy }).click()
      }
      await page.getByRole('button', { name: 'Create', exact: true }).click()
    }
    await create('Old plan')
    await create('Follow-up', '#1 Old plan')
    await expect(column('Ready').getByText('Waits on #1')).toBeVisible()

    // Step one still offers Won't do first; permanent deletion is the quiet choice under it.
    await page.getByRole('button', { name: /Old plan/ }).click()
    await chooseFromMore(page, 'Delete…')
    const first = page.getByRole('dialog', { name: 'Delete #1?' })
    await expect(first.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await first.getByRole('button', { name: 'Delete permanently instead' }).click()

    // Step two: Cancel is focused, what goes and stays is said, and the blocked ticket needs a choice.
    const dialog = page.getByRole('dialog', { name: 'Delete #1 permanently?' })
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await expect(dialog).toContainText("This can't be undone.")
    await expect(dialog.getByRole('list', { name: 'Tickets blocked by #1' })).toContainText('#2 Follow-up')
    const del = dialog.getByRole('button', { name: 'Delete #1 permanently' })
    await expect(del).toBeDisabled()

    // Back returns to the button that led here.
    await dialog.getByRole('button', { name: 'Back' }).click()
    await expect(first.getByRole('button', { name: 'Delete permanently instead' })).toBeFocused()
    await first.getByRole('button', { name: 'Delete permanently instead' }).click()
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()

    // Enter with Cancel focused cancels: it never deletes. The ticket is still on the board.
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    // Still in the ticket's view, which is where Delete… is.
    await expect(page.getByRole('button', { name: 'More', exact: true })).toBeVisible()

    // Reopen, and tick the box: Enter on the checkbox does nothing, so the dialog stays open.
    await chooseFromMore(page, 'Delete…')
    await first.getByRole('button', { name: 'Delete permanently instead' }).click()
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await dialog.getByRole('checkbox', { name: 'Remove #1 as its blocker' }).focus()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeVisible()

    await dialog.getByRole('checkbox', { name: 'Remove #1 as its blocker' }).check()
    await expect(del).toBeEnabled()
    await del.click()
    await expect(dialog).toHaveCount(0)

    // It is gone from the board and the tickets it blocked are free.
    await expect(page.getByRole('button', { name: /Old plan/ })).toHaveCount(0)
    await expect(column('Ready').getByText('Waits on')).toHaveCount(0)
    await expect(column('Ready').getByRole('button', { name: /Follow-up/ })).toBeVisible()

    // Its number is never given again.
    await create('Newer')
    await expect(page.getByRole('button', { name: /#3.*Newer|Newer/ }).first()).toBeVisible()
    await expect(page.getByText('#3').first()).toBeVisible()
    await expect(page.getByText('#1', { exact: true })).toHaveCount(0)
  } finally {
    await app?.close().catch(() => {})
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

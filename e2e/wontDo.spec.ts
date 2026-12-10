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
 * Delete… closes a ticket as Won't do: it is marked as dropped, not finished, the tickets it blocks stay blocked until the
 * user removes it as their blocker, and moving it out of Done clears the mark. FakeRuntime, a temporary home, a throwaway repo.
 */
test("Delete… closes a ticket as Won't do; its dependents stay blocked until released, and moving it back clears it", async () => {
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

    // #1 in Backlog, #2 in Ready, blocked by #1.
    await page.getByRole('button', { name: 'New ticket' }).click()
    await page.getByLabel('Title').fill('Old plan')
    await page.getByLabel('In your words').fill('Old plan')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await page.getByRole('button', { name: 'New ticket' }).click()
    await page.getByLabel('Title').fill('Follow-up')
    await page.getByLabel('In your words').fill('Follow-up')
    await page.getByRole('button', { name: 'More options', exact: true }).click()
    await page.getByLabel('Column').selectOption('ready')
    await page.getByRole('combobox', { name: /Blocked by/ }).click()
    await page.getByRole('option', { name: '#1 Old plan' }).click()
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(column('Ready').getByText('Waits on #1')).toBeVisible()

    // Delete… on #1 opens the dialog: Cancel is focused, and #2 is listed with an unchecked box.
    await page.getByRole('button', { name: /Old plan/ }).click()
    await chooseFromMore(page, 'Delete…')
    const dialog = page.getByRole('dialog', { name: 'Delete #1?' })
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await expect(dialog.getByRole('list', { name: 'Tickets blocked by #1' })).toContainText('#2 Follow-up')
    await expect(dialog.getByRole('checkbox', { name: 'Remove #1 as its blocker' })).not.toBeChecked()
    await dialog.getByRole('textbox', { name: /Reason/ }).fill('Replaced by a new plan')
    await dialog.getByRole('button', { name: "Move to Done as Won't do" }).click()
    await expect(dialog).toHaveCount(0)

    // The ticket view says it was dropped, with the reason, not by color alone.
    await expect(page.locator('[data-wont-do-badge]')).toContainText("Won't do")
    await expect(page.getByText('Replaced by a new plan').first()).toBeVisible()
    await expect(page.getByText("This ticket was closed as Won't do.")).toBeVisible()

    // #2 stays blocked, and the chip names it.
    await page.getByRole('button', { name: /^← .* board$/ }).click()
    await expect(column('Ready').getByText("Waits on #1 (won't do)")).toBeVisible()

    // Moving #1 out of Done clears it: no badge, and #2 is blocked by an ordinary open ticket again.
    await column('Done').focus()
    await page.getByRole('button', { name: /won't do:\s*Old plan/ }).click()
    await chooseFromMore(page, 'Move to…', 'Backlog')
    await expect(page.locator('[data-wont-do-badge]')).toHaveCount(0)
    await expect(page.getByText("This ticket was closed as Won't do.")).toHaveCount(0)

    // Closing it again, this time removing it as #2's blocker, frees #2.
    await chooseFromMore(page, 'Delete…')
    const again = page.getByRole('dialog', { name: 'Delete #1?' })
    await again.getByRole('checkbox', { name: 'Remove #1 as its blocker' }).check()
    await again.getByRole('button', { name: "Move to Done as Won't do" }).click()
    await expect(again).toHaveCount(0)
    await page.getByRole('button', { name: /^← .* board$/ }).click()
    await expect(column('Ready').getByText('Follow-up')).toBeVisible()
    await expect(page.getByText(/Waits on #1/)).toHaveCount(0)
  } finally {
    await app?.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

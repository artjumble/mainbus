import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { addWorkspace } from './addWorkspace'

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], { cwd, windowsHide: true, stdio: 'pipe' })
}

/**
 * Move to… on a ticket whose agent is working: the dialog's Move and stop really stops the run and moves the ticket (FakeRuntime
 * whose agent keeps working, a temporary home, a throwaway repo). Cancel changes nothing.
 */
test('Move and stop ends a working agent and moves the ticket', async () => {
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
      env: { ...env, MAINBUS_HOME: home, MAINBUS_RUNTIME: 'fake:e2e/fixtures/keep-working.json', MAINBUS_TEST_REPO: repo }
    })
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 960))
    await addWorkspace(page)
    const column = (name: string) => page.getByRole('region', { name, exact: true })

    await page.getByRole('button', { name: 'New ticket' }).click()
    await page.getByLabel('Title').fill('Busy ticket')
    await page.getByLabel('In your words').fill('Busy ticket')
    await page.getByLabel('Column').selectOption('ready')
    await page.getByRole('button', { name: 'Create' }).click()
    await expect(column('Ready').getByText('Busy ticket')).toBeVisible()

    await page.getByRole('button', { name: /Busy ticket/ }).click()
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()

    // Cancel changes nothing.
    await page.getByRole('button', { name: 'Move to…' }).click()
    await page.getByRole('menuitem', { name: 'Backlog' }).click()
    const dialog = page.getByRole('dialog', { name: 'Move to Backlog' })
    await expect(dialog).toContainText('stops its agent')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()

    // Move and stop: the agent stops and the ticket is in Backlog.
    await page.getByRole('button', { name: 'Move to…' }).click()
    await page.getByRole('menuitem', { name: 'Backlog' }).click()
    await page.getByRole('dialog', { name: 'Move to Backlog' }).getByRole('button', { name: 'Move and stop' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: /^← .* board$/ }).click()
    await expect(column('Backlog').getByText('Busy ticket')).toBeVisible()
    await expect(column('In progress').getByText('Busy ticket')).toHaveCount(0)
  } finally {
    await app?.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

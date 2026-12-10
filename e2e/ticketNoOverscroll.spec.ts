import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { openDetailsIfNarrow, sizeEnv, sizeSuffix, WINDOW_SIZES } from './windowSize'
import { openTab } from './ticketPage'

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], { cwd, windowsHide: true, stdio: 'pipe' })
}

for (const size of WINDOW_SIZES) {
  test(`a long ticket never scrolls the view past its bottom, and its left column has no horizontal scroll${sizeSuffix(size)}`, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
    let app: ElectronApplication | undefined
    try {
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
          ...sizeEnv(size),
          MAINBUS_HOME: path.join(tmp, 'home'),
          MAINBUS_RUNTIME: 'fake:e2e/fixtures/orchestrator-drafting.json',
          MAINBUS_TEST_REPO: repo
        }
      })
      const page = await app.firstWindow()
      await addWorkspace(page)
      await expect(page.getByRole('button', { name: 'New ticket' })).toBeVisible()
      const token = 'x'.repeat(170)
      const created = await page.evaluate(
        async ({ token }) => {
          const api = (globalThis as unknown as { mainbus: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }).mainbus
          const blocker = (await api.invoke('ticket.create', { title: 'Blocker ' + 'long '.repeat(30) + token, intent: 'b', spec: '', criteria: [], labels: [], column: 'backlog' })) as { id: string }
          const ticket = (await api.invoke('ticket.create', {
            title: 'A long ticket '.repeat(8),
            intent: 'Words ' + token + ' '.repeat(1) + 'more '.repeat(300),
            spec: Array.from({ length: 120 }, (_, i) => `Spec line ${i} ${'wide '.repeat(10)}`).join('\n') + token,
            criteria: [token, ...Array.from({ length: 30 }, (_, i) => `Criterion ${i}`)],
            labels: ['label-' + token],
            column: 'backlog'
          })) as { id: string }
          await api.invoke('ticket.appendIntent', ticket.id, 'Added ' + token)
          await api.invoke('ticket.setBlockedBy', ticket.id, [blocker.id])
          return ticket.id
        },
        { token }
      )
      expect(created).toBeTruthy()
      await page.getByRole('button', { name: /A long ticket/ }).first().click()
      await openDetailsIfNarrow(page)
      if (size === null) await expect(page.getByRole('separator', { name: 'Resize ticket summary' })).toBeVisible()

      const measure = (): Promise<{ main: number; column: number }> =>
        page.evaluate(() => {
          const main = document.querySelector('[data-testid="main-scroll"]') as HTMLElement
          const col = document.querySelector('#ticket-details') as HTMLElement
          return { main: main.scrollHeight - main.clientHeight, column: col.scrollWidth - col.clientWidth }
        })
      const column = page.locator('#ticket-details')
      const noOverflow = async (): Promise<void> => expect(await measure()).toEqual({ main: 0, column: 0 })

      // Every width the column can have, and the usage banner's room taken from the top.
      const widths: Array<string | null> = size === null ? [null, 'Home', 'End'] : [null]
      for (const withBanner of [false, true]) {
        if (withBanner)
          await page.evaluate(() => {
            const status = document.querySelector('[role="status"][aria-label="Usage limit"]') as HTMLElement
            const filler = document.createElement('div')
            filler.style.height = '52px'
            status.append(filler)
          })
        for (const key of widths) {
          if (key) {
            await page.getByRole('separator', { name: 'Resize ticket summary' }).focus()
            await page.keyboard.press(key)
          }
          await column.evaluate((el) => (el.scrollTop = el.scrollHeight))
          await noOverflow()
          // Focusing each field scrolls it into view; none of that may extend Main's scroll area.
          const fields = column.locator('textarea, input, button')
          const count = await fields.count()
          for (let i = 0; i < count; i++) {
            const f = fields.nth(i)
            if (await f.isVisible()) {
              await f.focus()
              await noOverflow()
            }
          }
        }
      }

      // Every tab: no side scroll in the page or in the tab's panel, whatever long text it holds.
      for (const name of ['Brief', 'Usage and time', 'Outcome', 'Conversation'] as const) {
        await openTab(page, name)
        const over = await page.evaluate(() => {
          const main = document.querySelector('[data-testid="main-scroll"]') as HTMLElement
          const panel = document.querySelector('[role="tabpanel"]') as HTMLElement
          return { main: main.scrollHeight - main.clientHeight, mainX: main.scrollWidth - main.clientWidth, panelX: panel.scrollWidth - panel.clientWidth }
        })
        expect(over, name).toEqual({ main: 0, mainX: 0, panelX: 0 })
      }
    } finally {
      await app?.close()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
}

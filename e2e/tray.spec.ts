import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { closeSettings, openSettings } from './settings'
import { replyBox } from './ticketPage'

const root = path.resolve(import.meta.dirname, '..')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], {
    cwd,
    windowsHide: true,
    stdio: 'pipe'
  })
}

interface Session {
  app: ElectronApplication
  page: Page
  /** Resolves with the exit code when the process ends on its own. */
  exited: Promise<number | null>
}

async function launch(home: string, repo: string, fixture: string, extra: Record<string, string> = {}): Promise<Session> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  delete env['ELECTRON_RUN_AS_NODE']
  const app = await electron.launch({
    args: ['.'],
    cwd: root,
    env: { ...env, MAINBUS_HOME: home, MAINBUS_RUNTIME: `fake:e2e/fixtures/${fixture}`, MAINBUS_TEST_REPO: repo, ...extra }
  })
  const child = app.process()
  const exited = new Promise<number | null>((resolve) => {
    if (child.exitCode !== null) resolve(child.exitCode)
    else child.once('exit', (code) => resolve(code))
  })
  return { app, page: await app.firstWindow(), exited }
}

/** Waits for the app's own exit (never ends the process): fails if it doesn't happen by itself. */
async function exitsByItself(s: Session): Promise<number | null> {
  return Promise.race([
    s.exited,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The app did not exit on its own')), 20_000))
  ])
}

const isVisible = (app: ElectronApplication): Promise<boolean> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false)

const onLinux = process.platform === 'linux'
/** "Out of sight": hidden to the tray, or on Linux minimized (the tray may not exist there). */
const isAway = (app: ElectronApplication): Promise<boolean> =>
  onLinux
    ? app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMinimized() ?? false)
    : isVisible(app).then((v) => !v)
const STILL_RUNNING_BODY = onLinux
  ? 'Agents keep working, so the window was minimized. Mainbus quits once they finish; to quit sooner, close it from the taskbar or dock, or choose Quit in the tray menu.'
  : 'Agents keep working, and Mainbus quits once they finish. Quit sooner from the tray icon.'

type Hook = {
  tooltip(): string
  trayClick(): void
  choose(label: string): void
  notifications(): { title: string; body: string }[]
  clickNotification(i: number): void
}
const tray = <T>(app: ElectronApplication, fn: (hook: Hook) => T): Promise<T> =>
  app.evaluate((_, source) => {
    const hook = (globalThis as unknown as { __mainbusTray: Hook }).__mainbusTray
    return (new Function('hook', `return (${source})(hook)`) as (h: Hook) => T)(hook)
  }, fn.toString())

function makeRepo(tmp: string): { home: string; repo: string } {
  const home = path.join(tmp, 'home')
  const repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  git(repo, 'init', '-b', 'main')
  fs.writeFileSync(path.join(repo, 'README.md'), '# test repo\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'initial')
  return { home, repo }
}

function cleanup(tmp: string | null): void {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

/** Picks "Keep Mainbus running" in Settings, Window and tray. */
async function chooseKeepRunning(page: Page): Promise<void> {
  const dialog = await openSettings(page, 'Window and tray')
  const keep = dialog.getByRole('radio', { name: /^Keep Mainbus running/ })
  await keep.click()
  await expect(keep).toBeChecked()
  await closeSettings(page)
}

async function createTicket(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: 'New ticket' }).click()
  await page.getByLabel('Title').fill(title)
  await page.getByLabel('In your words').fill(title)
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByRole('button', { name: new RegExp(title) })).toBeVisible()
}

test('closing the window with an agent working keeps it running in the tray; the tray reopens the same board and Quit stops it cleanly', async () => {
  let tmp: string | null = null
  let session: Session | null = null
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
    const { home, repo } = makeRepo(tmp)
    session = await launch(home, repo, 'tray-by-role.json')
    const { app, page } = session
    await addWorkspace(page)
    await createTicket(page, 'Alpha ticket')
    await page.getByRole('button', { name: /Alpha ticket/ }).click()
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(page.getByText('Planner: on it.')).toBeVisible()
    await page.getByRole('button', { name: /^← .* board$/ }).click()
    await expect(page.getByRole('region', { name: 'In progress' }).getByText('Alpha ticket')).toBeVisible()
    await expect.poll(() => tray(app, (h) => h.tooltip())).toBe('Mainbus: 1 working')

    // Closing hides the window; the process and the agent go on, and the first time says so.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
    await expect.poll(() => isAway(app)).toBe(true)
    expect(session.app.process().exitCode).toBeNull()
    expect(await tray(app, (h) => h.tooltip())).toBe('Mainbus: 1 working')
    // On macOS closing the window always hides it, as other Mac apps do, and says nothing.
    expect(await tray(app, (h) => h.notifications())).toEqual(
      process.platform === 'darwin' ? [] : [{ title: 'Mainbus is still running', body: STILL_RUNNING_BODY }]
    )

    // A click on the tray icon brings the same board back, the card still In progress, and the same agent answers.
    await tray(app, (h) => h.trayClick())
    await expect.poll(() => isVisible(app)).toBe(true)
    await expect(page.getByRole('region', { name: 'In progress' }).getByText('Alpha ticket')).toBeVisible()
    await page.getByRole('button', { name: /Alpha ticket/ }).click()
    await replyBox(page).fill('Are you there?')
    await page.getByRole('main').getByRole('button', { name: 'Send' }).click()
    await expect(page.getByText('Planner: still here.')).toBeVisible()

    // Quit from the tray menu ends the process on its own, with a clean exit.
    await tray(app, (h) => h.choose('Quit')).catch(() => {})
    expect(await exitsByItself(session)).toBe(0)

    // The agent resumes on the next launch.
    session = await launch(home, repo, 'tray-by-role.json')
    await session.page.getByRole('button', { name: /Alpha ticket/ }).click()
    await expect(session.page.getByText('Planner: back after the restart.')).toBeVisible()
  } finally {
    await session?.app.close().catch(() => {})
    cleanup(tmp)
  }
})

test('closing the window with no agent working quits at once by default', async () => {
  let tmp: string | null = null
  let session: Session | null = null
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
    const { home, repo } = makeRepo(tmp)
    session = await launch(home, repo, 'tray-by-role.json')
    await addWorkspace(session.page)
    await createTicket(session.page, 'Idle ticket')
    await session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
    expect(await exitsByItself(session)).toBe(0)
  } finally {
    await session?.app.close().catch(() => {})
    cleanup(tmp)
  }
})

test('with Keep Mainbus running chosen, closing the window with no agent keeps it running until Quit', async () => {
  let tmp: string | null = null
  let session: Session | null = null
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
    const { home, repo } = makeRepo(tmp)
    session = await launch(home, repo, 'tray-by-role.json')
    const { app, page } = session
    await addWorkspace(page)
    await chooseKeepRunning(page)

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
    await expect.poll(() => isAway(app)).toBe(true)
    expect(app.process().exitCode).toBeNull()

    await tray(app, (h) => h.choose('Quit')).catch(() => {})
    expect(await exitsByItself(session)).toBe(0)
  } finally {
    await session?.app.close().catch(() => {})
    cleanup(tmp)
  }
})

test('keep running until agents finish: the closed app stays while the agent works, then quits on its own', async () => {
  let tmp: string | null = null
  let session: Session | null = null
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
    const { home, repo } = makeRepo(tmp)
    // The file that lets the Planner go on must not count as uncommitted work, or its handoff is refused.
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), 'release-planner\n')
    session = await launch(home, repo, 'tray-until-finish-by-role.json', { MAINBUS_TEST_QUIT_GRACE_MS: '500' })
    const { app, page } = session
    await addWorkspace(page)
    await createTicket(page, 'Finishing ticket')
    await page.getByRole('button', { name: /Finishing ticket/ }).click()
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(page.getByText('Planner: on it.')).toBeVisible()

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
    await expect.poll(() => isAway(app)).toBe(true)
    expect(app.process().exitCode).toBeNull()

    // The agents finish: the ticket's folder is the one worktree that isn't the repo itself.
    const folders = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: repo, windowsHide: true, encoding: 'utf8' })
      .split(/\r?\n/)
      .filter((line) => line.startsWith('worktree '))
      .map((line) => path.resolve(line.slice('worktree '.length)))
    expect(folders).toHaveLength(2)
    fs.writeFileSync(path.join(folders[1]!, 'release-planner'), '')
    expect(await exitsByItself(session)).toBe(0)
  } finally {
    await session?.app.close().catch(() => {})
    cleanup(tmp)
  }
})

test('a ticket reaching Needs you while the window is hidden gets one toast, and clicking it opens the ticket', async () => {
  let tmp: string | null = null
  let session: Session | null = null
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-e2e-'))
    const { home, repo } = makeRepo(tmp)
    session = await launch(home, repo, 'board-answer-by-role.json', { MAINBUS_FAKE_CLOCK: 'now' })
    const { app, page } = session
    // Windows may not focus a window launched in the background, and an unfocused window rightly gets a toast for the
    // first needs-you too. The user is looking at the window here until it is closed.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]!.isFocused = () => true
    })
    await addWorkspace(page)
    // The only agent will be waiting on the user, which "keep running until agents finish" would not stay open for.
    await chooseKeepRunning(page)
    await createTicket(page, 'Add hello file')
    await page.getByRole('button', { name: /Add hello file/ }).click()
    await replyBox(page).fill('Please add hello.txt')
    await page.getByRole('main').getByRole('button', { name: 'Send' }).click()
    await expect(page.locator('[data-event="decision"]')).toContainText('Where should hello.txt go?')
    await page.getByRole('button', { name: /^← .* board$/ }).click()
    await expect.poll(() => tray(app, (h) => h.tooltip())).toContain('1 needs you')

    // Later… > Tomorrow: the decision leaves Needs you, and with Keep Mainbus running closing hides the window.
    const inbox = page.getByRole('region', { name: 'Needs you' })
    await inbox.getByRole('button', { name: 'Later', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Tomorrow' }).click()
    await expect(inbox.locator('[data-needs-card]')).toHaveCount(0)
    await expect.poll(() => tray(app, (h) => h.tooltip())).not.toContain('needs you')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
    await expect.poll(() => isAway(app)).toBe(true)
    expect(app.process().exitCode).toBeNull()

    // Two days on, the decision is back in Needs you: one toast, and clicking it shows the ticket.
    await app.evaluate(async () => {
      const clock = (globalThis as { __mainbusClock?: { advance(ms: number): Promise<void> } }).__mainbusClock
      if (!clock) throw new Error('The fake clock is not on')
      await clock.advance(2 * 24 * 60 * 60 * 1000)
    })
    await expect.poll(async () => (await tray(app, (h) => h.notifications())).map((n) => n.title)).toContain('#1 needs you')
    expect((await tray(app, (h) => h.notifications())).filter((n) => n.title === '#1 needs you')).toHaveLength(1)
    const index = (await tray(app, (h) => h.notifications())).findIndex((n) => n.title === '#1 needs you')
    await app.evaluate((_, i) => (globalThis as unknown as { __mainbusTray: Hook }).__mainbusTray.clickNotification(i), index)
    await expect.poll(() => isVisible(app)).toBe(true)
    await expect(page.getByRole('heading', { name: 'Add hello file' })).toBeVisible()
    await expect(page.locator('[data-event="decision"]')).toContainText('Where should hello.txt go?')
  } finally {
    await session?.app.close().catch(() => {})
    cleanup(tmp)
  }
})

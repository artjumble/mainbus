/// <reference lib="dom" />
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { addWorkspace } from './addWorkspace'
import { THEME_IDS, themeOf, type ThemeId } from '../src/shared/domain'

const root = path.resolve(import.meta.dirname, '..')
const SHOTS = path.join(root, 'test-results', 'artboards')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Mainbus E2E', '-c', 'user.email=e2e@mainbus.test', ...args], {
    cwd,
    windowsHide: true,
    stdio: 'pipe'
  })
}

/** A throwaway git repository with one commit, in a folder of the given name. */
export function makeRepo(parent: string, name: string): string {
  const dir = path.join(parent, name)
  fs.mkdirSync(dir)
  git(dir, 'init', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'README.md'), '# test repo\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-m', 'initial')
  return dir
}

export interface Artboard {
  app: ElectronApplication
  page: Page
  /** The throwaway repository the first workspace opens. */
  repo: string
  /** The temporary folder holding the data home and the repositories. */
  tmp: string
}

interface Options {
  /** A FakeRuntime script file, as `MAINBUS_RUNTIME=fake:<file>` takes it. */
  fixture: string
  /** The content size of the window: the artboard's size. */
  size: { width: number; height: number }
  /** Name of the repository folder, which is the workspace's name. */
  repoName?: string
  /** Adds the repository as a workspace first (the default); false leaves the welcome screen. */
  openWorkspace?: boolean
}

export { THEME_IDS, type ThemeId }

/**
 * `pnpm artboards:screenshots` sets MAINBUS_ARTBOARD_THEMES=all: every artboard in every theme, with the screenshots of
 * each. The normal e2e run leaves it unset: the artboards run once, in the default (Light) theme.
 */
export const ALL_THEMES = process.env['MAINBUS_ARTBOARD_THEMES'] === 'all'

/** Picks the Theme the way the settings do (through the bridge), and waits for the page to be drawn in it. */
export async function useTheme(page: Page, id: ThemeId): Promise<void> {
  await page.evaluate((t) => (globalThis as unknown as { mainbus: { invoke: (c: string, ...a: unknown[]) => Promise<unknown> } }).mainbus.invoke('settings.setTheme', t), id)
  await expect(page.locator('html')).toHaveAttribute('data-mainbus-theme', id)
  await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', themeOf(id).scheme)
}

/**
 * Runs `body` against the app with FakeRuntime, a temporary MAINBUS_HOME and a throwaway repository, sized like the
 * artboard, once in the default theme (in each theme with ALL_THEMES), each time in a fresh data home. Never touches the user's data home or board.
 */
export async function withArtboard(options: Options, body: (board: Artboard) => Promise<void>): Promise<void> {
  // The work once per theme: the time too.
  const themes: readonly ThemeId[] = ALL_THEMES ? THEME_IDS : ['light']
  test.setTimeout(test.info().timeout * themes.length)
  for (const id of themes) await withArtboardIn(id, options, body)
}

async function withArtboardIn(theme: ThemeId, options: Options, body: (board: Artboard) => Promise<void>): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-artboard-'))
  let app: ElectronApplication | undefined
  try {
    const home = path.join(tmp, 'home')
    const repo = makeRepo(tmp, options.repoName ?? 'web-app')
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    delete env['ELECTRON_RUN_AS_NODE']
    app = await electron.launch({
      args: ['.'],
      cwd: root,
      env: { ...env, MAINBUS_HOME: home, MAINBUS_RUNTIME: `fake:${options.fixture}`, MAINBUS_TEST_REPO: repo }
    })
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }, [width, height]) => {
      BrowserWindow.getAllWindows()[0]!.setContentSize(width!, height!)
    }, [options.size.width, options.size.height])
    // Light is the default: the Light run leaves the setting alone, as a new user would.
    if (theme !== 'light') await useTheme(page, theme)
    if (options.openWorkspace !== false) {
      await addWorkspace(page)
    }
    await body({ app, page, repo, tmp })
  } catch (error) {
    // The app is closed below, before Playwright could take its own picture of the failure.
    const picture = await app?.windows()[0]?.screenshot({ timeout: 5_000 }).catch(() => undefined)
    if (picture) await test.info().attach('failure', { body: picture, contentType: 'image/png' })
    throw error
  } finally {
    await app?.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // A temp folder left behind is harmless.
    }
  }
}

/**
 * Saves a screenshot of the window to test-results/artboards/<slug>.png (ignored by git), for the wireframe pass; in
 * another theme to <slug>-<theme>.png beside it (<slug>-dark.png, <slug>-night-owl.png, ...).
 */
export async function shot(page: Page, slug: string): Promise<void> {
  fs.mkdirSync(SHOTS, { recursive: true })
  const theme = (await page.locator('html').getAttribute('data-mainbus-theme')) ?? 'light'
  // Playwright finishes the short animations (the recently-changed outline) and stops endless ones before the picture.
  await page.screenshot({ path: path.join(SHOTS, `${slug}${theme === 'light' ? '' : `-${theme}`}.png`), animations: 'disabled' })
}

export interface NewTicket {
  title: string
  intent?: string
  spec?: string
  criteria?: string[]
  labels?: string
  column?: 'backlog' | 'ready'
}

/** Creates a ticket through the New ticket dialog. */
export async function createTicket(page: Page, ticket: NewTicket): Promise<void> {
  await page.getByRole('button', { name: 'New ticket' }).first().click()
  await page.getByLabel('Title').fill(ticket.title)
  await page.getByLabel('In your words').fill(ticket.intent ?? ticket.title)
  await page.getByRole('button', { name: 'More options', exact: true }).click()
  if (ticket.spec) await page.getByLabel('Spec').fill(ticket.spec)
  if (ticket.criteria) await page.getByLabel('Acceptance criteria').fill(ticket.criteria.join('\n'))
  if (ticket.labels) await page.getByLabel('Labels').fill(ticket.labels)
  if (ticket.column) await page.getByLabel('Column').selectOption(ticket.column)
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  // The dialog closes once the ticket is made: a failure here is the create, one below is the board not showing the card.
  await expect(page.getByRole('dialog', { name: /^New ticket/ })).toBeHidden()
  const card = page.getByRole('button', { name: new RegExp(ticket.title) })
  // Backlog shows five cards: a sixth is behind "Show N more", which opens it.
  await expect(card.or(page.getByRole('button', { name: /^Show \d+ more$/ }))).not.toHaveCount(0)
  if ((await card.count()) === 0) await page.getByRole('button', { name: /^Show \d+ more$/ }).click()
  await expect(card).toBeVisible()
}

/** Opens the ticket's card from the board. */
export async function openTicket(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(title) }).first().click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
}

/** Back to the board from a ticket. */
export async function backToBoard(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^← .* board$/ }).click()
}

export interface LaneLayout {
  /** Each lane's top and bottom, and the board's, in the window. */
  lanes: { top: number; bottom: number }[]
  /** Each lane's grid cell: the full-height box that takes a drop anywhere in the lane's track. */
  cells: { top: number; bottom: number }[]
  board: { top: number; bottom: number }
  /** The bottom of the board area: the window's height, less the board's bottom padding. */
  areaBottom: number
  /** Every lane's top and bottom border widths, in px. */
  laneBorders: number[]
  /** Every card's top border width, in px. */
  cardBorders: number[]
}

/** Measures the board's lanes (the empty board's placeholder lanes too), their borders and their cards'. */
export function laneLayout(page: Page): Promise<LaneLayout> {
  return page.evaluate(() => {
    const lanes = Array.from(document.querySelectorAll<HTMLElement>('[data-lane]'))
    // The grid: the lane's parent on the empty board, its parent's parent (the lane sits in a cell) on the real one.
    let board = lanes[0]!.parentElement!
    while (getComputedStyle(board).display !== 'grid') board = board.parentElement!
    const cellOf = (lane: Element): Element => {
      let el = lane
      while (el.parentElement !== board) el = el.parentElement!
      return el
    }
    const root = board.closest<HTMLElement>('main > *') ?? board
    const box = (el: Element): { top: number; bottom: number } => {
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom }
    }
    return {
      lanes: lanes.map(box),
      cells: lanes.map((l) => box(cellOf(l))),
      board: box(board),
      areaBottom: window.innerHeight - parseFloat(getComputedStyle(root).paddingBottom),
      laneBorders: lanes.flatMap((l) => [parseFloat(getComputedStyle(l).borderTopWidth), parseFloat(getComputedStyle(l).borderBottomWidth)]),
      cardBorders: lanes.flatMap((l) =>
        Array.from(l.querySelectorAll('[data-card-title]')).map((t) =>
          parseFloat(getComputedStyle(t.closest('[data-ticket-card]')!).borderTopWidth)
        )
      )
    }
  })
}

/**
 * Every lane is the same height: it starts at the board's top and ends at its bottom, and the board ends at the bottom
 * of the window's board area, so the page has no vertical scroll (each lane's list scrolls on its own). Lanes have no
 * top or bottom border, and cards keep theirs.
 */
export async function expectFullHeightLanes(page: Page): Promise<LaneLayout> {
  const layout = await laneLayout(page)
  expect(layout.lanes).toHaveLength(4)
  for (const lane of layout.lanes) {
    expect(lane.top).toBeCloseTo(layout.board.top, 0)
    expect(lane.bottom).toBeCloseTo(layout.board.bottom, 0)
  }
  for (const cell of layout.cells) {
    expect(cell.top).toBeCloseTo(layout.board.top, 0)
    expect(cell.bottom).toBeCloseTo(layout.board.bottom, 0)
  }
  expect(Math.abs(layout.board.bottom - layout.areaBottom)).toBeLessThanOrEqual(1)
  const overflow = await page.evaluate(() => {
    const main = document.querySelector('[data-testid="main-scroll"]')!
    return main.scrollHeight - main.clientHeight
  })
  expect(overflow).toBeLessThanOrEqual(1)
  for (const w of layout.laneBorders) expect(w).toBe(0)
  // 1 px, which the display's scaling can round down to a device pixel.
  for (const w of layout.cardBorders) expect(w).toBeGreaterThan(0)
  return layout
}

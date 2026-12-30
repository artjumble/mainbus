/// <reference lib="dom" />
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
// `.mjs` names sidebar.mts in a way both TypeScript and Playwright resolve, with no tsconfig option.
import { sidebar } from '../../docs/guide/.vitepress/sidebar.mjs'
import { expectImagesLoad, expectNoAxeViolations, openViewer, size, type AxeException } from './browser'
import { serveSite, site } from './serve'

/**
 * `pnpm site:check`, the user guide: every page in the sidebar, as built into site/docs/ (`pnpm docs:build`), in the
 * same window and local server as site.spec.ts.
 */

const guide = path.resolve(import.meta.dirname, '..', '..', 'docs', 'guide')
const links = sidebar.flatMap((group) => group.items.map((item) => item.link))
const address = (link: string): string => `/docs${link}`

/** A page's `# ` heading in its source, as it reads once rendered. */
function heading(link: string): string {
  const source = fs.readFileSync(path.join(guide, `${link.endsWith('/') ? `${link}index` : link}.md`), 'utf8')
  return /^# (.+?)\r?$/m.exec(source)![1]!.replace(/`/g, '')
}

const axeExceptions: AxeException[] = [
  // VitePress's search button is named "Search" and also shows its shortcut, "Ctrl K", which axe wants in the name. The
  // markup is VitePress's own: the theme could only satisfy the rule by taking the shortcut hint off the screen.
  { rule: 'label-content-name-mismatch', selector: '.DocSearch-Button' }
]

let server: Awaited<ReturnType<typeof serveSite>>
let base: string
let viewer: ElectronApplication
let page: Page

test.beforeAll(async () => {
  server = await serveSite()
  base = server.base
  ;({ viewer, page } = await openViewer())
})

test.afterAll(async () => {
  await viewer?.close().catch(() => {})
  await server?.close()
})

/** Goes to an address and waits until VitePress's app has taken over the page. */
async function open(pathname: string, status = 200): Promise<void> {
  const res = await page.goto(`${base}${pathname}`)
  expect(res!.status(), pathname).toBe(status)
  await page.waitForFunction(() => '__vue_app__' in document.getElementById('app')!)
}

test('each page passes axe and its images load', async () => {
  await page.emulateMedia({ colorScheme: 'light' })
  // A phone width too: only there do tables and long code lines scroll, which axe has rules for.
  for (const width of [1440, 360]) {
    await size(page, width)
    for (const link of links) {
      await open(address(link))
      await expectImagesLoad(page, `${link} at ${width}px`)
      await expectNoAxeViolations(page, `${link} at ${width}px`, axeExceptions)
    }
    await open('/docs/no/such/page', 404)
    await expectNoAxeViolations(page, `the docs 404 at ${width}px`, axeExceptions)
  }
})

test('the docs are light only', async () => {
  await size(page, 1440)
  for (const link of links) {
    const look = async (scheme: 'light' | 'dark'): Promise<{ dark: boolean; colorScheme: string; background: string }> => {
      await page.emulateMedia({ colorScheme: scheme })
      await open(address(link))
      return page.evaluate(() => ({
        dark: document.documentElement.classList.contains('dark'),
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
        background: getComputedStyle(document.body).backgroundColor
      }))
    }
    const light = await look('light')
    const dark = await look('dark')
    expect(dark.dark, link).toBe(false)
    expect(dark.colorScheme, link).toBe('light')
    expect(dark.background, link).toBe(light.background)
  }
})

test('nothing overflows sideways', async () => {
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [360, 768, 1024, 1440]) {
    await size(page, width)
    for (const link of links) {
      await open(address(link))
      const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
      expect(scroll, `${link} at ${width}px`).toBeLessThanOrEqual(client)
    }
  }
})

test('the text is there without JavaScript', async () => {
  for (const link of links) {
    const html = await (await page.request.get(`${base}${address(link)}`)).text()
    // Parsed by the browser without running any of its scripts.
    const found = await page.evaluate((text) => {
      const doc = new DOMParser().parseFromString(text, 'text/html')
      return {
        h1: (doc.querySelector('h1')?.textContent ?? '').replace(/\u200b/g, '').trim(),
        sidebar: Array.from(doc.querySelectorAll('.VPSidebar a'), (a) => a.getAttribute('href'))
      }
    }, html)
    expect(found.h1, link).toBe(heading(link))
    expect(found.sidebar, link).toEqual(expect.arrayContaining(links.map(address)))
  }
})

test("every internal link's #fragment is an id on its target page", async () => {
  const built = path.join(site, 'docs')
  const pages = fs
    .readdirSync(built, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.html'))
    .map((file) => `/docs/${file.replaceAll(path.sep, '/').replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '')}`)
  expect(pages).toEqual(expect.arrayContaining(links.map(address)))

  // Parsed by the browser without running any scripts, so these are the links and ids in the built files.
  const read = async (pathname: string): Promise<{ hrefs: string[]; ids: string[] }> => {
    const html = await (await page.request.get(`${base}${pathname}`)).text()
    return page.evaluate((text) => {
      const doc = new DOMParser().parseFromString(text, 'text/html')
      return {
        hrefs: Array.from(doc.querySelectorAll('a[href]'), (a) => a.getAttribute('href')!),
        ids: Array.from(doc.querySelectorAll('[id]'), (el) => el.id)
      }
    }, html)
  }
  const contents = new Map<string, Awaited<ReturnType<typeof read>>>()
  const contentsOf = async (pathname: string): Promise<Awaited<ReturnType<typeof read>>> => {
    if (!contents.has(pathname)) contents.set(pathname, await read(pathname))
    return contents.get(pathname)!
  }

  const broken: string[] = []
  let betweenPages = 0
  for (const from of pages) {
    for (const href of (await contentsOf(from)).hrefs) {
      const target = new URL(href, `${base}${from}`)
      if (target.origin !== base || target.hash === '') continue
      if (target.pathname !== from) betweenPages++
      if (!(await contentsOf(target.pathname)).ids.includes(decodeURIComponent(target.hash.slice(1)))) broken.push(`${from}: ${href}`)
    }
  }
  expect(broken, 'links whose #fragment matches no id').toEqual([])
  // Otherwise the check above could pass by finding no links.
  expect(betweenPages).toBeGreaterThan(0)
})

test('/docs reaches the docs home', async () => {
  await page.emulateMedia({ colorScheme: 'light' })
  await size(page, 1440)
  await open('/docs')
  expect(page.url()).toBe(`${base}/docs/`)
  await page.locator('.VPSidebar a').last().click()
  await expect(page).toHaveURL(`${base}${address(links.at(-1)!)}`)
  await expect(page.getByRole('heading', { level: 1, name: heading(links.at(-1)!) })).toBeVisible()
  expect((await page.request.get(page.url())).status()).toBe(200)
})

test('an unknown docs page answers 404 with a way back', async () => {
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [1440, 360]) {
    await size(page, width)
    await open('/docs/nope', 404)
    await expect(page.locator('.NotFound a[href="/docs/"]')).toBeVisible()
  }
})

test('search finds a page', async () => {
  await page.emulateMedia({ colorScheme: 'light' })
  await size(page, 1440)
  await open('/docs/')
  await page.getByRole('button', { name: 'Search' }).click()
  await page.getByRole('searchbox').fill('worktree')
  await expect(page.locator('.VPLocalSearchBox .result').filter({ hasText: 'Core concepts' }).first()).toBeVisible()
})

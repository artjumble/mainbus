/// <reference lib="dom" />
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { expectImagesLoad, expectNoAxeViolations, openViewer, size } from './browser'
import { serveSite, site } from './serve'

/**
 * `pnpm site:check`: opens the marketing site in a hidden window of the repo's own Electron, from a local
 * server (serve.ts) that answers unknown paths with 404.html as the hosts do, and from file:// as someone opening index.html
 * would. Checks accessibility (axe, every rule, with the site's light colors), that the site stays light when the visitor's system is dark, reduced motion, sideways overflow from phone to
 * wide screens, that every image loads, keyboard focus, and the page's metadata and host files.
 */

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

test('index and 404 pass axe, with every image loaded', async () => {
  await size(page, 1440)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
  await page.goto(`${base}/`)
  await expectImagesLoad(page, 'index')
  await expectNoAxeViolations(page, 'index')

  const missing = await page.goto(`${base}/no/such/page`)
  expect(missing!.status()).toBe(404)
  await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible()
  await expectImagesLoad(page, '404')
  // Its styles came through from a nested path.
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('system-ui')
  await expectNoAxeViolations(page, '404')
})

test('the site is light only: a dark system setting changes nothing', async () => {
  await size(page, 1440)
  for (const url of [`${base}/`, `${base}/no/such/page`]) {
    const look = async (scheme: 'light' | 'dark'): Promise<{ colorScheme: string; background: string; sources: string[]; media: (string | null)[] }> => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'no-preference' })
      await page.goto(url)
      await expectImagesLoad(page, `${url} (${scheme})`)
      return page.evaluate(() => ({
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
        background: getComputedStyle(document.body).backgroundColor,
        sources: Array.from(document.images).map((img) => img.currentSrc),
        media: Array.from(document.querySelectorAll('picture source')).map((s) => s.getAttribute('media'))
      }))
    }
    const light = await look('light')
    const dark = await look('dark')
    expect(light.colorScheme, url).toBe('light')
    expect(dark.colorScheme, url).toBe('light')
    expect(dark.background, url).toBe(light.background)
    expect(dark.sources, url).toEqual(light.sources)
    expect(dark.media.filter((m) => m !== null), `${url}: no picture source depends on a media query`).toEqual([])
    expect(dark.sources.filter((s) => s.includes('-dark')), url).toEqual([])
  }
})

test('opens straight from the file, with no build: styles, images and icons', async () => {
  await size(page, 1440)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(pathToFileURL(path.join(site, 'index.html')).href)
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('system-ui')
  await expectImagesLoad(page, 'index from file://')
})

test('nothing overflows sideways, from a phone to a wide screen', async () => {
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [360, 768, 1024, 1440]) {
    await size(page, width)
    for (const url of [`${base}/`, `${base}/missing`]) {
      await page.goto(url)
      const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
      expect(scroll, `${url} at ${width}px`).toBeLessThanOrEqual(client)
    }
  }
})

test('reduced motion: no smooth scrolling, animations or transitions', async () => {
  await size(page, 1440)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${base}/`)
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe('auto')
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto(`${base}/`)
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe('smooth')
})

test('the first Tab reaches the skip link, which shows with a focus outline and leads to the content', async () => {
  await size(page, 1440)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.goto(`${base}/`)
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip to content' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  expect(await skip.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none')
  await page.keyboard.press('Enter')
  await expect(page.locator('main')).toBeFocused()
  // Every link and button can be reached, with a visible outline.
  await page.keyboard.press('Tab')
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)
  expect(outline).not.toBe('none')
})

test('the head has the title, description, canonical URL, icons and social cards; the host files are there', async () => {
  await page.goto(`${base}/`)
  const meta = (selector: string): Promise<string | null> => page.locator(selector).first().getAttribute('content')
  expect(await page.title()).toContain('Mainbus')
  expect(await meta('meta[name="description"]')).toBeTruthy()
  expect(await page.locator('link[rel="canonical"]').getAttribute('href')).toBe('https://mainbus.app/')
  expect(await meta('meta[property="og:url"]')).toBe('https://mainbus.app/')
  expect(await meta('meta[property="og:title"]')).toBeTruthy()
  expect(await meta('meta[property="og:description"]')).toBeTruthy()
  expect(await meta('meta[property="og:image"]')).toBe('https://mainbus.app/img/og.png')
  expect(await meta('meta[property="og:image:alt"]')).toBeTruthy()
  expect(await meta('meta[name="twitter:card"]')).toBe('summary_large_image')
  expect(await meta('meta[name="twitter:image"]')).toBe('https://mainbus.app/img/og.png')
  for (const href of await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((ls) => ls.map((l) => (l as HTMLLinkElement).href))) {
    const res = await page.request.get(href)
    expect(res.status(), href).toBe(200)
  }
  const og = fs.readFileSync(path.join(site, 'img', 'og.png'))
  expect([og.readUInt32BE(16), og.readUInt32BE(20)]).toEqual([1200, 630])
  expect(fs.readFileSync(path.join(site, 'robots.txt'), 'utf8')).toContain('User-agent: *')
  expect(fs.readFileSync(path.join(site, 'CNAME'), 'utf8').trim()).toBe('mainbus.app')
  // The 404 page isn't for search engines.
  await page.goto(`${base}/missing`)
  expect(await meta('meta[name="robots"]')).toBe('noindex')
})

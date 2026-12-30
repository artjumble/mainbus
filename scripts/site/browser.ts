/// <reference lib="dom" />
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { _electron as electron, expect, type CDPSession, type ElectronApplication, type Page } from '@playwright/test'

/** What the browser checks (site.spec.ts, docs.spec.ts) share: the hidden window and the checks made in it. */

const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

export async function openViewer(): Promise<{ viewer: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  delete env['ELECTRON_RUN_AS_NODE']
  const viewer = await electron.launch({ args: [path.join(import.meta.dirname, 'viewer.cjs')], env })
  return { viewer, page: await viewer.firstWindow() }
}

const sessions = new WeakMap<Page, CDPSession>()

export async function size(page: Page, width: number, height = 900): Promise<void> {
  // One session per page, kept open: detaching it gives the window its own size back at the next navigation.
  let cdp = sessions.get(page)
  if (!cdp) sessions.set(page, (cdp = await page.context().newCDPSession(page)))
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
}

/** Every image loads, the lazy ones too, from their one source. */
export async function expectImagesLoad(page: Page, what: string): Promise<void> {
  await page.evaluate(() => document.querySelectorAll('img').forEach((img) => (img.loading = 'eager')))
  await expect
    .poll(() => page.evaluate(() => Array.from(document.images).every((img) => img.complete)), { message: `${what}: images finish loading`, timeout: 30_000 })
    .toBe(true)
  const broken = await page.evaluate(() => Array.from(document.images).filter((img) => img.naturalWidth === 0).map((img) => img.currentSrc || img.src))
  expect(broken, `${what}: images that didn't load`).toEqual([])
}

/** One axe rule let off for the elements matching one selector. Say why where it's listed. */
export interface AxeException {
  rule: string
  selector: string
}

export async function expectNoAxeViolations(page: Page, what: string, except: AxeException[] = []): Promise<void> {
  await page.evaluate(axeSource)
  const violations = await page.evaluate(async (except) => {
    interface AxeViolation {
      id: string
      help: string
      nodes: { target: string[]; failureSummary?: string }[]
    }
    const results = await (window as unknown as { axe: { run: (c: Document) => Promise<{ violations: AxeViolation[] }> } }).axe.run(document)
    const excepted = (rule: string, target: string): boolean => except.some((e) => e.rule === rule && document.querySelector(target)!.matches(e.selector))
    return results.violations
      .map((v) => ({
        id: v.id,
        help: v.help,
        nodes: v.nodes.filter((n) => !excepted(v.id, n.target.join(' '))).map((n) => `${n.target.join(' ')}: ${n.failureSummary?.replace(/\s+/g, ' ').slice(0, 220) ?? ''}`)
      }))
      .filter((v) => v.nodes.length > 0)
  }, except)
  expect(violations, `axe violations on ${what}`).toEqual([])
}

import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

/**
 * A local stand-in for how Cloudflare serves site/, for the browser checks: clean addresses (`/docs` redirects to
 * `/docs/`, a folder serves its index.html, `/docs/start/install` serves install.html), and unknown paths answer 404
 * with docs/404.html under `/docs/` and 404.html elsewhere.
 */

export const site = path.resolve(import.meta.dirname, '..', '..', 'site')

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
}

const isFile = (file: string): boolean => file.startsWith(site + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()

export async function serveSite(): Promise<{ base: string; close(): Promise<void> }> {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const pathname = decodeURIComponent(url.pathname)
    const asked = path.resolve(site, pathname.slice(1))
    const folderIndex = path.join(asked, 'index.html')
    let file: string | undefined
    if (pathname.endsWith('/')) file = [folderIndex].find(isFile)
    else file = [asked, `${asked}.html`].find(isFile)
    if (!file && !pathname.endsWith('/') && isFile(folderIndex)) {
      res.writeHead(307, { location: `${url.pathname}/${url.search}` })
      res.end()
      return
    }
    const status = file ? 200 : 404
    file ??= path.join(site, pathname.startsWith('/docs/') ? 'docs' : '', '404.html')
    res.writeHead(status, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    res.end(fs.readFileSync(file))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
  }
}

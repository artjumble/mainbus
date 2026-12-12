// The fallback for a missing platform package: the same app.tar.gz from this version's GitHub release. This only
// fetches the file; `ensureExtracted` checks it against the hash pinned in the `mainbus` package before unpacking.
import fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import type { PlatformKey } from './platform'

export interface ReleaseSource {
  /** Where the download starts. */
  origin: string
  /** The hosts GitHub serves release files from, which it may redirect to. */
  assetOrigins: readonly string[]
}

export const GITHUB_RELEASES: ReleaseSource = {
  origin: 'https://github.com',
  assetOrigins: ['https://objects.githubusercontent.com', 'https://release-assets.githubusercontent.com']
}

const RELEASES_PATH = '/artjumble/mainbus/releases/download/'
const MAX_REDIRECTS = 5
/** How long the server may send nothing before the download is given up. */
const IDLE_MS = 60_000

/** The name of a platform's app.tar.gz among the release's files. */
export const releaseAsset = (key: PlatformKey) => `mainbus-app-${key}.tar.gz`

export function releaseUrl(source: ReleaseSource, version: string, key: PlatformKey): string {
  return new URL(`${RELEASES_PATH}v${version}/${releaseAsset(key)}`, source.origin).href
}

/** An asset host, or the same release on the first host. */
function mayRedirectTo(source: ReleaseSource, from: string, to: URL): boolean {
  if (source.assetOrigins.includes(to.origin)) return true
  const release = new URL('.', from)
  return to.origin === release.origin && to.pathname.startsWith(release.pathname)
}

/** Downloads `url` into `file`, following only the redirects that stay on GitHub's release hosts. */
export async function download(source: ReleaseSource, url: string, file: string, idleMs = IDLE_MS): Promise<void> {
  const abort = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const waitForMore = () => {
    clearTimeout(timer)
    timer = setTimeout(() => abort.abort(new Error(`nothing arrived for ${idleMs / 1000} s`)), idleMs)
  }

  try {
    let current = new URL(url)
    for (let redirects = 0; ; redirects++) {
      waitForMore()
      const response = await fetch(current, { redirect: 'manual', signal: abort.signal })
      if (response.status === 200 && response.body) {
        // Node's stream is async iterable; the DOM's type of it, which TypeScript picks here, doesn't say so.
        const body = response.body as unknown as AsyncIterable<Uint8Array>
        await pipeline(
          async function* () {
            for await (const chunk of body) {
              waitForMore()
              yield chunk
            }
          },
          fs.createWriteStream(file)
        )
        return
      }

      await response.body?.cancel()
      const location = response.headers.get('location')
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
        throw new Error(`the server answered ${response.status}`)
      }
      if (redirects >= MAX_REDIRECTS) throw new Error('too many redirects')
      const next = new URL(location, current)
      if (!mayRedirectTo(source, url, next)) {
        throw new Error(`refusing a redirect to ${next.origin}, which isn't one of GitHub's release hosts`)
      }
      current = next
    }
  } catch (error) {
    // fetch says only "fetch failed"; the reason is its cause.
    const { message, cause } = error as Error & { cause?: Error }
    throw new Error(`couldn't download ${url}: ${cause?.message ?? message}`)
  } finally {
    clearTimeout(timer)
  }
}

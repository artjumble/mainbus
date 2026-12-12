// The GitHub Releases fallback, against local HTTP servers standing in for github.com, GitHub's asset host and a
// host that is neither. The pin is the one the launcher reads from the `mainbus` package.
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { download, GITHUB_RELEASES, releaseUrl, type ReleaseSource } from './download'
import { launchApp, type SpawnDetached } from './launch'
import { appExecutable } from './platform'
import { KEY, makeArchive, PLATFORM, removeTemp, sha256, tempDir, testHost } from './testApp'

// The real check would run this machine's claude and git.
vi.mock('./preflight', () => ({
  preflightSetup: async () => ({ ok: true, claude: { ok: true, path: 'claude', version: '2' }, git: { ok: true, version: '2' } })
}))

const ASSET = `/artjumble/mainbus/releases/download/v1.2.3/mainbus-app-${KEY}.tar.gz`

interface Server {
  origin: string
  requests: string[]
  close: () => Promise<void>
}

type Handler = (url: string, response: http.ServerResponse) => void

async function serve(handler: Handler): Promise<Server> {
  const requests: string[] = []
  const server = http.createServer((request, response) => {
    requests.push(request.url!)
    handler(request.url!, response)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
  }
}

const redirect = (response: http.ServerResponse, location: string) => response.writeHead(302, { location }).end()

let tmp: string
let home: string
let appRoot: string
let archive: Buffer
let started: string[]
let servers: Server[]
/** What each server answers, set by the test. */
let github: Server
let assets: Server
let elsewhere: Server
let answerGithub: Handler
let answerAssets: Handler
let source: ReleaseSource

const start: SpawnDetached = async (command) => {
  started.push(command)
}

beforeEach(async () => {
  tmp = tempDir()
  home = path.join(tmp, 'home')
  appRoot = path.join(home, 'app')
  started = []
  const file = makeArchive(tmp)
  archive = fs.readFileSync(file)
  // A `mainbus` package without its platform package.
  const root = path.join(tmp, 'package')
  fs.mkdirSync(root)
  const manifest = { name: '@artjumble/mainbus', version: '1.2.3', mainbus: { sha256: { [KEY]: sha256(file) } } }
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(manifest))

  answerGithub = (_url, response) => redirect(response, `${assets.origin}/signed?token=1`)
  answerAssets = (_url, response) => response.end(archive)
  github = await serve((url, response) => answerGithub(url, response))
  assets = await serve((url, response) => answerAssets(url, response))
  elsewhere = await serve((_url, response) => response.end(archive))
  servers = [github, assets, elsewhere]
  source = { origin: github.origin, assetOrigins: [assets.origin] }
})

afterEach(async () => {
  await Promise.all(servers.map((server) => server.close()))
  removeTemp(tmp)
})

const launch = async (env: Record<string, string> = {}) => {
  const host = testHost(tmp)
  Object.assign(host.env, env)
  const code = await launchApp(host, [], start, source)
  return { code, host, errors: host.errors.join('\n') }
}

/** Nothing unpacked, started or left behind. */
const expectNothing = () => {
  expect(started).toEqual([])
  expect(fs.existsSync(appRoot) ? fs.readdirSync(appRoot) : []).toEqual([])
}

it('names the fixed GitHub release of the pinned version', () => {
  expect(releaseUrl(GITHUB_RELEASES, '1.2.3', 'win32-x64')).toBe(
    'https://github.com/artjumble/mainbus/releases/download/v1.2.3/mainbus-app-win32-x64.tar.gz'
  )
})

it('downloads, verifies and unpacks the app, and downloads it only once', async () => {
  const first = await launch()
  expect(first.errors).toBe('')
  expect(first.code).toBe(0)
  expect(github.requests).toEqual([ASSET])
  expect(assets.requests).toEqual(['/signed?token=1'])
  expect(first.host.printed[0]).toContain(`Downloading Mainbus 1.2.3 from ${github.origin}${ASSET}`)
  expect(started).toEqual([path.join(appRoot, '1.2.3', appExecutable(PLATFORM))])
  expect(fs.readdirSync(appRoot).sort()).toEqual(['1.2.3', 'current.txt'])

  // The unpacked copy is reused, even with downloads turned off.
  const second = await launch({ MAINBUS_NO_DOWNLOAD: '1' })
  expect(second.code).toBe(0)
  expect(github.requests).toHaveLength(1)
})

it('follows a redirect within the same release', async () => {
  const renamed = ASSET.replace('.tar.gz', '-renamed.tar.gz')
  answerGithub = (url, response) => (url === ASSET ? redirect(response, renamed) : response.end(archive))
  expect((await launch()).code).toBe(0)
  expect(github.requests).toEqual([ASSET, renamed])
})

it('aborts on a hash mismatch, leaving nothing behind', async () => {
  answerAssets = (_url, response) => response.end(Buffer.concat([archive, Buffer.from('x')]))
  const { code, errors } = await launch()
  expect(code).toBe(2)
  expect(errors).toContain(`${github.origin}${ASSET} doesn't match its pinned SHA-256`)
  expectNothing()
})

it.each<[string, () => string]>([
  ['another host', () => `${elsewhere.origin}${ASSET}`],
  ['another repository', () => `${github.origin}/someone/else/releases/download/v1.2.3/app.tar.gz`],
  ['another version', () => ASSET.replace('v1.2.3', 'v1.2.2')]
])('refuses a redirect to %s without requesting it', async (_what, location) => {
  answerGithub = (_url, response) => redirect(response, location())
  const { code, errors } = await launch()
  expect(code).toBe(2)
  expect(errors).toContain('refusing a redirect')
  expect(github.requests).toEqual([ASSET])
  expect(elsewhere.requests).toEqual([])
  expectNothing()
})

it('refuses an off-host redirect from the asset host too', async () => {
  answerAssets = (_url, response) => redirect(response, `${elsewhere.origin}/app.tar.gz`)
  expect((await launch()).errors).toContain('refusing a redirect')
  expect(elsewhere.requests).toEqual([])
  expectNothing()
})

it('honors MAINBUS_NO_DOWNLOAD with a clear message and no request', async () => {
  const { code, errors } = await launch({ MAINBUS_NO_DOWNLOAD: '1' })
  expect(code).toBe(2)
  expect(errors).toContain("MAINBUS_NO_DOWNLOAD is set, so the app isn't downloaded from GitHub")
  expect(errors).toContain('npm i -g @artjumble/mainbus@1.2.3')
  expect(github.requests).toEqual([])
  expectNothing()
})

it.each<[string, Handler, string]>([
  ['the release has no such file', (_url, response) => response.writeHead(404).end(), 'the server answered 404'],
  ['the redirects do not end', (url, response) => redirect(response, url), 'too many redirects'],
  [
    'the connection drops halfway',
    (_url, response) => {
      response.writeHead(200, { 'content-length': '1000000' })
      response.write('half', () => response.destroy())
    },
    "couldn't download"
  ]
])('says so when %s', async (_what, handler, message) => {
  answerGithub = handler
  const { code, errors } = await launch()
  expect(code).toBe(2)
  expect(errors).toContain(message)
  expectNothing()
})

it('gives up when the server goes quiet', async () => {
  answerGithub = () => {}
  const file = path.join(tmp, 'file')
  await expect(download(source, releaseUrl(source, '1.2.3', KEY), file, 200)).rejects.toThrow('nothing arrived')
  expect(fs.existsSync(file)).toBe(false)
})

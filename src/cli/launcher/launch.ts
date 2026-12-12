// `mainbus` and `mainbus app`: find the platform package (or download its archive), unpack the app into the data
// home and start it. The app is left to open its database and check versions itself.
import { spawn, type SpawnOptions } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { NPM_PACKAGE } from '../../shared/npmPackage'
import { terminalHints } from '../../shared/setupChecklist'
import { download, GITHUB_RELEASES, releaseUrl, type ReleaseSource } from './download'
import { ensureExtracted, type Downloaded } from './extract'
import { agentRefusal, appRootOf, type Host } from './host'
import { appExecutable, displayProblem, platformPackage, type PlatformKey } from './platform'
import { preflightSetup, type Preflight } from './preflight'
import { pruneVersions, removeTree, writeCurrent } from './versions'

export type SpawnDetached = (command: string, args: string[], options: SpawnOptions) => Promise<void>

/** Starts a process that outlives this one; resolves once it runs. */
export const spawnDetached: SpawnDetached = (command, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })

interface LauncherManifest {
  version: string
  /** The SHA-256 of each platform package's app.tar.gz, filled in by the release. */
  mainbus?: { sha256?: Record<string, string> }
}

const readManifest = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T

/** The app.tar.gz of the installed platform package, checked to be this launcher's version; null without one. */
function platformArchive(host: Host, name: string, version: string): string | null {
  let manifestPath: string
  try {
    // Found the way Node would from the launcher, whether npm nested the package or hoisted it.
    manifestPath = createRequire(path.join(host.packageRoot, 'package.json')).resolve(`${name}/package.json`)
  } catch {
    return null
  }
  const found = readManifest<{ version?: string }>(manifestPath).version
  if (found !== version) {
    throw new Error(`${name} is version ${found}, but ${NPM_PACKAGE} is ${version}. Reinstall with \`npm i -g ${NPM_PACKAGE}@${version}\`.`)
  }
  return path.join(path.dirname(manifestPath), 'app.tar.gz')
}

/** Fetches the archive from the GitHub release, for an install without the platform package. */
async function releaseArchive(
  host: Host,
  source: ReleaseSource,
  key: PlatformKey,
  name: string,
  version: string
): Promise<Downloaded> {
  const optOut = host.env.MAINBUS_NO_DOWNLOAD
  const missing = `${name}, the package with the app for ${key}, isn't installed`
  const reinstall = `Reinstall with \`npm i -g ${NPM_PACKAGE}@${version}\``
  if (optOut && optOut !== '0') {
    throw new Error(
      `${missing}, and MAINBUS_NO_DOWNLOAD is set, so the app isn't downloaded from GitHub. ${reinstall}, ` +
        'or unset MAINBUS_NO_DOWNLOAD.'
    )
  }

  const url = releaseUrl(source, version, key)
  const appRoot = appRootOf(host)
  fs.mkdirSync(appRoot, { recursive: true })
  const file = path.join(appRoot, `${version}.tmp-${process.pid}.download`)
  host.out(`${missing}. Downloading Mainbus ${version} from ${url}`)
  try {
    await download(source, url, file)
  } catch (error) {
    removeTree(file)
    throw new Error(`${(error as Error).message}. ${reinstall} to get the package instead.`)
  }
  return { file, url }
}

/** The user's environment, without what would make Mainbus.exe run as Node or load a dev server. */
function appEnv(host: Host, home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...host.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  // The app runs in its own folder, so a relative MAINBUS_HOME would name another home.
  if (env.MAINBUS_HOME) env.MAINBUS_HOME = home
  return env
}

/** Starts the app and returns the exit code; `args` are passed on to it. */
export async function launchApp(
  host: Host,
  args: string[],
  start: SpawnDetached = spawnDetached,
  releases: ReleaseSource = GITHUB_RELEASES,
  preflight: Preflight = preflightSetup
): Promise<number> {
  try {
    const refusal = agentRefusal(host)
    if (refusal) throw new Error(refusal)
    const { key, name } = platformPackage(host)
    const noDisplay = displayProblem(host.platform, host.env)
    if (noDisplay) throw new Error(noDisplay)

    const manifest = readManifest<LauncherManifest>(path.join(host.packageRoot, 'package.json'))
    const { version } = manifest
    const sha256 = manifest.mainbus?.sha256?.[key]
    if (!sha256) throw new Error(`this mainbus package has no pinned SHA-256 for ${key}, so it can't verify the app`)
    const archive = platformArchive(host, name, version) ?? (() => releaseArchive(host, releases, key, name, version))

    // Beside the unpacking, so it adds no wait; a check that fails says nothing and stops nothing.
    const hints = preflight(host).then(terminalHints, () => [])

    const appRoot = appRootOf(host)
    const dir = await ensureExtracted({
      appRoot,
      version,
      archive,
      sha256,
      platform: host.platform,
      env: host.env,
      onExtract: () => host.out(`Unpacking Mainbus ${version} into ${path.join(appRoot, version)}`)
    })
    writeCurrent(appRoot, version)
    pruneVersions(appRoot, version)

    const executable = path.join(dir, appExecutable(host.platform))
    await start(executable, args, { cwd: dir, env: appEnv(host, path.dirname(appRoot)) })
    const missing = await hints
    if (missing.length > 0) {
      host.out('Before Mainbus can run agents:')
      for (const hint of missing) host.out(`  - ${hint}`)
    }
    return 0
  } catch (error) {
    host.err(`mainbus: ${(error as Error).message}`)
    return 2
  }
}

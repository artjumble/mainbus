// Installs the npm package the way a user does (`npm install --global`, from a local registry), runs it, and checks that the
// app it unpacks starts and answers the installed CLI. Everything goes into one temporary folder, which is removed
// afterwards, and only the app started from that folder is stopped. Plain Node: it needs no node_modules.
//
//   node scripts/npm/smoke.mjs --dir <folder with the packed packages> [--signed]
//   node scripts/npm/smoke.mjs --spec @artjumble/mainbus@1.2.3 --registry https://registry.npmjs.org [--omit-optional]
//
// `--spec` installs a published version instead of packed ones. `--omit-optional` removes the platform package after
// the install, so that the launcher downloads the app from the GitHub release.
// `--signed` expects a macOS app signed with Developer ID and notarized; without it, an ad-hoc signature.
// On Linux it needs a display (run it under xvfb-run) and unprivileged user namespaces.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cmdShell, folderBytes, main, mb, mustRun, npmEnv, parseArgs, platformPackageDirs, readJson, run } from './common.mjs'
import { startRegistry } from './registry.mjs'

const START_WAIT_MS = 120_000
// The first launch unpacks the app, and without the platform package downloads it first.
const LAUNCH_TIMEOUT_MS = 600_000
// A just-published version can take a few minutes to appear on the registry.
const PUBLISH_WAIT_MS = 300_000
const NOT_RUNNING = 3

function check(ok, message) {
  if (!ok) throw new Error(message)
}

const seconds = (since) => ((Date.now() - since) / 1000).toFixed(1)

/** Stops the app's processes whose executable is under `appDir`, and nothing else: the user's Mainbus stays. */
function stopApp(appDir) {
  if (process.platform === 'win32') {
    const script =
      "Get-CimInstance Win32_Process -Filter \"Name='Mainbus.exe'\" | " +
      'Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:SMOKE_APP_DIR, [StringComparison]::OrdinalIgnoreCase) } | ' +
      'ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }'
    spawnSync('powershell.exe', ['-NoProfile', '-Command', script], {
      env: { ...process.env, SMOKE_APP_DIR: appDir + path.sep },
      windowsHide: true
    })
  } else {
    spawnSync('pkill', ['-f', appDir + path.sep])
  }
}

async function checkMacSignature(app, signed) {
  await mustRun('codesign', ['--verify', '--deep', '--strict', app])
  const info = (await run('codesign', ['-dvv', app])).stderr
  if (!signed) {
    check(info.includes('Signature=adhoc'), `the app isn't ad-hoc signed:\n${info}`)
    return 'ad-hoc'
  }
  check(info.includes('Authority=Developer ID Application:'), `the app isn't signed with Developer ID:\n${info}`)
  const assessed = await run('spctl', ['-a', '-vv', '-t', 'exec', app])
  check(assessed.stderr.includes('source=Notarized Developer ID'), `Gatekeeper doesn't accept the app:\n${assessed.stderr}`)
  await mustRun('xcrun', ['stapler', 'validate', app])
  return 'Developer ID, notarized'
}

main(async () => {
  const options = parseArgs(process.argv.slice(2), ['signed', 'omit-optional'])
  const { dir, signed, spec } = options
  const omitOptional = options['omit-optional']
  check(dir ? !spec : spec && options.registry, 'either --dir, or --spec with --registry, is required')
  const key = `${process.platform}-${process.arch}`
  // The long, symlink-free form, which is what the app's processes report. The names stay short for the Unix socket.
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mb-smoke-')))
  const home = path.join(tmp, 'h')
  const prefix = path.join(tmp, 'prefix')
  let registry
  try {
    registry = dir ? await startRegistry(path.resolve(dir)) : null
    const env = npmEnv(tmp)
    const { name, version } = dir
      ? readJson(path.join(findLauncher(path.resolve(dir)), 'meta.json'))
      : parseSpec(spec)
    const registryUrl = registry ? registry.url : options.registry
    if (spec) await waitUntilPublished(spec, registryUrl, { cwd: tmp, env, shell: cmdShell })

    let since = Date.now()
    const flags = ['--global', '--no-audit', '--no-fund', '--no-update-notifier']
    const where = ['--registry', `${registryUrl.replace(/\/$/, '')}/`, '--prefix', prefix, '--cache', path.join(tmp, 'cache')]
    await mustRun('npm', ['install', ...flags, ...where, `${name}@${version}`], { cwd: tmp, env, shell: cmdShell })
    const installSeconds = seconds(since)

    const modules = process.platform === 'win32' ? path.join(prefix, 'node_modules') : path.join(prefix, 'lib', 'node_modules')
    const short = name.split('/')[1]
    const installed = platformPackageDirs(modules, name)
    const found = installed.map((folder) => path.basename(folder)).join(', ')
    check(found === `${short}-${key}`, `npm installed ${found || 'no platform package'}, not ${short}-${key}`)
    if (registry) {
      const base = name.replace('@', '').replace('/', '-')
      const wanted = [`${base}-${version}.tgz`, `${base}-${key}-${version}.tgz`].sort()
      check(
        [...new Set(registry.requested)].sort().join() === wanted.join(),
        `npm downloaded ${registry.requested.join(', ')}, not only ${wanted.join(' and ')}`
      )
    }
    if (omitOptional) {
      // npm ignores `--omit=optional` in a global install: each global package is its own tree's top, and npm only
      // omits what is under a project's root. So the package is removed here, as if npm had not installed it.
      for (const folder of installed) fs.rmSync(folder, { recursive: true })
      check(platformPackageDirs(modules, name).length === 0, 'the platform package is still installed')
    }
    const installedBytes = folderBytes(modules)

    const bin = process.platform === 'win32' ? path.join(prefix, 'mainbus.cmd') : path.join(prefix, 'bin', 'mainbus')
    const appEnv = { ...env, MAINBUS_HOME: home }
    delete appEnv.MAINBUS_RUNTIME
    delete appEnv.MAINBUS_NO_DOWNLOAD
    const cli = (args, timeout = 120_000) => run(bin, args, { cwd: tmp, env: appEnv, shell: cmdShell, timeout })

    since = Date.now()
    // The launcher detaches the app, whose output must not hold this command's pipes open.
    const launched = await cli([], LAUNCH_TIMEOUT_MS)
    check(launched.status === 0, `mainbus failed (${launched.status}):\n${launched.stderr}`)
    const launchSeconds = seconds(since)
    if (omitOptional) {
      // The launcher unpacks a download only if it matches the pinned SHA-256.
      const asset = `https://github.com/artjumble/mainbus/releases/download/v${version}/mainbus-app-${key}.tar.gz`
      check(launched.stdout.includes(`Downloading Mainbus ${version} from ${asset}`), `no download of ${asset}:\n${launched.stdout}`)
      console.log(launched.stdout.trim())
    }
    const appDir = path.join(home, 'app', version)
    check(fs.existsSync(appDir), `the app wasn't unpacked into ${appDir}`)

    // A fresh data home has no workspace, so the running app refuses with its own message. Only the app's intake says
    // it, so it proves the chain: installed bin, CLI bundle, socket or pipe, running app.
    const deadline = Date.now() + START_WAIT_MS
    let answer
    do {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      answer = await cli(['ticket', 'list', '--json'])
    } while (answer.status === NOT_RUNNING && Date.now() < deadline)
    check(
      answer.status === 2 && answer.stderr.includes('No workspace is open in Mainbus'),
      `expected the app's no-workspace refusal (exit 2), got exit ${answer.status}: ${answer.stderr || answer.stdout}`
    )

    const signature =
      process.platform === 'darwin' ? await checkMacSignature(path.join(appDir, 'Mainbus.app'), signed) : null

    const report = [
      `### Smoke test: ${key} ${version}`,
      '',
      omitOptional
        ? 'With the platform package removed, the launcher downloaded the app from the release, and it answered the CLI.'
        : 'npm installed only this platform package, and the app it unpacked started and answered the CLI.',
      '',
      `| Installed (MB) | Extracted (MB) | Install (s) | First launch, with ${omitOptional ? 'download and ' : ''}extraction (s) |`,
      '| --- | --- | --- | --- |',
      `| ${mb(installedBytes)} | ${mb(folderBytes(appDir))} | ${installSeconds} | ${launchSeconds} |`,
      ...(signature ? ['', `Signature of the extracted app: ${signature}.`] : []),
      ''
    ].join('\n')
    console.log(report)
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
  } finally {
    stopApp(path.join(home, 'app'))
    await registry?.close()
    try {
      // The stopped app can hold its files for a moment.
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
    } catch (error) {
      console.error(`couldn't remove ${tmp}: ${error.message}`)
    }
  }
})

/** `@scope/name@1.2.3` as its name and version. */
function parseSpec(spec) {
  const at = spec.lastIndexOf('@')
  check(at > 0, `--spec needs a version: ${spec}`)
  return { name: spec.slice(0, at), version: spec.slice(at + 1) }
}

async function waitUntilPublished(spec, registryUrl, options) {
  const deadline = Date.now() + PUBLISH_WAIT_MS
  for (;;) {
    const found = await run('npm', ['view', spec, 'version', '--registry', registryUrl, '--prefer-online'], options)
    if (found.status === 0 && found.stdout.trim()) return
    check(Date.now() < deadline, `${spec} isn't on the registry:\n${found.stderr}`)
    await new Promise((resolve) => setTimeout(resolve, 10_000))
  }
}

/** The folder under `dir` that holds the packed launcher package. */
function findLauncher(dir) {
  const found = fs
    .readdirSync(dir, { recursive: true })
    .map((file) => path.join(dir, file))
    .find((file) => path.basename(file) === 'meta.json' && !readJson(file).key)
  check(found, `no packed launcher package under ${dir}`)
  return path.dirname(found)
}

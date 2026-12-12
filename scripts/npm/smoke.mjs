// Installs mainbus the way a user does (`npm install --global`, from a local registry), runs it, and checks that the
// app it unpacks starts and answers the installed CLI. Everything goes into one temporary folder, which is removed
// afterwards, and only the app started from that folder is stopped. Plain Node: it needs no node_modules.
//
//   node scripts/npm/smoke.mjs --dir <folder with the packed packages> [--signed]
//
// `--signed` expects a macOS app signed with Developer ID and notarized; without it, an ad-hoc signature.
// On Linux it needs a display (run it under xvfb-run) and unprivileged user namespaces.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cmdShell, folderBytes, main, mb, mustRun, npmEnv, parseArgs, readJson, run } from './common.mjs'
import { startRegistry } from './registry.mjs'

const START_WAIT_MS = 120_000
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
  const { dir, signed } = parseArgs(process.argv.slice(2), ['signed'])
  check(dir, '--dir is required')
  const key = `${process.platform}-${process.arch}`
  // The long, symlink-free form, which is what the app's processes report. The names stay short for the Unix socket.
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mb-smoke-')))
  const home = path.join(tmp, 'h')
  const prefix = path.join(tmp, 'prefix')
  let registry
  try {
    registry = await startRegistry(path.resolve(dir))
    const env = npmEnv(tmp)
    const { version } = readJson(path.join(findLauncher(path.resolve(dir)), 'meta.json'))

    let since = Date.now()
    const flags = ['--global', '--no-audit', '--no-fund', '--no-update-notifier']
    const where = ['--registry', `${registry.url}/`, '--prefix', prefix, '--cache', path.join(tmp, 'cache')]
    await mustRun('npm', ['install', ...flags, ...where, `mainbus@${version}`], { cwd: tmp, env, shell: cmdShell })
    const installSeconds = seconds(since)

    const modules = process.platform === 'win32' ? path.join(prefix, 'node_modules') : path.join(prefix, 'lib', 'node_modules')
    const installed = [modules, path.join(modules, 'mainbus', 'node_modules')].flatMap((folder) => {
      const scope = path.join(folder, '@mainbus')
      return fs.existsSync(scope) ? fs.readdirSync(scope) : []
    })
    check(installed.join() === key, `npm installed ${installed.join(', ') || 'no platform package'}, not only ${key}`)
    const wanted = [`mainbus-${version}.tgz`, `mainbus-${key}-${version}.tgz`].sort()
    check(
      [...new Set(registry.requested)].sort().join() === wanted.join(),
      `npm downloaded ${registry.requested.join(', ')}, not only ${wanted.join(' and ')}`
    )
    const installedBytes = folderBytes(modules)

    const bin = process.platform === 'win32' ? path.join(prefix, 'mainbus.cmd') : path.join(prefix, 'bin', 'mainbus')
    const appEnv = { ...env, MAINBUS_HOME: home }
    delete appEnv.MAINBUS_RUNTIME
    const cli = (args) => run(bin, args, { cwd: tmp, env: appEnv, shell: cmdShell, timeout: 120_000 })

    since = Date.now()
    // The launcher detaches the app, whose output must not hold this command's pipes open.
    const launched = await cli([])
    check(launched.status === 0, `mainbus failed (${launched.status}):\n${launched.stderr}`)
    const launchSeconds = seconds(since)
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
      'npm installed only this platform package, and the app it unpacked started and answered the CLI.',
      '',
      '| Installed (MB) | Extracted (MB) | Install (s) | First launch, with extraction (s) |',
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

/** The folder under `dir` that holds the packed mainbus package. */
function findLauncher(dir) {
  const found = fs
    .readdirSync(dir, { recursive: true })
    .map((file) => path.join(dir, file))
    .find((file) => path.basename(file) === 'meta.json' && readJson(file).name === 'mainbus')
  check(found, `no packed mainbus package under ${dir}`)
  return path.dirname(found)
}

// Spike driver (#149). Windows only. Run with plain node, not pnpm: node packaging/spike/run.mjs [workdir]
// Never publishes: every npm call is `pack` or `i -g` with --prefix/--cache under the workdir, from local tarballs.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..', '..')
const work = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'mainbus-npm-spike'))
const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
const VERSION = '0.0.0-spike.0'
const variants = {
  'without-claude': path.join(repo, 'dist', 'win-unpacked'),
  'with-claude': path.join(repo, 'dist', 'spike-with-claude', 'win-unpacked'),
}
const formats = { zip: ['app.zip', ['-a', '-cf']], 'tar.gz': ['app.tar.gz', ['-czf']] }
const RUNS = 3

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toLowerCase().startsWith('npm_config_')))
const npm = (args, cwd) => {
  const r = spawnSync('npm', args, { cwd, env, shell: true, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed:\n${r.stdout}\n${r.stderr}`)
  return r.stdout
}
const ms = (f) => {
  const t = process.hrtime.bigint()
  const v = f()
  return [Number(process.hrtime.bigint() - t) / 1e6, v]
}
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
const dirSize = (d) => {
  let n = 0
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    n += e.isDirectory() ? dirSize(p) : fs.statSync(p).size
  }
  return n
}
const mb = (n) => +(n / 1048576).toFixed(1)

fs.rmSync(work, { recursive: true, force: true })
fs.mkdirSync(work, { recursive: true })
const results = []
const shipping = {}

for (const [vname, vdir] of Object.entries(variants)) {
  if (!fs.existsSync(path.join(vdir, 'Mainbus.exe'))) throw new Error(`build missing: ${vdir}`)
  for (const [fname, [aname, flags]] of Object.entries(formats)) {
    const tag = `${vname}-${fname}`
    const stage = path.join(work, tag)
    const plat = path.join(stage, 'platform')
    const lau = path.join(stage, 'launcher')
    fs.mkdirSync(plat, { recursive: true })
    fs.mkdirSync(path.join(lau, 'bin'), { recursive: true })
    const [archiveMs] = ms(() => execFileSync(tar, [...flags, path.join(plat, aname), '-C', vdir, '.']))
    fs.writeFileSync(path.join(plat, 'package.json'), JSON.stringify({
      name: '@mainbus/win32-x64', version: VERSION, os: ['win32'], cpu: ['x64'], files: [aname], mainbus: { archive: aname },
    }, null, 2))
    npm(['pack', '--pack-destination', stage], plat)
    const platTgz = path.join(stage, `mainbus-win32-x64-${VERSION}.tgz`)
    fs.copyFileSync(path.join(here, 'launcher', 'mainbus.js'), path.join(lau, 'bin', 'mainbus.js'))
    fs.writeFileSync(path.join(lau, 'package.json'), JSON.stringify({
      name: 'mainbus', version: VERSION, bin: { mainbus: 'bin/mainbus.js' }, engines: { node: '>=22' },
      optionalDependencies: { '@mainbus/win32-x64': 'file:' + platTgz.replaceAll('\\', '/') },
    }, null, 2))
    npm(['pack', '--pack-destination', stage], lau)
    const launcherTgz = path.join(stage, `mainbus-${VERSION}.tgz`)

    const installs = []
    const extracts = []
    let installedSize = 0
    let extractedSize = 0
    let mode = 'optionalDependency file: spec'
    for (let i = 0; i < RUNS; i++) {
      const t = path.join(stage, `run${i}`)
      const prefix = path.join(t, 'prefix')
      const cache = path.join(t, 'cache')
      const home = path.join(t, 'home')
      for (const d of [prefix, cache, home]) fs.mkdirSync(d, { recursive: true })
      const [inst] = ms(() => npm(['i', '-g', launcherTgz, '--prefix', prefix, '--cache', cache, '--offline', '--no-audit', '--no-fund']))
      installs.push(inst)
      const installedPlat = path.join(prefix, 'node_modules', 'mainbus', 'node_modules', '@mainbus', 'win32-x64')
      if (!fs.existsSync(installedPlat)) throw new Error('platform package not installed under ' + prefix)
      const [ext, out] = ms(() => spawnSync(path.join(prefix, 'mainbus.cmd'), [], {
        shell: true, encoding: 'utf8', env: { ...env, MAINBUS_HOME: home, MAINBUS_SPIKE_NO_LAUNCH: '1' },
      }))
      if (out.status !== 0) throw new Error('launcher failed: ' + out.stderr)
      extracts.push(JSON.parse(out.stdout.trim()).extractMs)
      if (i === 0) {
        installedSize = dirSize(path.join(prefix, 'node_modules'))
        extractedSize = dirSize(path.join(home, 'app'))
        if (vname === 'without-claude') shipping[fname] = { prefix, home, t }
      } else if (!(vname === 'without-claude' && shipping[fname]?.t === t)) {
        fs.rmSync(t, { recursive: true, force: true })
      }
    }
    // keep only run0 of the shipping variant for the launch check
    results.push({
      variant: vname, format: fname, mode,
      unpackedMB: mb(dirSize(vdir)),
      archiveMB: mb(fs.statSync(path.join(plat, aname)).size),
      platformTgzMB: mb(fs.statSync(platTgz).size),
      launcherTgzKB: +(fs.statSync(launcherTgz).size / 1024).toFixed(1),
      installedMB: mb(installedSize), extractedMB: mb(extractedSize),
      archiveSec: +(archiveMs / 1000).toFixed(1),
      installSecMedian: +(median(installs) / 1000).toFixed(1), installSecAll: installs.map((x) => +(x / 1000).toFixed(1)),
      extractSecMedian: +(median(extracts) / 1000).toFixed(1), extractSecAll: extracts.map((x) => +(x / 1000).toFixed(1)),
    })
    console.log(results.at(-1))
  }
}
fs.writeFileSync(path.join(work, 'results.json'), JSON.stringify(results, null, 2))
const head = '| variant | format | unpacked MB | archive MB | platform .tgz MB | installed MB | extracted MB | install s (median of 3) | extract s (median of 3) |\n|---|---|---|---|---|---|---|---|---|\n'
fs.writeFileSync(path.join(work, 'table.md'), head + results.map((r) =>
  `| ${r.variant} | ${r.format} | ${r.unpackedMB} | ${r.archiveMB} | ${r.platformTgzMB} | ${r.installedMB} | ${r.extractedMB} | ${r.installSecMedian} | ${r.extractSecMedian} |`).join('\n') + '\n')

// One real launch of the shipping variant, extracted from the first run of each format.
for (const [fname, s] of Object.entries(shipping)) {
  const r = spawnSync(path.join(s.prefix, 'mainbus.cmd'), [], { shell: true, encoding: 'utf8', env: { ...env, MAINBUS_HOME: s.home } })
  const { pid } = JSON.parse(r.stdout.trim())
  const db = path.join(s.home, 'mainbus.db')
  const deadline = Date.now() + 60000
  while (!fs.existsSync(db) && Date.now() < deadline) await new Promise((res) => setTimeout(res, 500))
  let alive = false
  try { process.kill(pid, 0); alive = true } catch {}
  console.log(`launch ${fname}: pid ${pid} alive=${alive} db=${fs.existsSync(db)}`)
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'])
  console.log(`  extracted app for e2e: ${path.join(s.home, 'app', VERSION, 'Mainbus.exe')}`)
}

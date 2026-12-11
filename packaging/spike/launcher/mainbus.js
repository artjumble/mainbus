#!/usr/bin/env node
// Spike launcher (#149): extracts the platform package's archive into <home>/app/<version>, then launches Mainbus.exe.
// Windows only. Refuses to run without MAINBUS_HOME so a spike can never touch the real data home.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync, spawn } = require('node:child_process')

const home = process.env.MAINBUS_HOME
if (!home) {
  console.error('spike launcher: set MAINBUS_HOME to a temporary folder')
  process.exit(2)
}
let pkgJson
try {
  pkgJson = require.resolve('@mainbus/win32-x64/package.json')
} catch {
  // Fallback: a sibling in the global node_modules.
  pkgJson = path.join(__dirname, '..', '..', '@mainbus', 'win32-x64', 'package.json')
}
const pkg = JSON.parse(fs.readFileSync(pkgJson, 'utf8'))
const archive = path.join(path.dirname(pkgJson), pkg.mainbus.archive)
const dest = path.join(home, 'app', pkg.version)
const exe = path.join(dest, 'Mainbus.exe')
// Always the system tar (bsdtar): Git Bash's GNU tar comes first on PATH and cannot read zip.
const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
const result = { archive: pkg.mainbus.archive, version: pkg.version, extracted: false }

if (!fs.existsSync(exe)) {
  let t = process.hrtime.bigint()
  result.sha256 = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex')
  result.hashMs = Number(process.hrtime.bigint() - t) / 1e6
  const tmp = dest + '.tmp'
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.mkdirSync(tmp, { recursive: true })
  t = process.hrtime.bigint()
  const r = spawnSync(tar, ['-xf', archive, '-C', tmp], { stdio: 'inherit' })
  if (r.status !== 0) {
    console.error('extract failed', r.status)
    process.exit(1)
  }
  result.extractMs = Number(process.hrtime.bigint() - t) / 1e6
  fs.renameSync(tmp, dest)
  fs.writeFileSync(path.join(home, 'app', 'current.txt'), pkg.version)
  result.extracted = true
}
if (process.env.MAINBUS_SPIKE_NO_LAUNCH === '1') {
  console.log(JSON.stringify(result))
  process.exit(0)
}
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(exe, process.argv.slice(2), { detached: true, stdio: 'ignore', env })
child.unref()
result.pid = child.pid
console.log(JSON.stringify(result))

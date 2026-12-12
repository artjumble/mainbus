#!/usr/bin/env node
'use strict'

// The `mainbus` command of the npm package. `mainbus`, `mainbus app`, `mainbus uninstall` and `mainbus update`
// go to the launcher; everything else (`ticket`, `mcp`, `help`) goes to the CLI bundle, run in this process so that MCP
// keeps stdio.
const fs = require('node:fs')
const path = require('node:path')

const command = process.argv[2]

/** A bundle that `pnpm build:npm` puts in the package, or null after saying that it isn't there. */
function built(name, ...file) {
  const bundle = path.join(__dirname, '..', ...file)
  if (fs.existsSync(bundle)) return bundle
  process.stderr.write(`mainbus: the ${name} is missing (${bundle}): run pnpm build:npm\n`)
  process.exitCode = 2
  return null
}

if (command === undefined || command === 'app' || command === 'uninstall' || command === 'update') {
  const bundle = built('launcher', 'lib', 'launcher.js')
  if (bundle) {
    const launcher = require(bundle)
    const run = command === 'uninstall' ? launcher.uninstall : command === 'update' ? launcher.update : launcher.launch
    run(process.argv.slice(3)).then(
      (code) => (process.exitCode = code),
      (error) => {
        process.stderr.write(`mainbus: ${error.message}\n`)
        process.exitCode = 2
      }
    )
  }
} else {
  const bundle = built('CLI bundle', 'cli', 'mainbus.cjs')
  // The bundle reads process.argv itself and sets process.exitCode.
  if (bundle) require(bundle)
}

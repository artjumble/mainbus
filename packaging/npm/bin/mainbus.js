#!/usr/bin/env node
'use strict'

// The `mainbus` command of the npm package. `mainbus` and `mainbus app` go to the launcher; everything else
// (`ticket`, `mcp`, `help`) goes to the CLI bundle, run in this process so that MCP keeps stdio.
const fs = require('node:fs')
const path = require('node:path')

const command = process.argv[2]

if (command === undefined || command === 'app') {
  process.exitCode = require('../lib/launcher.js').launch(process.argv.slice(3))
} else {
  const bundle = path.join(__dirname, '..', 'cli', 'mainbus.cjs')
  if (fs.existsSync(bundle)) {
    // The bundle reads process.argv itself and sets process.exitCode.
    require(bundle)
  } else {
    process.stderr.write(`mainbus: the CLI bundle is missing (${bundle}): run pnpm build:npm\n`)
    process.exitCode = 2
  }
}

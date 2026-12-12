// `mainbus update`: says which npm command updates. It doesn't run it: that would replace the package that is
// running, which fails on Windows.
import fs from 'node:fs'
import path from 'node:path'
import { NPM_PACKAGE } from '../../shared/npmPackage'
import type { Host } from './host'

export function updateCommand(host: Host, args: string[]): number {
  if (args.length > 0) {
    host.err('usage: mainbus update')
    return 1
  }
  // npx keeps the packages it runs in its cache, under _npx.
  if (host.packageRoot.split(/[\\/]/).includes('_npx')) {
    host.out(`This Mainbus runs through npx. To get the newest version, run: npx ${NPM_PACKAGE}@latest`)
    return 0
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(host.packageRoot, 'package.json'), 'utf8')) as { version: string }
  host.out(`Mainbus ${manifest.version} came from npm. To update, run: npm i -g ${NPM_PACKAGE}@latest`)
  return 0
}

// What the release workflow releases: the version, checked to be the same everywhere and to match the pushed tag, and
// the npm dist-tag it goes under (`next` for a pre-release, otherwise `latest`).
//
//   node scripts/npm/release-version.mjs [--tag v1.2.3] [--root <repository>]
//
// Writes `version`, `dist_tag` and `prerelease` to GITHUB_OUTPUT, and prints them.
import fs from 'node:fs'
import path from 'node:path'
import { main, parseArgs, readJson, root } from './common.mjs'

main(async () => {
  const { tag, root: at = root } = parseArgs(process.argv.slice(2))
  const { version } = readJson(path.join(at, 'package.json'))
  const match = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.exec(version)
  if (!match) throw new Error(`package.json has the version ${version}, which isn't a release version`)
  const manifest = readJson(path.join(at, 'packaging', 'npm', 'package.json'))
  const stale = Object.entries({ version: manifest.version, ...manifest.optionalDependencies }).filter(([, v]) => v !== version)
  if (stale.length > 0) {
    const found = stale.map(([name, v]) => `${name} is ${v}`).join(', ')
    throw new Error(`packaging/npm/package.json is out of step with the app's version ${version}: ${found}`)
  }
  if (tag !== undefined && tag !== `v${version}`) throw new Error(`the tag ${tag} doesn't match the version: it must be v${version}`)

  const prerelease = match[1] !== undefined
  const output = `version=${version}\ndist_tag=${prerelease ? 'next' : 'latest'}\nprerelease=${prerelease}\n`
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, output)
  process.stdout.write(output)
})

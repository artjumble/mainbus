// Makes the files of the GitHub release from the packed npm packages: `mainbus-app-<os>-<arch>.tar.gz` for each
// platform, taken out of the very tarball that gets published (never rebuilt), so that the one SHA-256 pinned in the
// launcher covers both. Extra files (the macOS dmg and zip) are copied, and SHASUMS256.txt lists them all.
//
//   node scripts/npm/release-assets.mjs --dir <folder with the packed packages> --out <new folder> [--include <folder>]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findPackages, hashFile, main, mustRun, parseArgs, tarBinary } from './common.mjs'

/** As the launcher's download fallback names it (`releaseAsset` in src/cli/launcher/download.ts). */
const assetName = (key) => `mainbus-app-${key}.tar.gz`

main(async () => {
  const { dir, out: to, include } = parseArgs(process.argv.slice(2))
  if (!dir || !to) throw new Error('--dir and --out are required')
  const out = path.resolve(to)
  const { launcher, platforms } = await findPackages(path.resolve(dir))
  const pins = launcher.manifest.mainbus?.sha256 ?? {}

  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out, { recursive: true })
  for (const { key, meta, tarball } of platforms) {
    const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-asset-'))
    try {
      await mustRun(tarBinary(), ['-xzf', tarball, '-C', staging, 'package/app.tar.gz'])
      const archive = path.join(staging, 'package', 'app.tar.gz')
      const sha256 = await hashFile(archive)
      if (sha256 !== meta.sha256 || sha256 !== pins[key]) {
        throw new Error(
          `the app.tar.gz in ${path.basename(tarball)} has SHA-256 ${sha256}, but its meta.json says ${meta.sha256} ` +
            `and ${launcher.manifest.name} pins ${pins[key]}: they come from different builds`
        )
      }
      fs.copyFileSync(archive, path.join(out, assetName(key)))
    } finally {
      fs.rmSync(staging, { recursive: true, force: true })
    }
  }

  if (include) {
    const extra = fs.readdirSync(include, { withFileTypes: true }).filter((entry) => entry.isFile())
    if (extra.length === 0) throw new Error(`${include} has no files to include`)
    for (const { name } of extra) fs.copyFileSync(path.join(include, name), path.join(out, name))
  }

  const sums = []
  for (const name of fs.readdirSync(out).sort()) sums.push(`${await hashFile(path.join(out, name))}  ${name}\n`)
  fs.writeFileSync(path.join(out, 'SHASUMS256.txt'), sums.join(''))
  console.log(sums.join(''))
})

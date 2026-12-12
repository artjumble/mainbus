// Publishes the packed npm packages: the platform packages first, then the launcher that depends on them. Run by the
// release workflow, which authenticates with npm's trusted publishing (no token). A version already on the registry
// is skipped if it is this very tarball, so a failed run can be re-run; if it is another build, nothing is published.
//
//   node scripts/npm/publish.mjs --dir <folder with the packed packages> --tag <latest|next> [--registry <url>]
//   node scripts/npm/publish.mjs --dir <folder> --check      (only checks that all of them are published as they are)
//
// `--dry-run` runs `npm publish --dry-run`, which uploads nothing.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cmdShell, findPackages, hashFile, main, mustRun, npmEnv, parseArgs, run } from './common.mjs'

// The registry can take a moment to show what was just published.
const CHECK_TRIES = 12
const CHECK_WAIT_MS = 10_000

main(async () => {
  const options = parseArgs(process.argv.slice(2), ['check', 'dry-run'])
  const { dir, tag, check, registry = 'https://registry.npmjs.org' } = options
  if (!dir) throw new Error('--dir is required')
  if (!check && tag !== 'latest' && tag !== 'next') throw new Error('--tag must be latest or next')
  const { launcher, platforms } = await findPackages(path.resolve(dir))
  const packages = [...platforms, launcher]

  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-npmrc-'))
  try {
    const npm = { cwd: config, env: npmEnv(config), shell: cmdShell }

    /** The integrity of a published version, or null when the registry doesn't have it. */
    async function published({ name, version }) {
      const args = ['view', `${name}@${version}`, 'dist.integrity', '--registry', registry, '--prefer-online']
      const result = await run('npm', args, npm)
      if (result.status === 0) return result.stdout.trim() || null
      if (result.stderr.includes('E404')) return null
      throw new Error(`npm view ${name}@${version} failed:\n${result.stderr}`)
    }

    // All of them are looked up before the first publish, so that a mismatch publishes nothing.
    const missing = []
    for (const item of packages) {
      const integrity = `sha512-${await hashFile(item.tarball, 'sha512', 'base64')}`
      let found = await published(item)
      for (let tries = 1; check && found === null && tries < CHECK_TRIES; tries++) {
        await new Promise((resolve) => setTimeout(resolve, CHECK_WAIT_MS))
        found = await published(item)
      }
      if (found === null) {
        if (check) throw new Error(`${item.name}@${item.version} isn't on the registry`)
        missing.push(item)
      } else if (found !== integrity) {
        throw new Error(
          `${item.name}@${item.version} is already published from another build. ` +
            'Use "Re-run failed jobs" on the run that published it, or raise the version.'
        )
      } else {
        console.log(`${item.name}@${item.version} is already published.`)
      }
    }

    for (const { name, version, tarball } of missing) {
      console.log(`Publishing ${name}@${version} with the ${tag} tag`)
      const flags = ['--provenance', '--access', 'public', '--tag', tag, '--registry', registry]
      console.log(await mustRun('npm', ['publish', tarball, ...flags, ...(options['dry-run'] ? ['--dry-run'] : [])], npm))
    }
  } finally {
    fs.rmSync(config, { recursive: true, force: true })
  }
})

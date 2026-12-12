// Packs the `mainbus` package with each platform archive's SHA-256 pinned in its package.json, and runs
// `npm publish --dry-run`. Run it after `pnpm build:npm`, with the output of platform-package.mjs for every platform.
//
//   node scripts/npm/pack-launcher.mjs [--meta dist/npm] [--out dist/npm/mainbus] [--package packaging/npm]
//
// `--meta` is a folder whose subfolders each hold one platform's meta.json. The committed package isn't edited.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launcherDir, main, packAndDryRun, parseArgs, readJson, root, writeJson } from './common.mjs'

const SHIPPED = ['bin', 'lib', 'cli', 'LICENSE', 'package.json']

main(async () => {
  const options = parseArgs(process.argv.slice(2))
  const source = path.resolve(options.package ?? launcherDir)
  const metaDir = path.resolve(options.meta ?? path.join(root, 'dist', 'npm'))
  const out = path.resolve(options.out ?? path.join(root, 'dist', 'npm', 'mainbus'))
  const absent = SHIPPED.filter((entry) => !fs.existsSync(path.join(source, entry)))
  if (absent.length > 0) throw new Error(`${source} lacks ${absent.join(', ')}: run pnpm build:npm`)

  const manifest = readJson(path.join(source, 'package.json'))
  const metas = fs
    .readdirSync(metaDir)
    .map((folder) => path.join(metaDir, folder, 'meta.json'))
    .filter((file) => fs.existsSync(file))
    .map(readJson)
  const sha256 = {}
  for (const [name, version] of Object.entries(manifest.optionalDependencies)) {
    const meta = metas.find((candidate) => candidate.name === name)
    if (!meta?.sha256) throw new Error(`no SHA-256 for ${name} under ${metaDir}: run platform-package.mjs for it`)
    if (meta.version !== version || version !== manifest.version) {
      throw new Error(`${name} is ${meta.version} and mainbus ${manifest.version} depends on ${version}: they must match`)
    }
    sha256[meta.key] = meta.sha256
  }

  fs.mkdirSync(out, { recursive: true })
  for (const file of fs.readdirSync(out)) if (file.endsWith('.tgz')) fs.rmSync(path.join(out, file))
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-pack-'))
  try {
    for (const entry of SHIPPED) fs.cpSync(path.join(source, entry), path.join(staging, entry), { recursive: true })
    const pinned = { ...manifest, mainbus: { sha256 } }
    writeJson(path.join(staging, 'package.json'), pinned)
    const packed = await packAndDryRun(staging, out)
    writeJson(path.join(out, 'package.json'), pinned)
    const meta = {
      name: manifest.name,
      version: manifest.version,
      tarball: packed.filename,
      tarballBytes: packed.size,
      npmUnpackedSize: packed.unpackedSize
    }
    writeJson(path.join(out, 'meta.json'), meta)
    console.log(JSON.stringify(meta))
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
})

// Turns electron-builder's unpacked output into the @artjumble/mainbus-<os>-<arch> npm package: the app as app.tar.gz, its
// SHA-256, the packed tarball and meta.json. It also runs `npm publish --dry-run`; nothing is published.
//
//   node scripts/npm/platform-package.mjs --key win32-x64 --source dist/win-unpacked [--out dist/npm/win32-x64] [--root <repository>]
//
// The source is what holds the app: dist/win-unpacked, dist/linux-unpacked, or dist/mac-arm64 (with Mainbus.app).
// Build it first. It is archived as it is, so a signed Mac app is never copied or changed.
import fs from 'node:fs'
import path from 'node:path'
import {
  folderBytes,
  hashFile,
  main,
  mustRun,
  packAndDryRun,
  parseArgs,
  readJson,
  root,
  tarBinary,
  writeJson
} from './common.mjs'

// electron-builder keeps Electron's and Chromium's licenses next to the executable, and on macOS moves them into the
// bundle's Resources before it signs.
const LICENSES = ['LICENSE.electron.txt', 'LICENSES.chromium.html']
const LAYOUT = {
  win32: { member: '.', executable: 'Mainbus.exe', licenses: '' },
  linux: { member: '.', executable: 'mainbus-app', licenses: '' },
  darwin: { member: 'Mainbus.app', executable: 'Mainbus.app/Contents/MacOS/Mainbus', licenses: 'Mainbus.app/Contents/Resources/' }
}

main(async () => {
  const { key, source: from, out: to, root: at = root } = parseArgs(process.argv.slice(2))
  const manifest = readJson(path.join(at, 'packaging', 'npm', 'package.json'))
  const keys = Object.keys(manifest.optionalDependencies).map((name) => name.replace(`${manifest.name}-`, ''))
  if (!keys.includes(key)) throw new Error(`--key must be one of ${keys.join(', ')}, not ${key}`)
  const { version } = readJson(path.join(at, 'package.json'))
  const name = `${manifest.name}-${key}`
  if (manifest.version !== version || manifest.optionalDependencies[name] !== version) {
    throw new Error(`packaging/npm/package.json is out of step with the app's version ${version}`)
  }
  if (!from) throw new Error('--source is required')
  const [os, cpu] = key.split('-')
  const layout = LAYOUT[os]
  const source = path.resolve(from)
  if (!fs.existsSync(path.join(source, layout.executable))) {
    throw new Error(`${source} has no ${layout.executable}: build the app with electron-builder first`)
  }

  const out = path.resolve(to ?? path.join(root, 'dist', 'npm', key))
  fs.mkdirSync(out, { recursive: true })
  for (const file of fs.readdirSync(out)) if (file.endsWith('.tgz')) fs.rmSync(path.join(out, file))

  // Without AppleDouble files and xattrs, which would break the signature.
  const mac = process.platform === 'darwin'
  const archive = path.join(out, 'app.tar.gz')
  await mustRun(tarBinary(), [...(mac ? ['--no-mac-metadata'] : []), '-czf', archive, '-C', source, layout.member], {
    env: { ...process.env, COPYFILE_DISABLE: '1' }
  })
  const listed = new Set((await mustRun(tarBinary(), ['-tzf', archive])).split(/\r?\n/).map((entry) => entry.replace(/^\.\//, '')))
  const missing = [layout.executable, ...LICENSES.map((file) => layout.licenses + file)].filter((file) => !listed.has(file))
  if (missing.length > 0) {
    fs.rmSync(archive)
    throw new Error(`the archive lacks ${missing.join(' and ')}`)
  }

  const sha256 = await hashFile(archive)
  fs.writeFileSync(path.join(out, 'app.tar.gz.sha256'), `${sha256}  app.tar.gz\n`)
  writeJson(path.join(out, 'package.json'), {
    name,
    version,
    description: `The Mainbus app for ${key}, installed by the ${manifest.name} package`,
    license: 'MIT',
    repository: manifest.repository,
    homepage: manifest.homepage,
    os: [os],
    cpu: [cpu],
    ...(os === 'linux' ? { libc: ['glibc'] } : {}),
    files: ['app.tar.gz'],
    publishConfig: { access: 'public' }
  })
  fs.copyFileSync(path.join(at, 'LICENSE'), path.join(out, 'LICENSE'))

  const packed = await packAndDryRun(out, out)
  const meta = {
    key,
    name,
    version,
    sha256,
    unpackedBytes: folderBytes(os === 'darwin' ? path.join(source, layout.member) : source),
    archiveBytes: fs.statSync(archive).size,
    tarball: packed.filename,
    tarballBytes: packed.size,
    npmUnpackedSize: packed.unpackedSize
  }
  writeJson(path.join(out, 'meta.json'), meta)
  console.log(JSON.stringify(meta))
})

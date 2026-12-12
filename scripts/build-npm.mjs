// Fills packaging/npm with what the npm package ships but the repo doesn't commit: the CLI bundle, the
// launcher and the license. Run it with `pnpm build:npm`, which builds the two bundles first.
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const pkgDir = path.join(root, 'packaging', 'npm')
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

const { version } = readJson(path.join(root, 'package.json'))
const manifest = readJson(path.join(pkgDir, 'package.json'))
const stale = Object.entries({ version: manifest.version, ...manifest.optionalDependencies }).filter(([, v]) => v !== version)
if (stale.length > 0) {
  console.error(
    `packaging/npm/package.json is out of step with the app's version ${version}: ` +
      stale.map(([name, v]) => `${name} is ${v}`).join(', ')
  )
  process.exit(1)
}

const cli = path.join(pkgDir, 'cli')
fs.rmSync(cli, { recursive: true, force: true })
fs.cpSync(path.join(root, 'out', 'cli'), cli, { recursive: true })
const lib = path.join(pkgDir, 'lib')
fs.rmSync(lib, { recursive: true, force: true })
fs.mkdirSync(lib)
fs.copyFileSync(path.join(root, 'out', 'launcher', 'launcher.cjs'), path.join(lib, 'launcher.js'))
fs.copyFileSync(path.join(root, 'LICENSE'),path.join(pkgDir, 'LICENSE'))
console.log(`packaging/npm is ready (version ${version})`)

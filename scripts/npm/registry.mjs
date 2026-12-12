// A small local npm registry for the tests: it serves the packed mainbus packages on 127.0.0.1, so that npm picks
// the platform package by os and cpu as it does from the real one. Nothing is stored and nothing can be published.
//
//   node scripts/npm/registry.mjs --dir dist/npm
//
// It reads every meta.json (with the package.json beside it) and every .tgz under the folder; a package without a
// tarball is listed but can't be downloaded. It prints its URL; GET /-/requests lists the tarballs that were asked for.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { hashFile, main, parseArgs, readJson } from './common.mjs'

export async function startRegistry(dir) {
  const files = fs.readdirSync(dir, { recursive: true }).map((file) => path.join(dir, file))
  const tarballs = new Map(files.filter((file) => file.endsWith('.tgz')).map((file) => [path.basename(file), file]))
  const packages = new Map()
  for (const file of files.filter((file) => path.basename(file) === 'meta.json')) {
    const meta = readJson(file)
    const manifest = readJson(path.join(path.dirname(file), 'package.json'))
    const tarball = tarballs.get(meta.tarball)
    const dist = tarball
      ? {
          integrity: `sha512-${await hashFile(tarball, 'sha512', 'base64')}`,
          shasum: await hashFile(tarball, 'sha1')
        }
      : {}
    packages.set(manifest.name, { manifest, tarball: meta.tarball, dist })
  }

  const requested = []
  const server = http.createServer((request, response) => {
    const url = `http://127.0.0.1:${server.address().port}`
    const route = decodeURIComponent(new URL(request.url, url).pathname).slice(1)
    const json = (value) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    const found = packages.get(route)
    if (request.method === 'GET' && found) {
      const { manifest, tarball, dist } = found
      const version = { ...manifest, _id: `${manifest.name}@${manifest.version}`, dist: { ...dist, tarball: `${url}/-/tarballs/${tarball}` } }
      return json({ name: manifest.name, 'dist-tags': { latest: manifest.version }, versions: { [manifest.version]: version } })
    }
    if (request.method === 'GET' && route === '-/requests') return json(requested)
    if (request.method === 'GET' && route.startsWith('-/tarballs/')) {
      const name = route.slice('-/tarballs/'.length)
      requested.push(name)
      const file = tarballs.get(name)
      if (file) {
        response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': fs.statSync(file).size })
        return fs.createReadStream(file).pipe(response)
      }
    }
    response.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"Not found"}')
  })
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve))
  const close = () => {
    server.closeAllConnections()
    return new Promise((resolve) => server.close(resolve))
  }
  return { url: `http://127.0.0.1:${server.address().port}`, requested, close }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(async () => {
    const { dir } = parseArgs(process.argv.slice(2))
    if (!dir) throw new Error('--dir is required')
    console.log((await startRegistry(path.resolve(dir))).url)
  })
}

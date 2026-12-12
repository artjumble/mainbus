import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { modeOf } from './target'

describe('modeOf', () => {
  let tmp: string
  let bundleDir: string

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-mode-'))
    bundleDir = path.join(tmp, 'cli')
    fs.mkdirSync(bundleDir)
  })

  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

  const parentFile = (name: string, content: string) => fs.writeFileSync(path.join(tmp, name), content)

  it('is stable next to app.asar, as in the stable build', () => {
    parentFile('app.asar', '')
    expect(modeOf(bundleDir)).toBe('stable')
  })

  it('is stable inside the npm package', () => {
    // The manifest that is published, so a renamed package can't leave the CLI on the dev data home.
    parentFile('package.json', fs.readFileSync(path.join(__dirname, '../../packaging/npm/package.json'), 'utf8'))
    expect(modeOf(bundleDir)).toBe('stable')
  })

  it('is dev without either', () => {
    expect(modeOf(bundleDir)).toBe('dev')
  })

  it.each([
    ['another package', JSON.stringify({ name: 'other', bin: { mainbus: 'x.js' } })],
    ['no bin', JSON.stringify({ name: '@artjumble/mainbus' })],
    ['JSON null', 'null'],
    ['invalid JSON', '{ name:']
  ])('is dev under a package.json with %s', (_, content) => {
    parentFile('package.json', content)
    expect(modeOf(bundleDir)).toBe('dev')
  })
})

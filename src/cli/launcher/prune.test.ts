import fs from 'node:fs'
import path from 'node:path'
import { fakeVersion, removeTemp, tempDir } from './testApp'
import { compareVersions, isVersionName, MARKER, pruneVersions, removeTree, writeCurrent } from './versions'

let appRoot: string
beforeEach(() => {
  appRoot = tempDir()
})
afterEach(() => removeTemp(appRoot))

const make = (...names: string[]) => names.forEach((name) => fakeVersion(appRoot, name))
const left = () => fs.readdirSync(appRoot).sort()

it('orders versions as semver does', () => {
  const ordered = ['0.2.0', '0.3.0-next.1', '0.3.0-next.2', '0.3.0-next.10', '0.3.0-rc', '0.3.0', '0.10.0']
  expect([...ordered].reverse().sort(compareVersions)).toEqual(ordered)
})

it('tells versions from tmp folders and stable builds', () => {
  expect(isVersionName('1.2.3')).toBe(true)
  expect(isVersionName('1.2.3-next.1')).toBe(true)
  for (const name of ['1.2.3.tmp-42', '1.2.3-next.1.tmp-42', '1.2.3.tmp-42.download','20261122-1000-a1', 'current.txt']) {
    expect(isVersionName(name), name).toBe(false)
  }
})

it('keeps the current version and the two newest others', () => {
  make('0.1.0', '0.2.0', '0.10.0', '0.3.0-next.1')
  pruneVersions(appRoot, '0.10.0')
  expect(left()).toEqual(['0.10.0', '0.2.0', '0.3.0-next.1'])
})

it('keeps the version being launched after a downgrade', () => {
  make('0.1.0', '0.2.0', '0.3.0', '0.4.0')
  pruneVersions(appRoot, '0.1.0')
  expect(left()).toEqual(['0.1.0', '0.3.0', '0.4.0'])
})

it('leaves stable builds, other folders and pointed-at versions alone', () => {
  make('0.1.0', '0.2.0', '0.3.0', '0.4.0', '0.5.0', '20261122-1000-a1', 'notes')
  fs.writeFileSync(path.join(appRoot, 'previous.txt'), '0.1.0\r\n')
  pruneVersions(appRoot, '0.5.0')
  expect(left()).toEqual(['0.1.0', '0.3.0', '0.4.0', '0.5.0', '20261122-1000-a1', 'notes', 'previous.txt'])
})

it('keeps everything when there are three or fewer', () => {
  make('0.1.0', '0.2.0', '0.3.0')
  pruneVersions(appRoot, '0.3.0')
  expect(left()).toHaveLength(3)
})

it('takes the marker first, and goes on past a folder that is locked', () => {
  make('0.1.0', '0.2.0', '0.3.0', '0.4.0', '0.5.0')
  const locked = path.join(appRoot, '0.2.0')
  expect(() =>
    pruneVersions(appRoot, '0.5.0', (target) => {
      if (target === locked) throw new Error('EBUSY')
      removeTree(target)
    })
  ).not.toThrow()
  expect(left()).toEqual(['0.2.0', '0.3.0', '0.4.0', '0.5.0'])
  expect(fs.existsSync(path.join(locked, MARKER))).toBe(false)
})

it('writes current.txt as the bare name', () => {
  writeCurrent(appRoot, '0.1.0')
  writeCurrent(appRoot, '0.2.0')
  expect(fs.readFileSync(path.join(appRoot, 'current.txt'))).toEqual(Buffer.from('0.2.0'))
  expect(left()).toEqual(['current.txt'])
})

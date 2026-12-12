import fs from 'node:fs'
import path from 'node:path'
import { removeTemp, tempDir, testHost } from './testApp'
import { updateCommand } from './update'

let tmp: string
beforeEach(() => {
  tmp = tempDir()
})
afterEach(() => removeTemp(tmp))

function installed(...at: string[]): ReturnType<typeof testHost> {
  const packageRoot = path.join(tmp, ...at)
  fs.mkdirSync(packageRoot, { recursive: true })
  fs.writeFileSync(path.join(packageRoot, 'package.json'), JSON.stringify({ name: 'mainbus', version: '1.2.3' }))
  return testHost(tmp, { packageRoot })
}

it('gives the npm command for a global install', () => {
  const host = installed('node_modules', 'mainbus')
  expect(updateCommand(host, [])).toBe(0)
  expect(host.printed).toEqual(['Mainbus 1.2.3 came from npm. To update, run: npm i -g @artjumble/mainbus@latest'])
})

it('gives the npx command when it runs from the npx cache', () => {
  const host = installed('_npx', 'abc', 'node_modules', 'mainbus')
  expect(updateCommand(host, [])).toBe(0)
  expect(host.printed).toEqual(['This Mainbus runs through npx. To get the newest version, run: npx @artjumble/mainbus@latest'])
})

it('takes no arguments', () => {
  const host = installed('node_modules', 'mainbus')
  expect(updateCommand(host, ['--now'])).toBe(1)
  expect(host.errors).toEqual(['usage: mainbus update'])
  expect(host.printed).toEqual([])
})

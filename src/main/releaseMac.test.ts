import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'

// Text-level checks of the macOS release setup. The signed build itself can only be proven by running the workflow.
const repo = path.resolve(import.meta.dirname, '..', '..')
const read = (...p: string[]): string => fs.readFileSync(path.join(repo, ...p), 'utf8')

describe('build/entitlements.mac.plist', () => {
  test('has exactly allow-jit and audio-input, each true', () => {
    const plist = read('build', 'entitlements.mac.plist').replace(/<!--[\s\S]*?-->/g, '')
    const pairs = [...plist.matchAll(/<key>([^<]+)<\/key>\s*<(true|false)\/>/g)].map((m) => [m[1], m[2]])
    expect(pairs).toEqual([
      ['com.apple.security.cs.allow-jit', 'true'],
      ['com.apple.security.device.audio-input', 'true']
    ])
    expect([...plist.matchAll(/<key>/g)]).toHaveLength(2)
  })
})

describe('the build configurations', () => {
  test('the release configuration signs, hardens and notarizes', () => {
    const yml = read('electron-builder.release.yml')
    expect(yml).toMatch(/^extends: file:electron-builder\.yml$/m)
    expect(yml).toMatch(/^forceCodeSigning: true$/m)
    expect(yml).toMatch(/^ {2}hardenedRuntime: true$/m)
    expect(yml).toMatch(/^ {2}notarize: true$/m)
    expect(yml).toMatch(/^ {2}entitlements: build\/entitlements\.mac\.plist$/m)
    expect(yml).toMatch(/^ {2}entitlementsInherit: build\/entitlements\.mac\.plist$/m)
    expect(yml).toMatch(/^dmg:\s+sign: true$/m)
  })

  test('the base configuration stays ad hoc, so local builds need no Apple credentials', () => {
    const yml = read('electron-builder.yml')
    expect(yml).toMatch(/^ {2}identity: "-"$/m)
    expect(yml).toMatch(/^ {2}hardenedRuntime: false$/m)
  })
})

describe('.github/workflows/release-mac.yml', () => {
  const wf = read('.github', 'workflows', 'release-mac.yml')
  const lines = wf.split('\n')

  test('runs only by hand, in the release environment', () => {
    expect(wf).toMatch(/^on:\s+workflow_dispatch:/m)
    for (const trigger of ['pull_request', 'pull_request_target', 'push:', 'schedule:', 'workflow_run']) {
      expect(wf, trigger).not.toContain(trigger)
    }
    expect(wf).toMatch(/^ {4}environment: release$/m)
  })

  test('pins every action to a full commit SHA', () => {
    const uses = lines.filter((l) => /^\s*-?\s*uses:/.test(l))
    expect(uses.length).toBeGreaterThan(0)
    for (const l of uses) expect(l).toMatch(/@[0-9a-f]{40}\b/)
  })

  test('secrets appear only as env values, never inline in a command', () => {
    const withSecret = lines.filter((l) => l.includes('${{ secrets.'))
    expect(withSecret.length).toBeGreaterThan(0)
    for (const l of withSecret) expect(l).toMatch(/^\s+[A-Z0-9_]+: \$\{\{ secrets\.[A-Z0-9_]+ \}\}\s*$/)
  })

  test('has no debug output that could print a secret', () => {
    for (const l of lines) {
      expect(l).not.toMatch(/set -\w*x|DEBUG:|ACTIONS_STEP_DEBUG/)
    }
  })

  test('always removes the key file at the end', () => {
    const i = wf.lastIndexOf('if: always()')
    expect(i).toBeGreaterThan(0)
    expect(wf.slice(i)).toContain('rm -f "$RUNNER_TEMP/AuthKey.p8"')
  })
})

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

// The release is release.yml, which builds through npm-packages.yml.
const workflow = (name: string) => read('.github', 'workflows', name).replace(/\r\n/g, '\n')

/** A workflow's jobs, by name, as text. */
function jobs(wf: string): Map<string, string> {
  const parts = wf.slice(wf.indexOf('\njobs:\n')).split(/^ {2}([a-z-]+):$/m)
  return new Map(parts.slice(1).flatMap((part, i) => (i % 2 === 0 ? [[part, parts[i + 2]] as [string, string]] : [])))
}

describe.each(['release.yml', 'npm-packages.yml'])('.github/workflows/%s', (name) => {
  const wf = workflow(name)
  const lines = wf.split('\n')

  test('pins every action to a full commit SHA', () => {
    const uses = lines.filter((l) => /^\s*-?\s*uses:/.test(l) && !l.includes('uses: ./'))
    expect(uses.length).toBeGreaterThan(0)
    for (const l of uses) expect(l).toMatch(/@[0-9a-f]{40}\b/)
  })

  test('secrets appear only as env values, in jobs of the release environment', () => {
    for (const l of lines.filter((l) => l.includes('${{ secrets.'))) {
      expect(l).toMatch(/^\s+[A-Z0-9_]+: \$\{\{ secrets\.[A-Z0-9_]+ \}\}\s*$/)
    }
    for (const [job, body] of jobs(wf)) {
      if (body.includes('${{ secrets.')) expect(body, job).toMatch(/^ {4}environment: .*release/m)
    }
  })

  test('has no debug output that could print a secret, and no npm token', () => {
    for (const l of lines) expect(l).not.toMatch(/set -\w*x|DEBUG:|ACTIONS_STEP_DEBUG|NODE_AUTH_TOKEN|NPM_TOKEN/)
  })
})

describe('the signed macOS build', () => {
  const wf = workflow('npm-packages.yml')

  test('always removes the key file at the end', () => {
    const i = wf.indexOf('rm -f "$RUNNER_TEMP/AuthKey.p8"')
    expect(i).toBeGreaterThan(0)
    expect(wf.slice(0, i).lastIndexOf('if: always()')).toBeGreaterThan(wf.slice(0, i).lastIndexOf('- name: Make the npm package'))
  })

  test('notarizes the dmg and checks the app, the dmg and the zip', () => {
    expect(wf).toContain('xcrun notarytool submit "$dmg"')
    expect(wf).toContain('sh scripts/ci/check-mac-release.sh')
    const checks = read('scripts', 'ci', 'check-mac-release.sh')
    for (const wanted of ['codesign --verify', 'Developer ID Application', 'spctl', 'stapler validate "$dmg"', 'ditto -x -k', 'check-stable-mac.sh']) {
      expect(checks, wanted).toContain(wanted)
    }
  })
})

describe('the release workflow', () => {
  const wf = workflow('release.yml')
  const all = jobs(wf)

  test('starts from a version tag, or by hand as a dry run', () => {
    expect(wf).toMatch(/^on:\n {2}push:\n {4}tags: \['v\*'\]\n {2}workflow_dispatch:\n/m)
    expect(wf).toMatch(/^permissions: \{\}$/m)
    expect(all.get('publish')).toContain("if: github.event_name == 'push'")
    expect(all.get('release')).toContain('--draft')
    expect(all.get('packages')).toContain('sign: true')
    expect(all.get('packages')).toContain('installers: true')
  })

  test('publishes with trusted publishing, only from the job in the release environment', () => {
    const publish = all.get('publish')!
    expect(publish).toMatch(/^ {4}environment: release$/m)
    expect(publish).toMatch(/^ {6}id-token: write$/m)
    expect(publish).toContain('node scripts/npm/publish.mjs')
    expect([...wf.matchAll(/id-token: write/g)]).toHaveLength(1)
  })
})

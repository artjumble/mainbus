import { describe, expect, test } from 'vitest'
import { fileHref, findRefs, looksLikePath, parseFileHref, parseTicketHref, remarkAgentRefs, ticketHref } from './agentLinks'
import { isLongAnswer } from './longAnswer'
import { quickPrompts } from './quickPrompts'
import { stepText } from './stepText'

describe('findRefs', () => {
  test('finds #N and slug#N', () => {
    const found = findRefs('See #12 and web-app#7.')
    expect(found.map((m) => m.ticket)).toEqual([{ slug: null, number: 12 }, { slug: 'web-app', number: 7 }])
  })
  test('leaves PR and issue numbers alone', () => {
    expect(findRefs('PR #217, pull request #3, issue #4, PR#5')).toEqual([])
  })
  test('finds a plain Windows path but not its trailing full stop', () => {
    const [m] = findRefs('Saved to C:\\repo\\out\\shot.png.')
    expect(m?.path).toBe('C:\\repo\\out\\shot.png')
  })
})

test('hrefs round-trip', () => {
  expect(parseTicketHref(ticketHref({ slug: 'web', number: 3 }))).toEqual({ slug: 'web', number: 3 })
  expect(parseTicketHref(ticketHref({ slug: null, number: 3 }))).toEqual({ slug: null, number: 3 })
  expect(parseTicketHref('https://x')).toBeNull()
  expect(parseFileHref(fileHref('C:\\a b\\c.ts'))).toBe('C:\\a b\\c.ts')
})

test('looksLikePath', () => {
  for (const ok of ['src/a.ts', 'C:\\x\\y.md', '/home/me/a.png', 'docs/design/README.md']) expect(looksLikePath(ok)).toBe(true)
  for (const no of ['pnpm test', 'a.ts', 'https://x.com/a.png', 'foo', '../a/b.ts', '#12']) expect(looksLikePath(no)).toBe(false)
})

describe('remarkAgentRefs', () => {
  const tree = (value: string): { children: { type: string; value?: string; children?: unknown[] }[] } => ({
    children: [{ type: 'paragraph', children: [{ type: 'text', value }] }]
  })
  test('turns refs into links with private schemes, and splits the text', () => {
    const t = tree('Fix #12 now')
    remarkAgentRefs()(t as never)
    const kids = (t.children[0] as { children: { type: string; url?: string }[] }).children
    expect(kids.map((k) => k.type)).toEqual(['text', 'link', 'text'])
    expect(kids[1]!.url).toBe('mainbus-ticket:/12')
  })
  test('skips code and links', () => {
    const t = { children: [{ type: 'paragraph', children: [{ type: 'inlineCode', value: '#12' }, { type: 'link', url: 'x', children: [{ type: 'text', value: '#13' }] }] }] }
    const before = JSON.stringify(t)
    remarkAgentRefs()(t as never)
    expect(JSON.stringify(t)).toBe(before)
  })
})

test('isLongAnswer', () => {
  expect(isLongAnswer('short')).toBe(false)
  expect(isLongAnswer('x'.repeat(901))).toBe(true)
  expect(isLongAnswer(Array(13).fill('a').join('\n'))).toBe(true)
  expect(isLongAnswer(Array(13).fill('a').join('\n'), true)).toBe(false)
})

test('quickPrompts by screen', () => {
  expect(quickPrompts({ to: 'board' }).map((p) => p.label)).toEqual(['What needs me?', 'Status everywhere'])
  expect(quickPrompts({ to: 'ticket', number: 5, hasReport: true })[0]).toEqual({ label: 'Summarize this report', text: 'Summarize the report of #5' })
  expect(quickPrompts({ to: 'ticket', number: 5, hasReport: false })[0]!.label).toBe('Summarize this ticket')
})

test('stepText describes steps in words', () => {
  expect(stepText('Read', { file_path: 'src/x.ts' })).toBe('Read src/x.ts')
  expect(stepText('Grep', { pattern: 'foo' })).toBe('Searched the code for "foo"')
  expect(stepText('Bash', { command: 'pnpm test' })).toBe('Ran `pnpm test`')
  expect(stepText('mcp__mainbus__list_tickets', {})).toBe('Looked at the board (list_tickets)')
  expect(stepText('mcp__mainbus__create_tickets', { tickets: [{}, {}] })).toBe('Created 2 tickets')
  expect(stepText('WebFetch', { url: 'https://example.com/x' })).toBe('Read example.com')
})

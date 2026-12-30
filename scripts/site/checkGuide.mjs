// Checks the user guide's sources (docs/guide/**/*.md) without building them or any dependencies:
//   - every sidebar link has a page, and every page is in the sidebar;
//   - every page has exactly one `# ` heading and a description in its frontmatter;
//   - links between pages are relative, end in .md (before any #fragment) and lead to a page;
//   - images exist, have alt text and are under img/, and every image there is used by a page;
//   - the npm package is named only in start/install.md, and the only Windows user named is demo.
// Links and images in fenced or inline code are examples, so they aren't checked.
// Run with `pnpm docs:check`.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sidebar } from '../../docs/guide/.vitepress/sidebar.mts'

const guide = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'guide')
const problems = []

/** The files under a folder of the guide, as /-separated paths from the guide. */
function files(dir = '') {
  if (!existsSync(join(guide, dir))) return []
  return readdirSync(join(guide, dir), { withFileTypes: true }).flatMap((e) => {
    const path = posix.join(dir, e.name)
    if (!e.isDirectory()) return [path]
    return e.name.startsWith('.') || e.name === 'node_modules' ? [] : files(path)
  })
}

const pages = files().filter((f) => f.endsWith('.md'))
const images = new Set(files('img'))
const used = new Set()

/** The page a sidebar link opens: `/` is index.md, `/start/install` is start/install.md. */
function pageFor(link) {
  if (!link.startsWith('/')) return undefined
  return `${link.slice(1)}${link.endsWith('/') ? 'index' : ''}.md`
}

const listed = new Set()
for (const { link } of sidebar.flatMap((group) => group.items)) {
  const page = pageFor(link)
  if (page && pages.includes(page)) listed.add(page)
  else problems.push(`sidebar: ${link} has no page`)
}
for (const page of pages) if (!listed.has(page)) problems.push(`${page}: not in the sidebar`)

/** The text with its fenced code blocks blanked, so they still part the paragraphs around them. */
function withoutFences(text) {
  let fence = null
  return text
    .split('\n')
    .map((line) => {
      // A backtick fence's info string can't hold a backtick: such a line is inline code.
      const marker = /^\s*(`{3,}(?=[^`]*$)|~{3,})(.*)$/.exec(line)
      if (fence) {
        if (marker && marker[1].startsWith(fence) && marker[2].trim() === '') fence = null
        return ''
      }
      if (marker) fence = marker[1]
      return marker ? '' : line
    })
    .join('\n')
}

function checkImage(page, url, alt) {
  if (alt.trim() === '') problems.push(`${page}: the image ${url} has no alt text`)
  const path = posix.join(posix.dirname(page), url.split(/[?#]/)[0])
  if (/^([a-z][\w+.-]*:|\/)/i.test(url) || !path.startsWith('img/')) {
    problems.push(`${page}: the image ${url} isn't a relative path into docs/guide/img/`)
  } else if (images.has(path)) {
    used.add(path)
  } else {
    problems.push(`${page}: the image ${url} is missing`)
  }
}

function checkLink(page, url) {
  if (url.startsWith('#')) return
  if (/^https:\/\/mainbus\.app\/docs\b/i.test(url) || url.startsWith('/')) {
    problems.push(`${page}: ${url} is an absolute link to a page; link to the .md file relatively`)
    return
  }
  if (/^[a-z][\w+.-]*:/i.test(url)) return
  const path = url.split('#')[0]
  if (!path.endsWith('.md')) problems.push(`${page}: the link ${url} doesn't end in .md`)
  else if (!pages.includes(posix.join(posix.dirname(page), path))) problems.push(`${page}: the link ${url} leads to no page`)
}

// A link's or image's address, with or without <> and a title.
const target = String.raw`\(\s*<?([^)\s>]*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)`

function checkLinks(page, body) {
  let text = body.replace(/<!--[\s\S]*?-->/g, '').replace(/(`+)(?:(?!\1|\n[ \t]*\n)[\s\S])+?\1/g, 'code')

  // Reference definitions, `[id]: address`, for the links and images written `[text][id]`.
  const definitions = new Map()
  text = text.replace(/^ {0,3}\[([^\]^]+)\]:\s*<?([^\s>]+)>?.*$/gm, (_, id, url) => {
    definitions.set(id.toLowerCase(), url)
    return ''
  })
  // Images go first, leaving their alt text behind, so a linked image's link is still found.
  text = text.replace(new RegExp(String.raw`!\[([^\]]*)\]${target}`, 'g'), (_, alt, url) => {
    checkImage(page, url, alt)
    return 'image'
  })
  const imageIds = new Set()
  text = text.replace(/!\[([^\]]*)\](?:\[([^\]]*)\])?/g, (all, alt, id) => {
    const url = definitions.get((id || alt).toLowerCase())
    if (url === undefined) return all
    imageIds.add((id || alt).toLowerCase())
    checkImage(page, url, alt)
    return 'image'
  })
  // What's left of the definitions is the links'.
  for (const id of imageIds) definitions.delete(id)
  for (const [, tag] of text.matchAll(/<img\b([^>]*)>/gi)) {
    checkImage(page, /\ssrc\s*=\s*["']([^"']*)/i.exec(tag)?.[1] ?? '', /\salt\s*=\s*["']([^"']*)/i.exec(tag)?.[1] ?? '')
  }

  for (const [, url] of text.matchAll(new RegExp(String.raw`\]${target}`, 'g'))) checkLink(page, url)
  for (const [, url] of text.matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"']*)/gi)) checkLink(page, url)
  for (const url of definitions.values()) checkLink(page, url)
}

for (const page of pages) {
  const source = readFileSync(join(guide, page), 'utf8').replace(/\r\n/g, '\n')
  const frontmatter = /^---\n([\s\S]*?)\n---(\n|$)/.exec(source)
  const body = withoutFences(source.slice(frontmatter?.[0].length ?? 0))

  if (!/^description:[ \t]*(?!["']{2}[ \t]*$)\S/m.test(frontmatter?.[1] ?? '')) problems.push(`${page}: no description in its frontmatter`)
  const headings = body.match(/^# /gm)?.length ?? 0
  if (headings !== 1) problems.push(`${page}: ${headings} "# " headings; it needs exactly one`)
  checkLinks(page, body)

  // These are checked in the whole source, code included: commands are where they turn up.
  if (page !== 'start/install.md' && source.includes('@artjumble/mainbus')) {
    problems.push(`${page}: names @artjumble/mainbus; link to start/install.md instead`)
  }
  if (/C:\\+Users\\+(?!demo(?![\w-]))/i.test(source)) problems.push(`${page}: a C:\\Users\\ path that isn't demo's`)
}

for (const image of images) if (!used.has(image)) problems.push(`${image}: no page uses it`)

if (problems.length > 0) {
  console.error(`${problems.length} problem${problems.length === 1 ? '' : 's'}:`)
  for (const p of problems) console.error(`  ${p}`)
  process.exit(1)
}
console.log(`Checked ${pages.length} page${pages.length === 1 ? '' : 's'} of the user guide: no problems.`)

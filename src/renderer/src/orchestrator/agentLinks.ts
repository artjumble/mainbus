/** Link schemes the orchestrator's text uses for ticket numbers and file paths. They never leave the app. */
export const TICKET_SCHEME = 'mainbus-ticket:'
export const FILE_SCHEME = 'mainbus-file:'

export interface TicketRef {
  /** The workspace's slug when the text named one (`web-app#12`); null for a bare `#12`. */
  slug: string | null
  number: number
}

export const ticketHref = (ref: TicketRef): string => `${TICKET_SCHEME}${ref.slug ?? ''}/${ref.number}`

export function parseTicketHref(href: string): TicketRef | null {
  if (!href.startsWith(TICKET_SCHEME)) return null
  const m = /^([^/]*)\/(\d+)$/.exec(href.slice(TICKET_SCHEME.length))
  return m ? { slug: m[1] === '' ? null : m[1]!, number: Number(m[2]) } : null
}

export const fileHref = (path: string): string => `${FILE_SCHEME}${encodeURIComponent(path)}`

export function parseFileHref(href: string): string | null {
  if (!href.startsWith(FILE_SCHEME)) return null
  try {
    return decodeURIComponent(href.slice(FILE_SCHEME.length))
  } catch {
    return null
  }
}

/** A word before a number that makes it something else's: "PR #217" is a pull request, not ticket 217. */
const NOT_A_TICKET = /(?:\b(?:PRs?|MR|pull requests?|pulls?|issues?|bug|step|item|line|version)\s*)$/i

interface Match {
  start: number
  end: number
  kind: 'ticket' | 'file'
  ticket?: TicketRef
  path?: string
}

const TICKET_RE = /(?<![\w&/#])(?:([A-Za-z][\w-]*)#|#)(\d{1,6})(?![\w-])/g
/** Plain absolute paths with an extension: C:\a\b.ts and C:/a/b.ts (POSIX paths are only recognized in code spans). */
const WIN_PATH_RE = /(?<![\w])[A-Za-z]:[\\/][^\s"'<>|*?`()[\]]*[^\s"'<>|*?`()[\].,;:!]/g

/** The ticket references and plain Windows paths in a run of text, in order. */
export function findRefs(text: string): Match[] {
  const found: Match[] = []
  for (const m of text.matchAll(WIN_PATH_RE)) {
    if (looksLikePath(m[0])) found.push({ start: m.index, end: m.index + m[0].length, kind: 'file', path: m[0] })
  }
  for (const m of text.matchAll(TICKET_RE)) {
    const slug = m[1] ?? null
    if (slug !== null && /^(?:pr|mr|issue|pull|bug)$/i.test(slug)) continue
    if (slug === null && NOT_A_TICKET.test(text.slice(0, m.index))) continue
    const start = m.index
    const end = start + m[0].length
    if (found.some((f) => start < f.end && end > f.start)) continue
    found.push({ start, end, kind: 'ticket', ticket: { slug, number: Number(m[2]) } })
  }
  return found.sort((a, b) => a.start - b.start)
}

/** Whether the text is a file path worth asking the engine about: absolute, or with a folder and an extension. */
export function looksLikePath(text: string): boolean {
  if (text.length < 3 || text.length > 300 || /[\s*?"<>|`]/.test(text)) return false
  if (/^[A-Za-z]:[\\/]/.test(text)) return /[^\\/]\.\w{1,8}$/.test(text)
  if (/^\//.test(text)) return /^\/[\w.@-]+(?:\/[\w.@ -]+)*\/[\w.@-]+\.\w{1,8}$/.test(text)
  return /^[\w.@-]+(?:[\\/][\w.@-]+)+\.\w{1,8}$/.test(text) && !/^(?:https?|ftp):/.test(text) && !text.startsWith('..')
}

interface Node {
  type: string
  value?: string
  url?: string
  children?: Node[]
}

/**
 * A remark plugin: `#12`, `slug#12` and plain Windows paths in the text become links with private schemes, which the
 * orchestrator's markdown components render as ticket links and file chips. Code and existing links are left alone.
 */
export function remarkAgentRefs() {
  return (tree: Node): void => {
    const walk = (node: Node): void => {
      if (!node.children || node.type === 'link' || node.type === 'linkReference' || node.type === 'inlineCode' || node.type === 'code') return
      const next: Node[] = []
      for (const child of node.children) {
        if (child.type !== 'text' || child.value === undefined) {
          walk(child)
          next.push(child)
          continue
        }
        const text = child.value
        let at = 0
        for (const m of findRefs(text)) {
          if (m.start > at) next.push({ type: 'text', value: text.slice(at, m.start) })
          const label = text.slice(m.start, m.end)
          next.push({ type: 'link', url: m.kind === 'ticket' ? ticketHref(m.ticket!) : fileHref(m.path!), children: [{ type: 'text', value: label }] })
          at = m.end
        }
        if (at === 0) next.push(child)
        else if (at < text.length) next.push({ type: 'text', value: text.slice(at) })
      }
      node.children = next
    }
    walk(tree)
  }
}

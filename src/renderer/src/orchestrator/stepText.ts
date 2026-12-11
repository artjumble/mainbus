const MCP = 'mcp__mainbus__'

const str = (input: unknown, ...keys: string[]): string | null => {
  if (typeof input !== 'object' || input === null) return null
  for (const k of keys) {
    const v = (input as Record<string, unknown>)[k]
    if (typeof v === 'string' && v !== '') return v
  }
  return null
}

const clip = (s: string, n = 80): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** One tool call in words, such as "Read src/x.ts" or "Searched the code for "foo"". The raw input goes behind Details. */
export function stepText(name: string, input: unknown): string {
  const bare = name.startsWith(MCP) ? name.slice(MCP.length) : name
  switch (bare) {
    case 'Read': {
      const p = str(input, 'file_path')
      return p ? `Read ${p}` : 'Read a file'
    }
    case 'Grep':
    case 'Glob': {
      const p = str(input, 'pattern')
      return p ? `Searched the code for "${clip(p, 60)}"` : 'Searched the code'
    }
    case 'Bash':
    case 'PowerShell': {
      const c = str(input, 'command')
      return c ? `Ran \`${clip(c)}\`` : 'Ran a command'
    }
    case 'Edit':
    case 'Write':
    case 'MultiEdit':
    case 'NotebookEdit': {
      const p = str(input, 'file_path', 'notebook_path')
      return p ? `Edited ${p}` : 'Edited a file'
    }
    case 'WebFetch': {
      const u = str(input, 'url')
      try {
        return u ? `Read ${new URL(u).hostname}` : 'Read a web page'
      } catch {
        return 'Read a web page'
      }
    }
    case 'WebSearch': {
      const q = str(input, 'query')
      return q ? `Searched the web for "${clip(q, 60)}"` : 'Searched the web'
    }
    case 'create_tickets': {
      const list = typeof input === 'object' && input !== null ? (input as { tickets?: unknown }).tickets : undefined
      return Array.isArray(list) ? `Created ${list.length} ${list.length === 1 ? 'ticket' : 'tickets'}` : 'Created tickets'
    }
    case 'update_ticket':
      return 'Edited a ticket'
    case 'reorder_tickets':
      return 'Reordered tickets'
    default:
      if (bare.startsWith('propose_')) return 'Made a proposal'
      if (bare === 'get_ticket' || bare === 'list_tickets' || bare === 'list_workspaces' || bare === 'get_run_status' || bare === 'get_recent_events' || bare === 'list_pending_decisions' || bare === 'get_time_report') {
        return `Looked at the board (${bare})`
      }
      return `Used ${bare}`
  }
}

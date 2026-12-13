import { Anchor, Box, Button, Code, Group, Modal, Table, Text, Typography } from '@mantine/core'
import { createContext, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown'
import classes from '../thread/Thread.module.css'
import { TICKET_LOOKUP_MAX, type FileInfo, type TicketLookup } from '../../../shared/api'
import { invoke } from '../api'
import { navigateTo } from '../navigation'
import { showError } from '../notify'
import { useMainbus } from '../store'
import { AGENT_TEXT_COMPONENTS, AgentCode, REMARK_PLUGINS } from '../thread/Thread'
import { FILE_SCHEME, TICKET_SCHEME, looksLikePath, parseFileHref, parseTicketHref, remarkAgentRefs } from './agentLinks'

/** What a turn's text knows: which workspace a bare `#12` means, and the tickets the turn created or edited. */
export interface TurnContext {
  workspaceId: string | null
  /** Ticket number to workspace id, for the tickets this turn made or changed. */
  tickets: Record<number, string>
}

const NO_CONTEXT: TurnContext = { workspaceId: null, tickets: {} }
export const TurnTextContext = createContext<TurnContext>(NO_CONTEXT)

// ---- ticket lookup: batched in a microtask, each ref once, positive answers kept, a miss only for a few seconds ----

type Wanted = { workspaceId: string; number: number; resolve: (found: TicketLookup | null) => void }
const known = new Map<string, Promise<TicketLookup | null>>()
let queue: Wanted[] = []

function sendLookup(batch: Wanted[]): void {
  invoke('ticket.lookup', batch.map(({ workspaceId, number }) => ({ workspaceId, number }))).then(
    (found) => {
      for (const b of batch) b.resolve(found.find((f) => f.workspaceId === b.workspaceId && f.number === b.number) ?? null)
    },
    () => batch.forEach((b) => b.resolve(null))
  )
}

export function resetLookupCache(): void {
  known.clear()
  queue = []
}

export function lookupTicket(workspaceId: string, number: number): Promise<TicketLookup | null> {
  const key = `${workspaceId}:${number}`
  const cached = known.get(key)
  if (cached) return cached
  const promise = new Promise<TicketLookup | null>((resolve) => {
    queue.push({ workspaceId, number, resolve })
    if (queue.length === 1) {
      queueMicrotask(() => {
        const batch = queue
        queue = []
        for (let i = 0; i < batch.length; i += TICKET_LOOKUP_MAX) sendLookup(batch.slice(i, i + TICKET_LOOKUP_MAX))
      })
    }
  })
  known.set(key, promise)
  void promise.then((found) => {
    if (found === null) setTimeout(() => known.delete(key), 5000)
  })
  return promise
}

function useTicketRef(slug: string | null, number: number): { found: TicketLookup | null; done: boolean } {
  const ctx = useContext(TurnTextContext)
  const workspaces = useMainbus((s) => s.workspaces)
  const focused = useMainbus((s) => s.workspace?.id ?? null)
  const bySlug = slug === null ? null : workspaces.find((w) => w.slug === slug)?.id ?? null
  const workspaceId = slug === null ? (ctx.tickets[number] ?? ctx.workspaceId ?? focused) : bySlug
  const [state, setState] = useState<{ key: string; found: TicketLookup | null } | null>(null)
  const key = `${workspaceId}:${number}`
  useEffect(() => {
    if (workspaceId === null) return
    let live = true
    void lookupTicket(workspaceId, number).then((found) => live && setState({ key, found }))
    return () => {
      live = false
    }
  }, [workspaceId, number, key])
  return { found: state?.key === key ? state.found : null, done: state?.key === key || workspaceId === null }
}

/** `#12` in the orchestrator's text: a link to the ticket when it exists in that workspace, else plain text. */
function TicketRefLink({ slug, number, label }: { slug: string | null; number: number; label: ReactNode }): ReactElement {
  const { found } = useTicketRef(slug, number)
  if (found === null) return <>{label}</>
  return (
    <Anchor
      component="button"
      type="button"
      size="sm"
      title={found.title}
      data-ticket-ref={found.number}
      style={{ verticalAlign: 'baseline' }}
      onClick={() => navigateTo({ to: 'ticket', workspaceId: found.workspaceId, ticketId: found.id }).catch((err: unknown) => showError(err, 'Could not open that ticket'))}
    >
      {label}
    </Anchor>
  )
}

// ---- file chips ----

const files = new Map<string, Promise<FileInfo | null>>()

export function resetFileCache(): void {
  files.clear()
}

function fileInfo(path: string, workspaceId: string | null): Promise<FileInfo | null> {
  const key = `${workspaceId ?? ''}|${path}`
  let p = files.get(key)
  if (!p) {
    p = invoke('files.resolve', [path], ...(workspaceId === null ? [] : [workspaceId])).then(
      (r) => r[0] ?? null,
      () => null
    )
    files.set(key, p)
  }
  return p
}

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p
}

/** A file in the orchestrator's text, when it is one inside a workspace: a chip that opens it or shows it in its folder. */
export function FileChip({ path, fallback }: { path: string; fallback: ReactElement }): ReactElement {
  const ctx = useContext(TurnTextContext)
  const focused = useMainbus((s) => s.workspace?.id ?? null)
  const workspaceId = ctx.workspaceId ?? focused
  const [info, setInfo] = useState<FileInfo | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void fileInfo(path, workspaceId).then((i) => {
      if (!live) return
      setInfo(i)
      if (i?.path && i.isImage) void invoke('files.preview', i.path).then((url) => live && setPreview(url), () => {})
    })
    return () => {
      live = false
    }
  }, [path, workspaceId])
  if (!info?.path) return fallback
  const real = info.path
  const act = (command: 'files.open' | 'files.reveal'): void => {
    invoke(command, real).catch((err: unknown) => showError(err, 'Could not open that file'))
  }
  return (
    <span data-file-chip={real} style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, verticalAlign: 'middle', maxWidth: '100%' }}>
      <Group gap={4} wrap="nowrap" component="span" style={{ display: 'inline-flex' }}>
        <Button
          component="button"
          variant="default"
          size="compact-sm"
          title={real}
          aria-label={`${info.canOpen ? 'Open' : 'Show in folder'} ${real}`}
          onClick={() => act(info.canOpen ? 'files.open' : 'files.reveal')}
          styles={{ root: { minHeight: 32, maxWidth: '100%' }, label: { overflow: 'hidden', textOverflow: 'ellipsis' } }}
          leftSection={<span aria-hidden>📄</span>}
        >
          {basename(real)}
        </Button>
        {info.canOpen && (
          <Button variant="subtle" size="compact-sm" styles={{ root: { minHeight: 32 } }} aria-label={`Show in folder ${basename(real)}`} onClick={() => act('files.reveal')}>
            Show in folder
          </Button>
        )}
      </Group>
      {preview !== null && <img src={preview} alt={`Preview of ${basename(real)}`} style={{ maxWidth: 160, maxHeight: 120, borderRadius: 4, border: '1px solid var(--mantine-color-default-border)' }} />}
    </span>
  )
}

// ---- wide tables ----

/** Whether the table is wider than its box; replaceable in tests, where nothing has layout. */
export const tableMeasure = { isWide: (el: HTMLElement): boolean => el.scrollWidth > el.clientWidth + 1 }

function WideTable({ children }: { children?: ReactNode }): ReactElement {
  const box = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const check = (): void => setWide(tableMeasure.isWide(el))
    check()
    const observer = new ResizeObserver(check)
    observer.observe(el)
    return () => observer.disconnect()
  }, [children])
  const table = (c: ReactNode): ReactElement => (
    <Table withTableBorder withColumnBorders fz="sm" verticalSpacing={4} horizontalSpacing="xs" className={classes.table}>
      {c}
    </Table>
  )
  return (
    <Box>
      <Box
        ref={box}
        tabIndex={wide ? undefined : 0}
        role={wide ? undefined : 'region'}
        aria-label={wide ? undefined : 'Table'}
        data-wide={wide ? 'true' : undefined}
        style={wide ? { overflow: 'hidden', maxWidth: '100%', maskImage: 'linear-gradient(to right, #000 85%, transparent)', WebkitMaskImage: 'linear-gradient(to right, #000 85%, transparent)' } : { overflowX: 'auto', maxWidth: '100%' }}
      >
        {table(children)}
      </Box>
      {wide && (
        <Button variant="subtle" size="compact-sm" onClick={() => setOpen(true)}>
          Open wide
        </Button>
      )}
      <Modal opened={open} onClose={() => setOpen(false)} title="Table" size="90%" centered>
        <Box style={{ overflow: 'auto', maxHeight: '75vh' }} className={classes.markdown}>
          {table(children)}
        </Box>
      </Modal>
    </Box>
  )
}

const ORCHESTRATOR_COMPONENTS: Components = {
  ...AGENT_TEXT_COMPONENTS,
  a: ({ node: _node, href, children, ...props }) => {
    const ticket = href === undefined ? null : parseTicketHref(href)
    if (ticket) return <TicketRefLink slug={ticket.slug} number={ticket.number} label={children} />
    const file = href === undefined ? null : parseFileHref(href)
    if (file !== null) return <FileChip path={file} fallback={<Text span ff="monospace" size="sm">{file}</Text>} />
    // Anything with our own schemes that did not parse, and anything not on the web, is only text.
    if (href === undefined || href.startsWith(TICKET_SCHEME) || href.startsWith(FILE_SCHEME)) return <>{children}</>
    return <a {...props} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
  },
  code: ({ node: _node, className, children }) => {
    const text = typeof children === 'string' ? children : ''
    if (!/language-/.test(className ?? '') && !text.includes('\n') && looksLikePath(text)) {
      return <FileChip path={text} fallback={<Code>{children}</Code>} />
    }
    return <AgentCode className={className}>{children}</AgentCode>
  },
  table: ({ node: _node, children }) => <WideTable>{children}</WideTable>
}

const ORCHESTRATOR_PLUGINS = [...REMARK_PLUGINS, remarkAgentRefs]

const urlTransform = (url: string): string => (url.startsWith(TICKET_SCHEME) || url.startsWith(FILE_SCHEME) ? url : defaultUrlTransform(url))

/** The orchestrator's text: agent markdown, with ticket numbers as links, file paths as chips and wide tables that open wide. */
export function OrchestratorText({ text }: { text: string }): ReactElement {
  return (
    <Typography fz="sm" className={classes.markdown}>
      <Markdown remarkPlugins={ORCHESTRATOR_PLUGINS} components={ORCHESTRATOR_COMPONENTS} urlTransform={urlTransform}>
        {text}
      </Markdown>
    </Typography>
  )
}

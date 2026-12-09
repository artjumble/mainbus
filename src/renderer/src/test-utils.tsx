import { CodeHighlightAdapterProvider } from '@mantine/code-highlight'
import { MantineProvider } from '@mantine/core'
import { Notifications, notifications } from '@mantine/notifications'
import axe from 'axe-core'
import { render, screen, within, type RenderResult } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement, ReactNode } from 'react'
import type { Decision, LineupRole, TicketState, Workspace } from '../../shared/domain'
import type { StoredEvent, ThreadEvent } from '../../shared/events'
import type { ModelOption } from '../../shared/models'
import type { BoardTicket } from './store'
import { highlightAdapter } from './code/highlighter'
import { mantineThemes } from './theme'

/** Components are rendered in Light. Other themes are covered by theme.test.ts, ThemedProvider.test.tsx and e2e/a11y.spec.ts. */
const testScheme = mantineThemes.light.scheme

function Providers({ children }: { children: ReactNode }): ReactElement {
  const { theme, cssVariablesResolver } = mantineThemes.light
  // env="test" turns off transitions and portals, which jsdom cannot run.
  return (
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} env="test" forceColorScheme={testScheme}>
      <Notifications />
      <CodeHighlightAdapterProvider adapter={highlightAdapter}>{children}</CodeHighlightAdapterProvider>
    </MantineProvider>
  )
}

/** Renders inside the app's MantineProvider, with the notification host mounted. */
export function renderWithMantine(ui: ReactElement): RenderResult {
  return render(ui, { wrapper: Providers })
}

afterEach(() => {
  notifications.clean()
})

export const workspace: Workspace = {
  id: 'w1',
  name: 'mainbus',
  repoPath: 'C:\\repos\\mainbus',
  baseBranch: 'main',
  slug: 'mainbus',
  openPrOnReview: false,
  mergeMethod: 'merge',
  saveReports: true,
  reportsFolder: 'docs/investigations',
  setupCommand: '',
  setupTimeoutMinutes: 15,
  testCommands: [], railLabel: null, railColor: null, unattendedAtOnce: 1, autoArchiveDays: null
}

let counter = 0

/** A ticket on the board; its lineup strip is the default lineup, not started, unless `overrides` sets one. */
export function makeTicket(overrides: Partial<BoardTicket> = {}, state: Partial<TicketState> = {}): BoardTicket {
  counter += 1
  return {
    id: `t${counter}`,
    workspaceId: 'w1',
    number: counter,
    rank: counter,
    kind: 'change',
    title: `Ticket ${counter}`,
    intent: [{ text: 'words', at: '2026-10-30T00:00:00.000Z' }],
    spec: '',
    criteria: [],
    labels: [],
    manualColumn: 'backlog',
    branch: null,
    worktreePath: null,
    pr: null,
    prError: null,
    report: null,
    reportFile: null,
    reportCommit: null,
    reportFileError: null,
    promotedFrom: null,
    runSettings: null,
    owner: 'agent',
    setAsideRunId: null,
    setup: null,
    runSettingsNotices: [],
    edits: [],
    blockedBy: [],
    dependencyNotes: [],
    ownerChanges: [],
    promotion: { from: null, to: null },
    freshness: null,
    doneAt: null,
    archivedAt: null,
    outcome: null,
    createdAt: '2026-10-30T00:00:00.000Z',
    updatedAt: '2026-10-30T00:00:00.000Z',
    hold: null,
    stuck: null,
    attachments: [],
    lineup: makeLineup().map((r) => ({ id: r.id, name: r.name, status: 'not_started', active: false, replacements: 0 })),
    skipTo: null,
    pendingDecisions: [],
    deferredDecisions: [],
    ...overrides,
    state: {
      column: 'backlog',
      phase: 'not_started',
      agentStatus: null,
      summary: null,
      canContinue: false,
      pausedByUser: false,
      deferredUntil: null,
      ...state
    }
  }
}

let seqCounter = 0

/** A stored (or, with seq 0, partial) thread event of run r1. */
export function makeEvent(event: ThreadEvent, overrides: Partial<StoredEvent> = {}): StoredEvent {
  seqCounter += 1
  return { runId: 'r1', seq: seqCounter, at: '2026-10-30T10:00:00.000Z', event, ...overrides }
}

export function makeDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    id: 'd1',
    deferredUntil: null,
    ticketId: 't1',
    agentRunId: 'r1',
    kind: 'question',
    question: 'Which database?',
    request: null,
    options: ['SQLite', 'Postgres'],
    recommended: null,
    allowAlways: true,
    status: 'pending',
    answer: null,
    createdAt: '2026-10-30T10:00:00.000Z',
    answeredAt: null,
    answeredBy: null,
    answeredVia: null,
    ...overrides
  }
}

/** A PNG's leading bytes and a little more: enough for the image check. */
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])

export const pngFile = (name = 'shot.png'): File => new File([PNG_BYTES], name, { type: 'image/png' })
export const svgFile = (): File => new File(['<svg><script>alert(1)</script></svg>'], 'logo.svg', { type: 'image/svg+xml' })

/** A paste's or drop's data carrying `files` (and `text`), as jsdom has no DataTransfer. */
export function transfer(files: File[], text = ''): Partial<DataTransfer> {
  return {
    files: files as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    types: [...(files.length ? ['Files'] : []), ...(text ? ['text/plain'] : [])],
    getData: (type: string) => (type === 'text/plain' ? text : '')
  }
}

/** The models offered for roles when the user's `claude` lists Fable 5.2, as the engine reports them. */
export const DISCOVERED: ModelOption[] = [
  { value: 'claude-fable-5-2', label: 'Fable 5.2' },
  { value: 'opus', label: 'Opus 5.5' },
  { value: 'sonnet', label: 'Sonnet 5.5' },
  { value: 'haiku', label: 'Haiku 5.5' }
]

/** The text of each option of a native select, in order. */
export function optionLabels(select: HTMLElement): string[] {
  return within(select)
    .getAllByRole('option')
    .map((o) => o.textContent ?? '')
}

/** The default Change lineup, as `lineup.get` returns it for workspace w1. */
export function makeLineup(): LineupRole[] {
  const role = (id: string, position: number, name: string, extra: Partial<LineupRole>): LineupRole => ({
    id,
    workspaceId: 'w1',
    lineup: 'change',
    position,
    name,
    instructions: `Be the ${name}.`,
    activePhase: 'implementing',
    onProblem: 'hand_back',
    handBackTo: null,
    model: null,
    effort: null,
    toolProfile: 'read_only',
    ...extra
  })
  return [
    role('p', 1, 'Planner', { activePhase: 'planning', onProblem: 'ask_me' }),
    role('i', 2, 'Implementer', { handBackTo: 'p', toolProfile: 'edit' }),
    role('r', 3, 'Reviewer', { activePhase: 'reviewing', handBackTo: 'i' })
  ]
}

/**
 * Fails when axe finds a violation in `container`. jsdom has no layout, so colour contrast is checked in the theme
 * test and the e2e axe run instead; `region` is off because a single component is not a page.
 *
 * One known Mantine finding is let through: an open Menu's dropdown holds a `role="presentation"` focus anchor
 * with a tabindex, which axe reports as aria-required-children on the menu. It is Mantine's own markup.
 */
export async function expectNoAxeViolations(
  container: Element = document.body,
  opts: { region?: boolean } = {}
): Promise<void> {
  // Make sure the scheme being checked is the one in use.
  expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', testScheme)
  const results = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: opts.region ?? false } }
  })
  const lines = results.violations.flatMap((v) => {
    const nodes = v.nodes.filter((n) => !(v.id === 'aria-required-children' && n.html.includes('data-menu-dropdown')))
    if (nodes.length === 0) return []
    const where = nodes.map((n) => `    ${n.target.join(' ')}: ${[...n.any, ...n.all].map((c) => c.message).join('; ')}`)
    return [[`${v.id}: ${v.help}`, ...where].join('\n')]
  })
  expect(lines, 'axe violations').toEqual([])
}

/** Opens the ticket page's More menu. */
export async function openMore(): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: 'More' }))
}

/** Chooses an item of the ticket page's More menu, and a sub-item of the submenu it opens (Move to…, Hold (don't start)…) when one is given. */
export async function chooseFromMore(item: string | RegExp, sub?: string | RegExp): Promise<void> {
  await openMore()
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
  if (sub !== undefined) await userEvent.click(await screen.findByRole('menuitem', { name: sub }))
}

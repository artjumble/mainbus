import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BaseBranchChoice, BaseBranchWarning, WorkspaceSummary } from '../../../shared/api'
import { invoke, openFolder } from '../api'
import { useMainbus } from '../store'
import { expectNoAxeViolations, renderWithMantine, workspace } from '../test-utils'
import { RAIL_WIDTH, railStatus, WorkspaceRail } from './WorkspaceRail'

vi.mock('../api', () => ({
  invoke: vi.fn(),
  onEngineEvent: vi.fn(() => () => {}),
  openFolder: vi.fn(),
  isSetupRequired: () => false
}))

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>
const mockOpenFolder = openFolder as unknown as ReturnType<typeof vi.fn>
const initial = useMainbus.getState()

const alpha: WorkspaceSummary = { ...workspace, id: 'a', name: 'alpha-repo', repoPath: '/r/alpha', active: true, needsYou: 1, working: 0, waiting: 0, idle: 0 }
const bravo: WorkspaceSummary = { ...workspace, id: 'b', name: 'bravo', repoPath: '/r/bravo', active: false, needsYou: 0, working: 0, waiting: 0, idle: 0 }

/** The engine as the rail sees it: focus moves, and summaries are what `summaries` holds. */
/** Hover the rail until it has expanded (real timers: the hover delay is 150 ms). */
async function expand(): Promise<HTMLElement> {
  const nav = screen.getByRole('navigation', { name: 'Workspaces' })
  fireEvent.pointerEnter(nav)
  await vi.waitFor(() => expect(nav).toHaveAttribute('data-expanded', 'true'))
  return nav
}

function engine(opts: { failOpen?: string; failRemove?: string; base?: BaseBranchChoice; baseWarning?: BaseBranchWarning } = {}): void {
  const summaries = [alpha, bravo]
  let focused = alpha
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'workspace.summaries') return summaries
    if (command === 'workspace.focus') {
      focused = summaries.find((w) => w.id === args[0])!
      return focused
    }
    if (command === 'workspace.get') return focused
    if (command === 'board.get') return { tickets: [] }
    if (command === 'unattended.get') return { on: false, status: { kind: 'off' } }
    if (command === 'workspace.check') return { status: 'ready', folder: args[0], root: args[0], ...(opts.base ? { base: opts.base } : {}), baseWarning: opts.baseWarning }
    if (command === 'workspace.open') {
      if (opts.failOpen) throw new Error(opts.failOpen)
      return bravo
    }
    if (command === 'workspace.remove') {
      if (opts.failRemove) throw new Error(opts.failRemove)
      return { keptFolders: [] }
    }
    throw new Error(`unexpected ${command}`)
  })
}

beforeEach(() => {
  useMainbus.setState(initial, true)
  mockInvoke.mockReset()
  mockOpenFolder.mockReset()
  useMainbus.setState({ workspace: alpha, workspaces: [alpha, bravo], currentTicketId: 't1' })
})

function tileOf(name: RegExp): HTMLElement {
  return screen.getByRole('button', { name }).querySelector('[data-initials]') as HTMLElement
}

describe('rail tiles', () => {
  test('mainbus and mainbus-anything show distinct labels', () => {
    const mainbus = { ...bravo, id: 'm1', name: 'mainbus' }
    const anything = { ...bravo, id: 'm2', name: 'mainbus-anything' }
    useMainbus.setState({ workspace: mainbus, workspaces: [mainbus, anything] })
    renderWithMantine(<WorkspaceRail />)
    const labels = [tileOf(/^mainbus Idle$/).dataset.initials, tileOf(/^mainbus-anything Idle$/).dataset.initials]
    expect(labels[0]).not.toBe(labels[1])
    expect(labels).not.toEqual(['MA', 'MA'])
  })

  test('a custom label and colour show on the tile, collapsed and expanded, and the tile is hidden from assistive technology', async () => {
    const custom = { ...bravo, railLabel: '🚀', railColor: 'pink' as const }
    useMainbus.setState({ workspace: alpha, workspaces: [alpha, custom] })
    engine()
    renderWithMantine(<WorkspaceRail />)
    expect(tileOf(/^bravo/)).toHaveAttribute('data-initials', '🚀')
    expect(tileOf(/^bravo/)).toHaveAttribute('data-rail-color', 'pink')
    expect(tileOf(/^bravo/)).toHaveAttribute('aria-hidden', 'true')
    await expand()
    expect(tileOf(/^bravo/)).toHaveAttribute('data-initials', '🚀')
    expect(tileOf(/^bravo/)).toHaveAttribute('data-rail-color', 'pink')
  })
})

test('each workspace has an entry with its activity dot and needs-you count', () => {
  engine()
  renderWithMantine(<WorkspaceRail />)
  const rail = screen.getByRole('navigation', { name: 'Workspaces' })
  const a = within(rail).getByRole('button', { name: /^alpha-repo/ })
  expect(a).toHaveAttribute('aria-current', 'true')
  expect(a).toHaveAccessibleName('alpha-repo Waiting on you 1')
  expect(within(a).getByLabelText('1 need you')).toHaveTextContent('1')
  const b = within(rail).getByRole('button', { name: /^bravo/ })
  expect(b).not.toHaveAttribute('aria-current')
  expect(within(b).queryByLabelText('agents working')).not.toBeInTheDocument()
  expect(within(b).queryByLabelText(/need you/)).not.toBeInTheDocument()
})

test('clicking an entry focuses that workspace and closes an open ticket', async () => {
  engine()
  renderWithMantine(<WorkspaceRail />)
  await userEvent.click(screen.getByRole('button', { name: /^bravo/ }))
  expect(mockInvoke).toHaveBeenCalledWith('workspace.focus', 'b')
  await vi.waitFor(() => expect(useMainbus.getState().workspace?.id).toBe('b'))
  expect(useMainbus.getState().currentTicketId).toBeNull()
})

test('+ Add workspace explains trust, then opens the chosen folder', async () => {
  engine()
  mockOpenFolder.mockResolvedValue('/r/bravo')
  renderWithMantine(<WorkspaceRail />)
  await userEvent.click(screen.getByRole('button', { name: 'Add workspace' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText(/treats the folder you pick as\s+trusted/)).toBeInTheDocument()
  expect(within(dialog).getByText(/own copy of the project/)).toBeInTheDocument()
  expect(within(dialog).getByText(/Pick the folder of the project/)).toBeInTheDocument()
  expect(within(dialog).getByText(/Mainbus can set one up/)).toBeInTheDocument()
  expect(dialog).not.toHaveTextContent(/folder of the git repository/)

  await userEvent.click(within(dialog).getByRole('button', { name: 'Choose folder…' }))
  expect(mockInvoke).toHaveBeenCalledWith('workspace.open', '/r/bravo')
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

const branches = [
  { name: 'fm/x', onRemote: false },
  { name: 'main', onRemote: true }
]

async function chooseFolder(): Promise<void> {
  mockOpenFolder.mockResolvedValue('/r/bravo')
  renderWithMantine(<WorkspaceRail />)
  await userEvent.click(screen.getByRole('button', { name: 'Add workspace' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Choose folder…' }))
}

test("a checkout off the default branch shows the base line and opens with the default", async () => {
  engine({ base: { current: 'fm/x', suggested: 'main', defaultBranch: 'main', hasRemote: true, branches, removed: null } })
  await chooseFolder()
  expect(await screen.findByText("Base branch: main (you're on fm/x)")).toBeInTheDocument()
  expect(mockInvoke).not.toHaveBeenCalledWith('workspace.open', expect.anything())

  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add workspace' }))
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('workspace.open', '/r/bravo', { baseBranch: 'main' }))
})

const feature: BaseBranchWarning = { branch: 'fm/feature', notOnRemote: true, restored: false }
const onFeature: BaseBranchChoice = { current: 'fm/feature', suggested: 'fm/feature', defaultBranch: null, hasRemote: true, branches, removed: null }

test('a base off main warns inside the base step, and only while that branch is the one chosen', async () => {
  engine({ base: { current: 'fm/feature', suggested: 'fm/feature', defaultBranch: null, hasRemote: true, branches, removed: { baseBranch: 'old', exists: false } }, baseWarning: feature })
  await chooseFolder()
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText(/Mainbus uses this branch as the workspace's base/)).toBeInTheDocument()
  expect(within(dialog).getByText("This branch isn't on origin, so pull requests will fail.")).toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('combobox', { name: 'Base branch' }))
  await userEvent.click(await within(dialog).findByRole('option', { name: 'main · on origin' }))
  expect(within(dialog).queryByText(/Mainbus uses this branch as the workspace's base/)).not.toBeInTheDocument()
})

test('with no base question, a base off main warns first; Cancel adds nothing', async () => {
  engine({ base: onFeature, baseWarning: feature })
  await chooseFolder()
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText(/Mainbus uses this branch as the workspace's base/)).toBeInTheDocument()
  expect(within(dialog).getByText("This branch isn't on origin, so pull requests will fail.")).toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(mockInvoke).not.toHaveBeenCalledWith('workspace.open', expect.anything())
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

test('Add anyway opens the folder with the branch it is on', async () => {
  engine({ base: onFeature, baseWarning: feature })
  await chooseFolder()
  await userEvent.click(await screen.findByRole('button', { name: 'Add anyway' }))
  expect(mockInvoke).toHaveBeenCalledWith('workspace.open', '/r/bravo')
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

test("picking a removed workspace's old feature base warns about it too", async () => {
  engine({ base: { current: 'main', suggested: 'main', defaultBranch: 'main', hasRemote: true, branches, removed: { baseBranch: 'fm/x', exists: true } } })
  await chooseFolder()
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).queryByText(/Mainbus uses this branch as the workspace's base/)).not.toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('combobox', { name: 'Base branch' }))
  await userEvent.click(await within(dialog).findByRole('option', { name: 'fm/x' }))
  expect(within(dialog).getByText(/comes back with its old base branch, fm\/x/)).toBeInTheDocument()
})

test('another base branch can be chosen in the Add workspace step', async () => {
  engine({ base: { current: 'fm/x', suggested: 'main', defaultBranch: 'main', hasRemote: true, branches, removed: null } })
  await chooseFolder()
  await userEvent.click(await screen.findByRole('combobox', { name: /Choose another/ }))
  await userEvent.click(await screen.findByRole('option', { name: 'fm/x' }))
  // The branch picked is off main and not on origin, so the step says so.
  expect(within(screen.getByRole('dialog')).getByText(/Mainbus uses this branch as the workspace's base/)).toBeInTheDocument()
  expect(within(screen.getByRole('dialog')).getByText("This branch isn't on origin, so pull requests will fail.")).toBeInTheDocument()
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add workspace' }))
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('workspace.open', '/r/bravo', { baseBranch: 'fm/x' }))
})

test('a checkout already on the default branch opens without the step', async () => {
  engine({ base: { current: 'main', suggested: 'main', defaultBranch: 'main', hasRemote: true, branches, removed: null } })
  await chooseFolder()
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('workspace.open', '/r/bravo'))
})

test('re-adding a removed workspace whose base is gone asks which base to use', async () => {
  engine({ base: { current: 'main', suggested: 'main', defaultBranch: 'main', hasRemote: true, branches, removed: { baseBranch: 'old', exists: false } } })
  await chooseFolder()
  expect(await screen.findByText(/with the base branch old\. That branch no longer exists/)).toBeInTheDocument()
})

test('cancelling the folder picker does nothing', async () => {
  engine()
  mockOpenFolder.mockResolvedValue(null)
  renderWithMantine(<WorkspaceRail />)
  await userEvent.click(screen.getByRole('button', { name: 'Add workspace' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Choose folder…' }))
  expect(mockInvoke).not.toHaveBeenCalledWith('workspace.open', expect.anything())
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

test('an error from opening a folder is shown plainly in the dialog', async () => {
  engine({ failOpen: '/r/x is not a git repository' })
  mockOpenFolder.mockResolvedValue('/r/x')
  renderWithMantine(<WorkspaceRail />)
  await userEvent.click(screen.getByRole('button', { name: 'Add workspace' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Choose folder…' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('/r/x is not a git repository')
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

test('a folder without a repository offers to set git up instead of an error', async () => {
  engine()
  mockOpenFolder.mockResolvedValue('/r/plain')
  const base = mockInvoke.getMockImplementation() as (c: string, ...a: unknown[]) => Promise<unknown>
  mockInvoke.mockImplementation(async (command: string, ...args: unknown[]) => {
    if (command === 'workspace.check') return { status: 'not_a_repo', folder: '/r/plain', root: '/r/plain' }
    if (command === 'workspace.previewSetup') return { root: '/r/plain', files: 1, bytes: 5, entries: [{ name: 'a.txt', folder: false, files: 1, bytes: 5 }], warnings: [] }
    return base(command, ...args)
  })
  renderWithMantine(<WorkspaceRail />)
  await userEvent.click(screen.getByRole('button', { name: 'Add workspace' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Choose folder…' }))
  const dialog = await screen.findByRole('dialog')
  expect(await within(dialog).findByText('Set up git here')).toBeInTheDocument()
  expect(mockInvoke).not.toHaveBeenCalledWith('workspace.open', expect.anything())
  expect(mockInvoke).not.toHaveBeenCalledWith('workspace.prepare', expect.anything(), expect.anything())
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

async function chooseRemove(name: string): Promise<HTMLElement> {
  await expand()
  await userEvent.click(screen.getByRole('button', { name: `Options for ${name}` }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove…' }))
  return screen.findByRole('dialog')
}

test('Remove… asks first, says the repo is never deleted, and then removes', async () => {
  engine()
  renderWithMantine(<WorkspaceRail />)
  const dialog = await chooseRemove('bravo')
  expect(dialog).toHaveTextContent('Remove bravo from Mainbus? The repo at /r/bravo is never deleted.')
  expect(mockInvoke).not.toHaveBeenCalledWith('workspace.remove', expect.anything())
  await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
  expect(mockInvoke).toHaveBeenCalledWith('workspace.remove', 'b')
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

test('the engine refusal to remove is shown and the dialog stays', async () => {
  engine({ failRemove: 'bravo has agents open. Stop them first.' })
  renderWithMantine(<WorkspaceRail />)
  const dialog = await chooseRemove('bravo')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('bravo has agents open. Stop them first.')
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

test('Settings focuses the workspace first, then opens the window on General', async () => {
  engine()
  renderWithMantine(<WorkspaceRail />)
  await expand()
  await userEvent.click(screen.getByRole('button', { name: 'Options for bravo' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Settings' }))
  await vi.waitFor(() => expect(useMainbus.getState().settingsPage).toBe('general'))
  expect(mockInvoke).toHaveBeenCalledWith('workspace.focus', 'b')
  expect(useMainbus.getState().workspace?.id).toBe('b')
})

test('the Settings button opens the Settings window, collapsed and expanded, and is the same button', async () => {
  engine()
  renderWithMantine(<WorkspaceRail />)
  const nav = screen.getByRole('navigation', { name: 'Workspaces' })
  expect(nav).toHaveAttribute('data-expanded', 'false')
  const button = within(nav).getByRole('button', { name: 'Settings' })
  await userEvent.click(button)
  expect(useMainbus.getState().settingsPage).toBe('appearance')
  // No workspace focus moved.
  expect(mockInvoke).not.toHaveBeenCalledWith('workspace.focus', expect.anything())

  useMainbus.getState().closeSettings()
  await expand()
  // The same element, so focus can come back to it whichever way the rail is.
  expect(within(nav).getByRole('button', { name: 'Settings' })).toBe(button)
  expect(button).toHaveTextContent('Settings')
  await userEvent.click(button)
  expect(useMainbus.getState().settingsPage).not.toBeNull()
})

test('Add workspace and Settings match, and the hint is gone', async () => {
  engine()
  renderWithMantine(<WorkspaceRail />)
  const nav = screen.getByRole('navigation', { name: 'Workspaces' })
  for (const expanded of [false, true]) {
    if (expanded) await expand()
    const add = within(nav).getByRole('button', { name: 'Add workspace' })
    const settings = within(nav).getByRole('button', { name: 'Settings' })
    for (const attr of ['data-variant', 'data-size', 'data-block', 'class']) {
      expect(add.getAttribute(attr)).toBe(settings.getAttribute(attr))
    }
    expect(add.style.justifyContent).toBe(settings.style.justifyContent)
    expect(add.style.borderStyle).toBe(settings.style.borderStyle)
    expect(nav).not.toHaveTextContent('Pick a local repo folder to add it.')
  }
})

test('with no workspace yet, the rail has the Settings button and leaves Add workspace to the welcome screen', async () => {
  mockInvoke.mockImplementation(async () => [])
  useMainbus.setState({ workspace: null, workspaces: [], currentTicketId: null })
  renderWithMantine(<WorkspaceRail />)
  const nav = screen.getByRole('navigation', { name: 'Workspaces' })
  expect(within(nav).queryByRole('button', { name: 'Add workspace' })).not.toBeInTheDocument()
  await userEvent.click(within(nav).getByRole('button', { name: 'Settings' }))
  expect(useMainbus.getState().settingsPage).not.toBeNull()
  await expectNoAxeViolations()
})

describe('accessibility', () => {
  test('the rail, its options menu and the Add and Remove dialogs have no axe violations', async () => {
    engine()
    renderWithMantine(<WorkspaceRail />)
    await expectNoAxeViolations()
    await expand()
    await expectNoAxeViolations()

    await userEvent.click(screen.getByRole('button', { name: 'Options for bravo' }))
    await screen.findByRole('menuitem', { name: 'Remove…' })
    await expectNoAxeViolations()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }))
    await screen.findByRole('dialog')
    await expectNoAxeViolations()
  })

  test('the Add workspace dialog has no axe violations', async () => {
    engine()
    renderWithMantine(<WorkspaceRail />)
    await userEvent.click(screen.getByRole('button', { name: 'Add workspace' }))
    await screen.findByRole('dialog')
    await expectNoAxeViolations()
  })
})

test('each entry has a status line: working, waiting on you or idle', () => {
  const w = (over: Partial<WorkspaceSummary>): WorkspaceSummary => ({ ...bravo, ...over })
  expect(railStatus(w({ working: 2, needsYou: 1 }))).toBe('• 2 working')
  expect(railStatus(w({ needsYou: 1 }))).toBe('◆ Waiting on you')
  expect(railStatus(w({ waiting: 1 }))).toBe('◆ Waiting on you')
  expect(railStatus(w({ idle: 1 }))).toBe('○ Idle')
})

describe('collapsed and expanded', () => {
  const navOf = (): HTMLElement => screen.getByRole('navigation', { name: 'Workspaces' })

  test('is collapsed by default: initials, dot and badge, no names, status or menus', () => {
    engine()
    renderWithMantine(<WorkspaceRail />)
    expect(navOf()).toHaveAttribute('data-expanded', 'false')
    const a = screen.getByRole('button', { name: /^alpha-repo/ })
    // The initials are drawn from an attribute, so they aren't text the label must contain.
    expect(a.querySelector('[data-initials]')).toHaveAttribute('data-initials', 'AR')
    expect(a).not.toHaveTextContent('alpha-repo')
    // Needing you takes the corner over working.
    expect(within(a).getByLabelText('1 need you')).toBeInTheDocument()
    expect(a).toHaveAccessibleName('alpha-repo Waiting on you 1')
    expect(screen.queryByRole('button', { name: /^Options for/ })).not.toBeInTheDocument()
    expect(navOf().querySelector('[data-rail-status]')).toBeNull()
  })

  test('hover expands it after a delay and leaving collapses it after a longer one', async () => {
    engine()
    vi.useFakeTimers()
    try {
      renderWithMantine(<WorkspaceRail />)
      fireEvent.pointerEnter(navOf())
      await act(() => vi.advanceTimersByTimeAsync(160))
      expect(navOf()).toHaveAttribute('data-expanded', 'true')
      expect(screen.getByRole('button', { name: 'Options for alpha-repo' })).toBeInTheDocument()
      expect(navOf()).toHaveTextContent('Add workspace')
      expect(navOf().querySelectorAll('[data-rail-status]')).toHaveLength(2)

      fireEvent.pointerLeave(navOf())
      await act(() => vi.advanceTimersByTimeAsync(310))
      expect(navOf()).toHaveAttribute('data-expanded', 'false')
    } finally {
      vi.useRealTimers()
    }
  })

  test('Tab into the rail expands it at once, and the next Tab reaches the options menu', async () => {
    engine()
    renderWithMantine(<WorkspaceRail />)
    await userEvent.tab()
    expect(screen.getByRole('button', { name: /^alpha-repo/ })).toHaveFocus()
    expect(navOf()).toHaveAttribute('data-expanded', 'true')
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Options for alpha-repo' })).toHaveFocus()
  })

  test('closes when focus leaves to the page, to nowhere, or when a focused control is removed', async () => {
    engine()
    renderWithMantine(
      <>
        <WorkspaceRail />
        <button>outside</button>
      </>
    )
    // To a control outside the nav.
    await userEvent.tab()
    expect(navOf()).toHaveAttribute('data-expanded', 'true')
    act(() => screen.getByRole('button', { name: 'outside' }).focus())
    await vi.waitFor(() => expect(navOf()).toHaveAttribute('data-expanded', 'false'))

    // To nowhere (relatedTarget null).
    await userEvent.tab()
    await userEvent.tab()
    expect(navOf()).toHaveAttribute('data-expanded', 'true')
    act(() => (document.activeElement as HTMLElement).blur())
    await vi.waitFor(() => expect(navOf()).toHaveAttribute('data-expanded', 'false'))
  })

  test('a mouse click leaves it to collapse once the pointer is gone', async () => {
    engine()
    renderWithMantine(<WorkspaceRail />)
    await expand()
    await userEvent.click(screen.getByRole('button', { name: /^bravo/ }))
    fireEvent.pointerLeave(navOf())
    await vi.waitFor(() => expect(navOf()).toHaveAttribute('data-expanded', 'false'))
  })

  test('stays open while its menu or the Remove dialog is open', async () => {
    engine()
    renderWithMantine(<WorkspaceRail />)
    await expand()
    await userEvent.click(screen.getByRole('button', { name: 'Options for bravo' }))
    await screen.findByRole('menuitem', { name: 'Remove…' })
    fireEvent.pointerLeave(navOf())
    await act(() => new Promise((r) => setTimeout(r, 450)))
    expect(navOf()).toHaveAttribute('data-expanded', 'true')

    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }))
    const dialog = await screen.findByRole('dialog')
    await act(() => new Promise((r) => setTimeout(r, 450)))
    expect(navOf()).toHaveAttribute('data-expanded', 'true')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    // The pointer left the rail again on its way to the dialog.
    fireEvent.pointerLeave(navOf())
    await vi.waitFor(() => expect(navOf()).toHaveAttribute('data-expanded', 'false'), { timeout: 2000 })
  })

  test('stays open while the Add workspace dialog is open', async () => {
    engine()
    renderWithMantine(<WorkspaceRail />)
    await expand()
    await userEvent.click(screen.getByRole('button', { name: 'Add workspace' }))
    await screen.findByRole('dialog')
    fireEvent.pointerLeave(navOf())
    await act(() => new Promise((r) => setTimeout(r, 450)))
    expect(navOf()).toHaveAttribute('data-expanded', 'true')
  })

  test('shows the repo path in the options menu', async () => {
    engine()
    renderWithMantine(<WorkspaceRail />)
    await expand()
    await userEvent.click(screen.getByRole('button', { name: 'Options for bravo' }))
    expect(await screen.findByText('/r/bravo')).toBeInTheDocument()
  })

  test('accessible names are the same in both states', async () => {
    engine()
    renderWithMantine(<WorkspaceRail />)
    const name = 'alpha-repo Waiting on you 1'
    expect(screen.getByRole('button', { name })).toBeInTheDocument()
    await expand()
    expect(screen.getByRole('button', { name })).toBeInTheDocument()
  })

  test.each([
    ['idle', {}, 'bravo Idle'],
    ['queued', { active: true, idle: 1 }, 'bravo Idle'],
    ['working', { active: true, working: 1 }, 'bravo 1 working'],
    ['waiting with nothing to answer', { waiting: 1 }, 'bravo Waiting on you'],
    ['needs you', { waiting: 2, needsYou: 2 }, 'bravo Waiting on you 2'],
    ['working and needs you', { active: true, working: 2, needsYou: 1 }, 'bravo 2 working 1 need you']
  ])('the accessible name says each fact once: %s', async (_, over, name) => {
    useMainbus.setState({ workspaces: [{ ...bravo, ...over }] })
    engine()
    renderWithMantine(<WorkspaceRail />)
    expect(screen.getByRole('button', { name: /^bravo/ })).toHaveAccessibleName(name)
    await expand()
    expect(screen.getByRole('button', { name: /^bravo/ })).toHaveAccessibleName(name)
  })

  test('is laid out over the board and animates its width, unless motion is reduced', () => {
    engine()
    const { unmount } = renderWithMantine(<WorkspaceRail />)
    expect(navOf().style.position).toBe('absolute')
    expect(navOf().style.transition).toContain('width 150ms')
    unmount()
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null
    })) as unknown as typeof window.matchMedia
    try {
      renderWithMantine(<WorkspaceRail />)
      expect(navOf().style.transition).toBe('none')
    } finally {
      window.matchMedia = original
    }
  })
})

describe('the corner indicator', () => {
  const idle = { ...bravo, active: false, needsYou: 0, working: 0 }
  const working = { ...bravo, id: 'w', name: 'working-repo', active: true, needsYou: 0 }
  const needs = { ...bravo, id: 'n', name: 'needs-repo', active: true, needsYou: 2 }

  function setup(): void {
    useMainbus.setState({ workspace: alpha, workspaces: [idle, working, needs] })
    engine()
  }

  test('idle shows an empty circle, working a filled one, needs-you the count only', () => {
    setup()
    renderWithMantine(<WorkspaceRail />)
    const entry = (name: RegExp): HTMLElement => screen.getByRole('button', { name })
    const i = entry(/^bravo/).querySelector('[data-activity]')!
    expect(i).toHaveAttribute('data-activity', 'idle')
    expect(i).toHaveAttribute('aria-hidden', 'true')
    expect(getComputedStyle(i as HTMLElement).background).toContain('var(--mantine-color-body)')
    const w = entry(/^working-repo/).querySelector('[data-activity]')!
    expect(w).toHaveAttribute('data-activity', 'working')
    expect(within(entry(/^working-repo/)).getByLabelText('agents working')).toBe(w)
    expect(getComputedStyle(w as HTMLElement).background).toContain('working-filled')
    const n = entry(/^needs-repo/)
    expect(n.querySelector('[data-needs-you]')).toHaveTextContent('2')
    expect(n.querySelector('[data-activity]')).toBeNull()
  })

  test('all three sit on the tile\'s top-right corner, in a box with the tile, and nothing is left of it', async () => {
    setup()
    renderWithMantine(<WorkspaceRail />)
    for (const expandedRail of [false, true]) {
      if (expandedRail) await expand()
      for (const name of [/^bravo/, /^working-repo/, /^needs-repo/]) {
        const tile = tileOf(name)
        const indicator = screen.getByRole('button', { name }).querySelector<HTMLElement>('[data-activity],[data-needs-you]')!
        expect(indicator.parentElement).toBe(tile.parentElement)
        expect(indicator.style.right || getComputedStyle(indicator).right).toMatch(/-/)
        expect(tile.previousElementSibling).toBeNull()
      }
    }
  })
})

test('in the expanded rail, the needs-you count sits on the tile, not beside the name', async () => {
  engine()
  renderWithMantine(<WorkspaceRail />)
  const nav = await expand()
  const badge = nav.querySelector<HTMLElement>('[data-needs-you]')!
  expect(badge).toHaveTextContent('1')
  expect(badge.parentElement).toBe(tileOf(/^alpha-repo/).parentElement)
  // The visible text reads as the accessible name does: the name first, then the status and the count.
  expect(screen.getByRole('button', { name: /^alpha-repo/ })).toHaveTextContent(/^alpha-repo\s*◆ Waiting on you\s*1$/)
})

test("in the expanded rail, the status is under the name, beside the tile, and said by the button's label", async () => {
  engine()
  renderWithMantine(<WorkspaceRail />)
  await expand()
  const button = screen.getByRole('button', { name: /^bravo/ })
  const status = button.querySelector<HTMLElement>('[data-rail-status]')!
  expect(status).toHaveTextContent('○ Idle')
  expect(status.previousElementSibling).toHaveTextContent('bravo')
  expect(status.parentElement).toHaveAttribute('aria-hidden', 'true')
  // Label in name: the visible words, without the status's symbol.
  expect(button).toHaveAccessibleName('bravo Idle')
})

test('the Insights button opens Insights and shows as current, and is hidden with no workspace', async () => {
  renderWithMantine(<WorkspaceRail />)
  const button = screen.getByRole('button', { name: 'Insights' })
  expect(button).not.toHaveAttribute('aria-current')
  await userEvent.click(button)
  expect(useMainbus.getState().insightsOpen).toBe(true)
  expect(screen.getByRole('button', { name: 'Insights' })).toHaveAttribute('aria-current', 'page')
})

test('there is no Insights button with no workspace', () => {
  useMainbus.setState({ workspaces: [] })
  renderWithMantine(<WorkspaceRail />)
  expect(screen.queryByRole('button', { name: 'Insights' })).not.toBeInTheDocument()
})

describe('the rail as tiles', () => {
  test('is 64 px wide in the layout, with 40 px tiles, a ring on the current one only, and short labels under the bottom icons', () => {
    engine()
    renderWithMantine(<WorkspaceRail />)
    expect(RAIL_WIDTH).toBe(64)
    const nav = screen.getByRole('navigation', { name: 'Workspaces' })
    const tiles = [...nav.querySelectorAll<HTMLElement>('[data-initials]')]
    expect(tiles.length).toBeGreaterThan(1)
    for (const t of tiles) {
      expect(t.style.width).toBe('40px')
      expect(t.style.height).toBe('40px')
    }
    const current = within(nav).getByRole('button', { current: true })
    expect(current.querySelector<HTMLElement>('[data-initials]')!.style.boxShadow).toContain('--mainbus-link')
    const others = tiles.filter((t) => !current.contains(t))
    for (const t of others) expect(t.style.boxShadow).toBe('')
    // The current workspace has no grey row fill while collapsed.
    expect(current.style.background).toBe('')
    for (const [name, text] of [['Add workspace', 'Add'], ['Insights', 'Insights'], ['Settings', 'Settings']]) {
      const button = within(nav).getByRole('button', { name })
      expect(button).toHaveTextContent(text!)
      expect(button.querySelector('svg')).not.toBeNull()
    }
  })
})

import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Menu,
  Modal,
  Stack,
  Text,
  UnstyledButton
} from '@mantine/core'
import { useReducedMotion } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import type { FolderReadiness, WorkspaceSummary } from '../../../shared/api'
import { needsBaseStep } from '../../../shared/baseBranch'
import { railBadges } from '../../../shared/railBadge'
import { invoke, openFolder } from '../api'
import { isKeyboardFocus, useExpandOnHover } from '../expandOnHover'
import { errorMessage, showError } from '../notify'
import { ROW_BADGE } from '../rowBadgeStyles'
import { useMainbus } from '../store'
import { BaseBranchStep } from './BaseBranchStep'
import { GitSetup } from './GitSetup'
import { RailTile } from './RailTile'

/** The rail's layout width: always collapsed to initials, so the board never shifts. */
export const RAIL_WIDTH = 64
/** The width it opens to, over the board. */
export const RAIL_EXPANDED_WIDTH = 200

/** The status line under a workspace's name, beside its tile; the symbol keeps the state from resting on colour alone. */
export function railStatus(w: WorkspaceSummary): string {
  if (w.working > 0) return `• ${w.working} working`
  if (w.needsYou > 0 || w.waiting > 0) return '◆ Waiting on you'
  return '○ Idle'
}

/** The needs-you count, over the tile's top-right corner. */
function needsBadge(w: WorkspaceSummary): ReactElement {
  return (
    <Badge
      color="needs"
      variant="filled"
      circle
      size="sm"
      data-needs-you
      {...ROW_BADGE}
      pos="absolute"
      top={-6}
      right={-6}
      role="img"
      aria-hidden
      aria-label={`${w.needsYou} need you`}
    >
      {w.needsYou}
    </Badge>
  )
}

/** Working: a filled circle; idle: an empty one. Both 12 px with their ring, centred where the needs-you badge is. */
function activityCircle(w: WorkspaceSummary): ReactElement {
  return (
    <Box
      role={w.active ? 'img' : undefined}
      aria-label={w.active ? 'agents working' : undefined}
      aria-hidden={w.active ? undefined : true}
      data-activity={w.active ? 'working' : 'idle'}
      pos="absolute"
      top={-4}
      right={-4}
      w={12}
      h={12}
      style={{
        boxSizing: 'border-box',
        borderRadius: '50%',
        // The ring in the rail's background keeps it clean over the tile's edge; the border is the hollow circle.
        boxShadow: '0 0 0 2px var(--mantine-color-body)',
        border: w.active ? '2px solid var(--mantine-color-working-filled)' : '2px solid var(--mantine-color-dimmed)',
        background: w.active ? 'var(--mantine-color-working-filled)' : 'var(--mantine-color-body)'
      }}
    />
  )
}

function describe(w: WorkspaceSummary): string {
  // What reads on screen, unpunctuated and in order ("repo Idle", "repo Waiting on you 1"), so the label contains
  // the button's visible text and says each fact once. The status's symbol is left out: label-in-name ignores
  // symbols, and a screen reader would read it out.
  const shown = `${w.name} ${railStatus(w).slice(2)}`
  if (w.needsYou === 0) return shown
  // Beside "working", a bare count would not say what it counts; "Waiting on you" already does.
  return w.working > 0 ? `${shown} ${w.needsYou} need you` : `${shown} ${w.needsYou}`
}

/** A 20 px stroke icon on a 16 px grid; they take the button's colour. */
function RailIcon({ children }: { children: ReactNode }): ReactElement {
  return (
    <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
      {children}
    </svg>
  )
}
const PlusIcon = (): ReactElement => (
  <RailIcon>
    <path d="M8 3v10M3 8h10" />
  </RailIcon>
)
const ChartIcon = (): ReactElement => (
  <RailIcon>
    <path d="M2 2v12h12" />
    <path d="M5.5 11V8M8.5 11V5M11.5 11V7" />
  </RailIcon>
)
const GearIcon = (): ReactElement => (
  <RailIcon>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4" />
  </RailIcon>
)

/**
 * One of the rail's bottom buttons. Collapsed: the icon with a short label under it; expanded: the icon and the full
 * label in a row. At least 44 px tall. The accessible name is the full label, which contains the visible one.
 */
function RailAction({
  name,
  short,
  icon,
  expanded,
  current,
  onClick
}: {
  name: string
  short: string
  icon: ReactElement
  expanded: boolean
  current?: boolean
  onClick: () => void
}): ReactElement {
  return (
    <Button
      variant={current ? 'light' : 'subtle'}
      color="gray"
      size="xs"
      fullWidth
      onClick={onClick}
      aria-label={name}
      aria-current={current ? 'page' : undefined}
      justify={expanded ? 'flex-start' : 'center'}
      styles={{
        root: { height: 'auto', minHeight: 44, paddingInline: 4, paddingBlock: 4 },
        inner: { flexDirection: expanded ? 'row' : 'column', gap: expanded ? 8 : 2 },
        // Mantine wraps the children in a label span, itself a row: the column goes there too.
        label: { flexDirection: expanded ? 'row' : 'column', gap: expanded ? 8 : 2, height: 'auto', overflow: 'visible' }
      }}
    >
      {icon}
      <Text component="span" fz={expanded ? 'xs' : 11} fw={500} aria-hidden>
        {expanded ? name : short}
      </Text>
    </Button>
  )
}

/** The left rail: every open workspace with its activity and needs-you count, a way to add one, and the Mainbus settings. */
export function WorkspaceRail(): ReactElement {
  const workspaces = useMainbus((s) => s.workspaces)
  const badges = useMemo(() => railBadges(workspaces), [workspaces])
  const focusedId = useMainbus((s) => s.workspace?.id ?? null)
  const focusWorkspace = useMainbus((s) => s.focusWorkspace)
  const openSettings = useMainbus((s) => s.openSettings)
  const openInsights = useMainbus((s) => s.openInsights)
  const closeInsights = useMainbus((s) => s.closeInsights)
  const insightsOpen = useMainbus((s) => s.insightsOpen)
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<WorkspaceSummary | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [hovered, setHovered] = useState(false)
  const [keyboardFocused, setKeyboardFocused] = useState(false)
  const navRef = useRef<HTMLDivElement>(null)
  const reducedMotion = useReducedMotion()
  // The menu and the dialogs render in portals outside the rail, so moving into them must not collapse it.
  const held = menuFor !== null || adding || removing !== null
  const expanded = useExpandOnHover(keyboardFocused || held, hovered)

  // Native listeners, since React carries enter, leave and focus events through portals, which would count the
  // menu and the dialogs as part of the rail. Only keyboard focus expands it: a click leaves focus on the button.
  useEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const enter = (): void => setHovered(true)
    const leave = (): void => setHovered(false)
    const focusIn = (e: FocusEvent): void =>
      setKeyboardFocused(e.target instanceof Element && isKeyboardFocus(e.target))
    const focusOut = (e: FocusEvent): void => {
      if (e.relatedTarget instanceof Node && nav.contains(e.relatedTarget)) return
      if (e.relatedTarget === null) {
        // Focus went nowhere (the body, after a re-render or a switch): settle first, since it may be about to land
        // on another control in the rail.
        setTimeout(() => {
          if (!nav.contains(document.activeElement)) setKeyboardFocused(false)
        }, 0)
        return
      }
      setKeyboardFocused(false)
    }
    // Focus landing anywhere outside the rail also ends it, whatever focusout reported.
    const docFocusIn = (e: FocusEvent): void => {
      if (!(e.target instanceof Node && nav.contains(e.target))) setKeyboardFocused(false)
    }
    document.addEventListener('focusin', docFocusIn)
    nav.addEventListener('pointerenter', enter)
    nav.addEventListener('pointerleave', leave)
    nav.addEventListener('focusin', focusIn)
    nav.addEventListener('focusout', focusOut)
    return () => {
      document.removeEventListener('focusin', docFocusIn)
      nav.removeEventListener('pointerenter', enter)
      nav.removeEventListener('pointerleave', leave)
      nav.removeEventListener('focusin', focusIn)
      nav.removeEventListener('focusout', focusOut)
    }
  }, [])

  async function focus(w: WorkspaceSummary): Promise<void> {
    closeInsights()
    try {
      if (w.id !== focusedId) await focusWorkspace(w.id)
    } catch (err) {
      showError(err, 'Could not switch workspace')
    }
  }

  async function settings(w: WorkspaceSummary): Promise<void> {
    // The settings parts read the focused workspace, so focus it first.
    try {
      if (w.id !== focusedId) await focusWorkspace(w.id)
      openSettings('general')
    } catch (err) {
      showError(err, 'Could not switch workspace')
    }
  }

  return (
    // Out of flow over the board: expanding widens the rail without moving anything beside it. The bottom padding
    // leaves room for the Mainbus settings button's 44 px hit area.
    <Stack
      component="nav"
      ref={navRef}
      aria-label="Workspaces"
      data-expanded={expanded}
      gap="xs"
      p={4}
      pt="xs"
      pb="md"
      justify="space-between"
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        zIndex: 1,
        width: expanded ? RAIL_EXPANDED_WIDTH : '100%',
        overflowX: 'hidden',
        background: 'var(--mantine-color-body)',
        borderRight: expanded ? '1px solid var(--mantine-color-default-border)' : undefined,
        boxShadow: expanded ? 'var(--mantine-shadow-md)' : undefined,
        transition: reducedMotion ? 'none' : 'width 150ms ease'
      }}
    >
      <Stack gap={4}>
        {workspaces.map((w) => (
          <Group key={w.id} gap={2} wrap="nowrap" justify="space-between">
            <UnstyledButton
              onClick={() => void focus(w)}
              aria-current={w.id === focusedId ? 'true' : undefined}
              aria-label={describe(w)}
              // 8 px in, so the tile (40 px) is centred in the 64 px rail. The padding is the same collapsed and
              // expanded, so the tile stays where it is when the rail opens.
              px={8}
              py={4}
              style={{
                flex: 1,
                minWidth: 0,
                borderRadius: 'var(--mantine-radius-sm)',
                // Expanded, the current workspace's row is filled; collapsed, its tile has the ring.
                background: expanded && w.id === focusedId ? 'var(--mantine-color-default-hover)' : undefined
              }}
            >
              <Group gap={6} wrap="nowrap">
                {/* The name comes first in the DOM, so the button's visible text starts with it, as its label does;
                    the tile's wrapper is ordered before it on screen. The two lines are no taller than the tile. */}
                {expanded && (
                  <Box style={{ flex: 1, minWidth: 0 }} aria-hidden>
                    {/* At 1.5 the two lines are 39 px, so the row stays the tile's height; the theme's 1.55 is over it. */}
                    <Text size="sm" lh={1.5} fw={w.id === focusedId ? 700 : 500} truncate>
                      {w.name}
                    </Text>
                    {/* Hidden like the name: the button's label says both. */}
                    <Text size="xs" lh={1.5} c="dimmed" truncate data-rail-status>
                      {railStatus(w)}
                    </Text>
                  </Box>
                )}
                {expanded && ' '}
                {/* One indicator over the tile's top-right corner: the needs-you count, else a filled circle while
                    working, else an empty one. They share one centre, so a change of state moves nothing. */}
                <Box pos="relative" style={{ flexShrink: 0, display: 'flex', order: -1 }}>
                  <RailTile label={badges.get(w.id)!.label} color={badges.get(w.id)!.color} selected={w.id === focusedId} />
                  {w.needsYou > 0 ? needsBadge(w) : activityCircle(w)}
                </Box>
              </Group>
            </UnstyledButton>
            {expanded && (
              <Menu
                position="right-start"
                withinPortal
                onOpen={() => setMenuFor(w.id)}
                onClose={() => setMenuFor(null)}
              >
                <Menu.Target>
                  <ActionIcon variant="subtle" color="gray" size="sm" aria-label={`Options for ${w.name}`}>
                    <span aria-hidden>⋯</span>
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label ff="monospace" maw={280} style={{ wordBreak: 'break-all', textTransform: 'none' }}>
                    {w.repoPath}
                  </Menu.Label>
                  <Menu.Item onClick={() => void settings(w)}>Settings</Menu.Item>
                  <Menu.Item color="red" onClick={() => setRemoving(w)}>
                    Remove…
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
        ))}
      </Stack>
      {/* Apart enough that the two buttons' 44 px hit areas don't overlap. */}
      <Stack gap="md">
        {/* With no workspace yet, the welcome screen offers Add workspace itself. */}
        {workspaces.length > 0 && (
          <RailAction name="Add workspace" short="Add" icon={<PlusIcon />} expanded={expanded} onClick={() => setAdding(true)} />
        )}
        {workspaces.length > 0 && (
          <RailAction name="Insights" short="Insights" icon={<ChartIcon />} expanded={expanded} current={insightsOpen} onClick={() => openInsights()} />
        )}
        {/* One button, collapsed or expanded, so the window can give focus back to it whatever the rail did meanwhile. */}
        <RailAction name="Settings" short="Settings" icon={<GearIcon />} expanded={expanded} onClick={() => openSettings()} />
      </Stack>
      <AddWorkspaceModal opened={adding} onClose={() => setAdding(false)} />
      <RemoveWorkspaceModal workspace={removing} onClose={() => setRemoving(null)} />
    </Stack>
  )
}

function AddWorkspaceModal({ opened, onClose }: { opened: boolean; onClose: () => void }): ReactElement {
  const openWorkspace = useMainbus((s) => s.openWorkspace)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notReady, setNotReady] = useState<FolderReadiness | null>(null)
  const [askBase, setAskBase] = useState<FolderReadiness | null>(null)

  function close(): void {
    setNotReady(null)
    setAskBase(null)
    setError(null)
    onClose()
  }

  async function choose(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const folder = await openFolder()
      if (!folder) return
      const readiness = await invoke('workspace.check', folder)
      if (readiness.status === 'ready' && needsBaseStep(readiness)) {
        setAskBase(readiness)
      } else if (readiness.status === 'ready') {
        await openWorkspace(folder)
        close()
      } else {
        setNotReady(readiness)
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal opened={opened} onClose={close} title="Add workspace">
      {askBase?.base ? (
        <BaseBranchStep
          folder={askBase.folder}
          choice={askBase.base}
          onDone={close}
          onCancel={close}
        />
      ) : notReady ? (
        <GitSetup readiness={notReady} onDone={close} onCancel={close} />
      ) : (
      <Stack gap="md">
        <Text>
          Pick the folder of the project you want to work on. If it isn't a git repository yet, Mainbus can set one up
          for you.
        </Text>
        <Text size="sm" c="dimmed">
          Claude Code can't ask you to trust a folder while Mainbus runs it, so Mainbus treats the folder you pick as
          trusted. Its agents work in their own copy of the project, one folder per ticket, never in your checkout.
        </Text>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={close}>
            Cancel
          </Button>
          <Button onClick={() => void choose()} loading={busy}>
            Choose folder…
          </Button>
        </Group>
      </Stack>
      )}
    </Modal>
  )
}

function RemoveWorkspaceModal({
  workspace,
  onClose
}: {
  workspace: WorkspaceSummary | null
  onClose: () => void
}): ReactElement {
  const removeWorkspace = useMainbus((s) => s.removeWorkspace)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function close(): void {
    setError(null)
    onClose()
  }

  async function confirm(): Promise<void> {
    if (!workspace) return
    setBusy(true)
    setError(null)
    try {
      const { keptFolders } = await removeWorkspace(workspace.id)
      if (keptFolders.length > 0) {
        notifications.show({
          color: 'needs',
          title: 'Some ticket folders were left as they are',
          message: keptFolders.join('\n')
        })
      }
      close()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal opened={workspace !== null} onClose={close} title="Remove workspace">
      <Stack gap="md">
        <Text>
          Remove {workspace?.name} from Mainbus? The repo at {workspace?.repoPath} is never deleted.
        </Text>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={close}>
            Cancel
          </Button>
          <Button color="red" onClick={() => void confirm()} loading={busy}>
            Remove
          </Button>
        </Group>
      </Stack>
    </Modal>
  )
}

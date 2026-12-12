import { AppShell, Button, Center, Loader, Stack, Text, Title, VisuallyHidden } from '@mantine/core'
import { useEffect, useState, useSyncExternalStore, type ReactElement } from 'react'
import { Announcer } from './Announcer'
import { FinishedView } from './finished/FinishedView'
import { ApprovalsView } from './approvals/ApprovalsView'
import { InsightsView } from './insights/InsightsView'
import { Board } from './board/Board'
import { startNavigation } from './navigation'
import { showError } from './notify'
import { hasMod } from './platform'
import { OrchestratorPanel, STRIP_WIDTH } from './orchestrator/OrchestratorPanel'
import { PanelResizeHandle } from './orchestrator/PanelResizeHandle'
import {
  clampPanelWidth,
  maxPanelWidth,
  readPanelOpen,
  readPanelWidth,
  writePanelOpen,
  writePanelWidth
} from './orchestrator/panelState'
import { SettingsWindow } from './settings/SettingsWindow'
import { SetupScreen } from './setup/SetupScreen'
import { startSync, useMainbus } from './store'
import { TicketView } from './ticket/TicketView'
import { OpenWorkspace } from './workspace/OpenWorkspace'
import { RAIL_WIDTH, WorkspaceRail } from './workspace/WorkspaceRail'
import { UsageBanner } from './UsageBanner'
import { LoginBanner } from './LoginBanner'
import { UpdateBanner } from './UpdateBanner'

function subscribeToResize(notify: () => void): () => void {
  window.addEventListener('resize', notify)
  return () => window.removeEventListener('resize', notify)
}

function useWindowWidth(): number {
  return useSyncExternalStore(subscribeToResize, () => window.innerWidth)
}

export function App(): ReactElement {
  const setup = useMainbus((s) => s.setup)
  const workspace = useMainbus((s) => s.workspace)
  const workspaceLoaded = useMainbus((s) => s.workspaceLoaded)
  const loadError = useMainbus((s) => s.loadError)
  const load = useMainbus((s) => s.load)
  const currentTicketId = useMainbus((s) => s.currentTicketId)
  const finishedOpen = useMainbus((s) => s.finishedOpen)
  const insightsOpen = useMainbus((s) => s.insightsOpen)
  const approvalsOpen = useMainbus((s) => s.approvalsOpen)
  const [panelOpen, setPanelOpen] = useState(readPanelOpen)
  // The width the user chose; a small window shows it clamped, without losing it.
  const [panelWidth, setPanelWidth] = useState(readPanelWidth)
  const [resizing, setResizing] = useState(false)
  const windowWidth = useWindowWidth()
  const maxWidth = maxPanelWidth(windowWidth)
  const shownWidth = clampPanelWidth(panelWidth, windowWidth)

  const revealedProposal = useMainbus((s) => s.revealedProposal)
  const openSettings = useMainbus((s) => s.openSettings)

  useEffect(() => startSync((err) => showError(err, 'Could not load Mainbus')), [])
  useEffect(() => startNavigation(), [])

  // Ctrl+, (⌘+, on macOS) opens the Settings window from anywhere, a text field too, unless whatever has focus took the keys itself.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.defaultPrevented || e.key !== ',' || !hasMod(e) || e.altKey || e.shiftKey) return
      e.preventDefault()
      openSettings()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openSettings])

  // Ctrl+J (⌘+J on macOS) focuses the orchestrator's message box from anywhere, opening a collapsed panel first.
  const focusOrchestrator = useMainbus((s) => s.focusOrchestrator)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.defaultPrevented || e.key.toLowerCase() !== 'j' || !hasMod(e) || e.altKey || e.shiftKey) return
      e.preventDefault()
      focusOrchestrator()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [focusOrchestrator])

  // The orchestrator sits beside the board and the ticket view; it stays mounted between them, so its thread is kept.
  const withPanel = !loadError && setup?.ok === true && workspaceLoaded && workspace !== null
  // The rail is there before the first workspace too, for the Mainbus settings.
  const withRail = !loadError && setup?.ok === true && workspaceLoaded

  function onPanelOpenChange(open: boolean): void {
    setPanelOpen(open)
    writePanelOpen(open)
  }

  function onPanelWidthChange(width: number, done: boolean): void {
    setPanelWidth(width)
    if (done) writePanelWidth(width)
  }

  // "Ask orchestrator to draft tickets" expands a collapsed panel; the panel's message box takes the text.
  const orchestratorPrefill = useMainbus((s) => s.orchestratorPrefill)
  useEffect(() => {
    if (orchestratorPrefill) onPanelOpenChange(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orchestratorPrefill])

  const orchestratorFocus = useMainbus((s) => s.orchestratorFocus)
  useEffect(() => {
    if (orchestratorFocus > 0) onPanelOpenChange(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orchestratorFocus])

  // A proposal to show (a card dragged into In progress) expands a collapsed panel.
  useEffect(() => {
    if (revealedProposal) onPanelOpenChange(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealedProposal])

  return (
    <AppShell
      // No slide while dragging, or the panel lags the pointer.
      transitionDuration={resizing ? 0 : undefined}
      // The rail's layout width is always the collapsed one; expanded, it lies over the board.
      navbar={withRail ? { width: RAIL_WIDTH, breakpoint: 0 } : undefined}
      // Breakpoint 0: never the mobile layout, where the aside goes full width over the board.
      aside={withPanel ? { width: panelOpen ? shownWidth : STRIP_WIDTH, breakpoint: 0 } : undefined}
    >
      <Announcer />
      {withRail && (
        <AppShell.Navbar>
          <WorkspaceRail />
        </AppShell.Navbar>
      )}
      {/* A column, so the board can fill the height under the usage banner. */}
      {/* Scrolls inside itself, so its scrollbar sits beside the aside (a margin, not padding, keeps the bar clear of it). */}
      <AppShell.Main
        data-testid="main-scroll"
        style={{
          display: 'flex',
          flexDirection: 'column',
          height: '100dvh',
          minHeight: 0,
          overflowY: 'auto',
          paddingInlineEnd: 'var(--app-shell-padding)',
          marginInlineEnd: 'var(--app-shell-aside-offset, 0rem)'
        }}
      >
        {/* The page's heading for screen readers; the window's title bar already says Mainbus. */}
        <VisuallyHidden>
          <Title order={1}>Mainbus</Title>
        </VisuallyHidden>
        {withPanel && <LoginBanner />}
        {withPanel && <UsageBanner />}
        {withPanel && <UpdateBanner />}
        {screen()}
        {/* Outside screen() and always there, so the rail's Settings and Ctrl+, (⌘+, on macOS) work on every screen. */}
        <SettingsWindow />
      </AppShell.Main>
      {withPanel && (
        <AppShell.Aside aria-label="Orchestrator" style={{ display: 'flex', flexDirection: 'row' }}>
          {/* An 8px gutter inside the aside, like the ticket view's, with a 12px hit area that reaches only rightward, so it never covers the board's scrollbar. */}
          {panelOpen && (
            <PanelResizeHandle
              width={shownWidth}
              max={maxWidth}
              onChange={onPanelWidthChange}
              onDraggingChange={setResizing}
            />
          )}
          <div style={{ flex: 1, minWidth: 0, height: '100%' }}>
            <OrchestratorPanel open={panelOpen} onOpenChange={onPanelOpenChange} />
          </div>
        </AppShell.Aside>
      )}
    </AppShell>
  )

  function screen(): ReactElement {
    if (loadError) {
      return (
        <Center mih="60vh">
          <Stack maw={520} gap="md" p="md">
            <Title order={2}>Mainbus could not start</Title>
            <Text>{loadError}</Text>
            <Button w="fit-content" onClick={() => void load()}>
              Try again
            </Button>
          </Stack>
        </Center>
      )
    }
    if (!setup || (setup.ok && !workspaceLoaded)) {
      return (
        <Center mih="60vh">
          <Loader />
        </Center>
      )
    }
    if (!setup.ok) return <SetupScreen />
    if (!workspace) return <OpenWorkspace />
    if (currentTicketId) return <TicketView />
    if (approvalsOpen) return <ApprovalsView />
    if (insightsOpen) return <InsightsView />
    if (finishedOpen) return <FinishedView />
    return <Board />
  }
}

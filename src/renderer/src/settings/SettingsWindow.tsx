import { Box, Divider, Modal, NavLink, Stack, Text, Title } from '@mantine/core'
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import { useMainbus } from '../store'
import { BaseTestsSettings } from '../workspace/BaseTestsSettings'
import { GeneralSettings } from '../workspace/GeneralSettings'
import { LineupSettings } from '../workspace/LineupSettings'
import { PullRequestSettings } from '../workspace/PullRequestSettings'
import { ReportSettings } from '../workspace/ReportSettings'
import { SetupSettings } from '../workspace/SetupSettings'
import { AgentsSettings } from './AgentsSettings'
import { OrchestratorSettings } from './OrchestratorSettings'
import { MAINBUS_PAGES, WORKSPACE_PAGES, isWorkspacePage, pageLabel, type SettingsPage } from './pages'
import { PermissionsSettings } from './PermissionsSettings'
import { SettingsSavedContext } from './SettingsSaved'
import { ThemeSettings } from './ThemeSettings'
import { TicketFoldersSettings } from './TicketFoldersSettings'
import { DeveloperSettings } from './DeveloperSettings'
import { UpdateSettings } from './UpdateSettings'
import { VoiceSettings } from './VoiceSettings'
import { WindowSettings } from './WindowSettings'

function PageBody({ page, developer }: { page: SettingsPage; developer: boolean }): ReactElement | null {
  switch (page) {
    case 'appearance':
      return (
        <Stack component="section" aria-label="Appearance">
          <ThemeSettings opened />
        </Stack>
      )
    case 'orchestrator':
      return (
        <Stack component="section" aria-label="Orchestrator">
          <OrchestratorSettings opened />
        </Stack>
      )
    case 'agents':
      return <AgentsSettings opened />
    case 'voice':
      return (
        <Stack component="section" aria-label="Voice input">
          <VoiceSettings opened />
        </Stack>
      )
    case 'ticketFolders':
      return (
        <Stack component="section" aria-label="Ticket folders">
          <TicketFoldersSettings opened />
        </Stack>
      )
    case 'windowTray':
      return (
        <Stack component="section" aria-label="Window and tray">
          <WindowSettings opened />
        </Stack>
      )
    case 'updates':
      return (
        <Stack component="section" aria-label="Updates">
          <UpdateSettings opened />
        </Stack>
      )
    case 'developer':
      return (
        <Stack component="section" aria-label="Developer">
          <DeveloperSettings opened />
        </Stack>
      )
    case 'general':
      return (
        <Stack gap="xl">
          <GeneralSettings opened />
          <PullRequestSettings opened />
          <ReportSettings opened />
        </Stack>
      )
    case 'lineup':
      return <LineupSettings opened />
    case 'setup':
      return (
        <Stack gap="xl">
          <SetupSettings opened />
          {developer && <BaseTestsSettings opened />}
        </Stack>
      )
    case 'permissions':
      return <PermissionsSettings opened />
    default:
      return null
  }
}

/** The one Settings window: what applies to every workspace, then what applies to the focused one. Every field saves on change. */
export function SettingsWindow(): ReactElement {
  const page = useMainbus((s) => s.settingsPage)
  const workspace = useMainbus((s) => s.workspace)
  const openSettings = useMainbus((s) => s.openSettings)
  const closeSettings = useMainbus((s) => s.closeSettings)
  const openInsights = useMainbus((s) => s.openInsights)
  const developer = useMainbus((s) => s.developerFeatures)
  const [saved, setSaved] = useState(false)
  const markSaved = useCallback(() => setSaved(true), [])

  // Pages that need a workspace fall back to the first Mainbus page when none is open.
  const shown: SettingsPage | null = page === null ? null : isWorkspacePage(page) && workspace === null ? 'appearance' : page
  useEffect(() => setSaved(false), [shown])

  const all = useMemo(() => [...MAINBUS_PAGES, ...WORKSPACE_PAGES], [])
  const current = all.find((p) => p.id === shown)
  const forWorkspace = shown !== null && isWorkspacePage(shown)

  function link(p: { id: SettingsPage; label: string }): ReactElement {
    return (
      <NavLink
        key={p.id}
        component="button"
        type="button"
        label={pageLabel(p, developer)}
        active={p.id === shown}
        aria-current={p.id === shown ? 'page' : undefined}
        onClick={() => openSettings(p.id)}
        variant="light"
      />
    )
  }

  return (
    <Modal
      opened={shown !== null}
      onClose={closeSettings}
      title="Settings"
      size="min(94vw, 1200px)"
      centered
      styles={{ body: { padding: 0 }, content: { height: '90vh', display: 'flex', flexDirection: 'column' } }}
    >
      <Box style={{ display: 'flex', height: 'calc(90vh - 70px)', minHeight: 0 }}>
        <Box component="nav" aria-label="Settings sections" p="sm" style={{ width: 220, flexShrink: 0, overflowY: 'auto', borderInlineEnd: '1px solid var(--mantine-color-default-border)' }}>
          <Text size="xs" fw={700} tt="uppercase" c="dimmed" px="xs" mb={4}>
            Mainbus
          </Text>
          {MAINBUS_PAGES.map(link)}
          {workspace !== null && (
            <>
              <Text size="xs" fw={700} tt="uppercase" c="dimmed" px="xs" mt="md" mb={4}>
                This workspace · {workspace.name}
              </Text>
              {WORKSPACE_PAGES.map(link)}
            </>
          )}
          {workspace !== null && (
            <>
              <Divider my="sm" />
              <NavLink
                component="button"
                type="button"
                label="Usage and time moved to Insights"
                onClick={() => {
                  closeSettings()
                  openInsights()
                }}
                styles={{ label: { fontSize: 'var(--mantine-font-size-xs)' } }}
              />
            </>
          )}
        </Box>
        <Box style={{ flex: 1, minWidth: 0, overflowY: 'auto', overflowX: 'hidden' }} p="lg">
          {shown !== null && current && (
            <SettingsSavedContext.Provider value={markSaved}>
              <Stack gap="lg" maw={760}>
                <Stack gap={4}>
                  <Box style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
                    <Title order={2} size={22}>
                      {pageLabel(current, developer)}
                    </Title>
                    {saved && (
                      <Text size="xs" c="var(--mainbus-success)" role="status">
                        Saved
                      </Text>
                    )}
                  </Box>
                  <Text size="sm" c="dimmed">
                    {forWorkspace && workspace
                      ? `Applies to the ${workspace.name} workspace only. Changes save as you make them.`
                      : 'Applies to every workspace. Changes save as you make them.'}
                  </Text>
                </Stack>
                <PageBody page={shown} developer={developer} />
              </Stack>
            </SettingsSavedContext.Provider>
          )}
        </Box>
      </Box>
    </Modal>
  )
}

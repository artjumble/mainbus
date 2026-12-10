import { Box, Divider, Modal, NavLink, Stack, Text, Title } from '@mantine/core'
import { useCallback, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react'
import type { UsageTotals } from '../../../shared/usageTotals'
import { invoke } from '../api'
import { useMainbus } from '../store'
import { UsageTotalsView } from '../ticket/UsageSection'
import { BaseTestsSettings } from '../workspace/BaseTestsSettings'
import { GeneralSettings } from '../workspace/GeneralSettings'
import { LineupSettings } from '../workspace/LineupSettings'
import { PullRequestSettings } from '../workspace/PullRequestSettings'
import { ReportSettings } from '../workspace/ReportSettings'
import { SetupSettings } from '../workspace/SetupSettings'
import { TimeReportSettings } from '../workspace/TimeReportSettings'
import { AgentsSettings } from './AgentsSettings'
import { OrchestratorSettings } from './OrchestratorSettings'
import { MAINBUS_PAGES, USAGE_PAGE, WORKSPACE_PAGES, isWorkspacePage, type SettingsPage } from './pages'
import { PermissionsSettings } from './PermissionsSettings'
import { SettingsSavedContext } from './SettingsSaved'
import { ThemeSettings } from './ThemeSettings'
import { TicketFoldersSettings } from './TicketFoldersSettings'
import { VoiceSettings } from './VoiceSettings'
import { WindowSettings } from './WindowSettings'

/** What the orchestrator panel's own turns used. Moves to Insights (#8b). */
function OrchestratorUsage(): ReactElement {
  const [usage, setUsage] = useState<UsageTotals | null>(null)
  useEffect(() => {
    let current = true
    void invoke('orchestrator.usage')
      .then((u) => current && setUsage(u))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [])
  return <UsageTotalsView usage={usage} />
}

/** A titled part of a page; the label names its region. */
function Section({ title, label = title, children }: { title: string; label?: string; children: ReactNode }): ReactElement {
  return (
    <Stack gap="sm" component="section" aria-label={label}>
      <Title order={3} size="h4">
        {title}
      </Title>
      {children}
    </Stack>
  )
}

function PageBody({ page }: { page: SettingsPage }): ReactElement | null {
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
          <BaseTestsSettings opened />
        </Stack>
      )
    case 'permissions':
      return <PermissionsSettings opened />
    case 'usage':
      // Moves to Insights (#8b).
      return (
        <Stack gap="xl">
          <Section title="Usage" label="Orchestrator usage">
            <OrchestratorUsage />
          </Section>
          <TimeReportSettings opened />
        </Stack>
      )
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
  const [saved, setSaved] = useState(false)
  const markSaved = useCallback(() => setSaved(true), [])

  // Pages that need a workspace fall back to the first Mainbus page when none is open.
  const shown: SettingsPage | null = page === null ? null : isWorkspacePage(page) && workspace === null ? 'appearance' : page
  useEffect(() => setSaved(false), [shown])

  const all = useMemo(() => [...MAINBUS_PAGES, ...WORKSPACE_PAGES, USAGE_PAGE], [])
  const current = all.find((p) => p.id === shown)
  const forWorkspace = shown !== null && isWorkspacePage(shown)

  function link(p: { id: SettingsPage; label: string }): ReactElement {
    return (
      <NavLink
        key={p.id}
        component="button"
        type="button"
        label={p.label}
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
              <Divider my="sm" />
              {link(USAGE_PAGE)}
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
                      {current.label}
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
                <PageBody page={shown} />
              </Stack>
            </SettingsSavedContext.Provider>
          )}
        </Box>
      </Box>
    </Modal>
  )
}

import { Stack, Switch, TextInput, Title } from '@mantine/core'
import { useEffect, useState, type ReactElement } from 'react'
import { fieldInfo } from '../FieldLabel'
import { checkReportsFolder, type ReportSettingsInput } from '../../../shared/domain'
import { invoke } from '../api'
import { useMarkSaved } from '../settings/SettingsSaved'
import { showError } from '../notify'
import { useMainbus } from '../store'

/** Settings section: whether Mainbus commits an Investigate ticket's report on its branch, and the folder it goes in. */
export function ReportSettings({ opened }: { opened: boolean }): ReactElement {
  // The focused workspace the board already has: nothing loads after the drawer opens, so nothing shifts while it fades in.
  const workspace = useMainbus((s) => s.workspace)
  const saved = workspace?.reportsFolder ?? ''
  const [folder, setFolder] = useState(saved)
  const markSaved = useMarkSaved()
  const [saving, setSaving] = useState(false)
  const on = workspace?.saveReports === true

  // Each opening starts from what is saved.
  useEffect(() => {
    if (opened) setFolder(saved)
  }, [opened, saved])

  const checked = checkReportsFolder(folder)
  const changed = workspace !== null && folder.trim() !== workspace.reportsFolder

  async function save(settings: ReportSettingsInput): Promise<void> {
    if (saving) return
    setSaving(true)
    try {
      const ws = await invoke('workspace.setReportSettings', settings)
      setFolder(ws.reportsFolder)
      useMainbus.setState({ workspace: ws })
      markSaved()
    } catch (err) {
      showError(err, 'Could not save the settings')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Stack gap="sm" component="section" aria-label="Investigation reports">
      <Title order={3} size="h4">
        Investigation reports
      </Title>
      <Switch
        {...fieldInfo("Save investigation reports in the repo", "When an Investigate ticket submits its report, Mainbus saves it as a markdown file and commits it on the ticket's branch. It reaches the base branch when you merge, like any ticket's work. If the repository is public, so are the reports.")}
        checked={on}
        disabled={workspace === null || saving}
        onChange={(e) => void save({ saveReports: e.currentTarget.checked })}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (checked.ok && changed) void save({ reportsFolder: folder })
        }}
      >
        <Stack gap="xs">
          <TextInput
            {...fieldInfo("Reports folder", "Relative to the repository. Each report is saved as <date>-<ticket number>-<title>.md in it.")}
            value={folder}
            onChange={(e) => setFolder(e.currentTarget.value)}
            onBlur={() => {
              if (checked.ok && changed) void save({ reportsFolder: folder })
            }}
            error={workspace !== null && !checked.ok ? checked.reason : undefined}
            disabled={workspace === null || !on}
            styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
          />
        </Stack>
      </form>
    </Stack>
  )
}

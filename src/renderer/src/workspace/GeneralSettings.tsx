import { NumberInput, Select, Stack, Title } from '@mantine/core'
import { useMainbus } from '../store'
import { useEffect, useState, type ReactElement } from 'react'
import { fieldInfo } from '../FieldLabel'
import { AGENT_CAP_MAX, ARCHIVE_AGE_DAYS, isArchiveAgeDays, UNATTENDED_AT_ONCE_MIN } from '../../../shared/domain'
import { invoke } from '../api'
import { showError } from '../notify'
import { useMarkSaved } from '../settings/SettingsSaved'
import { BaseBranchSettings } from './BaseBranchSettings'
import { RailBadgeSettings } from './RailBadgeSettings'

/** Settings page section for the focused workspace: its base branch, its rail badge, and how unattended mode and archiving behave. */
export function GeneralSettings({ opened }: { opened: boolean }): ReactElement {
  const [maxAgents, setMaxAgents] = useState<number | null>(null)
  const markSaved = useMarkSaved()
  const workspace = useMainbus((s) => s.workspace)
  const [savingAtOnce, setSavingAtOnce] = useState(false)
  const [savingArchive, setSavingArchive] = useState(false)

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    invoke('settings.get')
      .then((settings) => {
        if (cancelled || !settings) return
        setMaxAgents(settings.maxAgents)
      })
      .catch((err) => {
        if (!cancelled) showError(err, 'Could not load the settings')
      })
    return () => {
      cancelled = true
    }
  }, [opened])

  async function saveAtOnce(value: string | number): Promise<void> {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < UNATTENDED_AT_ONCE_MIN || maxAgents === null || value > maxAgents) return
    setSavingAtOnce(true)
    try {
      const ws = await invoke('workspace.setUnattendedAtOnce', value)
      useMainbus.setState({ workspace: ws })
      markSaved()
    } catch (err) {
      showError(err, 'Could not save the settings')
    } finally {
      setSavingAtOnce(false)
    }
  }

  async function saveAutoArchive(value: string | null): Promise<void> {
    const days = value === null || value === 'off' ? null : Number(value)
    if (days !== null && !isArchiveAgeDays(days)) return
    setSavingArchive(true)
    try {
      const ws = await invoke('workspace.setAutoArchiveDays', days)
      useMainbus.setState({ workspace: ws })
      markSaved()
    } catch (err) {
      showError(err, 'Could not save the settings')
    } finally {
      setSavingArchive(false)
    }
  }

  return (
    <Stack gap="sm" component="section" aria-label="General">
      <Title order={3} size="h4">
        General
      </Title>
      <BaseBranchSettings opened={opened} />
      <RailBadgeSettings opened={opened} />
      <NumberInput
        {...fieldInfo("Unattended: tickets at once", 'How many Ready tickets unattended mode works on at once in this workspace, up to Agents running at once. Tickets you start by hand count too. Tickets started together branch from the same main and can conflict: link tickets that touch the same area with "blocked by" so they run one after another. Lowering it stops no ticket.')}
        min={UNATTENDED_AT_ONCE_MIN}
        max={maxAgents ?? AGENT_CAP_MAX}
        allowDecimal={false}
        allowNegative={false}
        clampBehavior="strict"
        value={workspace?.unattendedAtOnce ?? ''}
        disabled={workspace === null || maxAgents === null || savingAtOnce}
        onChange={(v) => void saveAtOnce(v)}
        styles={{ wrapper: { width: 160 } }}
      />
      <Select
        {...fieldInfo("Archive Done tickets after", "Done tickets leave the board this long after they reached Done, and stay in Finished tickets. A ticket you restore starts its time again. Off keeps every Done ticket on the board.")}
        data={[{ value: 'off', label: 'Off' }, ...ARCHIVE_AGE_DAYS.map((d) => ({ value: String(d), label: `${d} days` }))]}
        value={workspace?.autoArchiveDays == null ? 'off' : String(workspace.autoArchiveDays)}
        allowDeselect={false}
        disabled={workspace === null || savingArchive}
        onChange={(v) => void saveAutoArchive(v)}
        styles={{ wrapper: { width: 160 } }}
      />
    </Stack>
  )
}

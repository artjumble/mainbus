import { NumberInput, Stack, TextInput, Title } from '@mantine/core'
import { useEffect, useState, type ReactElement } from 'react'
import { checkSetupCommand, checkSetupTimeout, SETUP_TIMEOUT_MAX, SETUP_TIMEOUT_MIN } from '../../../shared/domain'
import { fieldInfo } from '../FieldLabel'
import { invoke } from '../api'
import { useMarkSaved } from '../settings/SettingsSaved'
import { showError } from '../notify'
import { useMainbus } from '../store'

/** Settings section: the command Mainbus runs in each new ticket folder before the first role starts, and how long it may take. */
export function SetupSettings({ opened }: { opened: boolean }): ReactElement {
  // The focused workspace the board already has, as in the report settings.
  const workspace = useMainbus((s) => s.workspace)
  const savedCommand = workspace?.setupCommand ?? ''
  const savedTimeout = workspace?.setupTimeoutMinutes ?? 15
  const [command, setCommand] = useState(savedCommand)
  const [timeout, setTimeoutMinutes] = useState<number | string>(savedTimeout)
  const markSaved = useMarkSaved()
  const [saving, setSaving] = useState(false)

  // Each opening starts from what is saved.
  useEffect(() => {
    if (opened) {
      setCommand(savedCommand)
      setTimeoutMinutes(savedTimeout)
    }
  }, [opened, savedCommand, savedTimeout])

  const checkedCommand = checkSetupCommand(command)
  const checkedTimeout = checkSetupTimeout(typeof timeout === 'number' ? timeout : Number.NaN)

  /** Saves when the edited field changed and is valid; the other field is sent as it was saved. */
  async function save(field: 'command' | 'timeout'): Promise<void> {
    if (workspace === null || saving) return
    const next =
      field === 'command'
        ? checkedCommand.ok && checkedCommand.command !== savedCommand
          ? { command: checkedCommand.command, timeoutMinutes: savedTimeout }
          : null
        : checkedTimeout.ok && checkedTimeout.minutes !== savedTimeout
          ? { command: savedCommand, timeoutMinutes: checkedTimeout.minutes }
          : null
    if (next === null) return
    setSaving(true)
    try {
      const ws = await invoke('workspace.setSetupSettings', next)
      setCommand(ws.setupCommand)
      setTimeoutMinutes(ws.setupTimeoutMinutes)
      useMainbus.setState({ workspace: ws })
      markSaved()
    } catch (err) {
      showError(err, 'Could not save the settings')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Stack gap="sm" component="section" aria-label="Ticket folder setup">
      <Title order={3} size="h4">
        Ticket folder setup
      </Title>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save('command')
        }}
      >
        <Stack gap="xs">
          <TextInput
            {...fieldInfo(
              'Setup command for new ticket folders',
              "Mainbus runs this command itself in each new ticket folder, before the first role starts, so agents don't install dependencies themselves. It doesn't run again when a folder is reused. Leave it empty to run nothing."
            )}
            placeholder="e.g. pnpm install --frozen-lockfile"
            value={command}
            onChange={(e) => setCommand(e.currentTarget.value)}
            onBlur={() => void save('command')}
            error={workspace !== null && !checkedCommand.ok ? checkedCommand.reason : undefined}
            disabled={workspace === null}
            styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
          />
          <NumberInput
            label="Timeout (minutes)"
            value={timeout}
            onChange={setTimeoutMinutes}
            onBlur={() => void save('timeout')}
            min={SETUP_TIMEOUT_MIN}
            max={SETUP_TIMEOUT_MAX}
            allowDecimal={false}
            allowNegative={false}
            clampBehavior="strict"
            error={workspace !== null && !checkedTimeout.ok ? checkedTimeout.reason : undefined}
            disabled={workspace === null}
            w={160}
          />
        </Stack>
      </form>
    </Stack>
  )
}

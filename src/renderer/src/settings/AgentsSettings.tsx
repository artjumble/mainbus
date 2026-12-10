import { NumberInput, Stack } from '@mantine/core'
import { useEffect, useState, type ReactElement } from 'react'
import { fieldInfo } from '../FieldLabel'
import { AGENT_CAP_MAX, AGENT_CAP_MIN } from '../../../shared/domain'
import { invoke } from '../api'
import { showError } from '../notify'
import { ConnectAgents } from '../workspace/ConnectAgents'
import { useMarkSaved } from './SettingsSaved'

/** How many role agents run at once (one limit for every workspace), and the lines that let other agents file tickets. */
export function AgentsSettings({ opened }: { opened: boolean }): ReactElement {
  const markSaved = useMarkSaved()
  const [maxAgents, setMaxAgents] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    invoke('settings.get')
      .then((settings) => {
        if (!cancelled && settings) setMaxAgents(settings.maxAgents)
      })
      .catch((err) => {
        if (!cancelled) showError(err, 'Could not load the settings')
      })
    return () => {
      cancelled = true
    }
  }, [opened])

  async function save(value: string | number): Promise<void> {
    // Typing is free; only a whole number in range is saved. Anything else waits for the next keystroke.
    if (typeof value !== 'number' || !Number.isInteger(value) || value < AGENT_CAP_MIN || value > AGENT_CAP_MAX) return
    const previous = maxAgents
    setMaxAgents(value)
    setSaving(true)
    try {
      const settings = await invoke('settings.setMaxAgents', value)
      setMaxAgents(settings.maxAgents)
      markSaved()
    } catch (err) {
      setMaxAgents(previous)
      showError(err, 'Could not save the settings')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Stack gap="xl">
      <NumberInput
        {...fieldInfo(
          'Agents running at once',
          "More than this wait as Queued and start first in, first out as others finish. The orchestrator doesn't count. Lowering it stops no running agent."
        )}
        min={AGENT_CAP_MIN}
        max={AGENT_CAP_MAX}
        allowDecimal={false}
        allowNegative={false}
        clampBehavior="strict"
        value={maxAgents ?? ''}
        disabled={maxAgents === null || saving}
        onChange={(v) => void save(v)}
        styles={{ wrapper: { width: 160 } }}
      />
      <ConnectAgents opened={opened} />
    </Stack>
  )
}

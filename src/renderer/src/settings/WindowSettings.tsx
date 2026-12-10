import { Radio, Stack } from '@mantine/core'
import { useEffect, useState, type ReactElement } from 'react'
import type { WhenClosed } from '../../../shared/domain'
import { invoke } from '../api'
import { showError } from '../notify'
import { platform } from '../platform'
import { useMarkSaved } from './SettingsSaved'

function trayLabel(os: string): string {
  if (os === 'darwin') return 'Keep running in the Dock'
  return os === 'linux' ? 'Keep running, minimized, while agents work' : 'Keep running in the tray while agents work'
}

/** What closing the window does. */
export function WindowSettings({ opened }: { opened: boolean }): ReactElement {
  const markSaved = useMarkSaved()
  const [whenClosed, setWhenClosed] = useState<WhenClosed | null>(null)

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    invoke('settings.get')
      .then((settings) => {
        if (!cancelled && settings) setWhenClosed(settings.whenClosed)
      })
      .catch((err) => {
        if (!cancelled) showError(err, 'Could not load the settings')
      })
    return () => {
      cancelled = true
    }
  }, [opened])

  async function save(value: string): Promise<void> {
    if (value !== 'tray' && value !== 'quit') return
    const previous = whenClosed
    setWhenClosed(value)
    try {
      const settings = await invoke('settings.setWhenClosed', value)
      setWhenClosed(settings.whenClosed)
      markSaved()
    } catch (err) {
      setWhenClosed(previous)
      showError(err, 'Could not save the settings')
    }
  }

  return (
    <Radio.Group label="When I close the window" value={whenClosed ?? ''} onChange={(v) => void save(v)}>
      <Stack gap="xs" mt="xs">
        <Radio value="tray" label={trayLabel(platform())} disabled={whenClosed === null} />
        <Radio value="quit" label="Always quit" disabled={whenClosed === null} />
      </Stack>
    </Radio.Group>
  )
}

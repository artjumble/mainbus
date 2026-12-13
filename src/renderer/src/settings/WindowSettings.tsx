import { Radio, Stack } from '@mantine/core'
import { useEffect, useState, type ReactElement } from 'react'
import { isWhenClosed, type WhenClosed } from '../../../shared/domain'
import { invoke } from '../api'
import { showError } from '../notify'
import { platform } from '../platform'
import { useMarkSaved } from './SettingsSaved'

/** "Keep running" says where the app goes, and how to end it from there, on each platform. */
function keepText(os: string): { label: string; description: string } {
  const carryOn = 'Agents and unattended mode carry on.'
  if (os === 'darwin') return { label: 'Keep Mainbus running in the Dock', description: `${carryOn} Quit from the Dock or the Mainbus menu.` }
  if (os === 'linux') {
    return { label: 'Keep Mainbus running, minimized', description: `${carryOn} To quit, close it again from the taskbar or use the tray menu.` }
  }
  return { label: 'Keep Mainbus running in the tray', description: `${carryOn} Quit from the tray icon.` }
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
    if (!isWhenClosed(value)) return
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
        <Radio value="keep" {...keepText(platform())} disabled={whenClosed === null} />
        <Radio
          value="untilAgentsFinish"
          label="Keep running until agents finish, then quit"
          description="Quits on its own once no agent is working; agents waiting on you carry on next time."
          disabled={whenClosed === null}
        />
        <Radio
          value="quit"
          label="Quit Mainbus"
          description="Working agents stop and pick up again next time you open Mainbus."
          disabled={whenClosed === null}
        />
      </Stack>
    </Radio.Group>
  )
}

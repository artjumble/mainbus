import { Stack, Switch, Text } from '@mantine/core'
import { useEffect, useState, type ReactElement } from 'react'
import { invoke } from '../api'
import { showError } from '../notify'
import { useMarkSaved } from './SettingsSaved'

/** Whether Mainbus says when a new version is out. Only an npm install checks, so only it has the switch. */
export function UpdateSettings({ opened }: { opened: boolean }): ReactElement | null {
  const markSaved = useMarkSaved()
  const [npmInstall, setNpmInstall] = useState<boolean | null>(null)
  const [on, setOn] = useState<boolean | null>(null)

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    Promise.all([invoke('update.get'), invoke('settings.get')])
      .then(([update, settings]) => {
        if (cancelled || !update || !settings) return
        setNpmInstall(update.npmInstall)
        setOn(settings.updateNotice)
      })
      .catch((err) => {
        if (!cancelled) showError(err, 'Could not load the settings')
      })
    return () => {
      cancelled = true
    }
  }, [opened])

  async function save(value: boolean): Promise<void> {
    const previous = on
    setOn(value)
    try {
      const settings = await invoke('settings.setUpdateNotice', value)
      setOn(settings.updateNotice)
      markSaved()
    } catch (err) {
      setOn(previous)
      showError(err, 'Could not save the settings')
    }
  }

  if (npmInstall === null) return null
  if (!npmInstall) return <Text size="sm">This copy of Mainbus wasn't installed through npm, so it doesn't check for updates.</Text>
  return (
    <Stack gap="xs">
      <Switch
        label="Tell me when a new version is out"
        description="Checks npm once a day. Mainbus never updates itself."
        checked={on ?? false}
        onChange={(e) => void save(e.currentTarget.checked)}
      />
    </Stack>
  )
}

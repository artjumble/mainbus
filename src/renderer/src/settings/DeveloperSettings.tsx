import { Stack, Switch, Text } from '@mantine/core'
import { useEffect, useState, type ReactElement } from 'react'
import { invoke } from '../api'
import { fieldInfo } from '../FieldLabel'
import { showError } from '../notify'
import { useMarkSaved } from './SettingsSaved'

/** "Developer features": the switch that shows what only helps with working on Mainbus itself. */
export function DeveloperSettings({ opened }: { opened: boolean }): ReactElement {
  const markSaved = useMarkSaved()
  const [on, setOn] = useState<boolean | null>(null)
  const [fromEnv, setFromEnv] = useState(false)

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    invoke('settings.get')
      .then((settings) => {
        if (cancelled || !settings) return
        setOn(settings.developerFeatures === true)
        setFromEnv(settings.developerFeaturesFromEnv === true)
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
      const settings = await invoke('settings.setDeveloperFeatures', value)
      setOn(settings.developerFeatures)
      setFromEnv(settings.developerFeaturesFromEnv)
      markSaved()
    } catch (err) {
      setOn(previous)
      showError(err, 'Could not save the settings')
    }
  }

  return (
    <Stack gap="xs">
      <Switch
        {...fieldInfo('Developer features', 'For working on Mainbus itself: base branch tests and build instructions.')}
        checked={on ?? false}
        disabled={on === null || fromEnv}
        onChange={(e) => void save(e.currentTarget.checked)}
      />
      {fromEnv && (
        <Text size="xs" c="dimmed">
          On because MAINBUS_DEVELOPER=1 is set.
        </Text>
      )}
    </Stack>
  )
}

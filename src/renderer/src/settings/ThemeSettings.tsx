import { Stack, Text } from '@mantine/core'
import { useMarkSaved } from './SettingsSaved'
import { useEffect, useState, type ReactElement } from 'react'
import { isThemeId, type ThemeId } from '../../../shared/domain'
import { invoke } from '../api'
import { showError } from '../notify'
import { ThemePicker } from './ThemePicker'

/** The Theme setting: one searchable theme picker. */
export function ThemeSettings({ opened }: { opened: boolean }): ReactElement {
  const markSaved = useMarkSaved()
  const [theme, setTheme] = useState<ThemeId | null>(null)

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    invoke('settings.get')
      .then((settings) => {
        if (cancelled || !settings) return
        setTheme(settings.theme)
      })
      .catch((err) => {
        if (!cancelled) showError(err, 'Could not load the settings')
      })
    return () => {
      cancelled = true
    }
  }, [opened])

  // The app switches theme when the engine says the setting changed, so the window and the page change together.
  async function saveTheme(value: string): Promise<void> {
    if (!theme || !isThemeId(value)) return
    const previous = theme
    setTheme(value)
    try {
      const settings = await invoke('settings.setTheme', value)
      setTheme(settings.theme)
      markSaved()
    } catch (err) {
      setTheme(previous)
      showError(err, 'Could not save the settings')
    }
  }

  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        Theme
      </Text>
      <ThemePicker
        label="Theme"
        hideLabel
        schemes={['light', 'dark']}
        value={theme ?? 'light'}
        disabled={theme === null}
        onChange={(id) => void saveTheme(id)}
      />
    </Stack>
  )
}

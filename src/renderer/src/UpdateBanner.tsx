import { Alert, CloseButton, Code, Group, Text } from '@mantine/core'
import type { ReactElement } from 'react'
import { NPM_PACKAGE } from '../../shared/npmPackage'
import { invoke } from './api'
import { showError } from './notify'
import { useMainbus } from './store'

/** Above the board: a newer version is on npm. It only says how to update; nothing is downloaded. */
export function UpdateBanner(): ReactElement {
  const available = useMainbus((s) => s.update.available)

  function dismiss(version: string): void {
    void invoke('update.dismiss', version)
      .then((update) => useMainbus.setState({ update }))
      .catch((err: unknown) => showError(err, 'Could not dismiss the notice'))
  }

  // The status region stays mounted, so a notice that appears is announced, once, and politely.
  return (
    <div role="status" aria-label="Update">
      {available && (
        <Alert color="gray" variant="light" radius={0} py="xs">
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm">
              Mainbus {available.latest} is available (you have {available.current}). Update with <Code>npm i -g {NPM_PACKAGE}@latest</Code>, or run{' '}
              <Code>npx {NPM_PACKAGE}@latest</Code>.
            </Text>
            <CloseButton size="lg" aria-label="Dismiss the update notice" onClick={() => dismiss(available.latest)} />
          </Group>
        </Alert>
      )}
    </div>
  )
}

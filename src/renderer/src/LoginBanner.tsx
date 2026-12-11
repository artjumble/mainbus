import { Alert, Button, Group } from '@mantine/core'
import type { ReactElement } from 'react'
import { loginBannerText } from '../../shared/login'
import { invoke } from './api'
import { showError } from './notify'
import { useMainbus } from './store'

/** Above the board and the ticket view: the Claude login has expired and the agents are paused until the user signs in again. */
export function LoginBanner(): ReactElement {
  const login = useMainbus((s) => s.login)

  async function recheck(): Promise<void> {
    try {
      const state = await invoke('login.recheck')
      if (state.kind === 'expired') showError(new Error('Run `claude auth login` in a terminal, then try again.'), "Claude Code still isn't signed in")
    } catch (err) {
      showError(err, 'Could not check the login')
    }
  }

  // The status region stays mounted, so a banner that appears is announced, once, and politely.
  return (
    <div role="status" aria-label="Claude login">
      {login.kind === 'expired' && (
        <Alert color="red" variant="light" radius={0} py="xs">
          <Group justify="space-between" wrap="nowrap">
            <span>{loginBannerText(login)}</span>
            <Button size="compact-sm" variant="default" onClick={() => void recheck()}>
              I&apos;ve signed in
            </Button>
          </Group>
        </Alert>
      )}
    </div>
  )
}

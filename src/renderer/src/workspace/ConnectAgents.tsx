import { Alert, Button, Code, CopyButton, Group, Stack, Text, Title } from '@mantine/core'
import { useEffect, useState, type ReactElement } from 'react'
import type { AgentLauncher } from '../../../shared/domain'
import { invoke } from '../api'
import { showError } from '../notify'
import { useMainbus } from '../store'
import { platform } from '../platform'
import { setupLines } from './connectLines'

const PATH_LINE = 'export PATH="$HOME/.local/bin:$PATH"'

/** Settings section: the lines to copy so Claude Code, Codex and Copilot can file tickets on this board. */
export function ConnectAgents({ opened }: { opened: boolean }): ReactElement {
  const [launcher, setLauncher] = useState<AgentLauncher | null>(null)
  const [installing, setInstalling] = useState(false)
  const developer = useMainbus((s) => s.developerFeatures)

  const install = async (): Promise<void> => {
    setInstalling(true)
    try {
      setLauncher(await invoke('agents.installCommand'))
    } catch (err) {
      showError(err, 'Could not set up the mainbus command')
    } finally {
      setInstalling(false)
    }
  }

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    invoke('agents.launcher')
      .then((found) => {
        if (!cancelled) setLauncher(found ?? null)
      })
      .catch((err) => {
        if (!cancelled) showError(err, 'Could not load the agent setup')
      })
    return () => {
      cancelled = true
    }
  }, [opened])

  return (
    <Stack gap="sm" component="section" aria-label="Connect agents">
      <Title order={3} size="h4">
        Connect agents
      </Title>
      <Text size="sm" c="dimmed">
        Agents on this machine can file tickets here. They land in Backlog with the agent's name on them, for you to
        decide on. Agents can create, list and read tickets, nothing more.
      </Text>
      {launcher === null ? (
        <Text size="sm" c="dimmed">
          Not available.
        </Text>
      ) : (
        <>
          {launcher.kind === 'dev' && (
            <Text size="sm" c="dimmed">
              This is a dev build: these lines run the CLI from this checkout with Node, against the dev data home.
            </Text>
          )}
          {launcher.kind === 'npm' && (
            <Text size="sm" c="dimmed">
              These lines run <Code>mainbus mcp</Code>, which needs a global install. If you started Mainbus with npx, run{' '}
              <Code>{launcher.install}</Code> first.
            </Text>
          )}
          {launcher.intakeError !== undefined && (
            <Alert color="red" variant="light" title="Agents can't reach this board">
              {launcher.intakeError}. Agents get "Mainbus isn't running" until it can. Restart Mainbus to try again.
            </Alert>
          )}
          {launcher.kind === 'app' && !launcher.exists && (
            <Stack gap="xs" align="flex-start">
              <Text size="sm" c="dimmed">
                Set up the mainbus command so agents and your terminal can reach this board. It goes in ~/.local/bin and
                needs no admin rights.
              </Text>
              <Button h={44} loading={installing} onClick={() => void install()}>
                Set up the mainbus command
              </Button>
            </Stack>
          )}
          {launcher.kind === 'app' && launcher.exists && launcher.onPath === false && (
            <Alert color="yellow" variant="light" title="~/.local/bin isn't on your PATH">
              <Stack gap="xs" align="flex-start">
                <Text size="sm">
                  Agents use the full path below, so they work now. To type mainbus in a terminal, add this line to
                  ~/.zprofile, then open a new terminal:
                </Text>
                <Code block>{PATH_LINE}</Code>
                <CopyButton value={PATH_LINE}>
                  {({ copied, copy }) => (
                    <Button
                      size="compact-xs"
                      variant="light"
                      color={copied ? 'teal' : undefined}
                      onClick={copy}
                      aria-label="Copy the PATH line"
                    >
                      {copied ? 'Copied' : 'Copy'}
                    </Button>
                  )}
                </CopyButton>
              </Stack>
            </Alert>
          )}
          {launcher.kind !== 'app' && !launcher.exists && !developer && (
            <Text size="sm" c="dimmed">
              Not available.
            </Text>
          )}
          {launcher.kind !== 'app' && !launcher.exists && developer && (
            <Alert color="yellow" variant="light" title="The launcher isn't there yet">
              {launcher.kind === 'stable'
                ? platform() === 'win32'
                  ? 'Run scripts\\build-stable.ps1 from your own terminal to write '
                  : 'Run pnpm build:stable from your own terminal to write '
                : 'Run pnpm build to write '}
              <Code>{launcher.program[launcher.program.length - 1]}</Code>.
            </Alert>
          )}
          {(launcher.exists || (developer && launcher.kind !== 'app')) && setupLines(launcher).map((line) => (
            <Stack key={line.id} gap={4}>
              <Group justify="space-between" wrap="nowrap">
                <div>
                  <Text size="sm" fw={500}>
                    {line.title}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {line.where}
                  </Text>
                </div>
                <CopyButton value={line.text}>
                  {({ copied, copy }) => (
                    <Button
                      size="compact-xs"
                      variant="light"
                      color={copied ? 'teal' : undefined}
                      onClick={copy}
                      aria-label={`Copy the ${line.title} setup`}
                    >
                      {copied ? 'Copied' : 'Copy'}
                    </Button>
                  )}
                </CopyButton>
              </Group>
              <Code block style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                {line.text}
              </Code>
            </Stack>
          ))}
        </>
      )}
    </Stack>
  )
}

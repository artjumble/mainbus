import { Anchor, Button, Center, Code, Group, List, Stack, Text, Title, VisuallyHidden } from '@mantine/core'
import { useState, type ReactElement, type ReactNode } from 'react'
import { checklist, type ChecklistItem } from '../../../shared/setupChecklist'
import { showError } from '../notify'
import { useMainbus } from '../store'

const STATE_WORDS: Record<ChecklistItem['state'], string> = { ok: 'Done', missing: 'Missing', unchecked: 'Not checked yet' }

const STATE_PATHS: Record<ChecklistItem['state'], string> = {
  ok: 'M5 12l5 5 9-10',
  missing: 'M6 6l12 12M18 6L6 18',
  unchecked: 'M6 12h12'
}

function StateIcon({ state }: { state: ChecklistItem['state'] }): ReactElement {
  const color = state === 'ok' ? 'var(--mainbus-success)' : state === 'missing' ? 'var(--mantine-color-error)' : 'var(--mantine-color-dimmed)'
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={STATE_PATHS[state]} />
    </svg>
  )
}

/** A hint with its `commands` as code and its addresses as links. */
function hintParts(hint: string): ReactNode[] {
  return hint.split(/(`[^`]+`|https:\/\/[^\s,]+)/).map((part, i) => {
    if (part.startsWith('`')) return <Code key={i}>{part.slice(1, -1)}</Code>
    if (part.startsWith('https://')) {
      return (
        <Anchor key={i} href={part} target="_blank" rel="noopener noreferrer" inherit>
          {part}
        </Anchor>
      )
    }
    return part
  })
}

/** Blocks the app until Claude Code is installed and signed in and git is there. Mainbus never signs in for the user. */
export function SetupScreen(): ReactElement {
  const setup = useMainbus((s) => s.setup)
  const checkSetup = useMainbus((s) => s.checkSetup)
  const [checking, setChecking] = useState(false)

  async function checkAgain(): Promise<void> {
    setChecking(true)
    try {
      await checkSetup()
    } catch (err) {
      showError(err, 'Could not check the setup')
    } finally {
      setChecking(false)
    }
  }

  const details: string[] = []
  if (setup && !setup.claude.ok && setup.claude.reason !== 'restart_required') details.push(setup.claude.detail)
  if (setup && !setup.git.ok) details.push(setup.git.detail)

  return (
    <Center mih="100vh" p="md">
      <Stack maw={520} gap="md">
        <Title order={2}>Set up Mainbus</Title>
        <List listStyleType="none" spacing="sm" aria-label="What Mainbus needs">
          {setup &&
            checklist(setup).map((item) => (
              <List.Item key={item.id}>
                <Group gap="sm" wrap="nowrap" align="flex-start">
                  <StateIcon state={item.state} />
                  <Stack gap={2}>
                    <Text fw={600} size="sm">
                      <VisuallyHidden>{STATE_WORDS[item.state]}: </VisuallyHidden>
                      {item.label}
                    </Text>
                    {item.hint !== null && <Text size="sm">{hintParts(item.hint)}</Text>}
                  </Stack>
                </Group>
              </List.Item>
            ))}
        </List>
        {setup && !setup.claude.ok && setup.claude.reason === 'restart_required' && <Text size="sm">Restart Mainbus to use Claude Code.</Text>}
        {details.map(
          (detail) =>
            detail && (
              <Text key={detail} size="sm" c="dimmed">
                {detail}
              </Text>
            )
        )}
        <Button onClick={() => void checkAgain()} loading={checking} w="fit-content">
          Check again
        </Button>
      </Stack>
    </Center>
  )
}

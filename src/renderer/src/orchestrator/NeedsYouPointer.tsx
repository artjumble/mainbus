import { Anchor, Text } from '@mantine/core'
import type { ReactElement } from 'react'
import { navigateTo } from '../navigation'
import { useMainbus } from '../store'

/**
 * The panel's one line about the Needs you inbox: how many requests wait, with a link to the board where they are
 * answered (rule A4). It shows only while they aren't in front of the user: a ticket or Finished tickets is open, or some
 * wait in a workspace that isn't focused. The count is the sum the rail, the tray and the panel's strip show (A5).
 */
export function NeedsYouPointer(): ReactElement | null {
  const total = useMainbus((s) => s.workspaces.reduce((n, w) => n + w.needsYou, 0))
  const focusedId = useMainbus((s) => s.workspace?.id)
  const focusedCount = useMainbus((s) => s.workspaces.find((w) => w.id === s.workspace?.id)?.needsYou ?? 0)
  const away = useMainbus((s) => s.currentTicketId !== null || s.finishedOpen)
  const elsewhere = total > focusedCount
  if (total === 0 || !(away || elsewhere)) return null

  function go(): void {
    const { workspaces } = useMainbus.getState()
    const target = focusedCount > 0 ? focusedId : workspaces.find((w) => w.needsYou > 0)?.id
    void navigateTo({ to: 'needsYou', workspaceId: target ?? null })
  }

  return (
    <Text size="sm" px="md" py={6} c="var(--mainbus-attention-text)" role="status" data-needs-you-pointer style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
      {`${total} waiting in Needs you · `}
      <Anchor component="button" type="button" size="sm" c="var(--mainbus-attention-text)" onClick={go}>
        answer them there
      </Anchor>
    </Text>
  )
}

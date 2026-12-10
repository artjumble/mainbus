import { Group, Paper, Stack, Text } from '@mantine/core'
import type { ReactElement } from 'react'
import { YouBadge } from '../board/YouBadge'
import { navigateTo } from '../navigation'
import { showError } from '../notify'
import { useMainbus } from '../store'

export interface CardTicket {
  id: string
  number: number
  title: string
  owner?: 'human'
}

/**
 * Tickets the orchestrator made, one card each: `#N · title`, opening the ticket (in its own workspace when `workspaceId`
 * is given). A ticket deleted for good is a plain line. 44 px tall at least; a long title wraps.
 */
export function TicketCards({ tickets, workspaceId }: { tickets: CardTicket[]; workspaceId?: string }): ReactElement {
  const deleted = useMainbus((s) => s.deletedTickets)
  const openTicket = useMainbus((s) => s.openTicket)
  const open = (id: string): void => {
    if (workspaceId === undefined) openTicket(id)
    else navigateTo({ to: 'ticket', workspaceId, ticketId: id }).catch((err: unknown) => showError(err, 'Could not open that ticket'))
  }
  return (
    <Stack gap={6} data-ticket-cards>
      {tickets.map((t) =>
        deleted[t.id] !== undefined ? (
          <Text key={t.id} size="sm" c="dimmed" data-deleted-ticket={t.id}>{`#${t.number} (deleted)`}</Text>
        ) : (
          <Paper key={t.id} withBorder radius="md" component="button" type="button" mih={44} ta="left" style={{ cursor: 'pointer' }} px="sm" py={6} onClick={() => open(t.id)} data-ticket-card={t.id} aria-label={`Open #${t.number} ${t.title}`}>
            <Group gap="xs" wrap="nowrap" align="center">
              <Text size="sm" fw={600} style={{ flexShrink: 0 }}>{`#${t.number}`}</Text>
              <Text size="sm" aria-hidden style={{ flexShrink: 0 }} c="dimmed">·</Text>
              <Text size="sm" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{t.title}</Text>
              {t.owner === 'human' && <YouBadge />}
            </Group>
          </Paper>
        )
      )}
    </Stack>
  )
}

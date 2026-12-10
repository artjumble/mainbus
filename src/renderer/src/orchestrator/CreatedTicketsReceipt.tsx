import { Paper, Stack, Text } from '@mantine/core'
import type { ReactElement } from 'react'
import type { ThreadEvent } from '../../../shared/events'
import { TicketCards } from './TicketCards'

type Created = Extract<ThreadEvent, { kind: 'tickets_created' }>

/**
 * The receipt of tickets the orchestrator created directly in a workspace's Backlog: a lead line, and a card for each
 * ticket that opens it (focusing its workspace first). No buttons.
 */
export function CreatedTicketsReceipt({ event }: { event: Created }): ReactElement {
  return (
    <Paper withBorder px="sm" py={6} radius="md" data-event="tickets_created">
      <Stack gap={6}>
        <Text size="sm" c="dimmed">
          {`Created in ${event.workspace}'s Backlog`}
          {event.images ? `, with ${event.images} ${event.images === 1 ? 'image' : 'images'} attached` : ''}
          {event.context && ', with a summary of the conversation under "From an agent"'}
        </Text>
        <TicketCards tickets={event.tickets} workspaceId={event.workspaceId} />
      </Stack>
    </Paper>
  )
}

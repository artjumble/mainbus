import { Anchor, Text, type AnchorProps } from '@mantine/core'
import type { ReactElement, ReactNode } from 'react'
import { useMainbus } from '../store'

interface Props {
  id: string
  size?: AnchorProps['size']
  title?: string
  children: ReactNode
}

/**
 * A link that opens a ticket. When the ticket was deleted for good it is plain text, "#N (deleted)", not a button: there is
 * nothing to open.
 */
export function TicketLink({ id, size = 'sm', title, children }: Props): ReactElement {
  const openTicket = useMainbus((s) => s.openTicket)
  const deleted = useMainbus((s) => s.deletedTickets[id])
  if (deleted !== undefined) {
    return (
      <Text span size={size} c="dimmed" data-deleted-ticket={id}>
        {`#${deleted} (deleted)`}
      </Text>
    )
  }
  return (
    <Anchor component="button" type="button" size={size} {...(title !== undefined ? { title } : {})} onClick={() => openTicket(id)}>
      {children}
    </Anchor>
  )
}

import { Badge, Text } from '@mantine/core'
import type { ReactElement } from 'react'
import type { TicketOutcome } from '../../../shared/domain'
import { WRAPPING_CHIP } from './chipStyles'

/**
 * "⊘ Won't do": marks a ticket in Done that was dropped, not finished. The symbol and the words carry it, not the color;
 * it stands where a finished ticket shows "✓ Done". Shared by the board card, the ticket view and Finished tickets.
 */
export function WontDoBadge(): ReactElement {
  return (
    <Badge data-wont-do-badge color="gray" variant="filled" size="sm" radius="sm" {...WRAPPING_CHIP}>
      <span aria-hidden>⊘ </span>
      <span>Won&apos;t do</span>
    </Badge>
  )
}

/** The reason the ticket was dropped, as text (not a tooltip); nothing when none was given. */
export function WontDoReason({ outcome, lineClamp }: { outcome: TicketOutcome; lineClamp?: number }): ReactElement | null {
  if (outcome.reason === null) return null
  return (
    <Text size="xs" c="dimmed" data-wont-do-reason {...(lineClamp === undefined ? {} : { lineClamp })} style={{ overflowWrap: 'anywhere' }}>
      {outcome.reason}
    </Text>
  )
}

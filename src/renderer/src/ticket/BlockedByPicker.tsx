import { MultiSelect } from '@mantine/core'
import type { ReactElement } from 'react'
import type { Blocker } from '../../../shared/domain'
import { useMainbus } from '../store'

interface Props {
  /** The ids of the tickets that block it. */
  value: string[]
  onChange: (ids: string[]) => void
  /** The ticket being edited, which can't block itself; absent for a ticket not created yet. */
  ticketId?: string
  disabled?: boolean
  /** The ticket's saved blockers: an archived one isn't on the board, so this is where its pill gets its name. */
  blockers?: Blocker[]
}

/** A searchable picker of the workspace's other tickets, by number and title; Done ones say so. */
export function BlockedByPicker({ value, onChange, ticketId, disabled, blockers = [] }: Props): ReactElement {
  const tickets = useMainbus((s) => s.tickets)
  const data = [
    ...tickets
      .filter((t) => t.id !== ticketId)
      .map((t) => ({ value: t.id, label: `#${t.number} ${t.title}${t.manualColumn === 'done' ? (t.outcome ? " (Won't do)" : ' (Done)') : ''}` })),
    ...blockers
      .filter((b) => !tickets.some((t) => t.id === b.id))
      .map((b) => ({ value: b.id, label: `#${b.number} ${b.title} (${b.wontDo ? "Won't do" : 'Done'}, archived)` }))
  ]
  return (
    <MultiSelect
      label="Blocked by"
      description="Tickets that should be Done before this one starts."
      placeholder={value.length === 0 ? 'None' : undefined}
      data={data}
      value={value}
      onChange={onChange}
      searchable
      clearable
      nothingFoundMessage="No other tickets"
      disabled={disabled}
      // The search field is the click target: 44 px tall, like every control.
      styles={{ inputField: { minHeight: 44 } }}
      comboboxProps={{ withinPortal: true }}
      data-blocked-by-picker
    />
  )
}

import { Button, Collapse, Group, Paper, Stack, Text } from '@mantine/core'
import { useState, type ReactElement } from 'react'
import type { ReorderPlacement, TicketReorder } from '../../../shared/domain'
import type { ThreadEvent } from '../../../shared/events'
import { invoke } from '../api'
import { errorMessage } from '../notify'

type Reordered = Extract<ThreadEvent, { kind: 'tickets_reordered' }>

const COLUMN_LABEL = { backlog: 'Backlog', ready: 'Ready' } as const

/** 1 → "1st", 12 → "12th". */
function ordinal(n: number): string {
  const rest = n % 100
  if (rest >= 11 && rest <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

function placementText(placement: ReorderPlacement): string {
  if (placement === 'top') return 'to the top'
  if (placement === 'bottom') return 'to the bottom'
  return 'before' in placement ? `before #${placement.before}` : `after #${placement.after}`
}

/**
 * The receipt of a reorder the orchestrator made at the user's request: what moved and where, for Ready what unattended
 * mode would now start, the old and new place of each moved ticket on demand, and Undo, which the engine refuses with its
 * reason once the column changed.
 */
export function TicketReorderReceipt({ event, reorder }: { event: Reordered; reorder: TicketReorder }): ReactElement {
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const undo = (): void => {
    setBusy(true)
    setRefusal(null)
    invoke('ticket.undoReorder', reorder.id)
      .catch((err: unknown) => setRefusal(errorMessage(err)))
      .finally(() => setBusy(false))
  }
  const undone = reorder.undoneAt !== null
  const what = `moved ${reorder.moved.map((m) => `#${m.number}`).join(', ')} ${placementText(reorder.placement)}`
  const next = reorder.nextUp
  return (
    <Paper withBorder px="sm" py={6} radius="md" data-event="tickets_reordered">
      <Group justify="space-between" wrap="nowrap" gap="xs" align="flex-start">
        <Text size="sm" c="dimmed">
          {undone ? `Undone: reordered ${COLUMN_LABEL[reorder.column]} in ${event.workspace} (was ${what})` : `Reordered ${COLUMN_LABEL[reorder.column]} in ${event.workspace}: ${what}`}
        </Text>
        <Group gap={4} wrap="nowrap">
          <Button variant="subtle" size="compact-xs" aria-expanded={shown} onClick={() => setShown((s) => !s)}>
            Show changes
          </Button>
          {!undone && (
            <Button variant="light" size="compact-xs" loading={busy} onClick={undo}>
              Undo
            </Button>
          )}
        </Group>
      </Group>
      {next !== null && !undone && (
        <Text size="xs" c="dimmed" pt={2} data-testid="reorder-next-up">
          {next.after === null
            ? 'Unattended mode would now have nothing to start from Ready.'
            : `Unattended mode would now start #${next.after} next${next.before === null ? '' : `, not #${next.before}`}.`}
        </Text>
      )}
      {refusal !== null && (
        <Text size="xs" c="red" role="alert" pt={4}>
          {refusal}
        </Text>
      )}
      <Collapse expanded={shown} keepMounted={false}>
        <Stack gap={2} pt={6} data-testid="reorder-changes">
          {reorder.moved.map((m) => (
            <Text key={m.id} size="xs" ff="monospace" style={{ wordBreak: 'break-word' }}>
              {`#${m.number} ${m.title}: ${ordinal(m.from)} → ${ordinal(m.to)}`}
            </Text>
          ))}
        </Stack>
      </Collapse>
    </Paper>
  )
}

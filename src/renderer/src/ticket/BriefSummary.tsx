import { Anchor, Badge, Box, Code, Group, Stack, Text, Title } from '@mantine/core'
import type { ReactElement, ReactNode } from 'react'
import { useMainbus, type BoardTicket } from '../store'
import { createdByText } from './ContextPane'

function Part({ title, label, children }: { title: string; /** The region's name, when the title alone would repeat another landmark's (the lineup settings has a "Lineup" too). */ label?: string; children: ReactNode }): ReactElement {
  return (
    <Box component="section" aria-label={label ?? title}>
      <Title order={3} size="xs" tt="uppercase" lts="0.04em" c="var(--mainbus-text-muted)" mb={4}>
        {title}
      </Title>
      {children}
    </Box>
  )
}

/** The compact Brief beside Outcome and Conversation: what was asked, the spec's start, the lineup, branch, labels, who made it, blockers. */
export function BriefSummary({
  ticket,
  readOnly,
  onAddWords,
  onEditSpec,
  onShowBrief
}: {
  ticket: BoardTicket
  readOnly: boolean
  onAddWords: () => void
  onEditSpec: () => void
  onShowBrief: () => void
}): ReactElement {
  const openTicket = useMainbus((s) => s.openTicket)
  const yours = ticket.intent.filter((e) => !e.source)
  const words = (yours.length > 0 ? yours : ticket.intent).map((e) => e.text).join('\n\n')
  const { freshness } = ticket
  return (
    <Stack gap="md" p="md" data-brief-summary style={{ overflowWrap: 'anywhere' }}>
      <Part title="Your words">
        <Text size="sm" lineClamp={5} style={{ whiteSpace: 'pre-wrap' }}>
          {words === '' ? 'Nothing yet.' : words}
        </Text>
        {!readOnly && (
          <Anchor component="button" type="button" size="sm" onClick={onAddWords}>
            Add to your words
          </Anchor>
        )}
      </Part>
      <Part title="Spec">
        {ticket.spec.trim() === '' ? (
          <Text size="sm" c="var(--mainbus-text-muted)">
            No spec
          </Text>
        ) : (
          <Text size="sm" lineClamp={4} style={{ whiteSpace: 'pre-wrap' }}>
            {ticket.spec}
          </Text>
        )}
        <Group gap="sm">
          {!readOnly && (
            <Anchor component="button" type="button" size="sm" onClick={onEditSpec}>
              Edit
            </Anchor>
          )}
          <Anchor component="button" type="button" size="sm" onClick={onShowBrief}>
            Show all
          </Anchor>
        </Group>
      </Part>
      {ticket.lineup.length > 0 && (
        <Part title="Lineup" label="Lineup roles">
          <Group gap={6} role="list">
            {ticket.lineup.map((r) => (
              <Text key={r.id} size="sm" role="listitem">
                {r.status === 'handed_off' ? '✓ ' : ''}
                {r.name}
              </Text>
            ))}
          </Group>
        </Part>
      )}
      {ticket.branch !== null && (
        <Part title="Branch">
          <Code>{ticket.branch}</Code>
          {ticket.manualColumn !== 'done' && freshness && (
            <Text size="xs" c="var(--mainbus-text-muted)">
              {freshness.behind === 0 ? 'Up to date' : `${freshness.behind} behind ${freshness.base}`}
            </Text>
          )}
        </Part>
      )}
      {ticket.labels.length > 0 && (
        <Part title="Labels">
          <Group gap="xs">
            {ticket.labels.map((label) => (
              <Badge key={label} variant="light" color="gray" radius="sm">
                {label}
              </Badge>
            ))}
          </Group>
        </Part>
      )}
      <Part title="Created by">
        <Text size="sm">{createdByText(ticket)}</Text>
      </Part>
      {ticket.blockedBy.length > 0 && (
        <Part title="Blocked by">
          <Stack gap={2} component="ul" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {ticket.blockedBy.map((b) => (
              <li key={b.id}>
                <Anchor component="button" type="button" size="sm" ta="left" onClick={() => openTicket(b.id)}>
                  {`#${b.number} ${b.title}`}
                </Anchor>
              </li>
            ))}
          </Stack>
        </Part>
      )}
    </Stack>
  )
}

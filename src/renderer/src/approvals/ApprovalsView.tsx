import { Anchor, Button, Group, Loader, Select, Stack, Table, Text, Title } from '@mantine/core'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { approvalRule, approvalTarget, type ApprovalTicket, type AutoApproval } from '../../../shared/autoApprovals'
import { invoke } from '../api'
import { showError } from '../notify'
import { useMainbus } from '../store'
import { systemLocale } from '../systemLocale'
import { relativeTime } from '../ticket/ticketTabs'

const ALL = 'all'
const PAGE = 50

const clip = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const

/** What Unattended mode allowed on its own in this workspace, newest first. Read-only: nothing here can approve or change anything. */
export function ApprovalsView(): ReactElement {
  const workspaceName = useMainbus((s) => s.workspace?.name ?? 'this workspace')
  const workspaceId = useMainbus((s) => s.workspace?.id ?? null)
  const closeApprovals = useMainbus((s) => s.closeApprovals)
  const openTicket = useMainbus((s) => s.openTicket)
  const [filter, setFilter] = useState<string>(ALL)
  const [rows, setRows] = useState<AutoApproval[] | null>(null)
  const [tickets, setTickets] = useState<ApprovalTicket[]>([])
  const [total, setTotal] = useState(0)
  const [more, setMore] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => headingRef.current?.focus(), [])

  useEffect(() => {
    let live = true
    setRows(null)
    invoke('unattended.approvals', filter === ALL ? { limit: PAGE } : { ticketId: filter, limit: PAGE })
      .then((r) => {
        if (!live) return
        setRows(r.approvals)
        setTickets(r.tickets)
        setTotal(r.total)
      })
      .catch((err) => {
        if (live) setRows([])
        showError(err, 'Could not read what was approved')
      })
    return () => {
      live = false
    }
  }, [filter, workspaceId])

  async function showMore(): Promise<void> {
    const last = rows?.[rows.length - 1]
    if (!last) return
    setMore(true)
    try {
      const r = await invoke('unattended.approvals', {
        ...(filter === ALL ? {} : { ticketId: filter }),
        before: { at: last.at, id: last.id },
        limit: PAGE
      })
      setRows((current) => [...(current ?? []), ...r.approvals])
      setTotal(r.total)
    } catch (err) {
      showError(err, 'Could not read more')
    } finally {
      setMore(false)
    }
  }

  const now = Date.now()
  return (
    <Stack gap="md" px="md" py="md" maw={960} w="100%">
      <Anchor component="button" type="button" size="sm" onClick={closeApprovals} style={{ alignSelf: 'flex-start' }}>
        ← Back to the board
      </Anchor>
      <Stack gap={0}>
        <Title order={2} size={22} tabIndex={-1} ref={headingRef} style={{ outline: 'none' }}>
          Approved by Unattended
        </Title>
        <Text size="sm" c="dimmed">
          {`Lower-risk permission prompts Unattended allowed on its own in ${workspaceName}, newest first.`}
        </Text>
      </Stack>
      <Select
        label="Ticket"
        data={[{ value: ALL, label: 'All tickets' }, ...tickets.map((t) => ({ value: t.id, label: `#${t.number} ${t.title}` }))]}
        value={filter}
        onChange={(v) => setFilter(v ?? ALL)}
        allowDeselect={false}
        searchable
        w={320}
      />
      {rows === null ? (
        <Loader size="sm" aria-label="Loading what was approved" />
      ) : rows.length === 0 ? (
        <Text c="dimmed">{filter === ALL ? "Unattended hasn't approved anything in this workspace yet" : 'Nothing approved on this ticket'}</Text>
      ) : (
        <>
          <Table layout="fixed" verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={96}>Time</Table.Th>
                <Table.Th w={200}>Ticket</Table.Th>
                <Table.Th w={110}>Role</Table.Th>
                <Table.Th>Command or file</Table.Th>
                <Table.Th w={200}>Rule</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((a) => (
                <Table.Tr key={a.id}>
                  <Table.Td style={clip} title={new Date(a.at).toLocaleString(systemLocale())}>
                    {relativeTime(a.at, now)}
                  </Table.Td>
                  <Table.Td style={clip}>
                    <Anchor
                      component="button"
                      type="button"
                      size="sm"
                      aria-label={`Open the conversation of #${a.number} ${a.title}`}
                      onClick={() => openTicket(a.ticketId, { tab: 'conversation' })}
                      style={{ ...clip, maxWidth: '100%', minHeight: 32, textAlign: 'left' }}
                    >
                      {`#${a.number} ${a.title}`}
                    </Anchor>
                  </Table.Td>
                  <Table.Td style={clip}>{a.role}</Table.Td>
                  <Table.Td style={{ ...clip, fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 'var(--mantine-font-size-sm)' }} title={approvalTarget(a)}>
                    {approvalTarget(a)}
                  </Table.Td>
                  <Table.Td style={clip} title={approvalRule(a)}>
                    {approvalRule(a)}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Group justify="space-between">
            <Text size="sm" c="dimmed">{`Showing ${rows.length} of ${total}`}</Text>
            {rows.length < total ? (
              <Button variant="default" size="sm" onClick={() => void showMore()} loading={more}>
                Show more
              </Button>
            ) : null}
          </Group>
        </>
      )}
    </Stack>
  )
}

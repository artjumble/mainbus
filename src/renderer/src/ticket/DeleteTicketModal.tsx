import { Alert, Button, Checkbox, Group, List, Modal, Stack, Text, Textarea } from '@mantine/core'
import { useEffect, useState, type ReactElement } from 'react'
import { agentsMayAct } from '../../../shared/owner'
import { invoke } from '../api'
import { PrLink } from '../board/TicketCard'
import { showError } from '../notify'
import { useMainbus, type BoardTicket } from '../store'

/** What the engine allows for the reason; the field stops there. */
const REASON_MAX = 1000

/** The open run of the ticket, as the ticket view reads it; null when no agent is working, paused, waiting or starting. */
export function openRunOf(ticket: BoardTicket): { role: string; status: 'running' | 'paused' | 'waiting for you' | 'starting' } | null {
  if (!agentsMayAct(ticket)) return null
  const { agentStatus, canContinue, pausedByUser, pausedByLimit, settingUp } = ticket.state
  const open = canContinue || pausedByUser || pausedByLimit === true || agentStatus === 'working' || agentStatus === 'queued' || agentStatus === 'waiting_on_you'
  if (!open && settingUp !== true) return null
  const status = agentStatus === 'waiting_on_you' ? 'waiting for you' : pausedByUser || pausedByLimit === true || canContinue ? 'paused' : open ? 'running' : 'starting'
  return { role: ticket.lineup.find((r) => r.active)?.name ?? 'agent', status }
}

interface Props {
  ticket: BoardTicket
  opened: boolean
  /** Cancel, Escape, or after the ticket was closed. */
  onClose: () => void
  /** The ticket is now in Done as Won't do; the caller can place focus. */
  onClosed?: () => void
}

/**
 * "Delete…": the way to drop a ticket. It moves the ticket to Done as Won't do (with an optional reason), which is the safe
 * way to let go of it: its branch and pull request stay, and the tickets it blocks stay blocked unless the user lets them go.
 * Cancel is focused first.
 */
export function DeleteTicketModal({ ticket, opened, onClose, onClosed }: Props): ReactElement {
  const announce = useMainbus((s) => s.announce)
  const tickets = useMainbus((s) => s.tickets)
  const [reason, setReason] = useState('')
  const [release, setRelease] = useState(false)
  const [busy, setBusy] = useState(false)
  // Uncommitted work in the folder: the move was refused, so the dialog stays open and says so.
  const [dirty, setDirty] = useState<{ stopped: boolean } | null>(null)
  const already = ticket.outcome !== null
  // A finished Done ticket doesn't block anything now; marking it Won't do blocks its dependents again.
  const finishedDone = ticket.manualColumn === 'done' && !already
  const openRun = openRunOf(ticket)
  // The open tickets this one blocks: they stay blocked by it unless the box is ticked. Done ones are left as they are.
  const dependents = tickets.filter((t) => t.manualColumn !== 'done' && t.blockedBy.some((b) => b.id === ticket.id))
  const n = ticket.number

  // Opening starts fresh: the reason of a ticket that is already Won't do is there to change.
  useEffect(() => {
    if (!opened) return
    setReason(ticket.outcome?.reason ?? '')
    setRelease(false)
    setDirty(null)
    // Only when it opens; the ticket changing under it (a refresh) must not wipe what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened])

  async function confirm(): Promise<void> {
    setBusy(true)
    try {
      const result = await invoke('ticket.wontDo', ticket.id, {
        ...(reason.trim() === '' ? {} : { reason }),
        ...(release && dependents.length > 0 ? { releaseDependents: true } : {}),
        ...(openRun ? { stopRun: true } : {})
      })
      if (result.outcome === 'dirty') {
        setDirty({ stopped: result.stopped })
        if (result.stopped) await useMainbus.getState().refreshBoard()
        return
      }
      await useMainbus.getState().refreshBoard()
      if (result.outcome === 'asked') {
        announce(`#${n} needs your answer about its folder first; it will close as Won't do when you answer`)
        onClose()
        return
      }
      announce(already ? `Updated the reason for #${n} ${ticket.title}` : `Closed #${n} ${ticket.title} as Won't do`)
      onClose()
      onClosed?.()
    } catch (err) {
      showError(err, "Can't close this ticket as Won't do")
    } finally {
      setBusy(false)
    }
  }

  const action = already ? 'Update reason' : openRun ? "Stop and move to Done as Won't do" : "Move to Done as Won't do"
  return (
    <Modal opened={opened} onClose={onClose} title={`Delete #${n}?`} returnFocus={false}>
      <Stack gap="md">
        <Text size="sm">
          {already
            ? `#${n} is closed as Won't do. You can change the reason.`
            : `Moves #${n} to Done as Won't do: it stays on the board and in the Archive, marked as dropped rather than finished.`}
        </Text>
        {openRun && (
          <Text size="sm">
            {`#${n} is ${openRun.status} (${openRun.role}). Closing it stops its agent; the work so far stays on its branch.`}
          </Text>
        )}
        {ticket.branch !== null && (
          <Text size="sm">
            {'Its branch '}
            <Text span ff="monospace" size="sm">
              {ticket.branch}
            </Text>
            {ticket.pr ? ' and its pull request ' : ' '}
            {ticket.pr && <PrLink pr={ticket.pr} size="sm" />}
            {ticket.pr ? ' are left as they are.' : 'is left as it is.'}
          </Text>
        )}
        <Textarea
          label="Reason (optional)"
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          maxLength={REASON_MAX}
          autosize
          minRows={2}
          maxRows={6}
          disabled={busy}
        />
        {dependents.length > 0 && (
          <Stack gap="xs">
            <Text size="sm">
              {finishedDone
                ? dependents.length === 1
                  ? 'This ticket can start now, but will be blocked by it again:'
                  : `These ${dependents.length} tickets can start now, but will be blocked by it again:`
                : dependents.length === 1
                  ? 'This ticket is blocked by it and stays blocked:'
                  : `These ${dependents.length} tickets are blocked by it and stay blocked:`}
            </Text>
            <List size="sm" aria-label={`Tickets blocked by #${n}`}>
              {dependents.map((t) => (
                <List.Item key={t.id}>{`#${t.number} ${t.title}`}</List.Item>
              ))}
            </List>
            <Checkbox
              checked={release}
              onChange={(e) => setRelease(e.currentTarget.checked)}
              disabled={busy}
              label={`Remove #${n} as ${dependents.length === 1 ? 'its' : 'their'} blocker`}
              description={dependents.length === 1 ? 'It can then start.' : 'They can then start.'}
            />
          </Stack>
        )}
        {dirty && (
          <Alert color="red" role="alert" title="Uncommitted changes">
            {dirty.stopped
              ? `The agent on #${n} was stopped, but its folder has uncommitted changes, so it can't move to Done. Ask the Implementer to commit them, or move it yourself once they're saved.`
              : `#${n}'s folder has uncommitted changes, so it can't move to Done${openRun ? ', and its agent was not stopped' : ''}. Ask the Implementer to commit them first.`}
          </Alert>
        )}
        <Group justify="flex-end" gap="sm">
          <Button variant="default" data-autofocus onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button color={openRun ? 'red' : undefined} onClick={() => void confirm()} loading={busy}>
            {action}
          </Button>
        </Group>
      </Stack>
    </Modal>
  )
}

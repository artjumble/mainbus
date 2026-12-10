import { Alert, Button, Checkbox, Group, List, Modal, Stack, Text, TextInput, Textarea } from '@mantine/core'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { DeletePreview, LeftoverFound } from '../../../shared/domain'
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
  /** The ticket was deleted for good (its view is closed); the caller can place focus. */
  onDeleted?: () => void
}

/**
 * "Delete…": the way to drop a ticket. It moves the ticket to Done as Won't do (with an optional reason), which is the safe
 * way to let go of it: its branch and pull request stay, and the tickets it blocks stay blocked unless the user lets them go.
 * Cancel is focused first.
 */
export function DeleteTicketModal({ ticket, opened, onClose, onClosed, onDeleted }: Props): ReactElement {
  const announce = useMainbus((s) => s.announce)
  const tickets = useMainbus((s) => s.tickets)
  const [reason, setReason] = useState('')
  const [release, setRelease] = useState(false)
  const [busy, setBusy] = useState(false)
  // Uncommitted work in the folder: the move was refused, so the dialog stays open and says so.
  const [dirty, setDirty] = useState<{ stopped: boolean } | null>(null)
  // The second step, "Delete permanently": what the engine says deleting would do, read when it opens.
  const [step, setStep] = useState<'close' | 'delete'>('close')
  const [preview, setPreview] = useState<DeletePreview | null>(null)
  const [typed, setTyped] = useState('')
  const [freeDependents, setFreeDependents] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [leftover, setLeftover] = useState<LeftoverFound | null>(null)
  const [deleteLeftover, setDeleteLeftover] = useState(false)
  const [refreshed, setRefreshed] = useState<string | null>(null)
  const instead = useRef<HTMLButtonElement>(null)
  const cancelDelete = useRef<HTMLButtonElement>(null)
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
    setStep('close')
    setPreview(null)
    setTyped('')
    setFreeDependents(false)
    setDiscard(false)
    setLeftover(null)
    setDeleteLeftover(false)
    setRefreshed(null)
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

  /** Reads what deleting would do now, and shows the second step. `note` says why the step was read again. */
  async function showDelete(note: string | null): Promise<void> {
    setBusy(true)
    try {
      const read = await invoke('ticket.deletePreview', ticket.id)
      setPreview(read)
      setStep('delete')
      setRefreshed(note)
      setFreeDependents(false)
    } catch (err) {
      showError(err, "Can't read what deleting this ticket would remove")
    } finally {
      setBusy(false)
    }
  }

  // The second step opens on Cancel; going back returns to the button that led here.
  const lastStep = useRef<'close' | 'delete'>('close')
  useEffect(() => {
    const before = lastStep.current
    lastStep.current = step
    if (!opened || before === step) return
    const target = step === 'delete' ? cancelDelete : instead
    const timer = setTimeout(() => target.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [step, opened])

  const needsNumber = preview?.everRan === true
  const mustFree = (preview?.dependents.length ?? 0) > 0
  const canDelete =
    preview !== null && !preview.openRun && (!mustFree || freeDependents) && (!needsNumber || typed.trim() === String(n)) && (leftover === null || deleteLeftover)

  async function deleteForGood(): Promise<void> {
    if (!preview) return
    setBusy(true)
    try {
      const result = await invoke('ticket.delete', ticket.id, {
        ...(needsNumber ? { typedNumber: Number(typed.trim()) } : {}),
        releaseDependents: preview.dependents.map((d) => d.id),
        ...(discard ? { discardUncommitted: true } : {}),
        ...(deleteLeftover ? { deleteLeftover: true } : {})
      })
      if (result.outcome === 'deleted') {
        useMainbus.getState().closeTicket()
        await useMainbus.getState().refreshBoard()
        announce(`Deleted #${n} ${ticket.title}`)
        onClose()
        onDeleted?.()
        return
      }
      if (result.outcome === 'leftover') {
        setLeftover(result.found)
        setDeleteLeftover(false)
        return
      }
      if (result.outcome === 'dirty') {
        // Uncommitted work in the folder: the user decides to lose it, in the dialog.
        await showDelete(null)
        setDiscard(false)
        setPreview((p) => (p ? { ...p, dirty: true } : p))
        return
      }
      // The tickets it blocks changed since the dialog read them: read again, nothing was deleted.
      await showDelete('Tickets it blocks changed while this was open. Check the list again.')
    } catch (err) {
      showError(err, "Can't delete this ticket")
    } finally {
      setBusy(false)
    }
  }

  const action = already ? 'Update reason' : openRun ? "Stop and move to Done as Won't do" : "Move to Done as Won't do"
  return (
    <Modal opened={opened} onClose={onClose} title={step === 'delete' ? `Delete #${n} permanently?` : `Delete #${n}?`} returnFocus={false}>
      {step === 'delete' && preview ? (
        <Stack gap="md" data-step="delete">
          {refreshed && (
            <Alert color="yellow" role="alert">
              {refreshed}
            </Alert>
          )}
          {preview.openRun ? (
            <Alert color="red" role="alert" title="A run is open">
              {`#${n} has a run open, so it can't be deleted. Stop it first, or go back and close it as Won't do.`}
            </Alert>
          ) : null}
          <Text size="sm">This removes, for good:</Text>
          <List size="sm" aria-label="What is deleted">
            <List.Item>{`its words, spec and ${plural(preview.counts.criteria, 'criterion', 'criteria')}`}</List.Item>
            <List.Item>{`its thread, ${plural(preview.counts.runs, 'run')} and ${plural(preview.counts.decisions, 'decision')}`}</List.Item>
            <List.Item>{`its ${plural(preview.counts.attachments, 'attachment')}${preview.hasReport ? ', and its saved report text' : ''}`}</List.Item>
            <List.Item>its usage and Time report figures</List.Item>
            {preview.folder !== null && (
              <List.Item>
                {'its folder '}
                <Text span ff="monospace" size="sm">
                  {preview.folder}
                </Text>
                {preview.dirty && (
                  <Text span size="sm" c="red" fw={600}>
                    {' (it has uncommitted work, which is lost)'}
                  </Text>
                )}
              </List.Item>
            )}
            {preview.dependents.length > 0 && <List.Item>{`its place as a blocker of ${plural(preview.dependents.length, 'ticket')}`}</List.Item>}
          </List>
          <Text size="sm">
            {'Stays: '}
            {preview.branch !== null ? (
              <>
                {'its branch '}
                <Text span ff="monospace" size="sm">
                  {preview.branch}
                </Text>
                {preview.pr ? ' and its pull request ' : ', '}
                {preview.pr && <PrLink pr={preview.pr} size="sm" />}
                {preview.pr ? ', ' : ''}
              </>
            ) : null}
            {`anything already merged or saved in the repo, and mentions of #${n} in the orchestrator's conversation.`}
          </Text>
          <Text size="sm" fw={600}>
            {"This can't be undone."}
          </Text>
          {preview.dependents.length > 0 && (
            <Stack gap="xs">
              <Text size="sm">{`${preview.dependents.length === 1 ? 'This ticket is' : `These ${preview.dependents.length} tickets are`} blocked by it, and deleting frees ${preview.dependents.length === 1 ? 'it' : 'them'}:`}</Text>
              <List size="sm" aria-label={`Tickets blocked by #${n}`}>
                {preview.dependents.map((d) => (
                  <List.Item key={d.id}>{`#${d.number} ${d.title}${d.archived ? ' (archived)' : d.done ? ' (Done)' : ''}`}</List.Item>
                ))}
              </List>
              {preview.blocksNow && preview.dependents.some((d) => !d.done) && (
                <Text size="sm">Ready ones may then start in unattended mode.</Text>
              )}
              <Checkbox
                checked={freeDependents}
                onChange={(e) => setFreeDependents(e.currentTarget.checked)}
                disabled={busy}
                label={`Remove #${n} as ${preview.dependents.length === 1 ? 'its' : 'their'} blocker`}
              />
            </Stack>
          )}
          {preview.draftsBlockedBy > 0 && (
            <Text size="sm">{`${plural(preview.draftsBlockedBy, 'proposed ticket')} waiting for your answer name it as a blocker; it is dropped from them.`}</Text>
          )}
          {preview.dirty && (
            <Checkbox checked={discard} onChange={(e) => setDiscard(e.currentTarget.checked)} disabled={busy} label="Delete its uncommitted work too" />
          )}
          {leftover && (
            <Alert color="red" role="alert" title="Files in its folder">
              <Stack gap="xs">
                <Text size="sm">{`Its folder is no longer a git worktree but holds ${plural(leftover.files, 'file')}. Mainbus won't delete it unless you say so.`}</Text>
                <Checkbox checked={deleteLeftover} onChange={(e) => setDeleteLeftover(e.currentTarget.checked)} disabled={busy} label="Delete these files too" />
              </Stack>
            </Alert>
          )}
          {needsNumber && (
            <TextInput
              label={`Type ${n} to confirm`}
              value={typed}
              onChange={(e) => setTyped(e.currentTarget.value)}
              disabled={busy}
              inputMode="numeric"
              autoComplete="off"
            />
          )}
          <Group justify="space-between" gap="sm">
            <Button variant="subtle" onClick={() => setStep('close')} disabled={busy}>
              Back
            </Button>
            <Group gap="sm">
              <Button variant="default" ref={cancelDelete} onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              {!preview.openRun && (
                <Button color="red" onClick={() => void deleteForGood()} loading={busy} disabled={!canDelete}>
                  {`Delete #${n} permanently`}
                </Button>
              )}
            </Group>
          </Group>
        </Stack>
      ) : (
      <Stack gap="md">
        <Text size="sm">
          {already
            ? `#${n} is closed as Won't do. You can change the reason.`
            : `Moves #${n} to Done as Won't do: it stays on the board and in Finished tickets, marked as dropped rather than finished.`}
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
        <Button variant="subtle" color="red" size="compact-sm" w="fit-content" ref={instead} onClick={() => void showDelete(null)} disabled={busy}>
          Delete permanently instead
        </Button>
      </Stack>
      )}
    </Modal>
  )
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}

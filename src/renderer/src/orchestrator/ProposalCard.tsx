import { Anchor, Button, Group, Loader, Paper, Stack, Text } from '@mantine/core'
import { useState, type ReactElement } from 'react'
import type { Proposal, ProposalFailure, ProposalKindName, RedirectPayload } from '../../../shared/proposals'
import { invoke } from '../api'
import { asOwnChange } from '../board/ownChanges'
import { navigateTo } from '../navigation'
import { showError } from '../notify'
import { useMainbus } from '../store'
import { answerView } from './AnswerProposal'
import { createTicketsView } from './CreateTicketsProposal'
import { holdView } from './HoldProposal'
import { setOwnerView } from './SetOwnerProposal'
import type { ProposalView } from './proposalView'
import { pauseView, skipView, stopView } from './RoleControlProposal'
import { promoteView } from './PromoteProposal'
import { redirectView } from './RedirectProposal'
import { replaceView } from './ReplaceProposal'
import { startLineupView } from './StartLineupProposal'
import { mergeView } from './MergeProposal'
import { updateFromMainView } from './UpdateFromMainProposal'

/** The card's view of each kind of proposal. */
const VIEWS: Record<ProposalKindName, ProposalView<any, any, any>> = {
  create_tickets: createTicketsView,
  start_lineup: startLineupView,
  pause: pauseView,
  stop: stopView,
  skip: skipView,
  hold: holdView,
  set_owner: setOwnerView,
  answer: answerView,
  redirect: redirectView,
  replace: replaceView,
  promote: promoteView,
  update_from_main: updateFromMainView,
  merge: mergeView
}

interface Props {
  proposal: Proposal
}

/**
 * A proposal of the orchestrator, where it was proposed in the thread. Pending, it shows what is proposed with
 * Confirm, Override and Reject; Override opens an editor in place. Once decided it is a one-line receipt.
 */
export function ProposalCard({ proposal }: Props): ReactElement {
  const view = VIEWS[proposal.kind]
  // A suggestion for a stuck agent is answered in the board's Needs you inbox; here it is only a pointer (rule A4).
  if (proposal.kind === 'redirect' && proposal.status === 'pending') return <RedirectPointer proposal={proposal} />
  return proposal.status === 'pending' ? <Pending proposal={proposal} view={view} /> : <Receipt proposal={proposal} view={view} />
}

function RedirectPointer({ proposal }: Props): ReactElement {
  const payload = proposal.payload as RedirectPayload
  return (
    <Text size="sm" c="var(--mainbus-attention-text)" data-proposal="pending" data-proposal-id={proposal.id} data-needs-you-pointer>
      {`Suggested a message for the ${payload.role} on #${payload.number} · `}
      <Anchor
        component="button"
        type="button"
        size="sm"
        c="var(--mainbus-attention-text)"
        onClick={() => void navigateTo({ to: 'needsYou', workspaceId: proposal.workspaceId })}
      >
        answer it in Needs you
      </Anchor>
    </Text>
  )
}

function Pending({ proposal, view }: Props & { view: ProposalView<any, any, any> }): ReactElement {
  const [edit, setEdit] = useState<unknown>(() => (view.inline && view.initialEdit ? view.initialEdit(proposal.payload) : null))
  const workspaceName = useMainbus((s) => s.workspace?.name ?? '')
  const [busy, setBusy] = useState<'confirm' | 'reject' | null>(null)
  const editing = edit !== null
  const override = editing ? (view.toOverride?.(edit) ?? null) : null
  const inline = view.inline === true && editing

  const choices = view.choices?.(proposal.payload) ?? null

  async function decide(kind: 'confirm' | 'reject', chosen?: unknown): Promise<void> {
    if (busy) return
    setBusy(kind)
    try {
      if (kind === 'reject') await invoke('proposal.reject', proposal.id)
      else {
        // Confirming a proposal about a ticket is the person's own change to it.
        const confirm = (): Promise<unknown> =>
          chosen !== undefined
            ? invoke('proposal.confirm', proposal.id, chosen)
            : editing
              ? invoke('proposal.confirm', proposal.id, override)
              : invoke('proposal.confirm', proposal.id)
        const ticketId = (proposal.payload as { ticketId?: unknown } | null)?.ticketId
        await (typeof ticketId === 'string' ? asOwnChange(ticketId, confirm) : confirm())
      }
    } catch (err) {
      // The card stays as it is: an invalid override can be fixed, and a decided proposal updates by itself.
      showError(err, kind === 'reject' ? 'Could not reject' : 'Could not confirm')
    } finally {
      setBusy(null)
    }
  }

  const summary = view.summary(proposal.payload)
  const confirmLabel = view.confirmLabel?.(proposal.payload) ?? 'Confirm'
  return (
    <Paper withBorder p="sm" radius="md" data-proposal="pending" data-proposal-id={proposal.id} role="group" aria-label={`Proposal: ${summary}`}>
      <Stack gap="xs">
        <Text size="xs" tt="uppercase" c="dimmed" lts="0.04em" data-proposal-heading>
          {view.heading?.(proposal.payload, workspaceName) ?? 'Proposed action'}
        </Text>
        <Text size="sm" fw={600}>
          {summary}
        </Text>
        {editing && view.Editor ? <view.Editor value={edit} onChange={setEdit} payload={proposal.payload} /> : <view.Body payload={proposal.payload} />}
        {proposal.evidence !== null && (
          <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }} data-evidence>
            {`Why: ${proposal.evidence}`}
          </Text>
        )}
        <Group gap="xs" data-proposal-actions>
          {inline ? (
            <>
              <Button size="xs" disabled={override === null || busy !== null} loading={busy === 'confirm'} onClick={() => void decide('confirm')}>
                {view.inlineConfirmLabel?.(edit) ?? confirmLabel}
              </Button>
              {view.alternatives?.(edit).map((alt) => (
                <Button
                  key={alt.label}
                  size="xs"
                  variant="default"
                  disabled={view.toOverride?.(alt.edit) == null || busy !== null}
                  onClick={() => void decide('confirm', view.toOverride?.(alt.edit))}
                >
                  {alt.label}
                </Button>
              ))}
            </>
          ) : choices ? (
            choices.map((c) => (
              <Button key={c.label} size="xs" variant="default" disabled={busy !== null} onClick={() => void decide('confirm', c.override)}>
                {c.label}
              </Button>
            ))
          ) : editing ? (
            <>
              <Button size="xs" disabled={override === null || busy !== null} loading={busy === 'confirm'} onClick={() => void decide('confirm')}>
                {view.overrideConfirmLabel ?? `${confirmLabel} with changes`}
              </Button>
              <Button size="xs" variant="default" disabled={busy !== null} onClick={() => setEdit(null)}>
                Cancel
              </Button>
            </>
          ) : view.confirmLast ? (
            <>
              <Button size="xs" variant="default" disabled={busy !== null} loading={busy === 'reject'} onClick={() => void decide('reject')}>
                {view.rejectLabel ?? 'Reject'}
              </Button>
              {view.Editor && view.initialEdit && (
                <Button size="xs" variant="default" disabled={busy !== null} onClick={() => setEdit(view.initialEdit!(proposal.payload))}>
                  Override
                </Button>
              )}
              <Button size="xs" color="dark" fullWidth disabled={busy !== null} loading={busy === 'confirm'} onClick={() => void decide('confirm')}>
                {confirmLabel}
              </Button>
            </>
          ) : (
            <>
              <Button size="xs" disabled={busy !== null} loading={busy === 'confirm'} onClick={() => void decide('confirm')}>
                {confirmLabel}
              </Button>
              {view.Editor && view.initialEdit && (
                <Button size="xs" variant="default" disabled={busy !== null} onClick={() => setEdit(view.initialEdit!(proposal.payload))}>
                  Override
                </Button>
              )}
            </>
          )}
          {(!view.confirmLast || editing) && (
            <Button size="xs" variant="subtle" color="gray" disabled={busy !== null} loading={busy === 'reject'} onClick={() => void decide('reject')}>
              {view.rejectLabel ?? 'Reject'}
            </Button>
          )}
        </Group>
      </Stack>
    </Paper>
  )
}

function Receipt({ proposal, view }: Props & { view: ProposalView<any, any, any> }): ReactElement {
  let line: ReactElement
  if (proposal.status === 'rejected') {
    line = (
      <Text size="sm" c="dimmed">
        Rejected
      </Text>
    )
  } else if (proposal.status === 'failed') {
    line = (
      <Text size="sm" c="needs.7" style={{ whiteSpace: 'pre-wrap' }}>
        {`Failed: ${(proposal.result as ProposalFailure).error}`}
      </Text>
    )
  } else if (proposal.result === null) {
    line = (
      <Group gap="xs">
        <Loader size={12} type="dots" aria-hidden />
        <Text size="sm" c="dimmed">
          Working…
        </Text>
      </Group>
    )
  } else {
    line = <view.Receipt result={proposal.result} />
  }
  return (
    <Paper
      withBorder
      px="sm"
      py={6}
      radius="md"
      // The Working line is announced, politely, once; finished receipts are plain text.
      role={proposal.status !== 'rejected' && proposal.status !== 'failed' && proposal.result === null ? 'status' : undefined}
      data-proposal="receipt" data-proposal-id={proposal.id} data-status={proposal.status}>
      {line}
    </Paper>
  )
}

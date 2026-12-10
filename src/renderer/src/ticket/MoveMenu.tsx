import { Button, Group, Menu, Modal, Stack, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useState, type ReactElement } from 'react'
import type { Column } from '../../../shared/domain'
import { agentsMayAct, lanesFor } from '../../../shared/owner'
import { invoke } from '../api'
import { asOwnChange } from '../board/ownChanges'
import { showError } from '../notify'
import { HandToAgentsModal, movesToReady } from './HandToAgentsModal'
import { useMainbus, type BoardTicket } from '../store'

export const TITLES: Record<Column, string> = {
  backlog: 'Backlog',
  ready: 'Ready',
  in_progress: 'In progress',
  needs_you: 'Needs you',
  review: 'Review',
  done: 'Done'
}

const ASKED_MESSAGE = "This ticket's folder is no longer a git worktree. Open the ticket to decide whether to delete it."
const DIRTY_MESSAGE = 'This ticket has uncommitted changes in its folder. Ask the Implementer to commit them first.'

type MoveOutcome = 'moved' | 'dirty' | 'asked'

/** Moves the ticket and says so when the engine can't finish (uncommitted changes, or a folder that needs the user's answer) or refuses. */
export async function moveWithNotices(
  move: (id: string, to: Column) => Promise<MoveOutcome | { outcome: MoveOutcome; stopped: boolean }>,
  ticketId: string,
  to: Column
): Promise<void> {
  try {
    const answer = await move(ticketId, to)
    const result = typeof answer === 'string' ? answer : answer.outcome
    // Move and stop: the agent is already stopped, and the notice says so.
    const stopped = typeof answer === 'string' ? '' : answer.stopped ? ' The agent was stopped.' : ''
    if (result === 'dirty') {
      notifications.show({ color: 'needs', title: "Can't move this ticket yet", message: DIRTY_MESSAGE + stopped })
    } else if (result === 'asked') {
      notifications.show({ color: 'needs', title: 'Mainbus needs your answer first', message: ASKED_MESSAGE + stopped })
    }
  } catch (err) {
    showError(err, "Can't move this ticket")
  }
}

interface Options {
  ticket: BoardTicket
  /** Which agent's run is open (working, paused or waiting); null when no agent is. Moving the ticket stops it. */
  openRun: { role: string; status: 'running' | 'paused' | 'waiting for you' } | null
  /** Where focus goes once a dialog closes: the More menu's button, since the menu item that opened it is gone. */
  returnFocus: () => void
}

/**
 * The ticket view's move, for the More menu: the way out of In progress and Needs you, which the board doesn't allow by
 * drag. `item` goes inside the menu's dropdown and `dialogs` outside it (the dropdown unmounts when it closes). A
 * ticket with an open agent asks first, naming what the move does; Cancel is focused.
 */
export function useMoveMenu({ ticket, openRun, returnFocus }: Options): { item: ReactElement; dialogs: ReactElement; moving: boolean } {
  const move = useMainbus((s) => s.moveTicket)
  const moveAndStop = useMainbus((s) => s.moveAndStopTicket)
  const announce = useMainbus((s) => s.announce)
  const [asking, setAsking] = useState<Column | null>(null)
  const [moving, setMoving] = useState(false)
  const [handing, setHanding] = useState(false)

  function close(): void {
    setAsking(null)
    setTimeout(returnFocus, 0)
  }

  async function run(to: Column, stop = false): Promise<void> {
    setMoving(true)
    try {
      await moveWithNotices(stop ? moveAndStop : move, ticket.id, to)
    } finally {
      setMoving(false)
    }
  }

  function choose(to: Column): void {
    if (openRun) setAsking(to)
    else void run(to)
  }

  async function confirm(): Promise<void> {
    const to = asking
    if (to === null) return
    await run(to, true)
    close()
  }

  /** Mine / Hand to agents: the engine refuses a Done ticket and an open run, and says why. */
  async function setOwner(owner: 'human' | 'agent'): Promise<boolean> {
    try {
      await asOwnChange(ticket.id, () => invoke('ticket.setOwner', ticket.id, owner).then(() => undefined))
      announce(owner === 'human' ? `Marked #${ticket.number} as yours` : `Handed #${ticket.number} to agents${movesToReady(ticket.state.column) ? '; it moved to Ready' : ''}`)
      return true
    } catch (err) {
      showError(err, owner === 'human' ? "Can't mark it as yours" : "Can't hand it to agents")
      return false
    }
  }

  const target = asking === null ? '' : TITLES[asking]
  const targets = lanesFor(ticket).map((id) => ({ id, title: TITLES[id] }))
  const item = (
    <Menu.Sub position="left-start">
      <Menu.Sub.Target>
        <Menu.Sub.Item disabled={moving}>Move to…</Menu.Sub.Item>
      </Menu.Sub.Target>
      <Menu.Sub.Dropdown>
        {targets.map((t) => (
          <Menu.Item key={t.id} disabled={ticket.state.column === t.id} onClick={() => choose(t.id)}>
            {t.title}
          </Menu.Item>
        ))}
        <Menu.Divider />
        <Menu.Label>Owner</Menu.Label>
        {agentsMayAct(ticket) ? (
          <Menu.Item onClick={() => void setOwner('human')}>Mine</Menu.Item>
        ) : (
          <Menu.Item onClick={() => setHanding(true)}>Hand to agents</Menu.Item>
        )}
      </Menu.Sub.Dropdown>
    </Menu.Sub>
  )
  const dialogs = (
    <>
      <HandToAgentsModal number={ticket.number} column={ticket.state.column} opened={handing} onClose={() => { setHanding(false); setTimeout(returnFocus, 0) }} onConfirm={() => setOwner('agent')} returnFocus={false} />
      <Modal opened={asking !== null && openRun !== null} onClose={close} title={`Move to ${target}`} returnFocus={false}>
        <Stack gap="md">
          <Text size="sm">
            {`#${ticket.number} is ${openRun?.status ?? 'running'} (${openRun?.role ?? 'agent'}). Moving it to ${target} stops its agent; the work so far stays on its branch, but the run must start again. Move it?`}
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" data-autofocus onClick={close} disabled={moving}>
              Cancel
            </Button>
            <Button color="red" onClick={() => void confirm()} loading={moving}>
              Move and stop
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  )
  return { item, dialogs, moving }
}

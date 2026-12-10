import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core'
import {
  ActionIcon,
  Alert,
  Button,
  Collapse,
  Group,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
  UnstyledButton
} from '@mantine/core'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { ROLE_PHASES, type Effort, type Lineup, type LineupRole, type RolePhase, type ToolProfile } from '../../../shared/domain'
import { DEFAULT_MODELS, EFFORT_OPTIONS, OTHER_ROLE_DEFAULT, modelLabel } from '../../../shared/models'
import { invoke } from '../api'
import { useModelOptions } from '../useModelOptions'
import { phaseLabel } from '../board/TicketCard'
import { withCurrent } from '../ticket/RoleChoice'
import { errorMessage, showError } from '../notify'
import { useMarkSaved } from '../settings/SettingsSaved'
import { PresetSettings } from './PresetSettings'
import { moveRole, newRole, removeRole, sameLineup, toDraft, type DraftRole } from './lineupDraft'

/** "" stands for null ("Orchestrator decides", "Previous role"), which a native select cannot hold as a value. */
const DEFAULT = ''
const EFFORTS = [{ value: DEFAULT, label: 'Orchestrator decides' }, ...EFFORT_OPTIONS]

/** "Planner Opus, high effort; …; any other role Sonnet, medium effort", from the default table. */
function defaultsText(): string {
  return [...DEFAULT_MODELS, { name: 'any other role', ...OTHER_ROLE_DEFAULT }]
    .map((d) => `${d.name} ${modelLabel(d.model)}, ${d.effort} effort`)
    .join('; ')
}
const PHASES = ROLE_PHASES.map((p) => ({ value: p, label: phaseLabel(p) }))
const TOOL_PROFILES: { value: ToolProfile; label: string }[] = [
  { value: 'read_only', label: 'Read only (no file edits)' },
  { value: 'edit', label: 'Can edit files' }
]

/** What a role does, in a line: the first sentence of its instructions. */
export function firstSentence(instructions: string): string {
  const text = instructions.trim().replace(/\s+/g, ' ')
  if (text === '') return 'No instructions yet'
  const end = text.search(/[.!?](\s|$)/)
  const sentence = end === -1 ? text : text.slice(0, end + 1)
  return sentence.length > 100 ? `${sentence.slice(0, 99)}…` : sentence
}

/** The name to show for a role, even while its name field is empty. */
function displayName(role: DraftRole, index: number): string {
  return role.name.trim() || `Role ${index + 1}`
}

interface Props {
  opened: boolean
}

const LINEUP_TEXT: Record<Lineup, string> = {
  change: 'Change tickets are worked by these roles in turn, top to bottom. Drag a role, or use its arrows, to reorder.',
  investigate:
    'Investigate tickets are worked by these roles in turn, top to bottom. The last role ends with a report instead of a handoff. Drag a role, or use its arrows, to reorder.'
}

/** What happens to the ticket when the last role is done. */
const AFTER_LAST: Record<Lineup, string> = {
  change: 'Ticket moves to Ready for review, waiting on you.',
  investigate: 'The report is saved and the ticket moves to Review, waiting on you.'
}

/** The workspace's lineups, one tab each. Both editors stay mounted, so unsaved edits survive a tab switch. */
export function LineupSettings({ opened }: Props): ReactElement {
  // Bumped when the Change lineup is saved, so the presets below are read against its new roles.
  const [changeSaves, setChangeSaves] = useState(0)
  return (
    <Stack gap="sm" component="section" aria-labelledby="lineup-heading">
      <Title order={3} size="h4" id="lineup-heading">
        Lineup
      </Title>
      <Tabs defaultValue="change" keepMounted>
        <Tabs.List>
          <Tabs.Tab value="change">Change</Tabs.Tab>
          <Tabs.Tab value="investigate">Investigate</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="change" pt="sm">
          <LineupEditor opened={opened} lineup="change" onSaved={() => setChangeSaves((n) => n + 1)} />
        </Tabs.Panel>
        <Tabs.Panel value="investigate" pt="sm">
          <LineupEditor opened={opened} lineup="investigate" />
        </Tabs.Panel>
      </Tabs>
      <PresetSettings opened={opened} lineupVersion={changeSaves} />
    </Stack>
  )
}

/** One lineup: the roles that work a ticket of that kind in turn. Each change writes the whole lineup (text fields on blur). */
export function LineupEditor({ opened, lineup: kind, onSaved }: Props & { lineup: Lineup; onSaved?: () => void }): ReactElement {
  // The saved lineup (in savedRef) is what a change is compared against; the draft stays on screen after a save.
  const [roles, setRoles] = useState<DraftRole[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const markSaved = useMarkSaved()
  // Saves run one at a time; edits made meanwhile are saved once more afterwards, from the latest roles.
  const latest = useRef<DraftRole[]>([])
  const selectedRef = useRef<string | null>(null)
  const inFlight = useRef(false)
  const again = useRef(false)
  const savedRef = useRef<DraftRole[] | null>(null)
  // A new role gets its real id when saved; its React key stays the one it started with, so the open form isn't remounted mid-typing.
  const keys = useRef(new Map<string, string>())
  const keyOf = (id: string): string => keys.current.get(id) ?? id
  const listRef = useRef<HTMLDivElement>(null)
  // Moving a row moves its buttons in the DOM, which drops focus; this puts it back after Move up/down.
  const [refocus, setRefocus] = useState<{ id: string; direction: 'up' | 'down' } | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))

  function adopt(lineup: LineupRole[], selectIndex = 0): void {
    const drafts = lineup.map(toDraft)
    savedRef.current = drafts
    latest.current = drafts
    setRoles(drafts)
    setSelectedId(drafts[Math.min(selectIndex, drafts.length - 1)]?.id ?? null)
  }

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    setError(null)
    void invoke('lineup.get', kind)
      .then((lineup) => {
        if (!cancelled) adopt(lineup)
      })
      .catch((err) => {
        if (!cancelled) showError(err, 'Could not load the lineup')
      })
    return () => {
      cancelled = true
    }
  }, [opened, kind])

  useEffect(() => {
    if (refocus === null) return
    setRefocus(null)
    const row = listRef.current?.querySelector(`[data-role-id="${CSS.escape(refocus.id)}"]`)
    const button = (direction: string): HTMLButtonElement | null | undefined =>
      row?.querySelector<HTMLButtonElement>(`button[data-move="${direction}"]:not(:disabled)`)
    // At the top or bottom the arrow just used is disabled, so focus goes to the other one.
    ;(button(refocus.direction) ?? button(refocus.direction === 'up' ? 'down' : 'up'))?.focus()
  }, [refocus])

  function select(id: string | null): void {
    selectedRef.current = id
    setSelectedId(id)
  }

  /** Shows the edit; with `now` it is saved too, otherwise it waits for the field's blur. */
  function change(next: DraftRole[], now = true): void {
    latest.current = next
    setRoles(next)
    setError(null)
    if (now) void save()
  }

  function update(id: string, patch: Partial<DraftRole>, now = true): void {
    change(latest.current.map((r) => (r.id === id ? { ...r, ...patch } : r)), now)
  }

  function move(index: number, to: number): void {
    const roles = latest.current
    const next = moveRole(roles, index, to)
    if (next === roles) return
    change(next)
    setRefocus({ id: roles[index]!.id, direction: to < index ? 'up' : 'down' })
  }

  function remove(id: string): void {
    const roles = latest.current
    const selectedId = selectedRef.current
    const index = roles.findIndex((r) => r.id === id)
    const next = removeRole(roles, id)
    if (selectedId === id) select(next[Math.min(index, next.length - 1)]?.id ?? null)
    change(next)
  }

  function add(): void {
    const roles = latest.current
    const role = newRole(roles)
    select(role.id)
    change([...roles, role])
  }

  function onDragEnd({ active, over }: DragEndEvent): void {
    const roles = latest.current
    if (!over) return
    const from = roles.findIndex((r) => r.id === active.id)
    const to = roles.findIndex((r) => r.id === over.id)
    if (from >= 0 && to >= 0) change(moveRole(roles, from, to))
  }

  selectedRef.current = selectedId

  /** Writes the whole lineup when it differs from what is saved. A rejected save keeps the draft and shows why. */
  async function save(): Promise<void> {
    if (inFlight.current) {
      again.current = true
      return
    }
    if (savedRef.current === null || sameLineup(latest.current, savedRef.current)) return
    inFlight.current = true
    try {
      for (;;) {
        again.current = false
        const sent = latest.current
        const selectedIndex = Math.max(0, sent.findIndex((r) => r.id === selectedRef.current))
        const result = await invoke('lineup.save', sent, kind)
        markSaved()
        onSaved?.()
        const realIds = new Map<string, string>()
        sent.forEach((role, i) => {
          const real = result[i]?.id
          if (role.id !== real && real !== undefined) {
            realIds.set(role.id, real)
            keys.current.set(real, keyOf(role.id))
          }
        })
        if (latest.current === sent) {
          adopt(result, selectedIndex)
          break
        }
        // Edited meanwhile: keep the draft on screen with the new roles' real ids, and save it next if that edit asked for a save.
        const next = latest.current.map((role) => ({ ...role, id: realIds.get(role.id) ?? role.id, handBackTo: role.handBackTo === null ? null : (realIds.get(role.handBackTo) ?? role.handBackTo) }))
        latest.current = next
        setRoles(next)
        if (selectedRef.current !== null && realIds.has(selectedRef.current)) setSelectedId(realIds.get(selectedRef.current)!)
        savedRef.current = result.map(toDraft)
        if (!again.current || sameLineup(latest.current, savedRef.current)) break
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      inFlight.current = false
    }
  }

  const selectedIndex = roles.findIndex((r) => r.id === selectedId)
  const selected = selectedIndex >= 0 ? roles[selectedIndex]! : null

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        {LINEUP_TEXT[kind]}
      </Text>

      {/* The roles on the left, the open role's form on the right. */}
      <SimpleGrid cols={2} spacing="md" verticalSpacing="md">
        <Stack gap="sm" miw={0}>
          <Text size="xs" fw={700} tt="uppercase" lts="0.04em" c="dimmed">
            Roles, in order
          </Text>
          <DndContext sensors={sensors} onDragEnd={onDragEnd}>
            <Stack component="ol" gap={6} ref={listRef} style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Roles">
              {roles.map((role, i) => (
                <RoleRow
                  key={keyOf(role.id)}
                  role={role}
                  index={i}
                  count={roles.length}
                  selected={role.id === selectedId}
                  onSelect={() => setSelectedId(role.id)}
                  onMove={(to) => move(i, to)}
                  onRemove={() => remove(role.id)}
                />
              ))}
            </Stack>
          </DndContext>
          <Button variant="default" fullWidth onClick={add} styles={{ root: { borderStyle: 'dashed' } }}>
            <span aria-hidden>+ </span>Add role
          </Button>
          <Paper withBorder p="sm" radius="md" data-after-last-role>
            <Text size="xs" fw={700} tt="uppercase" lts="0.04em" c="dimmed" mb={2}>
              After the last role
            </Text>
            <Text size="sm">{AFTER_LAST[kind]}</Text>
          </Paper>
        </Stack>

        {selected && (
          <RoleForm
            key={keyOf(selected.id)}
            role={selected}
            index={selectedIndex}
            earlier={roles.slice(0, selectedIndex)}
            canRemove={roles.length > 1}
            onRemove={() => remove(selected.id)}
            onChange={(patch, now) => update(selected.id, patch, now)}
            onCommit={() => void save()}
          />
        )}
      </SimpleGrid>

      {error && (
        <Alert color="needs" title="Could not save the lineup">
          {error}
        </Alert>
      )}
    </Stack>
  )
}

interface RowProps {
  role: DraftRole
  index: number
  count: number
  selected: boolean
  onSelect: () => void
  onMove: (to: number) => void
  onRemove: () => void
}

function RoleRow({ role, index, count, selected, onSelect, onMove, onRemove }: RowProps): ReactElement {
  const drag = useDraggable({ id: role.id })
  const drop = useDroppable({ id: role.id })
  const name = displayName(role, index)
  const { transform } = drag

  return (
    <Paper
      component="li"
      data-role-id={role.id}
      withBorder
      p={6}
      ref={(node: HTMLLIElement | null) => {
        drag.setNodeRef(node)
        drop.setNodeRef(node)
      }}
      bg={selected ? 'var(--mantine-color-default-hover)' : undefined}
      style={{
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
        position: 'relative',
        zIndex: drag.isDragging ? 1 : undefined,
        // The open role: the form below edits this one.
        borderColor: selected ? 'var(--mantine-primary-color-filled)' : undefined,
        outline: drop.isOver && !drag.isDragging ? '2px solid var(--mantine-primary-color-filled)' : undefined
      }}
    >
      {/* Small buttons side by side sit 44 px apart centre to centre, so their hit areas don't overlap. */}
      <Group gap={16} wrap="nowrap" align="flex-start">
        {/* Pointer-only: by keyboard, the Move up and Move down buttons reorder, so the handle is not a tab stop. */}
        <ActionIcon variant="subtle" color="gray" aria-label={`Drag ${name}`} style={{ cursor: 'grab' }} {...drag.attributes} {...drag.listeners} tabIndex={-1}>
          <span aria-hidden>⠿</span>
        </ActionIcon>
        <Stack gap={0} flex={1} miw={0}>
          <Group gap={6} wrap="nowrap">
            {/* The button holds only the name, so its label "Edit <role>" contains its visible text. */}
            <Text size="sm" c="dimmed">
              {index + 1}.
            </Text>
            <UnstyledButton onClick={onSelect} aria-label={`Edit ${name}`} aria-pressed={selected} style={{ flex: 1, minWidth: 0 }}>
              <Text size="sm" fw={500} truncate>
                {name}
              </Text>
            </UnstyledButton>
            {selected && (
              <Text size="xs" c="dimmed" data-editing>
                Editing
              </Text>
            )}
          </Group>
          <Text size="xs" c="dimmed" lineClamp={2}>
            {`${firstSentence(role.instructions)} · ticket shows ${phaseLabel(role.activePhase)}`}
          </Text>
        </Stack>
        <ActionIcon variant="subtle" color="gray" aria-label={`Move ${name} up`} data-move="up" disabled={index === 0} onClick={() => onMove(index - 1)}>
          <span aria-hidden>↑</span>
        </ActionIcon>
        <ActionIcon
          variant="subtle"
          color="gray"
          aria-label={`Move ${name} down`}
          data-move="down"
          disabled={index === count - 1}
          onClick={() => onMove(index + 1)}
        >
          <span aria-hidden>↓</span>
        </ActionIcon>
        <ActionIcon variant="subtle" color="gray" aria-label={`Remove ${name}`} disabled={count === 1} onClick={onRemove}>
          <span aria-hidden>×</span>
        </ActionIcon>
      </Group>
    </Paper>
  )
}

interface FormProps {
  role: DraftRole
  index: number
  /** The roles before this one: the ones it can hand back to. */
  earlier: DraftRole[]
  canRemove: boolean
  onRemove: () => void
  /** `now` false: the edit is a text field's, saved when the field loses focus. */
  onChange: (patch: Partial<DraftRole>, now?: boolean) => void
  onCommit: () => void
}

/** "If it finds problems": Ask me, the previous role (the default), or any earlier role. */
const ASK_ME = 'ask_me'
const PREVIOUS = 'previous'

function RoleForm({ role, index, earlier, canRemove, onRemove, onChange, onCommit }: FormProps): ReactElement {
  const [modelsOpen, setModelsOpen] = useState(false)
  const offered = useModelOptions()
  const models = [{ value: DEFAULT, label: 'Orchestrator decides' }, ...offered]
  const model = role.model ?? DEFAULT
  const effort = role.effort ?? DEFAULT
  const previous = earlier.at(-1)
  const problem =
    role.onProblem === 'ask_me' ? ASK_ME : role.handBackTo === null || role.handBackTo === previous?.id ? PREVIOUS : role.handBackTo
  const problemOptions = [
    {
      value: PREVIOUS,
      label: previous ? `Hand back to ${displayName(previous, earlier.length - 1)} (previous role)` : 'Hand back to the previous role'
    },
    ...earlier.slice(0, -1).map((r, i) => ({ value: r.id, label: `Hand back to ${displayName(r, i)}` })),
    { value: ASK_ME, label: 'Ask me' }
  ]
  return (
    <Paper withBorder p="md" radius="md" component="section" aria-label={`${displayName(role, index)} settings`}>
      <Stack gap="sm" h="100%">
        <Title order={4}>{displayName(role, index)}</Title>
        <TextInput
          label="Role name"
          value={role.name}
          onChange={(e) => onChange({ name: e.currentTarget.value }, false)}
          onBlur={onCommit}
        />
        <Textarea
          label="Instructions"
          autosize
          minRows={5}
          maxRows={14}
          value={role.instructions}
          onChange={(e) => onChange({ instructions: e.currentTarget.value }, false)}
          onBlur={onCommit}
        />
        <NativeSelect
          label="Ticket phase while this role works"
          data={PHASES}
          value={role.activePhase}
          onChange={(e) => onChange({ activePhase: e.currentTarget.value as RolePhase })}
        />
        <NativeSelect
          label="Tool profile"
          data={TOOL_PROFILES}
          value={role.toolProfile}
          onChange={(e) => onChange({ toolProfile: e.currentTarget.value as ToolProfile })}
        />
        <NativeSelect
          label="If it finds problems"
          data={problemOptions}
          value={problem}
          onChange={(e) => {
            const value = e.currentTarget.value
            onChange(
              value === ASK_ME
                ? { onProblem: 'ask_me', handBackTo: null }
                : { onProblem: 'hand_back', handBackTo: value === PREVIOUS ? null : value }
            )
          }}
        />
        <Stack gap={6}>
          <UnstyledButton
            aria-expanded={modelsOpen}
            onClick={() => setModelsOpen((o) => !o)}
            style={{ fontSize: 'var(--mantine-font-size-sm)', fontWeight: 500 }}
          >
            <span aria-hidden>{modelsOpen ? '▼' : '▶'}</span> Model and effort (default: orchestrator decides)
          </UnstyledButton>
          <Collapse expanded={modelsOpen}>
            <Stack gap="sm">
              <NativeSelect
                label="Model"
                data={withCurrent(models, model, modelLabel)}
                value={model}
                onChange={(e) => onChange({ model: e.currentTarget.value === DEFAULT ? null : e.currentTarget.value })}
              />
              <NativeSelect
                label="Effort"
                data={withCurrent(EFFORTS, effort)}
                value={effort}
                onChange={(e) =>
                  onChange({ effort: e.currentTarget.value === DEFAULT ? null : (e.currentTarget.value as Effort) })
                }
              />
              <Text size="sm" c="dimmed">
                "Orchestrator decides" lets the orchestrator choose when it proposes a start. Otherwise Mainbus's
                defaults apply: {defaultsText()}.
              </Text>
            </Stack>
          </Collapse>
        </Stack>
        <Group mt="auto" pt="sm">
          <Button variant="default" disabled={!canRemove} onClick={onRemove}>
            Remove role
          </Button>
        </Group>
      </Stack>
    </Paper>
  )
}

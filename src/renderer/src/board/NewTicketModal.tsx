import { Alert, Button, Collapse, Group, Modal, NativeSelect, SegmentedControl, SimpleGrid, Stack, Text, Textarea, TextInput, UnstyledButton } from '@mantine/core'
import { DictationTextarea } from '../voice/DictationTextarea'
import { useEffect, useState, type ClipboardEvent, type FormEvent, type ReactElement } from 'react'
import type { NewAttachment } from '../../../shared/api'
import { openBlockers } from '../../../shared/dependencies'
import type { Blocker, LineupPreset, LineupRole, TicketKind } from '../../../shared/domain'
import { findPreset, presetRunSettings } from '../../../shared/runSettings'
import { invoke } from '../api'
import { PendingImages } from '../attachments/Attachments'
import { filesOf, readImages } from '../attachments/files'
import { showError } from '../notify'
import { showAgentError } from '../thread/agentError'
import { asOwnChange } from './ownChanges'
import { StartBlockedModal } from '../ticket/StartBlockedModal'
import { useMainbus } from '../store'
import { BlockedByPicker } from '../ticket/BlockedByPicker'

interface Props {
  opened: boolean
  onClose: () => void
}

/** One criterion per line; blank lines are dropped. */
export function splitCriteria(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

/** Comma separated; blanks are dropped. */
export function splitLabels(text: string): string[] {
  return text
    .split(',')
    .map((label) => label.trim())
    .filter((label) => label !== '')
}

type FieldKey = 'spec' | 'criteria' | 'labels' | 'preset' | 'blockedBy' | 'images' | 'column'

const WHO_HELP: Record<'agent' | 'human', string> = {
  agent: 'Agents work it through the lineup.',
  human: 'A task you do yourself; no agent starts on it.'
}
const WHAT_HELP: Record<TicketKind, string> = {
  change: "Agents change code on the ticket's own branch, for you to review.",
  investigate: 'Finds out and writes a report; changes no code.'
}

export function NewTicketModal({ opened, onClose }: Props): ReactElement {
  const refreshBoard = useMainbus((s) => s.refreshBoard)
  const workspaceName = useMainbus((s) => s.workspace?.name)
  const tickets = useMainbus((s) => s.tickets)
  const [title, setTitle] = useState('')
  const [intent, setIntent] = useState('')
  const [spec, setSpec] = useState('')
  const [criteria, setCriteria] = useState('')
  const [labels, setLabels] = useState('')
  const [column, setColumn] = useState<'backlog' | 'ready'>('backlog')
  const [kind, setKind] = useState<TicketKind>('change')
  /** Whose ticket it is: Me hides the run settings, since no agent works on it. */
  const [owner, setOwner] = useState<'agent' | 'human'>('agent')
  const [images, setImages] = useState<NewAttachment[]>([])
  const [blockedBy, setBlockedBy] = useState<string[]>([])
  const [saving, setSaving] = useState<'create' | 'start' | null>(null)
  const [presets, setPresets] = useState<LineupPreset[]>([])
  const [changeLineup, setChangeLineup] = useState<LineupRole[]>([])
  /** The chosen preset's name; '' means the lineup's defaults. */
  const [preset, setPreset] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [focusField, setFocusField] = useState<FieldKey | null>(null)
  /** Open blockers found by Create and start, waiting for the person's answer. */
  const [askBlockers, setAskBlockers] = useState<Blocker[] | null>(null)

  // Read on every opening, so presets edited in the settings show up. Without them the dialog works as before.
  useEffect(() => {
    if (!opened) return
    setMoreOpen(false)
    let cancelled = false
    Promise.all([invoke('preset.list'), invoke('lineup.get', 'change')]).then(
      ([listed, lineup]) => {
        if (cancelled) return
        setPresets(listed)
        setChangeLineup(lineup)
      },
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [opened])

  // A chip opens More options and then puts the cursor in its field.
  useEffect(() => {
    if (!focusField || !moreOpen) return
    const handle = setTimeout(() => {
      document.querySelector<HTMLElement>(`[data-new-ticket-field="${focusField}"] :is(input, textarea, select)`)?.focus()
      setFocusField(null)
    }, 0)
    return () => clearTimeout(handle)
  }, [focusField, moreOpen])

  const presetApplies = owner === 'agent' && kind === 'change' && presets.length > 0
  const chosenPreset = owner === 'agent' && kind === 'change' && preset !== '' ? findPreset(presets, preset) : undefined
  const presetNotices = chosenPreset ? presetRunSettings(chosenPreset, changeLineup).notices : []

  const canCreate = title.trim() !== '' && intent.trim() !== ''

  async function addImages(files: File[]): Promise<void> {
    const read = await readImages(files, images.length)
    if (read.length > 0) setImages((now) => [...now, ...read])
  }

  // A pasted image is added to the ticket's images; pasted text goes into the field as usual.
  function onPaste(e: ClipboardEvent): void {
    const files = filesOf(e.clipboardData)
    if (files.length === 0) return
    if (e.clipboardData.getData('text/plain') === '') e.preventDefault()
    void addImages(files)
  }

  function reset(): void {
    setTitle('')
    setIntent('')
    setSpec('')
    setCriteria('')
    setLabels('')
    setColumn('backlog')
    setKind('change')
    setOwner('agent')
    setPreset('')
    setImages([])
    setBlockedBy([])
    setMoreOpen(false)
  }

  function openBlockersChosen(): Blocker[] {
    return openBlockers(
      blockedBy.flatMap((id) => {
        const t = tickets.find((x) => x.id === id)
        if (!t || (t.manualColumn === 'done' && !t.outcome)) return []
        return [{ id: t.id, number: t.number, title: t.title, done: false, wontDo: t.outcome?.kind === 'wont_do', archived: false }]
      })
    )
  }

  async function submit(start: boolean, startAnyway = false): Promise<void> {
    if (!canCreate || saving) return
    if (start && !startAnyway) {
      const open = openBlockersChosen()
      if (open.length > 0) {
        setAskBlockers(open)
        return
      }
    }
    setSaving(start ? 'start' : 'create')
    let createdNumber = 0
    try {
      const created = await invoke('ticket.create', {
        title: title.trim(),
        // Verbatim: the intent is the user's own words, whitespace included.
        intent,
        spec,
        criteria: splitCriteria(criteria),
        labels: splitLabels(labels),
        column,
        kind,
        ...(owner === 'human' ? { owner } : {}),
        ...(chosenPreset ? { preset: chosenPreset.name } : {}),
        ...(blockedBy.length > 0 ? { blockedBy } : {}),
        ...(images.length > 0 ? { attachments: images } : {})
      })
      createdNumber = created.number
      reset()
      onClose()
      if (start) {
        try {
          await asOwnChange(created.id, () => invoke('agent.start', created.id, startAnyway ? { startAnyway: true } : undefined))
        } catch (err) {
          showAgentError(err, `Created #${created.number}, but could not start it`)
        }
      }
      // The board also refreshes on board.changed; a failure here is not a failed create.
      void refreshBoard().catch((err) => showError(err, 'Could not refresh the board'))
    } catch (err) {
      if (createdNumber === 0) showError(err, 'Could not create the ticket')
    } finally {
      setSaving(null)
    }
  }

  const noValue = (n: number): string => (n === 0 ? '' : `: ${n}`)
  const blockedNumbers = blockedBy.flatMap((id) => {
    const t = tickets.find((x) => x.id === id)
    return t ? [`#${t.number}`] : []
  })
  const presetLabel = chosenPreset ? chosenPreset.name : 'Lineup defaults'
  const criteriaCount = splitCriteria(criteria).length
  const labelList = splitLabels(labels).join(', ')
  const chips: { key: FieldKey; text: string; on: boolean }[] = [
    { key: 'spec', text: spec.trim() !== '' ? 'Spec: added' : 'Spec', on: spec.trim() !== '' },
    { key: 'criteria', text: `Acceptance criteria${noValue(criteriaCount)}`, on: criteriaCount > 0 },
    { key: 'labels', text: labelList !== '' ? `Labels: ${labelList}` : 'Labels', on: labelList !== '' },
    ...(presetApplies ? [{ key: 'preset' as const, text: `Run preset: ${presetLabel}`, on: chosenPreset !== undefined }] : []),
    { key: 'blockedBy', text: blockedNumbers.length > 0 ? `Blocked by ${blockedNumbers.join(', ')}` : 'Blocked by', on: blockedBy.length > 0 },
    { key: 'images', text: `Images${noValue(images.length)}`, on: images.length > 0 },
    { key: 'column', text: `Column: ${column === 'ready' ? 'Ready' : 'Backlog'}`, on: column === 'ready' }
  ]

  const field = (key: FieldKey, node: ReactElement | false): ReactElement | null =>
    node ? <div data-new-ticket-field={key}>{node}</div> : null

  return (
    <>
      <Modal opened={opened} onClose={onClose} title={workspaceName ? `New ticket in ${workspaceName}` : 'New ticket'} size="lg">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault()
            void submit(false)
          }}
          onPaste={onPaste}
        >
          <Stack gap="sm">
            <SimpleGrid cols={2} spacing="md">
              <Stack gap={4}>
                <Text id="new-ticket-who-label" size="sm" fw={500}>
                  Who does it
                </Text>
                <SegmentedControl
                  fullWidth
                  aria-labelledby="new-ticket-who-label"
                  aria-describedby="new-ticket-who-help"
                  value={owner}
                  onChange={(v) => setOwner(v as 'agent' | 'human')}
                  data={[
                    { value: 'agent', label: 'Agents' },
                    { value: 'human', label: 'Me' }
                  ]}
                />
                <Text id="new-ticket-who-help" size="xs" c="dimmed">
                  {WHO_HELP[owner]}
                </Text>
              </Stack>
              <Stack gap={4}>
                <Text id="new-ticket-what-label" size="sm" fw={500}>
                  What kind
                </Text>
                <SegmentedControl
                  fullWidth
                  aria-labelledby="new-ticket-what-label"
                  aria-describedby="new-ticket-what-help"
                  value={kind}
                  onChange={(v) => setKind(v as TicketKind)}
                  data={[
                    { value: 'change', label: 'Change' },
                    { value: 'investigate', label: 'Investigate' }
                  ]}
                />
                <Text id="new-ticket-what-help" size="xs" c="dimmed">
                  {WHAT_HELP[kind]}
                </Text>
              </Stack>
            </SimpleGrid>
            <TextInput label="Title" required data-autofocus placeholder="What needs doing" value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
            <DictationTextarea
              label="In your words"
              description="Kept exactly as you write it. Agents read this first."
              required
              autosize
              minRows={3}
              value={intent}
              onValueChange={setIntent}
            />
            <UnstyledButton
              type="button"
              onClick={() => setMoreOpen((o) => !o)}
              aria-expanded={moreOpen}
              aria-controls="new-ticket-more"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: 32, color: 'var(--mainbus-link)' }}
            >
              <span aria-hidden>{moreOpen ? '▾' : '▸'}</span>
              <Text size="sm" fw={500} inherit>
                More options
              </Text>
            </UnstyledButton>
            {!moreOpen && (
              <Group gap="xs" wrap="wrap">
                {chips.map((c) => (
                  <UnstyledButton
                    key={c.key}
                    type="button"
                    title={c.text}
                    onClick={() => {
                      setMoreOpen(true)
                      setFocusField(c.key)
                    }}
                    style={{
                      minHeight: 32,
                      padding: '0 12px',
                      borderRadius: 16,
                      fontSize: 13,
                      maxWidth: 260,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      border: `1px solid ${c.on ? 'var(--mainbus-link)' : 'var(--mantine-color-default-border)'}`,
                      color: c.on ? 'var(--mainbus-link)' : 'var(--mantine-color-text)'
                    }}
                  >
                    {c.text}
                  </UnstyledButton>
                ))}
              </Group>
            )}
            <Collapse
              expanded={moreOpen}
              keepMounted
              id="new-ticket-more"
              onTransitionEnd={() => {
                // A field focused while this section was still opening (the "Blocked by" chip) can end up below the
                // dialog's visible area, and nothing scrolls it back. Its list then stays hidden as detached.
                const active = document.activeElement
                if (moreOpen && active instanceof HTMLElement && document.getElementById('new-ticket-more')?.contains(active)) {
                  active.scrollIntoView({ block: 'nearest' })
                }
              }}
            >
              <Stack gap="sm">
                {field(
                  'spec',
                  <DictationTextarea
                    label="Spec"
                    description="Optional."
                    placeholder="Context the agent will need"
                    autosize
                    minRows={2}
                    value={spec}
                    onValueChange={setSpec}
                  />
                )}
                {field(
                  'criteria',
                  <Textarea
                    label="Acceptance criteria"
                    description="One per line."
                    placeholder="How you'll know it's done"
                    autosize
                    minRows={2}
                    value={criteria}
                    onChange={(e) => setCriteria(e.currentTarget.value)}
                  />
                )}
                {field(
                  'labels',
                  <TextInput label="Labels" description="Comma separated." value={labels} onChange={(e) => setLabels(e.currentTarget.value)} />
                )}
                {field(
                  'preset',
                  presetApplies && (
                    <NativeSelect
                      label="Preset"
                      description="Which roles run, and with which models."
                      data={[{ value: '', label: 'Lineup defaults' }, ...presets.map((p) => ({ value: p.name, label: p.name }))]}
                      value={preset}
                      onChange={(e) => setPreset(e.currentTarget.value)}
                    />
                  )
                )}
                {presetNotices.length > 0 && (
                  <Alert color="gray" variant="light" p="xs" title="Part of this preset doesn't fit the lineup">
                    <Stack gap={2}>
                      {presetNotices.map((n) => (
                        <Text key={n} size="sm">
                          {n}
                        </Text>
                      ))}
                    </Stack>
                  </Alert>
                )}
                {field('blockedBy', <BlockedByPicker value={blockedBy} onChange={setBlockedBy} />)}
                {field(
                  'images',
                  <PendingImages
                    images={images}
                    onAdd={(files) => void addImages(files)}
                    onRemove={(i) => setImages((now) => now.filter((_, j) => j !== i))}
                  />
                )}
                {field(
                  'column',
                  <NativeSelect
                    label="Column"
                    data={[
                      { value: 'backlog', label: 'Backlog' },
                      { value: 'ready', label: 'Ready' }
                    ]}
                    value={column}
                    onChange={(e) => setColumn(e.currentTarget.value as 'backlog' | 'ready')}
                  />
                )}
              </Stack>
            </Collapse>
            <Group justify="space-between" mt="xs" wrap="nowrap">
              <Text size="xs" c="dimmed">
                Tip: or just describe it to the orchestrator
              </Text>
              <Group gap="sm" wrap="nowrap">
                <Button type="submit" variant={owner === 'agent' ? 'default' : 'filled'} disabled={!canCreate} loading={saving === 'create'}>
                  Create
                </Button>
                {owner === 'agent' && (
                  <Button type="button" disabled={!canCreate} loading={saving === 'start'} onClick={() => void submit(true)}>
                    Create and start
                  </Button>
                )}
              </Group>
            </Group>
          </Stack>
        </form>
      </Modal>
      <StartBlockedModal
        opened={askBlockers !== null}
        open={askBlockers ?? []}
        onClose={() => setAskBlockers(null)}
        onStart={() => {
          setAskBlockers(null)
          void submit(true, true)
        }}
      />
    </>
  )
}

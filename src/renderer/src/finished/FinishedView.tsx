import { Anchor, Badge, Button, Checkbox, Group, Loader, Menu, Popover, Radio, SegmentedControl, Stack, Tabs, Text, TextInput, Title } from '@mantine/core'
import { useDebouncedValue, useHotkeys } from '@mantine/hooks'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { FinishedTicket } from '../../../shared/domain'
import { invoke } from '../api'
import { ArchiveOlderModal } from '../archive/ArchiveOlderModal'
import { OWNER_FILTERS } from '../board/ownerFilter'
import { PrLink } from '../board/TicketCard'
import { WontDoBadge } from '../board/WontDoBadge'
import { showError } from '../notify'
import { useMainbus, type FinishedTab } from '../store'
import targets from '../targets.module.css'
import classes from './FinishedView.module.css'
import { finishedDatesLabel, finishedRange, hasFinishedFilters, NO_FINISHED_FILTERS, type FinishedFilters } from './finishedRange'
import { groupByMonth } from './groupByMonth'

const PAGE = 50

/** "Nov 23", with the year when it isn't this year. */
function day(iso: string): string {
  const d = new Date(iso)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })
}

/** Where focus goes once a restored row is gone: the title of the row after it (or before it), else the search box. */
type FocusTarget = { row: string } | 'search'

const EMPTY: Record<FinishedTab, string> = {
  board: 'No Done tickets are on the board.',
  archived: 'Nothing is archived yet.',
  all: 'No finished tickets yet.'
}

/** A filter chip: a button that opens a short list of choices, the chosen one marked. */
function Chip<T extends string>({
  label,
  value,
  valueLabel,
  options,
  onChange
}: {
  label: string
  value: T
  valueLabel: string
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}): ReactElement {
  return (
    <Menu position="bottom-start" withinPortal>
      <Menu.Target>
        <Button variant="default" className={classes.chip} rightSection={<span aria-hidden>▾</span>}>
          {`${label}: ${valueLabel}`}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        {options.map((o) => (
          <Menu.Item key={o.value} onClick={() => onChange(o.value)} fw={o.value === value ? 700 : 400}>
            {`${o.value === value ? '✓ ' : ''}${o.label}`}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  )
}

/** The Finished chip: any time, the last 7 or 30 days, or two picked dates, in one popover. */
function DatesChip({ filters, onChange }: { filters: FinishedFilters; onChange: (f: FinishedFilters) => void }): ReactElement {
  const [opened, setOpened] = useState(false)
  const picked = typeof filters.dates === 'object' ? filters.dates : { from: '', to: '' }
  const [from, setFrom] = useState(picked.from)
  const [to, setTo] = useState(picked.to)
  const current = typeof filters.dates === 'object' ? '' : filters.dates
  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" withinPortal>
      <Popover.Target>
        <Button
          variant="default"
          className={classes.chip}
          rightSection={<span aria-hidden>▾</span>}
          onClick={() => {
            setFrom(picked.from)
            setTo(picked.to)
            setOpened((o) => !o)
          }}
        >
          {`Finished: ${finishedDatesLabel(filters.dates)}`}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="sm">
          <Radio.Group
            label="Finished"
            value={current}
            onChange={(v) => {
              onChange({ ...filters, dates: v as 'any' | '7d' | '30d' })
              setOpened(false)
            }}
          >
            <Stack gap={0}>
              <Radio value="any" label="Any time" classNames={{ root: targets.choice, label: targets.choiceLabel, radio: targets.radioBox }} />
              <Radio value="7d" label="Last 7 days" classNames={{ root: targets.choice, label: targets.choiceLabel, radio: targets.radioBox }} />
              <Radio value="30d" label="Last 30 days" classNames={{ root: targets.choice, label: targets.choiceLabel, radio: targets.radioBox }} />
            </Stack>
          </Radio.Group>
          <Group gap="xs" align="flex-end" wrap="nowrap">
            <TextInput type="date" label="From" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
            <TextInput type="date" label="To" value={to} onChange={(e) => setTo(e.currentTarget.value)} />
          </Group>
          <Button
            disabled={from === '' && to === ''}
            onClick={() => {
              onChange({ ...filters, dates: { from, to } })
              setOpened(false)
            }}
          >
            Apply dates
          </Button>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  )
}

/**
 * The workspace's Done tickets, on the board or archived, newest finished first, grouped by the month they finished:
 * tabs for the two, a filter row, and Restore for archived tickets (one, or several through the checkboxes).
 */
export function FinishedView(): ReactElement {
  const workspace = useMainbus((s) => s.workspace)
  const archivedCount = useMainbus((s) => s.archivedCount)
  const onBoardCount = useMainbus((s) => s.tickets.filter((t) => t.state.column === 'done').length)
  const tab = useMainbus((s) => s.finishedTab)
  const query = useMainbus((s) => s.finishedQuery)
  const filters = useMainbus((s) => s.finishedFilters)
  const setFinished = useMainbus((s) => s.setFinished)
  const closeFinished = useMainbus((s) => s.closeFinished)
  const openTicket = useMainbus((s) => s.openTicket)

  const [debounced] = useDebouncedValue(query.trim(), 200)
  const [rows, setRows] = useState<FinishedTicket[]>([])
  const [total, setTotal] = useState(0)
  const [labels, setLabels] = useState<string[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [archiveOlderOpen, setArchiveOlderOpen] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const pendingFocus = useRef<FocusTarget | null>(null)
  // The counts the store held when the list was read: a change to them we didn't make (a ticket archived meanwhile) re-reads.
  const known = useRef({ board: onBoardCount, archived: archivedCount })
  const generation = useRef(0)

  const filterKey = JSON.stringify(filters)
  const opts = useMemo(() => {
    const f = JSON.parse(filterKey) as FinishedFilters
    return {
      scope: tab,
      ...(debounced !== '' ? { query: debounced } : {}),
      ...(f.owner !== 'all' ? { owner: f.owner } : {}),
      ...(f.outcome !== 'any' ? { outcome: f.outcome } : {}),
      ...(f.kind !== 'any' ? { kind: f.kind } : {}),
      ...(f.label !== null ? { label: f.label } : {}),
      ...finishedRange(f.dates)
    }
  }, [tab, debounced, filterKey])

  const read = useCallback(async (): Promise<void> => {
    const mine = ++generation.current
    try {
      const page = await invoke('finished.list', { ...opts, limit: PAGE })
      if (mine !== generation.current) return
      const s = useMainbus.getState()
      known.current = { board: s.tickets.filter((t) => t.state.column === 'done').length, archived: s.archivedCount }
      setRows(page.tickets)
      setTotal(page.total)
      setLabels(page.labels)
      setSelected((sel) => new Set(page.tickets.filter((t) => sel.has(t.id)).map((t) => t.id)))
      setLoaded(true)
    } catch (err) {
      if (mine === generation.current) {
        setLoaded(true)
        showError(err, 'Could not read finished tickets')
      }
    }
  }, [opts])

  useEffect(() => {
    void read()
  }, [read])

  useEffect(() => {
    if (onBoardCount !== known.current.board || archivedCount !== known.current.archived) void read()
  }, [onBoardCount, archivedCount, read])

  // Arrived from the board: say where we are.
  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  // After a restore the row may be gone; focus must not fall to the page.
  useEffect(() => {
    const target = pendingFocus.current
    if (target === null) return
    pendingFocus.current = null
    const el =
      target === 'search' ? searchRef.current : document.querySelector<HTMLElement>(`[data-finished-open="${CSS.escape(target.row)}"]`)
    ;(el ?? searchRef.current)?.focus()
  }, [rows])

  useHotkeys([
    ['mod+K', () => searchRef.current?.focus()],
    ['/', () => searchRef.current?.focus()]
  ])

  const groups = useMemo(() => groupByMonth(rows), [rows])
  const archivedSelected = rows.filter((t) => selected.has(t.id) && t.archivedAt !== null)
  const filtering = debounced !== '' || hasFinishedFilters(filters)

  async function loadMore(): Promise<void> {
    const last = rows[rows.length - 1]
    if (!last || loadingMore) return
    setLoadingMore(true)
    const mine = generation.current
    try {
      const page = await invoke('finished.list', { ...opts, before: { finishedAt: last.finishedAt, number: last.number }, limit: PAGE })
      if (mine !== generation.current) return
      setRows((r) => [...r, ...page.tickets.filter((t) => !r.some((x) => x.id === t.id))])
      setTotal(page.total)
    } catch (err) {
      showError(err, 'Could not read more finished tickets')
    } finally {
      setLoadingMore(false)
    }
  }

  async function restore(ids: string[]): Promise<void> {
    if (ids.length === 0 || restoring) return
    setRestoring(true)
    const restored = new Set(ids)
    const names = rows.filter((t) => restored.has(t.id))
    // On the Archived tab the rows leave: focus the next one standing, else the one before, else the search box.
    // Anywhere else they stay (no longer archived), so focus goes to the row's own title.
    const leaving = tab === 'archived'
    const lastIndex = Math.max(...names.map((t) => rows.indexOf(t)))
    const next = rows.slice(lastIndex + 1).find((t) => !restored.has(t.id)) ?? [...rows].reverse().find((t) => !restored.has(t.id))
    try {
      await invoke('ticket.unarchive', ids)
    } catch (err) {
      showError(err, ids.length === 1 ? "Can't restore this ticket" : "Can't restore these tickets")
      setRestoring(false)
      return
    }
    pendingFocus.current = leaving ? (next ? { row: next.id } : 'search') : { row: names[0]!.id }
    // The counts the board is about to report: this list already shows them, so it needn't be read again.
    const s = useMainbus.getState()
    known.current = { board: s.tickets.filter((t) => t.state.column === 'done').length + (s.tickets.some((t) => restored.has(t.id)) ? 0 : ids.length), archived: Math.max(0, s.archivedCount - ids.length) }
    if (leaving) {
      setRows((r) => r.filter((t) => !restored.has(t.id)))
      setTotal((n) => Math.max(0, n - ids.length))
    } else {
      setRows((r) => r.map((t) => (restored.has(t.id) ? { ...t, archivedAt: null } : t)))
    }
    setSelected((sel) => new Set([...sel].filter((id) => !restored.has(id))))
    const first = names[0]
    s.announce(ids.length === 1 && first ? `Restored #${first.number} ${first.title} to the board` : `Restored ${ids.length} tickets to the board`)
    setRestoring(false)
    await useMainbus.getState().refreshBoard()
    // The board's answer is the new truth: our own change is not news.
    const after = useMainbus.getState()
    known.current = { board: after.tickets.filter((t) => t.state.column === 'done').length, archived: after.archivedCount }
  }

  function toggle(id: string, on: boolean): void {
    setSelected((sel) => {
      const next = new Set(sel)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const setFilters = (f: FinishedFilters): void => setFinished({ filters: f })

  return (
    <Stack gap="md" px="md" py="md">
      <ArchiveOlderModal opened={archiveOlderOpen} onClose={() => setArchiveOlderOpen(false)} />
      <Anchor component="button" type="button" size="sm" onClick={closeFinished} style={{ alignSelf: 'flex-start' }}>
        {`← ${workspace?.name ?? 'Workspace'} board`}
      </Anchor>
      <Group justify="space-between" align="center">
        <Title order={2} fz={22} fw={700} tabIndex={-1} ref={headingRef} style={{ outline: 'none' }}>
          Finished tickets
        </Title>
        <Button variant="default" data-archive-older-button onClick={() => setArchiveOlderOpen(true)}>
          Archive older…
        </Button>
      </Group>

      <Tabs value={tab} onChange={(v) => v && setFinished({ tab: v as FinishedTab })}>
        <Tabs.List>
          <Tabs.Tab value="board" classNames={{ tab: targets.tab }}>{`On the board ${onBoardCount}`}</Tabs.Tab>
          <Tabs.Tab value="archived" classNames={{ tab: targets.tab }}>{`Archived ${archivedCount}`}</Tabs.Tab>
          <Tabs.Tab value="all" classNames={{ tab: targets.tab }}>All</Tabs.Tab>
        </Tabs.List>
      </Tabs>

      <Group gap="md" align="center" data-testid="finished-filter-row">
        <TextInput
          ref={searchRef}
          aria-label="Search finished tickets"
          placeholder="Search finished tickets"
          value={query}
          w={280}
          classNames={{ wrapper: targets.compactFieldWrapper, input: targets.compactField }}
          onChange={(e) => setFinished({ query: e.currentTarget.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setFinished({ query: '' })
          }}
        />
        <SegmentedControl
          aria-label="Show tickets"
          size="md"
          classNames={{ root: targets.compactSegmentedRoot, label: targets.compactSegmentedLabel }}
          styles={{ root: { padding: 0 } }}
          value={filters.owner}
          onChange={(v) => setFilters({ ...filters, owner: v as FinishedFilters['owner'] })}
          data={OWNER_FILTERS}
        />
        <Chip
          label="Outcome"
          value={filters.outcome}
          valueLabel={{ any: 'any', done: 'Done', wont_do: "Won't do" }[filters.outcome]}
          options={[
            { value: 'any', label: 'Any' },
            { value: 'done', label: 'Done' },
            { value: 'wont_do', label: "Won't do" }
          ]}
          onChange={(outcome) => setFilters({ ...filters, outcome })}
        />
        <Chip
          label="Kind"
          value={filters.kind}
          valueLabel={{ any: 'any', change: 'Change', investigate: 'Investigate' }[filters.kind]}
          options={[
            { value: 'any', label: 'Any' },
            { value: 'change', label: 'Change' },
            { value: 'investigate', label: 'Investigate' }
          ]}
          onChange={(kind) => setFilters({ ...filters, kind })}
        />
        {(labels.length > 0 || filters.label !== null) && (
          <Chip
            label="Label"
            value={filters.label ?? ''}
            valueLabel={filters.label ?? 'any'}
            options={[{ value: '', label: 'Any' }, ...labels.map((l) => ({ value: l, label: l }))]}
            onChange={(label) => setFilters({ ...filters, label: label === '' ? null : label })}
          />
        )}
        <DatesChip filters={filters} onChange={setFilters} />
      </Group>

      <Text size="xs" c="dimmed">
        Archived tickets still count as done for blockers and usage
      </Text>

      {archivedSelected.length > 0 || selected.size > 0 ? (
        <Group gap="sm" p="xs" style={{ border: '1px solid var(--mainbus-border)', borderRadius: 'var(--mantine-radius-sm)', background: 'var(--mainbus-surface)' }}>
          <Text size="sm" fw={600}>{`${selected.size} selected`}</Text>
          {archivedSelected.length > 0 && (
            <Button variant="default" disabled={restoring} onClick={() => void restore(archivedSelected.map((t) => t.id))}>
              Restore to board
            </Button>
          )}
          <Button
            variant="subtle"
            onClick={() => {
              setSelected(new Set())
              const first = document.querySelector<HTMLElement>('[data-finished-row] input[type="checkbox"]')
              ;(first ?? searchRef.current)?.focus()
            }}
          >
            Clear
          </Button>
        </Group>
      ) : null}

      <Text size="sm" c="dimmed" role="status">
        {loaded ? (total === 0 ? '' : `Showing ${rows.length} of ${total}`) : ''}
      </Text>

      {!loaded ? (
        <Loader size="sm" aria-label="Loading finished tickets" />
      ) : rows.length === 0 ? (
        filtering ? (
          <Group gap="sm">
            <Text>No finished tickets match.</Text>
            <Button
              variant="default"
              onClick={() => {
                setFinished({ query: '', filters: NO_FINISHED_FILTERS })
              }}
            >
              Clear filters
            </Button>
          </Group>
        ) : (
          <Text>{EMPTY[tab]}</Text>
        )
      ) : (
        groups.map((g) => (
          <Stack key={g.key} gap="xs" component="section" aria-labelledby={`finished-month-${g.key}`}>
            <Title order={3} fz={15} fw={700} id={`finished-month-${g.key}`}>
              {`Finished in ${g.heading}`}
            </Title>
            <Stack gap={2} component="ul" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {g.tickets.map((t) => (
                <Group key={t.id} component="li" data-finished-row className={classes.row} gap="sm" wrap="nowrap" align="center">
                  <Checkbox
                    aria-label={`Select #${t.number} ${t.title}`}
                    checked={selected.has(t.id)}
                    onChange={(e) => toggle(t.id, e.currentTarget.checked)}
                  />
                  {t.outcome ? (
                    <WontDoBadge />
                  ) : (
                    <Badge variant="outline" size="sm" radius="sm" tt="none" styles={{ root: { color: 'var(--mainbus-success)', borderColor: 'var(--mainbus-success)' } }}>
                      <span aria-hidden>✓ </span>
                      <span>Done</span>
                    </Badge>
                  )}
                  <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                    <Anchor
                      component="button"
                      type="button"
                      size="sm"
                      data-finished-open={t.id}
                      title={t.outcome?.reason ?? undefined}
                      onClick={() => openTicket(t.id)}
                      style={{ textAlign: 'start', minHeight: 32 }}
                    >
                      {`#${t.number} ${t.title}`}
                    </Anchor>
                    {t.labels.length > 0 && (
                      <Text size="xs" c="dimmed">
                        {t.labels.join(' · ')}
                      </Text>
                    )}
                  </Stack>
                  {t.pr ? (
                    <PrLink pr={t.pr} />
                  ) : (
                    <Text size="xs" c="dimmed">
                      no PR
                    </Text>
                  )}
                  <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                    {day(t.finishedAt)}
                  </Text>
                  <div className={classes.slot} data-finished-action-slot>
                    {t.archivedAt !== null && (
                      <Button
                        className={classes.restore}
                        size="compact-md"
                        variant="default"
                        disabled={restoring}
                        aria-label={`Restore #${t.number} ${t.title}`}
                        onClick={() => void restore([t.id])}
                      >
                        Restore
                      </Button>
                    )}
                  </div>
                </Group>
              ))}
            </Stack>
          </Stack>
        ))
      )}

      {loaded && rows.length < total && (
        <Anchor component="button" type="button" size="sm" w="fit-content" disabled={loadingMore} onClick={() => void loadMore()}>
          {`Show ${Math.min(PAGE, total - rows.length)} more`}
        </Anchor>
      )}
    </Stack>
  )
}

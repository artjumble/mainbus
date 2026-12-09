import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expectNoAxeViolations, makeDecision, makeTicket, renderWithMantine } from '../test-utils'
import { TicketCard } from './TicketCard'

test('TicketCard shows the title and a meta line with the number and kind, and no chips', () => {
  const ticket = makeTicket({ number: 7, title: 'Add the thing' }, { column: 'in_progress', phase: 'implementing', agentStatus: 'working' })
  const { container } = renderWithMantine(<TicketCard ticket={ticket} onOpen={() => {}} />)
  expect(screen.getByText('Add the thing')).toBeInTheDocument()
  expect(container.querySelector('[data-card-meta]')).toHaveTextContent('#7 · Change · Implementing')
  expect(container.querySelector('[data-phase-chip]')).toBeNull()
  expect(container.textContent).not.toMatch(/model|effort|token|usage|cost|\$\d/i)
  expect(screen.queryByText(/\bmins?\b|\btime\b/i)).not.toBeInTheDocument()
})

test('a ticket with saved run settings shows nothing about them on its card', () => {
  const saved = { excludedRoleIds: ['p'], roles: {}, extraInstructions: null, roleNames: { p: 'Planner' } }
  renderWithMantine(<TicketCard ticket={makeTicket({ runSettings: saved })} onOpen={() => {}} />)
  expect(screen.queryByText(/Custom run|Own run settings/)).not.toBeInTheDocument()
})

test('a card paused by the usage limit shows Paused and the reason', () => {
  const ticket = makeTicket(
    {},
    { column: 'in_progress', phase: 'implementing', agentStatus: 'paused', pausedByLimit: true, summary: 'Usage limit; resumes at 14:00' }
  )
  renderWithMantine(<TicketCard ticket={ticket} onOpen={() => {}} />)
  expect(screen.getByText('Paused')).toBeInTheDocument()
  expect(screen.getByText('Usage limit; resumes at 14:00')).toBeInTheDocument()
})

test('a ticket whose only open decisions are deferred shows a grey Waiting on you · until chip', () => {
  const until = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  const ticket = makeTicket({}, { column: 'in_progress', phase: 'waiting_on_you', agentStatus: 'waiting_on_you', deferredUntil: until })
  renderWithMantine(<TicketCard ticket={ticket} onOpen={() => {}} />)
  expect(screen.getByText(/^Waiting on you · until /)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Answer' })).not.toBeInTheDocument()
})

test.each([
  ['not_started', null],
  ['implementing', 'Implementing'],
  ['ready_for_review', null],
  ['done', null],
  ['planning', 'Planning'],
  ['testing', 'Testing'],
  ['reviewing', 'Reviewing']
] as const)('the %s phase reads %s on the meta line', (phase, label) => {
  const working = phase === 'planning' || phase === 'implementing' || phase === 'testing' || phase === 'reviewing'
  const { container } = renderWithMantine(
    <TicketCard ticket={makeTicket({ number: 4 }, { phase, column: working ? 'in_progress' : 'backlog', agentStatus: working ? 'working' : null })} onOpen={() => {}} />
  )
  expect(container.querySelector('[data-card-meta]')).toHaveTextContent(label === null ? /^#4 · Change$/ : `#4 · Change · ${label}`)
})

test('a ticket in Needs you reads Waiting on you, in the attention color', () => {
  const { container } = renderWithMantine(<TicketCard ticket={makeTicket({}, { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' })} onOpen={() => {}} />)
  const phrase = container.querySelector<HTMLElement>('[data-card-phrase]')!
  expect(phrase).toHaveTextContent('Waiting on you')
})

test('a pending permission says so; a question reads as waiting on you', () => {
  const permission = makeTicket({ pendingDecisions: [makeDecision({ kind: 'permission' })] }, { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' })
  const { unmount } = renderWithMantine(<TicketCard ticket={permission} onOpen={() => {}} />)
  expect(screen.getByText('Waiting for your permission')).toBeInTheDocument()
  unmount()
  const question = makeTicket({ pendingDecisions: [makeDecision({ kind: 'question' })] }, { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' })
  renderWithMantine(<TicketCard ticket={question} onOpen={() => {}} />)
  expect(screen.getByText(/asking you$|^Waiting on you$/)).toBeInTheDocument()
})

test('a blocked ticket shows a lock and "Waits on #n", with a dashed border', () => {
  const blocker = { id: 'b1', number: 3, title: 'Other', done: false } as never
  const { container } = renderWithMantine(<TicketCard ticket={makeTicket({ number: 4, blockedBy: [blocker] })} onOpen={() => {}} />)
  expect(container.querySelector('[data-card-meta]')).toHaveTextContent('#4 · Change · Waits on #3')
  expect(container.querySelector('[data-card-phrase] svg[aria-hidden="true"]')).not.toBeNull()
  expect(container.querySelector<HTMLElement>('[data-ticket-card]')!.style.border).toContain('dashed')
})

test('a ticket never shows a Not started or Ready for review chip', () => {
  const { container } = renderWithMantine(<TicketCard ticket={makeTicket({}, { phase: 'ready_for_review', column: 'review' })} onOpen={() => {}} />)
  expect(container.textContent).not.toMatch(/Not started|Ready for review/)
})

test('a queued agent shows its place on the meta line; a working one does not', () => {
  const queued = makeTicket({}, { column: 'in_progress', phase: 'implementing', agentStatus: 'queued', queuePosition: 2 })
  const { unmount } = renderWithMantine(<TicketCard ticket={queued} onOpen={() => {}} />)
  expect(screen.getByText('Queued · 2nd')).toBeInTheDocument()
  unmount()
  const working = makeTicket({}, { column: 'in_progress', phase: 'implementing', agentStatus: 'working' })
  renderWithMantine(<TicketCard ticket={working} onOpen={() => {}} />)
  expect(screen.queryByText(/Queued/)).not.toBeInTheDocument()
})

test('a role the user paused reads Paused; another pause reads the phase', () => {
  const paused = makeTicket({}, { column: 'in_progress', phase: 'implementing', agentStatus: 'paused', pausedByUser: true })
  const { unmount } = renderWithMantine(<TicketCard ticket={paused} onOpen={() => {}} />)
  expect(screen.getByText('Paused')).toBeInTheDocument()
  unmount()
  const other = makeTicket({}, { column: 'in_progress', phase: 'implementing', agentStatus: 'paused', canContinue: true })
  renderWithMantine(<TicketCard ticket={other} onOpen={() => {}} />)
  expect(screen.queryByText('Paused')).not.toBeInTheDocument()
})

test('the summary shows only for a Needs you card', () => {
  const needsYou = makeTicket({}, { column: 'needs_you', phase: 'waiting_on_you', summary: 'Which database?' })
  const review = makeTicket({}, { column: 'review', phase: 'ready_for_review', summary: 'Should stay hidden' })
  const { unmount } = renderWithMantine(<TicketCard ticket={needsYou} onOpen={() => {}} />)
  expect(screen.getByText('Which database?')).toBeInTheDocument()
  unmount()
  renderWithMantine(<TicketCard ticket={review} onOpen={() => {}} />)
  expect(screen.queryByText('Should stay hidden')).not.toBeInTheDocument()
})

test('the title button opens the ticket by click, Enter and Space, once each', async () => {
  const onOpen = vi.fn()
  const ticket = makeTicket({ title: 'Open me' })
  renderWithMantine(<TicketCard ticket={ticket} onOpen={onOpen} />)
  const title = screen.getByRole('button', { name: 'Open me' })
  await userEvent.click(title)
  expect(onOpen).toHaveBeenCalledTimes(1)
  expect(onOpen).toHaveBeenCalledWith(ticket.id)
  title.focus()
  await userEvent.keyboard('{Enter}')
  expect(onOpen).toHaveBeenCalledTimes(2)
  await userEvent.keyboard(' ')
  expect(onOpen).toHaveBeenCalledTimes(3)
})

test('a click on the empty area of the card opens the ticket', async () => {
  const onOpen = vi.fn()
  const ticket = makeTicket({ number: 9, title: 'Open me' })
  renderWithMantine(<TicketCard ticket={ticket} onOpen={onOpen} />)
  await userEvent.click(screen.getByText('#9 · Change'))
  expect(onOpen).toHaveBeenCalledWith(ticket.id)
})

test('the card is not itself a button: the title is the only tab stop, and no button contains another control', () => {
  const ticket = makeTicket(
    { title: 'Open me', pr: { url: 'https://github.com/o/r/pull/12', number: 12 }, pendingDecisions: [makeDecision()] },
    { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' }
  )
  renderWithMantine(<TicketCard ticket={ticket} onOpen={() => {}} />)
  const buttons = screen.getAllByRole('button')
  expect(buttons.map((b) => b.textContent)).toEqual(['Open me', 'Answer'])
  for (const b of buttons) expect(b.querySelector('button, a, [role="button"], [tabindex]')).toBeNull()
  expect(screen.getByRole('button', { name: 'Open me' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'PR #12' })).toBeInTheDocument()
})

test('a card shows no agent badge, even for a ticket an agent filed', () => {
  const ticket = makeTicket({
    title: 'Filed by codex',
    intent: [{ text: 'words', at: '2026-10-30T00:00:00.000Z', source: { kind: 'agent', agent: 'codex', cwd: '/home/me/tools' } }]
  })
  renderWithMantine(<TicketCard ticket={ticket} onOpen={() => {}} />)
  expect(screen.queryByText(/\(reported\)/)).not.toBeInTheDocument()
})

test("the user's own tickets show no agent badge", () => {
  renderWithMantine(<TicketCard ticket={makeTicket({ title: 'Mine' })} onOpen={() => {}} />)
  expect(screen.queryByText(/\(reported\)/)).not.toBeInTheDocument()
})

test('a ticket with a pull request links to it, and clicking the link does not open the ticket', async () => {
  const onOpen = vi.fn()
  const ticket = makeTicket({ pr: { url: 'https://github.com/o/r/pull/12', number: 12 } }, { column: 'review' })
  renderWithMantine(<TicketCard ticket={ticket} onOpen={onOpen} />)
  const link = screen.getByRole('link', { name: 'PR #12' })
  expect(link).toHaveAttribute('href', 'https://github.com/o/r/pull/12')
  expect(link).toHaveAttribute('target', '_blank')
  link.addEventListener('click', (e) => e.preventDefault())
  await userEvent.click(link)
  expect(onOpen).not.toHaveBeenCalled()
})

test('a ticket with no pull request shows no PR link', () => {
  renderWithMantine(<TicketCard ticket={makeTicket()} onOpen={() => {}} />)
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
})

test('the meta line names the kind: Investigate or Change', () => {
  const { rerender, container } = renderWithMantine(<TicketCard ticket={makeTicket({ number: 2, kind: 'investigate' })} onOpen={() => {}} />)
  expect(container.querySelector('[data-card-meta]')).toHaveTextContent('#2 · Investigate')
  rerender(<TicketCard ticket={makeTicket({ number: 2 })} onOpen={() => {}} />)
  expect(container.querySelector('[data-card-meta]')).toHaveTextContent('#2 · Change')
})

describe('the recently changed outline', () => {
  const ticket = (): ReturnType<typeof makeTicket> => makeTicket({}, { column: 'in_progress', phase: 'implementing' })
  const mockMotion = (reduce: boolean): void => {
    window.matchMedia = ((query: string) => ({
      matches: reduce && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null
    })) as unknown as typeof window.matchMedia
  }
  const outlined = (): string | null =>
    screen.getByText('Implementing').closest('[data-ticket-card]')?.getAttribute('data-recently-changed') ?? null

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('a change fades out after about 4 seconds', () => {
    mockMotion(false)
    renderWithMantine(<TicketCard ticket={ticket()} changedAt={Date.now()} onOpen={() => {}} />)
    expect(outlined()).toBe('fade')
    act(() => void vi.advanceTimersByTime(3900))
    expect(outlined()).toBe('fade')
    act(() => void vi.advanceTimersByTime(200))
    expect(outlined()).toBeNull()
  })

  test('with reduced motion there is no fade, just a short outline', async () => {
    mockMotion(true)
    renderWithMantine(<TicketCard ticket={ticket()} changedAt={Date.now()} onOpen={() => {}} />)
    await vi.waitFor(() => expect(outlined()).toBe('still'))
    act(() => void vi.advanceTimersByTime(1300))
    expect(outlined()).toBeNull()
  })

  test('a card with no recent change has no outline, and an old one is not outlined', () => {
    mockMotion(false)
    const { rerender } = renderWithMantine(<TicketCard ticket={ticket()} onOpen={() => {}} />)
    expect(outlined()).toBeNull()
    rerender(<TicketCard ticket={ticket()} changedAt={Date.now() - 10_000} onOpen={() => {}} />)
    expect(outlined()).toBeNull()
  })
})

describe('accessibility', () => {
  test('a card with every chip has no axe violations', async () => {
    const ticket = makeTicket(
      {
        kind: 'investigate',
        hold: { id: 'h1', targetKind: 'ticket', targetId: 't', reason: 'Waiting on a design', until: null, createdAt: '2026-10-30T00:00:00.000Z' } as never,
        pr: { number: 12, url: 'https://github.com/o/r/pull/12' } as never,
        intent: [{ text: 'words', at: '2026-10-30T00:00:00.000Z', source: { kind: 'agent', agent: 'codex', cwd: '/home/me/tools' } }]
      },
      { column: 'in_progress', phase: 'implementing', agentStatus: 'queued', queuePosition: 2, pausedByUser: true }
    )
    renderWithMantine(<TicketCard ticket={ticket} cleaningUp onOpen={() => {}} handle={<button type="button">Move ticket #1</button>} />)
    await expectNoAxeViolations()
  })

  test('a Needs you card with its Answer control has no axe violations, closed or open', async () => {
    const ticket = makeTicket(
      { pendingDecisions: [makeDecision({ recommended: 1 })] },
      { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you', summary: 'Which database?' }
    )
    renderWithMantine(<TicketCard ticket={ticket} onOpen={() => {}} />)
    await expectNoAxeViolations()
    await userEvent.click(screen.getByRole('button', { name: 'Answer' }))
    await screen.findByRole('radio', { name: 'SQLite' })
    await expectNoAxeViolations()
  })
})

test('a failed card reads "✕ Failed in Testing" with a solid strong border; a Needs you card has the attention border', () => {
  const failed = renderWithMantine(<TicketCard ticket={makeTicket({}, { column: 'needs_you', phase: 'testing', agentStatus: 'failed' })} onOpen={() => {}} />)
  expect(failed.container.querySelector('[data-card-phrase]')).toHaveTextContent('✕ Failed in Testing')
  expect(failed.container.querySelector<HTMLElement>('[data-ticket-card]')!.style.border).not.toContain('dashed')
  failed.unmount()
  const needs = renderWithMantine(<TicketCard ticket={makeTicket({}, { column: 'needs_you', phase: 'waiting_on_you', agentStatus: 'waiting_on_you' })} onOpen={() => {}} />)
  expect(needs.container.querySelector<HTMLElement>('[data-ticket-card]')!.style.border).toContain('attention-border')
})

test('the handle shares the title\'s row, with a gap that keeps the two hit areas apart', async () => {
  const onOpen = vi.fn()
  const ticket = makeTicket({ number: 61, title: 'A very long title '.repeat(12) })
  renderWithMantine(<TicketCard ticket={ticket} onOpen={onOpen} handle={<button aria-label="Move ticket #61">⠿</button>} />)
  const title = screen.getByText(/A very long title/).closest('button')!
  const row = title.parentElement!
  expect(row).toContainElement(screen.getByRole('button', { name: 'Move ticket #61' }))
  await userEvent.click(title)
  expect(onOpen).toHaveBeenCalledWith(ticket.id)
})

test('a ticket whose folder is being set up reads Setting up…; others do not', () => {
  const setting = makeTicket({}, { column: 'in_progress', phase: 'implementing', agentStatus: 'working', settingUp: true })
  const { unmount } = renderWithMantine(<TicketCard ticket={setting} onOpen={() => {}} />)
  expect(screen.getByText('Setting up…')).toBeInTheDocument()
  unmount()
  const working = makeTicket({}, { column: 'in_progress', phase: 'implementing', agentStatus: 'working' })
  renderWithMantine(<TicketCard ticket={working} onOpen={() => {}} />)
  expect(screen.queryByText('Setting up…')).not.toBeInTheDocument()
})

describe('a ticket the user owns', () => {
  const yours = (overrides = {}): ReturnType<typeof makeTicket> =>
    makeTicket({ number: 61, title: 'Write the post', owner: 'human', ...overrides }, { column: 'ready', phase: 'not_started', agentStatus: null })

  test('reads "Yours to do" in the human color, with an accent and the name "#N, yours: Title"', () => {
    const { container } = renderWithMantine(<TicketCard ticket={yours()} onOpen={() => {}} />)
    expect(container.querySelector('[data-card-phrase]')).toHaveTextContent('Yours to do')
    expect(container.querySelector('[data-you-badge]')).toBeNull()
    expect(screen.getByRole('button', { name: /^#61, yours:\s*Write the post$/ })).toBeInTheDocument()
    expect(container.querySelector<HTMLElement>('[data-ticket-card]')!.dataset.owner).toBe('human')
  })

  test('shows no agent-only phrase; a blocker still shows', () => {
    const saved = { excludedRoleIds: ['p'], roles: {}, extraInstructions: null, roleNames: { p: 'Planner' } }
    const stuck = { reason: 'loop', since: '2026-10-30T00:00:00.000Z' } as never
    const blocker = { id: 'b1', number: 3, title: 'Other', done: false } as never
    const { container, unmount } = renderWithMantine(<TicketCard ticket={yours({ runSettings: saved, stuck })} onOpen={() => {}} />)
    expect(container.querySelector('[data-card-meta]')).toHaveTextContent('Yours to do')
    expect(screen.queryByText(/Looks stuck|Custom run/)).not.toBeInTheDocument()
    unmount()
    renderWithMantine(<TicketCard ticket={yours({ blockedBy: [blocker] })} onOpen={() => {}} />)
    expect(screen.getByText(/Waits on #3/)).toBeInTheDocument()
  })

  test('an agent ticket has no badge, no accent, and its plain name', () => {
    const { container } = renderWithMantine(<TicketCard ticket={makeTicket({ title: 'Plain' })} onOpen={() => {}} />)
    expect(container.querySelector('[data-you-badge]')).toBeNull()
    expect(container.querySelector<HTMLElement>('[data-ticket-card]')!.dataset.owner).toBeUndefined()
    expect(screen.getByRole('button', { name: 'Plain' })).toBeInTheDocument()
  })
})

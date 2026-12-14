import { beforeEach, describe, expect, test } from 'vitest'
import type { AppNavigation, BoardTicket, EngineEvent } from '../../shared/api'
import type { WhenClosed, Workspace } from '../../shared/domain'
import { QUIT_GRACE_MS, TrayController, type MenuEntry } from './controller'
import { ticket } from './fixtures'
import { recordingNotifier, recordTrayView } from './recording'

const ws = (id: string): Workspace => ({ id, name: `repo-${id}`, repoPath: `/r/${id}`, baseBranch: 'main', slug: id, openPrOnReview: false, mergeMethod: 'merge', saveReports: true, reportsFolder: 'docs/investigations', setupCommand: '', setupTimeoutMinutes: 15, testCommands: [], railLabel: null, railColor: null, unattendedAtOnce: 1, autoArchiveDays: null })

class Fixture {
  minimized = false
  badgeCount = 0
  attention = 0
  boards = new Map<string, BoardTicket[]>([['w1', []]])
  whenClosed: WhenClosed = 'untilAgentsFinish'
  listener: ((e: EngineEvent) => void) | null = null
  timers: { fn: () => void; ms: number }[] = []
  dot = false
  tooltip = ''
  menu: MenuEntry[] = []
  clickTray: () => void = () => {}
  visible = true
  focused = true
  calls: string[] = []
  badge: [string | null, string] = [null, '']
  navigations: AppNavigation[] = []
  noticeShown = false
  quits = 0
  toasts = recordingNotifier()
  controller: TrayController

  constructor(platform: NodeJS.Platform = 'win32') {
    const view = recordTrayView({
      setDot: (d) => (this.dot = d),
      setToolTip: (t) => (this.tooltip = t),
      setMenu: (m) => (this.menu = m),
      onClick: (cb) => (this.clickTray = cb),
      destroy: () => this.calls.push('destroy')
    })
    this.controller = new TrayController({
      source: {
        invoke: ((command: string, ...args: string[]) => {
          if (command === 'workspace.list') return [...this.boards.keys()].map(ws)
          if (command === 'board.get') {
            const tickets = this.boards.get(args[0]!) ?? []
            // One Needs you item per waiting agent ticket (the engine's own list is tested in needsYou.test.ts).
            const needsYou = tickets.filter((x) => x.owner === 'agent' && x.state.agentStatus === 'waiting_on_you').map((x) => ({ id: x.id }))
            return { tickets, needsYou }
          }
          if (command === 'settings.get') return { maxAgents: 3, whenClosed: this.whenClosed }
          throw new Error(`unexpected ${command}`)
        }) as never,
        on: (l) => {
          this.listener = l
          return () => (this.listener = null)
        }
      },
      view: view.view,
      window: {
        isVisible: () => this.visible,
        isFocused: () => this.focused,
        show: () => {
          this.visible = true
          this.focused = true
          this.calls.push('show')
        },
        hide: () => {
          this.visible = false
          this.focused = false
          this.calls.push('hide')
        },
        minimize: () => {
          this.minimized = true
          this.focused = false
          this.calls.push('minimize')
        },
        isMinimized: () => this.minimized,
        setBadge: (b) => ((this.badge = [b.text, b.description]), (this.badgeCount = b.count)),
        requestAttention: () => this.attention++,
        navigate: (n) => this.navigations.push(n)
      },
      notifier: this.toasts.notifier,
      prefs: { noticeShown: () => this.noticeShown, markNoticeShown: () => (this.noticeShown = true) },
      quit: () => this.quits++,
      platform,
      timer: (fn, ms) => {
        const entry = { fn, ms }
        this.timers.push(entry)
        return () => {
          const i = this.timers.indexOf(entry)
          if (i >= 0) this.timers.splice(i, 1)
        }
      }
    })
  }

  /** Runs the timers that are due, the way the clock would. The quit's grace period is longer than a tick. */
  async tick(): Promise<void> {
    const due = this.timers.filter((t) => t.ms !== QUIT_GRACE_MS)
    this.timers = this.timers.filter((t) => t.ms === QUIT_GRACE_MS)
    for (const t of due) t.fn()
    await this.controller.refresh()
  }

  get graceTimers(): number {
    return this.timers.filter((t) => t.ms === QUIT_GRACE_MS).length
  }

  /** Lets the grace period pass. */
  async graceOver(): Promise<void> {
    const due = this.timers.filter((t) => t.ms === QUIT_GRACE_MS)
    this.timers = this.timers.filter((t) => t.ms !== QUIT_GRACE_MS)
    for (const t of due) t.fn()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  async change(workspaceId: string, tickets: BoardTicket[]): Promise<void> {
    this.boards.set(workspaceId, tickets)
    this.listener?.({ type: 'board.changed', workspaceId })
    await this.tick()
    await this.tick()
  }

  item(label: string): MenuEntry {
    return this.menu.find((m) => m?.label === label) ?? null
  }
}

let f: Fixture
beforeEach(async () => {
  f = new Fixture()
})


async function started(tickets: BoardTicket[]): Promise<void> {
  f.boards.set('w1', tickets)
  await f.controller.start()
}

describe('the icon, tooltip and badge', () => {
  test('follow the working and needs-you counts across workspaces, and clear at zero', async () => {
    f.boards.set('w2', [ticket('t9', 'needs_you', 'waiting_on_you', { workspaceId: 'w2' })])
    await started([ticket('t1', 'in_progress', 'working'), ticket('t2', 'in_progress', 'working')])
    expect(f.tooltip).toBe('Mainbus: 2 working, 1 needs you')
    expect(f.dot).toBe(true)
    expect(f.badge).toEqual(['1', '1 waiting in Needs you'])

    await f.change('w2', [])
    expect(f.tooltip).toBe('Mainbus: 2 working')
    expect(f.dot).toBe(false)
    expect(f.badge).toEqual([null, ''])
  })

  test('reading is throttled: many events make one read after the interval', async () => {
    await started([])
    for (let i = 0; i < 5; i++) f.listener?.({ type: 'board.changed', workspaceId: 'w1' })
    expect(f.timers).toHaveLength(1)
  })
})

describe('closing the window on Linux', () => {
  beforeEach(() => {
    f = new Fixture('linux')
  })

  test('minimizes instead of hiding while an agent is open, with the Linux notice', async () => {
    await started([ticket('t1', 'in_progress', 'working')])
    await f.controller.handleClose()
    expect(f.calls).toContain('minimize')
    expect(f.calls).not.toContain('hide')
    expect(f.quits).toBe(0)
    expect(f.toasts.hook.notifications()).toHaveLength(1)
    expect(f.toasts.hook.notifications()[0]!.body).toContain('minimized')
  })

  test('a close while already minimized quits', async () => {
    await started([ticket('t1', 'in_progress', 'working')])
    f.minimized = true
    await f.controller.handleClose()
    expect(f.quits).toBe(1)
  })

  test('the badge carries the needs-you count', async () => {
    await started([ticket('t1', 'needs_you', 'waiting_on_you')])
    expect(f.badgeCount).toBe(1)
  })
})

describe('closing the window on macOS', () => {
  beforeEach(() => {
    f = new Fixture('darwin')
  })

  test('keep running hides with no agents working, and shows no notice', async () => {
    f.whenClosed = 'keep'
    await started([])
    await f.controller.handleClose()
    expect(f.calls).toContain('hide')
    expect(f.quits).toBe(0)
    expect(f.toasts.hook.notifications()).toHaveLength(0)
  })

  test('keep running until agents finish quits at once with none working', async () => {
    await started([])
    await f.controller.handleClose()
    expect(f.quits).toBe(1)
    expect(f.calls).not.toContain('hide')
  })

  test('quits when the setting is Quit Mainbus', async () => {
    f.whenClosed = 'quit'
    await started([])
    await f.controller.handleClose()
    expect(f.quits).toBe(1)
  })
})

describe('closing the window', () => {
  test('hides it while an agent is open, and says so the first time only', async () => {
    await started([ticket('t1', 'in_progress', 'working')])
    await f.controller.handleClose()
    expect(f.calls).toContain('hide')
    expect(f.quits).toBe(0)
    expect(f.toasts.hook.notifications()).toEqual([{ title: 'Mainbus is still running', body: 'Agents keep working, and Mainbus quits once they finish. Quit sooner from the tray icon.' }])

    f.visible = true
    await f.controller.handleClose()
    expect(f.toasts.hook.notifications()).toHaveLength(1)
    expect(f.noticeShown).toBe(true)
  })

  test('a queued agent keeps it running too', async () => {
    await started([ticket('t1', 'in_progress', 'queued')])
    await f.controller.handleClose()
    expect(f.quits).toBe(0)
  })

  test.each([
    ['waiting on the user', ticket('t1', 'needs_you', 'waiting_on_you')],
    ['paused', ticket('t1', 'in_progress', 'paused')]
  ])('an agent %s does not count as working: it quits at once', async (_, t) => {
    await started([t])
    await f.controller.handleClose()
    expect(f.quits).toBe(1)
  })

  test('quits when no agent is working', async () => {
    await started([ticket('t1', 'review', 'handed_off'), ticket('t2', 'done')])
    await f.controller.handleClose()
    expect(f.quits).toBe(1)
    expect(f.calls).not.toContain('hide')
    expect(f.toasts.hook.notifications()).toEqual([])
  })

  test('quits with agents working when the setting is Quit Mainbus', async () => {
    f.whenClosed = 'quit'
    await started([ticket('t1', 'in_progress', 'working')])
    await f.controller.handleClose()
    expect(f.quits).toBe(1)
    expect(f.calls).not.toContain('hide')
  })

  test('counts agents in every workspace', async () => {
    f.boards.set('w2', [ticket('t5', 'in_progress', 'working', { workspaceId: 'w2' })])
    await started([])
    await f.controller.handleClose()
    expect(f.quits).toBe(0)
  })
})

describe('keep running until agents finish', () => {
  const working = ticket('t1', 'in_progress', 'working')
  const finished = ticket('t1', 'review', 'handed_off')

  async function closedWhileWorking(): Promise<void> {
    await started([working])
    await f.controller.handleClose()
    expect(f.graceTimers).toBe(0)
  }

  test('quits once the last agent has finished and the grace period has passed', async () => {
    await closedWhileWorking()
    await f.change('w1', [finished])
    expect(f.graceTimers).toBe(1)
    expect(f.quits).toBe(0)
    await f.graceOver()
    expect(f.quits).toBe(1)
  })

  test.each([
    ['waiting on the user', ticket('t1', 'needs_you', 'waiting_on_you')],
    ['paused', ticket('t1', 'in_progress', 'paused')]
  ])('an agent that is now %s has finished', async (_, t) => {
    await closedWhileWorking()
    await f.change('w1', [t])
    await f.graceOver()
    expect(f.quits).toBe(1)
  })

  test.each(['working', 'queued'] as const)('a run that is %s during the grace period stops the quit, until it finishes too', async (status) => {
    await closedWhileWorking()
    await f.change('w1', [finished])
    await f.change('w1', [finished, ticket('t2', 'in_progress', status)])
    expect(f.graceTimers).toBe(0)
    expect(f.quits).toBe(0)

    await f.change('w1', [finished])
    await f.graceOver()
    expect(f.quits).toBe(1)
  })

  test('a run that started unannounced is seen when the grace period ends', async () => {
    await closedWhileWorking()
    await f.change('w1', [finished])
    f.boards.set('w1', [working])
    await f.graceOver()
    expect(f.quits).toBe(0)
  })

  test.each([
    ['a tray click', () => f.clickTray()],
    ['the window events', () => ((f.visible = true), f.controller.windowShown())]
  ])('reopening by %s during the grace period stops the quit for good', async (_, reopen) => {
    await closedWhileWorking()
    await f.change('w1', [finished])
    reopen()
    expect(f.graceTimers).toBe(0)
    await f.change('w1', [working])
    await f.change('w1', [finished])
    expect(f.graceTimers).toBe(0)
    expect(f.quits).toBe(0)
  })

  test('never quits with the window shown, even unannounced', async () => {
    await closedWhileWorking()
    await f.change('w1', [finished])
    f.visible = true
    await f.graceOver()
    expect(f.quits).toBe(0)
  })

  test('agents that finished while the window was closing still lead to the quit', async () => {
    await started([working])
    const push = f.calls.push.bind(f.calls)
    f.calls.push = (...calls: string[]) => {
      if (calls.includes('hide')) f.boards.set('w1', [finished])
      return push(...calls)
    }
    await f.controller.handleClose()
    expect(f.graceTimers).toBe(1)
  })

  test('on Linux it minimizes and quits after the last agent', async () => {
    f = new Fixture('linux')
    await closedWhileWorking()
    expect(f.calls).toContain('minimize')
    await f.change('w1', [finished])
    await f.graceOver()
    expect(f.quits).toBe(1)
  })

  test('on Linux a restored window is not quit', async () => {
    f = new Fixture('linux')
    await closedWhileWorking()
    await f.change('w1', [finished])
    f.minimized = false
    f.controller.windowShown()
    await f.graceOver()
    expect(f.quits).toBe(0)
  })

  test('keep running never quits on its own, and its notice does not promise to', async () => {
    f.whenClosed = 'keep'
    await started([])
    await f.controller.handleClose()
    expect(f.calls).toContain('hide')
    expect(f.toasts.hook.notifications()[0]!.body).toBe('Mainbus keeps running in the tray. Quit from the tray icon.')
    await f.change('w1', [working])
    await f.change('w1', [finished])
    expect(f.graceTimers).toBe(0)
    expect(f.quits).toBe(0)
  })

  test('dispose drops a pending quit', async () => {
    await closedWhileWorking()
    await f.change('w1', [finished])
    f.controller.dispose()
    expect(f.graceTimers).toBe(0)
  })
})

describe('the tray', () => {
  test('a left click shows the window', async () => {
    await started([])
    f.visible = false
    f.clickTray()
    expect(f.calls).toEqual(['show'])
  })

  test('the menu opens Mainbus, counts what needs you, and quits', async () => {
    await started([ticket('t1', 'needs_you', 'waiting_on_you'), ticket('t2', 'needs_you', 'waiting_on_you')])
    expect(f.menu.map((m) => m && [m.label, m.enabled])).toEqual([
      ['Open Mainbus', true],
      ['2 need you', true],
      null,
      ['Quit', true]
    ])
    f.item('Open Mainbus')?.action()
    expect(f.calls).toEqual(['show'])
    f.item('Quit')?.action()
    expect(f.quits).toBe(1)
  })

  test('the needs-you entry opens that board, in the first workspace that has something; disabled when nothing needs you', async () => {
    f.boards.set('w2', [ticket('t7', 'needs_you', 'waiting_on_you', { workspaceId: 'w2' })])
    await started([ticket('t1', 'in_progress', 'working')])
    f.item('1 needs you')?.action()
    expect(f.calls).toEqual(['show'])
    expect(f.navigations).toEqual([{ to: 'needsYou', workspaceId: 'w2' }])

    await f.change('w2', [])
    expect(f.item('Nothing needs you')).toMatchObject({ enabled: false })
  })
})

describe('a ticket of the user in Needs you', () => {
  test('is not what the needs-you entry opens: the workspace with an agent waiting is', async () => {
    f.boards.set('w2', [ticket('t7', 'needs_you', 'waiting_on_you', { workspaceId: 'w2' })])
    await started([ticket('t1', 'needs_you', null, { owner: 'human' })])
    f.item('1 needs you')?.action()
    expect(f.navigations).toEqual([{ to: 'needsYou', workspaceId: 'w2' }])
  })
})

describe('toasts', () => {
  test('an expired Claude login is announced once per episode, even with the window focused, and clicking shows the window', async () => {
    await started([])
    const expired = (since: string) => ({ type: 'login.changed' as const, state: { kind: 'expired' as const, since, paused: 1, nextCheckAt: null } })
    f.listener?.(expired('2026-11-02T09:00:00.000Z'))
    f.listener?.(expired('2026-11-02T09:00:00.000Z'))
    expect(f.toasts.hook.notifications()).toHaveLength(1)
    expect(f.toasts.hook.notifications()[0]!.title).toBe('Claude login expired')
    expect(f.toasts.hook.notifications()[0]!.body).toContain('claude auth login')
    f.toasts.hook.clickNotification(0)
    expect(f.calls).toEqual(['show'])

    f.listener?.({ type: 'login.changed', state: { kind: 'ok' } })
    f.listener?.(expired('2026-11-02T12:00:00.000Z'))
    expect(f.toasts.hook.notifications()).toHaveLength(2)
  })

  async function fire(): Promise<void> {
    await f.tick()
  }

  test('a ticket reaching Needs you while the window is hidden gets one toast; clicking opens the ticket', async () => {
    await started([ticket('t1', 'in_progress', 'working', { number: 12, title: 'Add tray' })])
    f.visible = false
    await f.change('w1', [ticket('t1', 'needs_you', 'waiting_on_you', { number: 12, title: 'Add tray', summary: 'Which icon?' })])
    await fire()
    expect(f.toasts.hook.notifications()).toEqual([{ title: '#12 needs you', body: 'Add tray - Which icon?' }])

    f.toasts.hook.clickNotification(0)
    expect(f.calls).toEqual(['show'])
    expect(f.navigations).toEqual([{ to: 'ticket', workspaceId: 'w1', ticketId: 't1' }])
  })

  test('on macOS, clicking the toast shows the window and opens the ticket', async () => {
    f = new Fixture('darwin')
    await started([ticket('t1', 'in_progress', 'working')])
    f.visible = false
    await f.change('w1', [ticket('t1', 'needs_you')])
    await fire()
    expect(f.toasts.hook.notifications()).toHaveLength(1)
    f.toasts.hook.clickNotification(0)
    expect(f.calls).toEqual(['show'])
    expect(f.navigations).toEqual([{ to: 'ticket', workspaceId: 'w1', ticketId: 't1' }])
  })

  test('a batch with something new in Needs you asks for attention once', async () => {
    await started([ticket('t1', 'in_progress', 'working'), ticket('t2', 'in_progress', 'working')])
    f.visible = false
    await f.change('w1', [ticket('t1', 'needs_you'), ticket('t2', 'needs_you')])
    await fire()
    expect(f.attention).toBe(1)
  })

  test('no request for attention for tickets already there at launch, or only ready for review', async () => {
    f.visible = false
    await started([ticket('t1', 'needs_you'), ticket('t2', 'in_progress', 'working')])
    await fire()
    await f.change('w1', [ticket('t1', 'needs_you'), ticket('t2', 'review', null)])
    await fire()
    expect(f.toasts.hook.notifications()).toHaveLength(1)
    expect(f.attention).toBe(0)
  })

  test('arrivals together are one batched toast, and its click opens the Needs you board', async () => {
    await started([ticket('t1', 'in_progress', 'working'), ticket('t2', 'in_progress', 'working'), ticket('t3', 'in_progress', 'working')])
    f.focused = false
    await f.change('w1', [ticket('t1', 'needs_you'), ticket('t2', 'needs_you'), ticket('t3', 'review')])
    await fire()
    expect(f.toasts.hook.notifications()).toHaveLength(1)
    expect(f.toasts.hook.notifications()[0]!.title).toBe('3 tickets need you')
    f.toasts.hook.clickNotification(0)
    expect(f.navigations).toEqual([{ to: 'needsYou', workspaceId: 'w1' }])
  })

  test('no toast while the window is visible and focused, and none for tickets already there at launch', async () => {
    await started([ticket('t1', 'needs_you')])
    await fire()
    expect(f.toasts.hook.notifications()).toEqual([])
    await f.change('w1', [ticket('t1', 'needs_you'), ticket('t2', 'review')])
    await fire()
    expect(f.toasts.hook.notifications()).toEqual([])
  })

  test('with several workspaces, the toast names the workspace', async () => {
    f.boards.set('w2', [ticket('t8', 'in_progress', 'working', { workspaceId: 'w2' })])
    await started([])
    f.visible = false
    await f.change('w2', [ticket('t8', 'review', null, { workspaceId: 'w2', number: 8, title: 'Other' })])
    await fire()
    expect(f.toasts.hook.notifications()).toEqual([{ title: '#8 is ready for review', body: 'repo-w2: Other' }])
  })
})

test('dispose stops following the engine and destroys the tray icon', async () => {
  await started([])
  f.controller.dispose()
  expect(f.listener).toBeNull()
  expect(f.calls).toContain('destroy')
})

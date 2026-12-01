import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onEngineEvent } from '../api'
import { useMainbus } from '../store'
import { renderWithMantine } from '../test-utils'
import { TicketLink } from './TicketLink'

vi.mock('../api', () => ({ invoke: vi.fn(), onEngineEvent: vi.fn(), openFolder: vi.fn(), isSetupRequired: () => false }))
const initial = useMainbus.getState()

beforeEach(() => {
  useMainbus.setState(initial, true)
  vi.mocked(onEngineEvent).mockImplementation(() => () => {})
})

describe('TicketLink', () => {
  test('opens its ticket', async () => {
    const openTicket = vi.fn()
    useMainbus.setState({ openTicket })
    renderWithMantine(<TicketLink id="t1">#4 Fix</TicketLink>)
    await userEvent.click(screen.getByRole('button', { name: '#4 Fix' }))
    expect(openTicket).toHaveBeenCalledWith('t1')
  })

  test('a deleted ticket is text saying so, not a button', () => {
    useMainbus.setState({ deletedTickets: { t1: 4 } })
    renderWithMantine(<TicketLink id="t1">#4 Fix</TicketLink>)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText('#4 (deleted)')).toBeInTheDocument()
  })

  test('opening a deleted ticket announces it and opens nothing', () => {
    useMainbus.setState({ deletedTickets: { t1: 4 } })
    useMainbus.getState().openTicket('t1')
    expect(useMainbus.getState().currentTicketId).toBeNull()
    expect(useMainbus.getState().announcement?.text).toBe('#4 was deleted')
  })
})

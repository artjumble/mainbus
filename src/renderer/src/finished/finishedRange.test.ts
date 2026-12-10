import { finishedDatesLabel, finishedRange, hasFinishedFilters, NO_FINISHED_FILTERS } from './finishedRange'

const now = new Date('2026-12-10T12:00:00.000Z')

test('any time has no bounds', () => {
  expect(finishedRange('any', now)).toEqual({})
})

test('the last 7 and 30 days run back from now', () => {
  expect(finishedRange('7d', now)).toEqual({ finishedFrom: '2026-12-03T12:00:00.000Z' })
  expect(finishedRange('30d', now)).toEqual({ finishedFrom: '2026-11-10T12:00:00.000Z' })
})

test('picked dates run from local midnight of the first day to local midnight after the last', () => {
  const r = finishedRange({ from: '2026-11-01', to: '2026-11-30' }, now)
  expect(r.finishedFrom).toBe(new Date(2026, 10, 1).toISOString())
  expect(r.finishedTo).toBe(new Date(2026, 11, 1).toISOString())
})

test('a picked range may be open at one end', () => {
  expect(finishedRange({ from: '', to: '2026-11-30' }, now)).toEqual({ finishedTo: new Date(2026, 11, 1).toISOString() })
  expect(finishedRange({ from: '2026-11-01', to: '' }, now)).toEqual({ finishedFrom: new Date(2026, 10, 1).toISOString() })
})

test('the chip says what is chosen', () => {
  expect(finishedDatesLabel('any')).toBe('any time')
  expect(finishedDatesLabel('7d')).toBe('last 7 days')
  expect(finishedDatesLabel('30d')).toBe('last 30 days')
  expect(finishedDatesLabel({ from: '2026-11-01', to: '2026-11-30' })).toContain(' – ')
})

test('hasFinishedFilters', () => {
  expect(hasFinishedFilters(NO_FINISHED_FILTERS)).toBe(false)
  expect(hasFinishedFilters({ ...NO_FINISHED_FILTERS, label: 'ui' })).toBe(true)
  expect(hasFinishedFilters({ ...NO_FINISHED_FILTERS, dates: '7d' })).toBe(true)
})

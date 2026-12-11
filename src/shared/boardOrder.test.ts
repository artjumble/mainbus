import { describe, expect, test } from 'vitest'
import { blockPlacement, compareRank, inBoardOrder, isRanked, placement, type BlockPlace } from './boardOrder'
import type { Column } from './domain'

const t = (id: string, rank: number, number = 1) => ({ id, rank, number })

describe('compareRank', () => {
  test('orders by rank, then number; a missing rank falls back to number', () => {
    expect(compareRank(t('a', 2, 1), t('b', 1, 2))).toBeGreaterThan(0)
    expect(compareRank(t('a', 1, 2), t('b', 1, 1))).toBeGreaterThan(0)
    expect(compareRank({ rank: NaN, number: 1 }, { rank: NaN, number: 2 })).toBeLessThan(0)
  })
})

describe('inBoardOrder', () => {
  test('groups by column in the board order; Backlog and Ready by rank, the rest by number', () => {
    const column: Record<string, Column> = { a: 'ready', b: 'ready', c: 'backlog', d: 'review', e: 'review' }
    const out = inBoardOrder([t('a', 5, 1), t('b', 2, 2), t('c', 1, 3), t('e', 1, 5), t('d', 9, 4)], (x) => column[x.id]!)
    expect(out.map((x) => x.id)).toEqual(['c', 'b', 'a', 'd', 'e'])
  })
  test('isRanked is true for Backlog and Ready only', () => {
    expect((['backlog', 'ready', 'in_progress', 'needs_you', 'review', 'done'] as Column[]).filter(isRanked)).toEqual(['backlog', 'ready'])
  })
})

describe('placement', () => {
  const col = [t('a', 1), t('b', 2), t('c', 3)]
  test('bottom when before is null', () => {
    expect(placement(col, 'a', null)).toEqual({ rank: 'bottom', rebalance: [] })
  })
  test('the top is one less than the first', () => {
    expect(placement(col, 'c', 'a')).toEqual({ rank: 0, rebalance: [] })
  })
  test('the middle is the midpoint of the neighbours, ignoring the moving ticket', () => {
    expect(placement(col, 'c', 'b')).toEqual({ rank: 1.5, rebalance: [] })
    expect(placement(col, 'b', 'c')).toEqual({ rank: 2, rebalance: [] })
  })
  test('a tie or exhausted precision renumbers the others, keeping their order', () => {
    const tied = [t('a', 1), t('b', 1), t('c', 1)]
    const p = placement(tied, 'x', 'b')
    expect(p.rebalance).toEqual([{ id: 'a', rank: 1 }, { id: 'b', rank: 2 }, { id: 'c', rank: 3 }])
    expect(p.rank).toBe(1.5)
    const tight = [t('a', 1), t('b', 1 + Number.EPSILON)]
    expect(placement(tight, 'x', 'b').rebalance).toHaveLength(2)
  })
  test('an unknown before, or the ticket itself, throws', () => {
    expect(() => placement(col, 'a', 'zzz')).toThrow()
    expect(() => placement(col, 'a', 'a')).toThrow()
  })
})

describe('blockPlacement', () => {
  const col = [t('a', 1), t('b', 2), t('c', 3), t('d', 4), t('e', 5)]
  const orderOf = (ids: string[], place: BlockPlace) => blockPlacement(col, ids, place).order.join('')

  test('moves the block, in the order given, to the top, the bottom, before or after a ticket; the others keep their order', () => {
    expect(orderOf(['d', 'b'], { at: 'top' })).toBe('dbace')
    expect(orderOf(['b', 'a'], { at: 'bottom' })).toBe('cdeba')
    expect(orderOf(['e', 'a'], { at: 'before', id: 'c' })).toBe('beacd')
    expect(orderOf(['a', 'b'], { at: 'after', id: 'd' })).toBe('cdabe')
    expect(orderOf(['a'], { at: 'after', id: 'e' })).toBe('bcdea')
    expect(orderOf(['e'], { at: 'before', id: 'a' })).toBe('eabcd')
  })

  test('writes ranks for the block only, so that the board sorts into the new order', () => {
    for (const [ids, place] of [
      [['d', 'b'], { at: 'top' }],
      [['b', 'a'], { at: 'bottom' }],
      [['e', 'a'], { at: 'before', id: 'c' }],
      [['a', 'b'], { at: 'after', id: 'd' }]
    ] as [string[], BlockPlace][]) {
      const { order, ranks } = blockPlacement(col, ids, place)
      expect(ranks.map((r) => r.id)).toEqual(ids)
      const ranked = col.map((x) => ranks.find((r) => r.id === x.id) ?? x)
      expect([...ranked].sort((x, y) => x.rank - y.rank).map((x) => x.id)).toEqual(order)
    }
  })

  test('a whole column as the block is renumbered from 1', () => {
    expect(blockPlacement(col, ['e', 'd', 'c', 'b', 'a'], { at: 'top' })).toEqual({
      order: ['e', 'd', 'c', 'b', 'a'],
      ranks: [['e', 1], ['d', 2], ['c', 3], ['b', 4], ['a', 5]].map(([id, rank]) => ({ id, rank }))
    })
  })

  test('renumbers the whole new order when no rank fits between the neighbours', () => {
    const tight = [t('a', 1), t('b', 1 + Number.EPSILON), t('c', 5)]
    const { order, ranks } = blockPlacement(tight, ['c'], { at: 'before', id: 'b' })
    expect(order).toEqual(['a', 'c', 'b'])
    expect(ranks).toEqual([{ id: 'a', rank: 1 }, { id: 'c', rank: 2 }, { id: 'b', rank: 3 }])
  })

  test('refuses a duplicate, a ticket or anchor that is not in the column, and an anchor inside the block', () => {
    expect(() => blockPlacement(col, ['a', 'a'], { at: 'top' })).toThrow('named twice')
    expect(() => blockPlacement(col, ['x'], { at: 'top' })).toThrow("isn't in the column")
    expect(() => blockPlacement(col, ['a'], { at: 'before', id: 'x' })).toThrow("isn't in the column")
    expect(() => blockPlacement(col, ['a', 'b'], { at: 'after', id: 'a' })).toThrow('its own tickets')
  })
})

import { edgeSpeed } from './laneScroll'

describe('edgeSpeed', () => {
  test('is 0 in the middle of a list', () => {
    expect(edgeSpeed(300, 100, 500)).toBe(0)
  })

  test('is negative near the top and positive near the bottom', () => {
    expect(edgeSpeed(120, 100, 500)).toBeLessThan(0)
    expect(edgeSpeed(480, 100, 500)).toBeGreaterThan(0)
  })

  test('rises as the pointer nears the edge and stays within the maximum', () => {
    expect(Math.abs(edgeSpeed(105, 100, 500))).toBeGreaterThan(Math.abs(edgeSpeed(140, 100, 500)))
    expect(edgeSpeed(-1000, 100, 500, 48, 16)).toBe(-16)
    expect(edgeSpeed(9000, 100, 500, 48, 16)).toBe(16)
  })
})

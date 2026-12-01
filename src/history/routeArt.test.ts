import { describe, expect, it } from 'vitest'
import type { LngLat } from '../types'
import { fitLines, linePaths, rideLines } from './routeArt'
import { encodeLine } from './rides'

const A: LngLat = [-89.4, 43.07]
const B: LngLat = [-89.38, 43.08]
const box = { w: 100, h: 60, pad: 5 }

describe('fitLines', () => {
  it('keeps every line inside the box, north up, at one scale', () => {
    const [one, two] = fitLines([[A, B], [B, [-89.39, 43.075]]], box)
    for (const [x, y] of [...one!, ...two!]) {
      expect(x).toBeGreaterThanOrEqual(box.pad - 0.01)
      expect(x).toBeLessThanOrEqual(box.w - box.pad + 0.01)
      expect(y).toBeGreaterThanOrEqual(box.pad - 0.01)
      expect(y).toBeLessThanOrEqual(box.h - box.pad + 0.01)
    }
    // B is east and north of A: to the right, and higher up.
    expect(one![1]![0]).toBeGreaterThan(one![0]![0])
    expect(one![1]![1]).toBeLessThan(one![0]![1])
  })

  it('draws a ride that goes nowhere (or nothing at all) without breaking', () => {
    expect(linePaths([[A, A]], box)[0]).toMatch(/^M[\d.]+ [\d.]+L[\d.]+ [\d.]+$/)
    expect(fitLines([], box)).toEqual([])
  })
})

describe('rideLines', () => {
  it('takes the kept lines of the city ridden most, and skips rides without one', () => {
    const line = encodeLine([A, B])
    const lines = rideLines([
      { systemId: 'bcycle_madison', line },
      { systemId: 'bcycle_madison', line },
      { systemId: 'bcycle_madison', line: null },
      { systemId: 'bcycle_indego', line },
    ])
    expect(lines).toHaveLength(2)
    expect(lines[0]![0]![0]).toBeCloseTo(A[0], 5)
  })
})

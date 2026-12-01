import { describe, expect, it } from 'vitest'
import { UI } from '../../config'
import { dragSpeed, nextSnap, sheetSizes, snapAfterDrag } from './sheetSnap'

const phone = sheetSizes({ area: 852, topInset: 0, fit: null })

describe('sheetSizes', () => {
  it('grows from peek to half to full, which stops below the map buttons (and the notch)', () => {
    expect(phone.peek).toBeLessThan(phone.half)
    expect(phone.half).toBeLessThan(phone.full)
    expect(phone.full).toBe(852 - UI.sheet.topGapPx)
    expect(sheetSizes({ area: 852, topInset: 59, fit: null }).full).toBe(852 - UI.sheet.topGapPx - 59)
  })

  it('a dock’s card is as tall as its content at any screen height, up to a limit', () => {
    expect(sheetSizes({ area: 852, topInset: 0, fit: { snap: 'peek', px: 300 } }).peek).toBe(300)
    expect(sheetSizes({ area: 659, topInset: 0, fit: { snap: 'peek', px: 300 } }).peek).toBe(300)
    expect(sheetSizes({ area: 659, topInset: 0, fit: { snap: 'peek', px: 900 } }).peek).toBe(Math.round(659 * UI.sheet.maxFit))
    // Taller than the ordinary half: the sizes still never shrink from one to the next.
    const tall = sheetSizes({ area: 659, topInset: 0, fit: { snap: 'peek', px: 450 } })
    expect(tall.half).toBeGreaterThanOrEqual(tall.peek)
  })

  it('the ride fits its content, and shrinks to its timer', () => {
    const ride = sheetSizes({ area: 852, topInset: 0, fit: { snap: 'half', px: 420 } })
    expect(ride).toMatchObject({ peek: UI.sheet.ridePeekPx, half: 420 })
  })
})

describe('where a drag leaves the sheet', () => {
  it('is the nearest size for a slow drag', () => {
    expect(snapAfterDrag(phone.peek + 20, 0, phone)).toBe('peek')
    expect(snapAfterDrag(phone.half - 20, 0.1, phone)).toBe('half')
  })

  it('is the next size for a flick, however short', () => {
    expect(snapAfterDrag(phone.peek + 40, 1, phone)).toBe('half')
    expect(snapAfterDrag(phone.full - 30, -1, phone)).toBe('half')
    expect(snapAfterDrag(phone.full + 10, 1, phone)).toBe('full')
    expect(snapAfterDrag(phone.peek - 10, -1, phone)).toBe('peek')
  })

  it('measures the speed over the drag’s last moments only', () => {
    const slowThenFast = [
      { t: 0, h: 300 },
      { t: 900, h: 320 },
      { t: 960, h: 340 },
      { t: 1000, h: 400 },
    ]
    expect(dragSpeed(slowThenFast, 1000)).toBeCloseTo(0.8, 1)
    // Held still before letting go: no flick.
    expect(dragSpeed(slowThenFast, 2000)).toBe(0)
    expect(dragSpeed([], 0)).toBe(0)
  })
})

describe('tapping the handle', () => {
  it('steps through the sizes that differ, then back', () => {
    expect([nextSnap('peek', phone), nextSnap('half', phone), nextSnap('full', phone)]).toEqual(['half', 'full', 'peek'])
    const same = { peek: 400, half: 400, full: 780 }
    expect(nextSnap('peek', same)).toBe('full')
  })
})

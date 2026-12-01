// The phone sheet's sizes and where a drag leaves it. Pure (BottomSheet.tsx does the DOM).
import { UI } from '../../config'
import type { SheetSnap } from '../../store/types'

export type SheetSizes = Record<SheetSnap, number>

/**
 * A panel whose size follows its content: it opens at `snap`, as tall as its content (`px`, measured). The ride's
 * ('half') shrinks to its timer.
 */
export interface SheetFit {
  snap: 'peek' | 'half'
  px: number
}

export function sheetSizes(o: { area: number; topInset: number; fit: SheetFit | null }): SheetSizes {
  const c = UI.sheet
  const full = Math.max(c.minPx, Math.round(o.area - c.topGapPx - o.topInset))
  const hug = (px: number) => Math.round(Math.max(c.minPx, Math.min(px, o.area * c.maxFit, full)))
  const half = Math.min(full, Math.round(o.area * c.half))
  if (o.fit?.snap === 'peek') {
    const peek = hug(o.fit.px)
    return { peek, half: Math.max(peek, half), full }
  }
  if (o.fit?.snap === 'half') {
    const tall = hug(o.fit.px)
    return { peek: Math.min(c.ridePeekPx, tall), half: tall, full: Math.max(tall, full) }
  }
  return { peek: Math.min(half, Math.round(o.area * c.peek)), half, full }
}

export interface DragSample {
  /** ms */
  t: number
  /** Sheet height, px */
  h: number
}

/** How fast the sheet was growing (px per ms; negative: shrinking) when the drag ended, over its last moments. */
export function dragSpeed(samples: readonly DragSample[], now: number): number {
  const recent = samples.filter((s) => now - s.t <= UI.sheet.flickWindowMs)
  const first = recent[0]
  const last = recent.at(-1)
  if (!first || !last || last.t <= first.t) return 0
  return (last.h - first.h) / (last.t - first.t)
}

const SNAPS: readonly SheetSnap[] = ['peek', 'half', 'full']

/** A flick goes to the next size its way, however short the drag; otherwise the nearest size. */
export function snapAfterDrag(height: number, speed: number, sizes: SheetSizes): SheetSnap {
  if (speed >= UI.sheet.flickPxPerMs) return SNAPS.find((s) => sizes[s] > height) ?? 'full'
  if (speed <= -UI.sheet.flickPxPerMs) return SNAPS.findLast((s) => sizes[s] < height) ?? 'peek'
  return SNAPS.reduce((a, b) => (Math.abs(sizes[b] - height) < Math.abs(sizes[a] - height) ? b : a))
}

/** The size the handle's tap goes to next (and back to the smallest), skipping sizes that look the same. */
export function nextSnap(current: SheetSnap, sizes: SheetSizes): SheetSnap {
  return SNAPS.find((s) => sizes[s] > sizes[current] + 1) ?? 'peek'
}

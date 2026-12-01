// Dock markers and pins, drawn on a canvas and registered with map.addImage (re-added after every style change, which
// drops images). A marker is a disc with a ring that fills with the dock's share of bikes (or open docks): its state
// reads from the ring's shape and the number inside, not from color alone.
import type { Map as MlMap } from 'maplibre-gl'
import type { AvailabilityState } from '../types'
import { AVAILABILITY_COLORS, MARKER_COLORS, PIN_COLORS } from './colors'

/** Ring fill steps (an image per state and step). */
export const RING_STEPS = 8
const STATES: readonly AvailabilityState[] = ['ok', 'low', 'none', 'unavailable']

/** Image ids start with this, followed by the state and the ring step: `bc-dock-light-ok-5`. */
export const dockImagePrefix = (dark: boolean) => `bc-dock-${dark ? 'dark' : 'light'}-`
export const dockImageId = (state: AvailabilityState, step: number, dark: boolean) => `${dockImagePrefix(dark)}${state}-${step}`

/** Ring steps filled for `n` of `n + other`; a dock with any at all shows at least a sliver (drawn, not here). */
export const ringStep = (n: number, other: number): number => Math.round((RING_STEPS * Math.max(0, n)) / Math.max(1, Math.max(0, n) + Math.max(0, other)))

/** CSS pixels, drawn at 3× for sharp markers on phones. */
const SIZE = 36
const RATIO = 3
const DISC = 15
const RING = 12.4

type Ctx = CanvasRenderingContext2D

function canvas(w: number, h: number, draw: (c: Ctx) => void): ImageData | null {
  const el = document.createElement('canvas')
  el.width = w * RATIO
  el.height = h * RATIO
  const c = el.getContext('2d')
  if (!c) return null
  c.scale(RATIO, RATIO)
  draw(c)
  return c.getImageData(0, 0, el.width, el.height)
}

function circle(c: Ctx, r: number, from = 0, share = 1) {
  c.beginPath()
  c.arc(SIZE / 2, SIZE / 2, r, from, from + share * Math.PI * 2)
}

function drawDock(state: AvailabilityState, step: number, dark: boolean): ImageData | null {
  const m = dark ? MARKER_COLORS.dark : MARKER_COLORS.light
  return canvas(SIZE, SIZE, (c) => {
    c.shadowColor = 'rgba(15, 23, 42, 0.3)'
    c.shadowBlur = 3 * RATIO
    c.shadowOffsetY = RATIO
    circle(c, DISC)
    c.fillStyle = m.disc
    c.fill()
    c.shadowColor = 'transparent'
    c.lineCap = 'round'
    c.lineWidth = 3.6
    circle(c, RING)
    c.strokeStyle = state === 'none' ? m.emptyTrack : m.track
    c.stroke()
    if (state === 'none') {
      c.setLineDash([2.6, 4.4])
      c.lineWidth = 2.4
      circle(c, RING)
      c.strokeStyle = AVAILABILITY_COLORS.none
      c.stroke()
    } else if (state === 'unavailable') {
      // A cross: drawn, because the map's fonts have no ✕.
      c.strokeStyle = m.unavailable
      c.lineWidth = 2.4
      c.beginPath()
      for (const [x1, y1, x2, y2] of [[14, 14, 22, 22], [22, 14, 14, 22]] as const) {
        c.moveTo(x1, y1)
        c.lineTo(x2, y2)
      }
      c.stroke()
    } else {
      circle(c, RING, -Math.PI / 2, Math.max(0.6, step) / RING_STEPS)
      c.strokeStyle = state === 'ok' ? m.ok : AVAILABILITY_COLORS.low
      c.stroke()
    }
  })
}

export type PinKind = keyof Omit<typeof PIN_COLORS, 'hole'>
export const pinImageId = (kind: PinKind) => `bc-pin-${kind}`
const PIN_W = 30
const PIN_H = 38

/** A teardrop whose tip (the image's bottom center) is the spot. */
function drawPin(kind: PinKind): ImageData | null {
  return canvas(PIN_W, PIN_H, (c) => {
    const x = PIN_W / 2
    c.shadowColor = 'rgba(15, 23, 42, 0.35)'
    c.shadowBlur = 3 * RATIO
    c.shadowOffsetY = RATIO
    c.beginPath()
    c.moveTo(x, PIN_H - 3)
    c.bezierCurveTo(x - 4, PIN_H - 11, x - 11, PIN_H - 15, x - 11, 14)
    c.arc(x, 14, 11, Math.PI, 0)
    c.bezierCurveTo(x + 11, PIN_H - 15, x + 4, PIN_H - 11, x, PIN_H - 3)
    c.closePath()
    c.fillStyle = PIN_COLORS[kind]
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- CanvasRenderingContext2D.fill, not Array.fill
    c.fill()
    c.shadowColor = 'transparent'
    c.lineWidth = 2
    c.strokeStyle = PIN_COLORS.hole
    c.stroke()
    c.beginPath()
    c.arc(x, 14, 4, 0, Math.PI * 2)
    c.fillStyle = PIN_COLORS.hole
    c.fill()
  })
}

export function addStationIcons(map: MlMap, dark: boolean): void {
  const add = (id: string, draw: () => ImageData | null) => {
    if (map.hasImage(id)) return
    const img = draw()
    if (img) map.addImage(id, img, { pixelRatio: RATIO })
  }
  for (const state of STATES) for (let step = 0; step <= RING_STEPS; step++) add(dockImageId(state, step, dark), () => drawDock(state, step, dark))
  for (const kind of ['destination', 'dropped'] as const) add(pinImageId(kind), () => drawPin(kind))
}

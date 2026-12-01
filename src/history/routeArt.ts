// Saved ride lines as drawings: a ride's thumbnail, and every ride of a period on one picture. Pure.
import type { LngLat } from '../types'
import { decodeLine, type RideRecord } from './rides'

export interface Box {
  w: number
  h: number
  /** Kept clear on every side. */
  pad: number
}

/** Points closer together than this (in the drawing's units) are left out. */
const MIN_STEP = 1.2

/** The lines in one box, at one scale, north up: each as its points in the box's units. */
export function fitLines(lines: readonly (readonly LngLat[])[], box: Box): Array<Array<[number, number]>> {
  const all = lines.flat()
  const first = all[0]
  if (!first) return []
  let [west, south] = first
  let [east, north] = first
  for (const [x, y] of all) {
    west = Math.min(west, x)
    east = Math.max(east, x)
    south = Math.min(south, y)
    north = Math.max(north, y)
  }
  // A degree of longitude is shorter than one of latitude.
  const k = Math.cos((((south + north) / 2) * Math.PI) / 180)
  const spanX = Math.max((east - west) * k, 1e-9)
  const spanY = Math.max(north - south, 1e-9)
  const scale = Math.min((box.w - 2 * box.pad) / spanX, (box.h - 2 * box.pad) / spanY)
  const dx = (box.w - spanX * scale) / 2
  const dy = (box.h - spanY * scale) / 2
  return lines.map((line) => {
    const out: Array<[number, number]> = []
    line.forEach(([lon, lat], i) => {
      const p: [number, number] = [dx + (lon - west) * k * scale, dy + (north - lat) * scale]
      const last = out.at(-1)
      if (last && i < line.length - 1 && Math.hypot(p[0] - last[0], p[1] - last[1]) < MIN_STEP) return
      out.push(p)
    })
    return out
  })
}

/** The same as SVG path data. */
export const linePaths = (lines: readonly (readonly LngLat[])[], box: Box): string[] =>
  fitLines(lines, box).map((pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(''))

/** The kept lines of these rides, of the city most of them were in (rides in two cities would each be a speck). */
export function rideLines(rides: ReadonlyArray<Pick<RideRecord, 'systemId' | 'line'>>): LngLat[][] {
  const byCity = new Map<string, LngLat[][]>()
  for (const r of rides) {
    const line = decodeLine(r.line)
    if (line) byCity.set(r.systemId, [...(byCity.get(r.systemId) ?? []), line])
  }
  return [...byCity.values()].reduce<LngLat[][]>((best, lines) => (lines.length > best.length ? lines : best), [])
}

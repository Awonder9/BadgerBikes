// Style expressions of the dock layers (plain data: no maplibre runtime, unit-testable in Node). What a marker counts
// depends on its role in the plan: bikes where the ride starts, open docks where it stops, else the map's own view.
import type { MapMode } from '../types'
import { AVAILABILITY_COLORS, MARKER_COLORS } from './colors'
import { dockImagePrefix, RING_STEPS } from './stationIcons'
import type { StationFeatureProps } from './types'

/** What the markers count: bikes, open docks, or — "Prefer e-bikes" in a mixed fleet — e-bikes only. */
export type StationView = MapMode | 'ebikes'

export interface StationLook {
  /** Docks without a role in the plan. */
  view: StationView
  /** Where a planned ride starts: which bikes count. */
  startView: 'bikes' | 'ebikes'
  dark: boolean
}

type Expr = unknown[]

const STATE_PROP: Record<StationView, keyof StationFeatureProps> = { bikes: 'bikeState', docks: 'dockState', ebikes: 'ebikeState' }

const byRole = (start: Expr, stop: Expr, other: Expr): Expr => ['match', ['get', 'planRole'], 'pickup', start, ['dropoff', 'backup'], stop, other]

/** A station without a bike-type breakdown (ebikes −1) counts its total. */
const count = (view: StationView): Expr => (view === 'ebikes' ? ['case', ['<', ['get', 'ebikes'], 0], ['get', 'bikes'], ['get', 'ebikes']] : ['get', view])

const state = (l: StationLook): Expr => byRole(['get', STATE_PROP[l.startView]], ['get', 'dockState'], ['get', STATE_PROP[l.view]])
const counted = (l: StationLook): Expr => byRole(count(l.startView), count('docks'), count(l.view))

/** Out of service there is no number: the marker has a cross (stationIcons.ts). */
export const stationText = (l: StationLook): Expr => ['case', ['==', state(l), 'unavailable'], '', ['to-string', counted(l)]]

export function stationTextColor(l: StationLook): Expr {
  const c = l.dark ? MARKER_COLORS.dark : MARKER_COLORS.light
  return ['match', state(l), 'none', c.none, c.text]
}

export const stationIcon = (l: StationLook): Expr => [
  'concat',
  dockImagePrefix(l.dark),
  state(l),
  '-',
  ['to-string', ['round', ['*', RING_STEPS, ['/', counted(l), ['max', 1, ['+', ['get', 'bikes'], ['get', 'docks']]]]]]],
]

/** Zoomed out, docks are dots: filled, or a ring when there is nothing. */
export function stationDotColor(l: StationLook): Expr {
  const c = l.dark ? MARKER_COLORS.dark : MARKER_COLORS.light
  return ['match', state(l), 'ok', c.ok, 'low', AVAILABILITY_COLORS.low, 'none', c.disc, AVAILABILITY_COLORS.unavailable]
}
export function stationDotStroke(l: StationLook): Expr {
  const c = l.dark ? MARKER_COLORS.dark : MARKER_COLORS.light
  return ['match', state(l), 'none', AVAILABILITY_COLORS.none, c.dotStroke]
}

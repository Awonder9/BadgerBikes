// Colors shared by map layer expressions and the UI. Availability is never encoded by hue alone: a marker's ring fills
// with its share of bikes (or docks), "none" is a broken ring with a 0, and unavailable has a cross and no number. Text and
// areas in the UI use the role tokens of src/index.css instead.
import type { PathKind } from '../routing/details'
import type { AvailabilityState } from '../types'

/** Dock markers. ok and low differ in lightness too (2.5:1), so they stay apart for color-blind riders. */
export const AVAILABILITY_COLORS: Readonly<Record<AvailabilityState, string>> = {
  ok: '#0f766e',
  low: '#f59e0b',
  none: '#dc2626',
  unavailable: '#94a3b8',
}

/** The disc, its unfilled ring and its number, per theme. `ok`: on a dark disc the brand teal has to be lighter. */
export const MARKER_COLORS = {
  light: { disc: '#ffffff', track: '#e2e8f0', emptyTrack: '#fecaca', ok: '#0f766e', text: '#0f172a', none: '#b91c1c', unavailable: '#64748b', dotStroke: '#ffffff' },
  dark: { disc: '#0f172a', track: '#334155', emptyTrack: '#7f1d1d', ok: '#2dd4bf', text: '#f1f5f9', none: '#fca5a5', unavailable: '#94a3b8', dotStroke: '#0e1626' },
} as const

/** The base map, tuned once its style has loaded (src/map/baseMap.ts): land, water, parks, and bike paths drawn in. */
export const BASE_MAP = {
  light: { land: '#f5f5f1', water: '#b9d7ea', green: '#dcebd3', bikePath: '#14b8a6', bikePathOpacity: 0.6 },
  dark: { land: '#0e1626', water: '#17344c', green: '#123029', bikePath: '#2dd4bf', bikePathOpacity: 0.45 },
} as const

export const ROUTE_COLORS = {
  /**
   * `past`: a multi-stop trip's finished legs — one muted violet (the trip's color: its stops are violet dots), which
   * no PATH_COLORS kind uses, so a finished leg never reads as a stretch of the leg on screen (gray = quiet street).
   */
  light: { walk: '#475569', bike: '#0f766e', bikeCasing: '#ffffff', past: '#a78bfa' },
  dark: { walk: '#cbd5e1', bike: '#2dd4bf', bikeCasing: '#0f172a', past: '#7c6bb3' },
} as const

/**
 * Route line colors by kind of way (map line, breakdown bar and legend all use these). Greens = away from
 * cars, blues = bike lanes, amber = shared with cars, gray = quiet street, red = road with traffic.
 */
export const PATH_COLORS: Readonly<Record<PathKind, string>> = {
  bikePath: '#047857',
  sharedPath: '#22c55e',
  protectedLane: '#0ea5e9',
  bikeLane: '#2563eb',
  sharedLane: '#f59e0b',
  quietStreet: '#475569',
  busyRoad: '#dc2626',
}

/** The same on dark backgrounds, where the gray has to be lighter. */
export const pathColor = (kind: PathKind, dark: boolean): string => (dark && kind === 'quietStreet' ? '#94a3b8' : PATH_COLORS[kind])

export const BRAND = '#0f766e'
export const USER_PUCK = { fill: '#2563eb', stroke: '#ffffff', accuracy: 'rgba(37, 99, 235, 0.15)', degraded: '#94a3b8' } as const

/** Gold ring around starred docks, and the favorite-place marker. */
export const STAR_GOLD = '#f59e0b'
/** Saved-place markers on the map (white icon on this fill). */
export const SAVED_MARKER = { home: '#4f46e5', work: '#4f46e5', star: STAR_GOLD, outline: '#ffffff' } as const
/** Pins: the ride's destination, and a spot the rider dropped one on. */
export const PIN_COLORS = { destination: '#dc2626', dropped: '#0f766e', hole: '#ffffff' } as const

// The evaluator maplibre-gl itself uses (it comes with maplibre-gl).
import { createExpression } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it } from 'vitest'
import { makeSnapshot, makeStation } from '../test/factories'
import { buildStationFeatures, rideRoles, type StationRoles } from './features'
import { dockImageId, RING_STEPS, ringStep } from './stationIcons'
import { stationIcon, stationText, type StationLook } from './stationStyle'

/** What a layer's expression gives for a station with this role, as the map evaluates it. */
function evaluate(expr: unknown[], station: ReturnType<typeof makeStation>, roles: StationRoles = new Map()): string {
  const parsed = createExpression(expr, 'layers[0].layout.text-field')
  if (parsed.result === 'error') throw new Error(parsed.value.map((e) => e.message).join('; '))
  const { properties } = buildStationFeatures(makeSnapshot([station]), { partySize: 1, starred: new Set(), roles }).features[0]!
  return String(parsed.value.evaluate({ zoom: 14 }, { type: 'Point', properties: properties as never }))
}

const look = (view: StationLook['view'], startView: StationLook['startView'] = 'bikes'): StationLook => ({ view, startView, dark: false })

describe('what a dock’s marker counts', () => {
  // No bikes to take, plenty of room to return one.
  const emptyDock = makeStation({ id: 'e', bikes: 0, docks: 9 })

  it('is the map’s own view for a dock that isn’t part of the plan', () => {
    expect(evaluate(stationText(look('bikes')), emptyDock)).toBe('0')
    expect(evaluate(stationText(look('docks')), emptyDock)).toBe('9')
  })

  it('is open docks where the ride stops, also on the bikes map: 9 free docks must not read as 0', () => {
    const roles = rideRoles('start', ['other', 'e'])
    expect(evaluate(stationText(look('bikes')), emptyDock, roles)).toBe('9')
    expect(evaluate(stationIcon(look('bikes')), emptyDock, roles)).toBe(dockImageId('ok', RING_STEPS, false))
    expect(evaluate(stationText(look('bikes')), emptyDock, rideRoles('start', ['e', 'end']))).toBe('9')
  })

  it('is bikes where the ride starts, also on the docks map (e-bikes when the rider prefers them)', () => {
    const start = makeStation({ id: 's', bikes: 5, docks: 2, ebikes: 1, classic: 4 })
    const roles = rideRoles('s', ['end'])
    expect(evaluate(stationText(look('docks')), start, roles)).toBe('5')
    expect(evaluate(stationText(look('docks', 'ebikes')), start, roles)).toBe('1')
  })

  it('is nothing for a dock out of service: its marker has a cross instead', () => {
    const off = makeStation({ id: 'off', bikes: 3, docks: 3, isInstalled: false })
    expect(evaluate(stationText(look('bikes')), off)).toBe('')
    expect(evaluate(stationIcon(look('bikes')), off)).toContain('unavailable')
  })
})

describe('a loop’s one dock', () => {
  it('counts bikes until the rider is under way, then docks', () => {
    expect(rideRoles('a', ['b', 'a']).get('a')).toBe('pickup')
    expect(rideRoles('a', ['b', 'a'], true).get('a')).toBe('dropoff')
    expect(rideRoles('a', ['b', 'c'], true).get('a')).toBe('pickup')
  })
})

describe('the ring', () => {
  it('fills with the share of bikes, in steps', () => {
    expect([ringStep(0, 8), ringStep(4, 4), ringStep(8, 0), ringStep(0, 0)]).toEqual([0, RING_STEPS / 2, RING_STEPS, 0])
  })
})

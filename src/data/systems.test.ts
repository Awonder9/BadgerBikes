import { describe, expect, it } from 'vitest'
import type { Place } from '../types'
import { getSystem, nearestSystem, placesForCity, SYSTEM_IDS, SYSTEMS } from './systems'

describe('recent places in another city', () => {
  const madison = getSystem('bcycle_madison')
  const capitol: Place = { kind: 'search', name: 'State Capitol', coord: [-89.384, 43.0747] }
  const madisonDock: Place = { kind: 'station', name: 'Union South', coord: [-89.4079, 43.0717], stationId: 'bcycle_madison_1' }
  const denver: Place = { kind: 'search', name: 'Union Station', coord: [-105.0001, 39.7527] }
  const denverDock: Place = { kind: 'station', name: 'Larimer', coord: [-104.997, 39.749], stationId: 'bcycle_denver_9' }

  it('are offered only where they can be ridden to, and docks only in their own city', () => {
    expect(placesForCity([capitol, denver, madisonDock, denverDock], madison)).toEqual([capitol, madisonDock])
    // Once the city's stations are known, a dock must be one of them.
    expect(placesForCity([capitol, madisonDock], madison, (id) => id === 'bcycle_madison_2')).toEqual([capitol])
    expect(placesForCity([capitol], null)).toEqual([])
  })
})

describe('systems registry', () => {
  it('loads validated systems with finite geometry', () => {
    expect(SYSTEMS.length).toBeGreaterThan(10)
    for (const s of SYSTEMS) {
      expect(s.bbox.every(Number.isFinite)).toBe(true)
      expect(s.center.every(Number.isFinite)).toBe(true)
    }
    expect(SYSTEM_IDS.has('bcycle_madison')).toBe(true)
    expect(getSystem('bcycle_madison')?.timezone).toBe('America/Chicago')
    expect(getSystem('nope')).toBeNull()
    expect(getSystem(null)).toBeNull()
  })

  it('picks the city nearest an approximate location, and nothing far from every system', () => {
    expect(nearestSystem([-89.4012, 43.0731])?.id).toBe('bcycle_madison') // downtown Madison
    expect(nearestSystem([-89.2, 43.15])?.id).toBe('bcycle_madison') // suburbs: IP locations are coarse
    expect(nearestSystem([-75.1652, 39.9526])?.id).toBe('bcycle_indego') // Philadelphia
    expect(nearestSystem([-150, 61])).toBeNull()
  })
})

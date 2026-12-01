import { describe, expect, it } from 'vitest'
import { SEASON } from '../config'
import { mergeStations, normalizeStationInformation, normalizeStationStatus } from '../data/gbfs'
import { makeStation } from '../test/factories'
import madisonInfo from '../test/fixtures/gbfs/madison_station_information.json'
import madisonStatus from '../test/fixtures/gbfs/madison_station_status.json'
import madisonWinter from '../test/fixtures/gbfs/madison_station_status_winter.json'
import { serviceClosed, winterBreak } from './season'

const docks = (n: number, o: Parameters<typeof makeStation>[0]) => Array.from({ length: n }, (_, i) => makeStation({ ...o, id: `s${i}` }))

const madison = (status: unknown) => mergeStations(normalizeStationInformation(madisonInfo), normalizeStationStatus(status).statuses)

describe('serviceClosed', () => {
  it('knows Madison’s own feed in winter (docks in service, none renting, a few bikes left behind) from its feed in season', () => {
    const winter = madison(madisonWinter)
    expect(winter.reduce((n, s) => n + (s.status?.bikes ?? 0), 0)).toBeGreaterThan(0)
    expect(serviceClosed(winter)).toBe(true)
    expect(serviceClosed(madison(madisonStatus))).toBe(false)
  })

  it('is false while any dock has a bike to take', () => {
    expect(serviceClosed([...docks(20, { bikes: 0, docks: 9 }), makeStation({ id: 'one', bikes: 1, docks: 8 })])).toBe(false)
  })

  it('is true when no dock is in service, none is renting, or the feed lists none', () => {
    expect(serviceClosed(docks(20, { isInstalled: false }))).toBe(true)
    expect(serviceClosed(docks(20, { bikes: 4, isRenting: false }))).toBe(true)
    expect(serviceClosed([])).toBe(true)
  })

  it('is true when a whole city has no bikes, but not for a few docks whose bikes are all out', () => {
    expect(serviceClosed(docks(SEASON.minDocksForNoBikes, { bikes: 0, docks: 9 }))).toBe(true)
    expect(serviceClosed(docks(SEASON.minDocksForNoBikes - 1, { bikes: 0, docks: 9 }))).toBe(false)
  })

  it('is false when the feed says nothing about any dock: missing data is not a closed service', () => {
    expect(serviceClosed(docks(20, {}).map((s) => ({ ...s, status: null })))).toBe(false)
  })
})

describe('winterBreak', () => {
  const at = (iso: string, id: string | null = 'bcycle_madison') => winterBreak(id, Date.parse(iso), 'America/Chicago')

  it('covers December through March in the city’s time zone, across the new year', () => {
    expect([at('2026-11-30T18:00:00Z'), at('2026-12-15T18:00:00Z'), at('2027-01-20T18:00:00Z'), at('2027-03-31T18:00:00Z'), at('2027-04-02T18:00:00Z')]).toEqual([false, true, true, true, false])
    // Still November 30 in Madison.
    expect(at('2026-12-01T04:00:00Z')).toBe(false)
  })

  it('says nothing about cities not known to close for winter', () => {
    expect(at('2027-01-20T18:00:00Z', 'bcycle_santabarbara')).toBe(false)
    expect(at('2027-01-20T18:00:00Z', null)).toBe(false)
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { restoreHistory, useHistoryStore } from './historyStore'
import type { RideRecord } from './rides'

const T0 = 1_800_000_000_000
const ride = (id: string, o: Partial<RideRecord> = {}): RideRecord => ({
  id,
  systemId: 'bcycle_madison',
  startedAtMs: T0,
  endedAtMs: T0 + 600_000,
  endEstimated: false,
  startName: 'Capitol',
  startStationId: 'cap',
  endName: 'Union',
  endStationId: 'mu',
  destName: null,
  meters: 2000,
  plannedS: 600,
  electric: false,
  kind: 'ride',
  line: null,
  pathM: {},
  climbM: null,
  highlights: [],
  stravaActivityId: null,
  ...o,
})

describe('the ride history on the device', () => {
  beforeEach(() => useHistoryStore.setState({ rides: [], active: null, seenReviews: [], recording: true, changed: {}, deleted: {}, backup: false }))

  it('can be deleted all at once, reviews seen included', () => {
    useHistoryStore.setState({ rides: [ride('a'), ride('b')], seenReviews: ['week:2026-11-16'] })
    useHistoryStore.getState().add(ride('c', { startedAtMs: T0 + 3_600_000, endedAtMs: null }), 'k', true)
    useHistoryStore.getState().clear()
    expect(useHistoryStore.getState()).toMatchObject({ rides: [], active: null, seenReviews: [], recording: true })
  })

  it('stops recording when the rider turns it off: the ride being recorded is dropped, finished ones stay', () => {
    useHistoryStore.setState({ rides: [ride('a')] })
    useHistoryStore.getState().add(ride('c', { startedAtMs: T0 + 3_600_000, endedAtMs: null }), 'k', true)
    useHistoryStore.getState().setRecording(false)
    expect(useHistoryStore.getState()).toMatchObject({ recording: false, active: null })
    expect(useHistoryStore.getState().rides.map((r) => r.id)).toEqual(['a'])
  })

  it('remembers that recording is off (and is on unless the rider turned it off)', () => {
    expect(restoreHistory({ rides: [], recording: false }).recording).toBe(false)
    expect(restoreHistory({ rides: [] }).recording).toBe(true)
    expect(restoreHistory(null).recording).toBe(true)
  })

  it('remembers what changed and what was deleted, for the ride backup', () => {
    useHistoryStore.setState({ rides: [ride('a'), ride('b')], backup: true })
    const h = () => useHistoryStore.getState()
    h().update('a', { meters: 2500 })
    expect(Object.keys(h().changed)).toEqual(['a'])
    const first = h().changed.a!
    h().update('a', { meters: 2600 })
    expect(h().changed.a).toBeGreaterThan(first) // two changes in one millisecond stay two
    h().remove('a')
    expect(h().changed).toEqual({})
    expect(Object.keys(h().deleted)).toEqual(['a'])
    // A ride dropped as too short was never sent: nothing to delete.
    h().add(ride('short', { startedAtMs: T0 + 3_600_000, endedAtMs: null }), 'k', true)
    h().closeActive(null)
    expect(Object.keys(h().deleted)).toEqual(['a'])
    // Delete all: every finished ride becomes a deletion.
    h().clear()
    expect(Object.keys(h().deleted).sort()).toEqual(['a', 'b'])
  })

  it('signing out: forgets what was to send; removing the rides keeps the one being recorded', () => {
    useHistoryStore.setState({ rides: [ride('a')], changed: { a: T0 }, deleted: { x: T0 }, backup: true })
    useHistoryStore.getState().add(ride('live', { startedAtMs: T0 + 3_600_000, endedAtMs: null }), 'k', true)
    useHistoryStore.getState().syncReset(true)
    expect(useHistoryStore.getState().rides.map((r) => r.id)).toEqual(['live'])
    expect(Object.keys(useHistoryStore.getState().changed)).toEqual(['live'])
    expect(useHistoryStore.getState()).toMatchObject({ deleted: {}, backup: false })
  })

  it('signed out, keeps no list of deleted rides: none goes to an account signed in later, nor says when they were', () => {
    const h = () => useHistoryStore.getState()
    useHistoryStore.setState({ rides: [ride('a'), ride('b'), ride('c')] })
    h().remove('a')
    h().clear()
    expect(h()).toMatchObject({ rides: [], deleted: {} })
    // Signing in sends the rides kept here, never deletions from before it (the backup keeps those rides).
    useHistoryStore.setState({ rides: [ride('d')], deleted: { old: T0 } })
    h().syncStageAll()
    expect(h()).toMatchObject({ changed: { d: T0 + 600_000 }, deleted: {}, backup: true })
    h().remove('d')
    expect(Object.keys(h().deleted)).toEqual(['d'])
    // A device signed in before deletions were tied to the backup starts remembering them when its sync starts.
    useHistoryStore.setState({ backup: false })
    h().syncBegin()
    expect(h().backup).toBe(true)
  })

  it('restores only changes of rides it has and deletions of rides it doesn’t (for a backup only)', () => {
    const r = restoreHistory({ rides: [ride('a')], changed: { a: T0, gone: T0, 'bad id!': T0 }, deleted: { a: T0, x: T0, y: 'soon' }, backup: true })
    expect(r.changed).toEqual({ a: T0 })
    expect(r.deleted).toEqual({ x: T0 })
    expect(r.backup).toBe(true)
    expect(restoreHistory({ rides: [], deleted: { x: T0 } })).toMatchObject({ deleted: {}, backup: false })
  })
})

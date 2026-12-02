import { describe, expect, it } from 'vitest'
import type { RideChange } from '../api/contract'
import { acknowledge, applyServerChanges, hasPending, pendingChanges, stageAll, withDeleted, type SyncState } from './syncCore'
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
const state = (o: Partial<SyncState> = {}): SyncState => ({ rides: [], active: null, changed: {}, deleted: {}, ...o })

describe('ride backup sync on the device', () => {
  it('sends changed rides and deletions, oldest change first — never the ride being recorded', () => {
    const s = state({
      rides: [ride('a'), ride('live', { endedAtMs: null })],
      active: { id: 'live' },
      changed: { a: T0 + 20, live: T0 + 30 },
      deleted: { gone: T0 + 10 },
    })
    expect(pendingChanges(s)).toEqual([
      { id: 'gone', updatedAtMs: T0 + 10, ride: null },
      { id: 'a', updatedAtMs: T0 + 20, ride: ride('a') },
    ])
    expect(hasPending(state({ rides: [ride('live', { endedAtMs: null })], active: { id: 'live' }, changed: { live: T0 } }))).toBe(false)
  })

  it('sends in batches by count and by size', () => {
    const rides = Array.from({ length: 5 }, (_, i) => ride(`r${i}`, { line: 'x'.repeat(1000) }))
    const s = state({ rides, changed: Object.fromEntries(rides.map((r, i) => [r.id, T0 + i])) })
    expect(pendingChanges(s, 2)).toHaveLength(2)
    expect(pendingChanges(s, 100, 3200)).toHaveLength(2)
    // A ride larger than the limit still goes, alone.
    expect(pendingChanges(s, 100, 10)).toHaveLength(1)
  })

  it('forgets what the server has, unless the ride changed again meanwhile', () => {
    const sent: RideChange[] = [
      { id: 'a', updatedAtMs: T0, ride: ride('a') },
      { id: 'b', updatedAtMs: T0, ride: ride('b') },
      { id: 'gone', updatedAtMs: T0, ride: null },
    ]
    expect(acknowledge({ changed: { a: T0, b: T0 + 5 }, deleted: { gone: T0 } }, sent)).toEqual({ changed: { b: T0 + 5 }, deleted: {} })
  })

  it('takes other devices’ rides, edits and deletions; keeps its own later changes and the ride being recorded', () => {
    const s = state({
      rides: [ride('mine', { meters: 1 }), ride('theirs'), ride('old'), ride('live', { endedAtMs: null })],
      active: { id: 'live' },
      changed: { mine: T0 + 50 },
    })
    const next = applyServerChanges(s, [
      { id: 'mine', updatedAtMs: T0 + 10, ride: ride('mine', { meters: 999 }) }, // older than this device's edit
      { id: 'theirs', updatedAtMs: T0 + 10, ride: ride('theirs', { meters: 3000 }) },
      { id: 'old', updatedAtMs: T0 + 10, ride: null },
      { id: 'new', updatedAtMs: T0 + 10, ride: ride('new', { startedAtMs: T0 + 1000, endedAtMs: T0 + 601_000 }) },
      { id: 'live', updatedAtMs: T0 + 99, ride: null },
      { id: 'broken', updatedAtMs: T0, ride: { id: 'broken' } as RideRecord },
    ])
    const byId = new Map(next.rides.map((r) => [r.id, r]))
    expect(byId.get('mine')?.meters).toBe(1)
    expect(byId.get('theirs')?.meters).toBe(3000)
    expect(byId.has('old')).toBe(false)
    expect(byId.has('new')).toBe(true)
    expect(byId.has('live')).toBe(true)
    expect(byId.has('broken')).toBe(false)
    expect(next.changed).toEqual({ mine: T0 + 50 })
    // Newest first, as the history keeps them.
    expect(next.rides[0]!.id).toBe('new')
  })

  it('a server change later than a deletion made here brings the ride back (the later change wins)', () => {
    const next = applyServerChanges(state({ deleted: { r: T0 } }), [{ id: 'r', updatedAtMs: T0 + 1, ride: ride('r') }])
    expect(next.rides.map((r) => r.id)).toEqual(['r'])
    expect(next.deleted).toEqual({})
  })

  it('signing in marks every finished ride to send, keeping changes already marked', () => {
    expect(stageAll({ rides: [ride('a'), ride('b'), ride('live', { endedAtMs: null })], changed: { b: T0 + 99 } })).toEqual({ a: T0 + 600_000, b: T0 + 99 })
  })

  it('remembers at most a bounded number of deletions (the newest)', () => {
    expect(withDeleted({ a: 1, b: 2 }, ['c'], 3, 2)).toEqual({ b: 2, c: 3 })
  })
})

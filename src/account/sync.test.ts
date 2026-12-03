import { beforeEach, describe, expect, it } from 'vitest'
import type { RideChange, RidesSyncRequest, RidesSyncResponse } from '../api/contract'
import { AppError } from '../lib/errors'
import { useHistoryStore } from '../history/historyStore'
import type { RideRecord } from '../history/rides'
import { restoreAccount, useAccountStore } from './accountStore'
import { syncNow } from './sync'

const T0 = 1_800_000_000_000
const TOKEN = `v1.${'a'.repeat(64)}.${'B'.repeat(24)}.${'c'.repeat(43)}`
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

describe('syncing the ride backup', () => {
  beforeEach(() => {
    useHistoryStore.setState({ rides: [], active: null, seenReviews: [], recording: true, changed: {}, deleted: {}, backup: true })
    useAccountStore.setState({ session: { token: TOKEN, email: 'rider@example.com' }, cursor: 0, lastSyncMs: null, status: 'idle', notice: null })
  })

  it('sends this device’s changes, takes the server’s page by page, and remembers how far it got', async () => {
    useHistoryStore.setState({ rides: [ride('mine')], changed: { mine: T0 } })
    const asked: RidesSyncRequest[] = []
    const pages: RidesSyncResponse[] = [
      { cursor: 5, changes: [{ id: 'theirs', updatedAtMs: T0, ride: ride('theirs', { startedAtMs: T0 + 1, endedAtMs: T0 + 600_001 }) }], more: true },
      { cursor: 9, changes: [{ id: 'other', updatedAtMs: T0, ride: ride('other', { startedAtMs: T0 + 2, endedAtMs: T0 + 600_002 }) }], more: false },
    ]
    const ok = await syncNow({ ridesSync: async (body) => (asked.push(structuredClone(body)), pages.shift()!), now: () => T0 + 5 })
    expect(ok).toBe(true)
    expect(asked.map((a) => [a.cursor, a.changes.map((c) => c.id)])).toEqual([
      [0, ['mine']],
      [5, []],
    ])
    expect(useHistoryStore.getState().rides.map((r) => r.id)).toEqual(['other', 'theirs', 'mine'])
    expect(useHistoryStore.getState().changed).toEqual({})
    expect(useAccountStore.getState()).toMatchObject({ cursor: 9, lastSyncMs: T0 + 5, status: 'idle' })
  })

  it('a session ended elsewhere signs this device out, keeping its rides', async () => {
    useHistoryStore.setState({ rides: [ride('mine')], changed: { mine: T0 } })
    const ok = await syncNow({
      ridesSync: async () => {
        throw new AppError('unauthorized', 'Signed out', { status: 401 })
      },
      now: () => T0,
    })
    expect(ok).toBe(false)
    expect(useAccountStore.getState()).toMatchObject({ session: null, notice: 'signedOutElsewhere' })
    expect(useHistoryStore.getState().rides.map((r) => r.id)).toEqual(['mine'])
  })

  it('a failure leaves the changes to send next time', async () => {
    useHistoryStore.setState({ rides: [ride('mine')], changed: { mine: T0 } })
    const ok = await syncNow({
      ridesSync: async () => {
        throw new AppError('network', 'offline')
      },
      now: () => T0,
    })
    expect(ok).toBe(false)
    expect(useAccountStore.getState().status).toBe('error')
    expect(useHistoryStore.getState().changed).toEqual({ mine: T0 })
  })

  it('does nothing signed out', async () => {
    useAccountStore.setState({ session: null })
    expect(await syncNow({ ridesSync: async () => ({ cursor: 0, changes: [] as RideChange[], more: false }), now: () => T0 })).toBe(false)
  })

  it('restores a stored account only with a well-formed session token', () => {
    expect(restoreAccount({ session: { token: TOKEN, email: 'a@b.c' }, cursor: 7, lastSyncMs: T0 })).toEqual({ session: { token: TOKEN, email: 'a@b.c' }, cursor: 7, lastSyncMs: T0 })
    expect(restoreAccount({ session: { token: 'nope' }, cursor: 7 })).toEqual({ session: null, cursor: 0, lastSyncMs: null })
    expect(restoreAccount(null).session).toBeNull()
  })
})

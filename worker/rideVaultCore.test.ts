import { describe, expect, it } from 'vitest'
import { ACCOUNT, HISTORY } from '../src/config'
import type { RideChange } from '../src/api/contract'
import type { RideRecord } from '../src/history/rides'
import { RideVaultCore, type VaultStorage } from './rideVaultCore'

/**
 * Durable Object KV storage in memory: keys listed in order, at most 128 keys per get, put or delete (like Cloudflare's;
 * workerd on a computer doesn't enforce it, so only this fake catches a read of a whole page at once).
 */
function memoryVaultStorage(): VaultStorage & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>()
  const copy = <T>(v: T): T => (v === undefined ? v : (structuredClone(v) as T))
  return {
    map,
    get: (async (k: string | string[]) => {
      if (Array.isArray(k)) {
        if (k.length > 128) throw new Error('too many keys in one get')
        return new Map(k.filter((key) => map.has(key)).map((key) => [key, copy(map.get(key))]))
      }
      return copy(map.get(k))
    }) as VaultStorage['get'],
    async put(entries) {
      if (Object.keys(entries).length > 128) throw new Error('too many keys in one put')
      for (const [k, v] of Object.entries(entries)) map.set(k, copy(v))
    },
    async delete(keys) {
      if (keys.length > 128) throw new Error('too many keys in one delete')
      let n = 0
      for (const k of keys) if (map.delete(k)) n++
      return n
    },
    list: (async ({ prefix, start, limit }: { prefix: string; start?: string; limit?: number }) => {
      const keys = [...map.keys()].filter((k) => k.startsWith(prefix) && (start === undefined || k >= start)).sort()
      return new Map(keys.slice(0, limit ?? keys.length).map((k) => [k, copy(map.get(k))]))
    }) as VaultStorage['list'],
    async deleteAll() {
      map.clear()
    },
  }
}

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
const put = (r: RideRecord, at: number): RideChange => ({ id: r.id, updatedAtMs: at, ride: r })
const del = (id: string, at: number): RideChange => ({ id, updatedAtMs: at, ride: null })

function vault() {
  const storage = memoryVaultStorage()
  let now = T0
  let n = 0
  const core = new RideVaultCore({ storage, now: () => now, newSessionId: () => `session-${String(++n).padStart(16, '0')}` })
  return { core, storage, advance: (ms: number) => (now += ms) }
}

describe('the ride backup (RideVault)', () => {
  it('passes one device’s rides to another, and not back to the device that sent them', async () => {
    const { core } = vault()
    const phone = await core.createSession()
    const laptop = await core.createSession()
    const sent = await core.sync(phone, 0, [put(ride('a'), T0), put(ride('b'), T0 + 1)])
    expect(sent).toEqual({ cursor: 2, changes: [], more: false })
    const got = await core.sync(laptop, 0, [])
    expect(got?.changes.map((c) => c.id)).toEqual(['a', 'b'])
    expect(got?.cursor).toBe(2)
    // Nothing new since.
    expect(await core.sync(laptop, 2, [])).toEqual({ cursor: 2, changes: [], more: false })
  })

  it('keeps the later change of a ride, whichever device sends it first', async () => {
    const { core } = vault()
    const a = await core.createSession()
    const b = await core.createSession()
    await core.sync(a, 0, [put(ride('r', { endEstimated: false }), T0 + 50)])
    // An older edit arriving late loses, and the device is told the newer version.
    const late = await core.sync(b, 0, [put(ride('r', { endEstimated: true }), T0 + 10)])
    expect(late?.changes).toEqual([{ id: 'r', updatedAtMs: T0 + 50, ride: ride('r', { endEstimated: false }) }])
    // A newer one wins.
    await core.sync(b, late!.cursor, [put(ride('r', { meters: 2500 }), T0 + 60)])
    const seen = await core.sync(a, 1, [])
    expect(seen?.changes).toEqual([{ id: 'r', updatedAtMs: T0 + 60, ride: ride('r', { meters: 2500 }) }])
  })

  it('tells a device whose edit lost the server’s version, even one it had already synced past', async () => {
    const { core } = vault()
    const a = await core.createSession()
    const b = await core.createSession()
    await core.sync(a, 0, [put(ride('r', { meters: 3000 }), T0 + 100)])
    const synced = await core.sync(b, 0, [])
    // B's clock runs slow: its later edit carries an earlier time, and loses.
    const res = await core.sync(b, synced!.cursor, [put(ride('r', { meters: 1 }), T0 + 50)])
    expect(res?.changes).toEqual([{ id: 'r', updatedAtMs: T0 + 100, ride: ride('r', { meters: 3000 }) }])
  })

  it('passes deletions on, and a change sent twice (its answer lost) is taken once', async () => {
    const { core, storage } = vault()
    const a = await core.createSession()
    const b = await core.createSession()
    await core.sync(a, 0, [put(ride('r'), T0)])
    expect(await core.sync(a, 1, [put(ride('r'), T0)])).toEqual({ cursor: 1, changes: [], more: false })
    await core.sync(a, 1, [del('r', T0 + 5)])
    const got = await core.sync(b, 1, [])
    expect(got?.changes).toEqual([{ id: 'r', updatedAtMs: T0 + 5, ride: null }])
    // A deletion of a ride the server never had leaves nothing behind.
    await core.sync(a, 2, [del('never', T0)])
    expect([...storage.map.keys()].some((k) => k.includes('never'))).toBe(false)
    // One change-order entry per ride: the earlier one went when it changed again.
    expect([...storage.map.keys()].filter((k) => k.startsWith('q:'))).toHaveLength(1)
  })

  it('numbers a ride named twice in one request once, by its latest change', async () => {
    const { core, storage } = vault()
    const a = await core.createSession()
    const b = await core.createSession()
    await core.sync(a, 0, [put(ride('r', { meters: 1000 }), T0 + 1), put(ride('r', { meters: 3000 }), T0 + 9), put(ride('r', { meters: 2000 }), T0 + 5)])
    expect([...storage.map.keys()].filter((k) => k.startsWith('q:'))).toHaveLength(1)
    const got = await core.sync(b, 0, [])
    expect(got?.changes).toEqual([{ id: 'r', updatedAtMs: T0 + 9, ride: ride('r', { meters: 3000 }) }])
  })

  it('writes a sync’s changes as one batch: every storage call is made before any is awaited', async () => {
    const { core, storage } = vault()
    const a = await core.createSession()
    // Storage calls that finish a tick later, counting how many were pending at once.
    let pending = 0
    let most = 0
    const slow =
      <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
      async (...args: A): Promise<R> => {
        pending++
        most = Math.max(most, pending)
        await new Promise((r) => setTimeout(r, 0))
        pending--
        return fn(...args)
      }
    storage.put = slow(storage.put.bind(storage))
    storage.delete = slow(storage.delete.bind(storage))
    // 100 rides: 200 keys and the counter, more than one put takes.
    await core.sync(a, 0, Array.from({ length: ACCOUNT.pushMaxRides }, (_, i) => put(ride(`r${i}`), T0 + i)))
    expect(most).toBeGreaterThanOrEqual(2)
    expect([...storage.map.keys()].filter((k) => k.startsWith('r:'))).toHaveLength(ACCOUNT.pushMaxRides)
  })

  it('answers a long history a page at a time (a page names more rides than one storage read takes)', async () => {
    const { core } = vault()
    const a = await core.createSession()
    const b = await core.createSession()
    const total = ACCOUNT.pullPageSize + 30
    for (let i = 0; i < total; i += ACCOUNT.pushMaxRides) {
      const batch = Array.from({ length: Math.min(ACCOUNT.pushMaxRides, total - i) }, (_, j) => put(ride(`r${i + j}`, { startedAtMs: T0 + i + j, endedAtMs: T0 + i + j + 600_000 }), T0 + i + j))
      await core.sync(a, 0, batch)
    }
    const first = await core.sync(b, 0, [])
    expect(first?.changes).toHaveLength(ACCOUNT.pullPageSize)
    expect(first?.more).toBe(true)
    const second = await core.sync(b, first!.cursor, [])
    expect(second?.changes).toHaveLength(30)
    expect(second).toMatchObject({ more: false, cursor: total })
  })

  it('keeps at most HISTORY.maxRides rides: the oldest become deletions every device sees', async () => {
    const { core } = vault()
    const a = await core.createSession()
    const n = HISTORY.maxRides + 2
    for (let i = 0; i < n; i += ACCOUNT.pushMaxRides) {
      const batch = Array.from({ length: Math.min(ACCOUNT.pushMaxRides, n - i) }, (_, j) => put(ride(`r${i + j}`, { startedAtMs: T0 + (i + j) * 1000, endedAtMs: T0 + (i + j) * 1000 + 600_000 }), T0 + i + j))
      await core.sync(a, 0, batch)
    }
    const b = await core.createSession()
    let cursor = 0
    const seen = new Map<string, RideChange>()
    for (;;) {
      const page = await core.sync(b, cursor, [])
      for (const c of page!.changes) seen.set(c.id, c)
      cursor = page!.cursor
      if (!page!.more) break
    }
    expect([...seen.values()].filter((c) => c.ride).length).toBe(HISTORY.maxRides)
    expect(seen.get('r0')?.ride).toBeNull()
    expect(seen.get('r1')?.ride).toBeNull()
    expect(seen.get('r2')?.ride).not.toBeNull()
  })

  it('keeps route lines on the newest HISTORY.maxRidesWithLine rides only, like a device (bounded storage and downloads)', async () => {
    const { core, storage } = vault()
    const a = await core.createSession()
    const line = '_p~iF~ps|U_ulLnnqC_mqNvxq`@'
    const n = HISTORY.maxRidesWithLine + 60
    for (let i = 0; i < n; i += ACCOUNT.pushMaxRides) {
      const batch = Array.from({ length: Math.min(ACCOUNT.pushMaxRides, n - i) }, (_, j) => put(ride(`r${i + j}`, { startedAtMs: T0 + (i + j) * 1000, endedAtMs: T0 + (i + j) * 1000 + 600_000, line }), T0 + i + j))
      await core.sync(a, 0, batch)
    }
    const stored = [...storage.map.entries()].filter(([k]) => k.startsWith('r:')) as Array<[string, { seq: number; ride: RideRecord }]>
    expect(stored.filter(([, r]) => r.ride.line).length).toBe(HISTORY.maxRidesWithLine)
    // The oldest lost their line; the newest kept it.
    expect(stored.find(([k]) => k === 'r:r0')?.[1].ride.line).toBeNull()
    expect(stored.find(([k]) => k === `r:r${n - 1}`)?.[1].ride.line).toBe(line)
    // Quietly: no new change for any ride (every ride is still listed once, at the change it was sent with).
    const b = await core.createSession()
    let cursor = 0
    let listed = 0
    for (;;) {
      const page = await core.sync(b, cursor, [])
      listed += page!.changes.length
      cursor = page!.cursor
      if (!page!.more) break
    }
    expect(listed).toBe(n)
    expect(cursor).toBe(n)
  })

  it('signs devices out: by sign-out, after ACCOUNT.sessionIdleMs unused, and beyond ACCOUNT.maxSessions', async () => {
    const { core, advance } = vault()
    const first = await core.createSession()
    const other = await core.createSession()
    await core.signOut(first)
    expect(await core.sync(first, 0, [])).toBeNull()
    expect(await core.sync(other, 0, [])).not.toBeNull()
    advance(ACCOUNT.sessionIdleMs + 1)
    expect(await core.sync(other, 0, [])).toBeNull()

    const sessions: string[] = []
    for (let i = 0; i < ACCOUNT.maxSessions + 1; i++) {
      sessions.push(await core.createSession())
      advance(1000)
    }
    expect(await core.sync(sessions[0]!, 0, [])).toBeNull() // the least recently used went
    expect(await core.sync(sessions.at(-1)!, 0, [])).not.toBeNull()
  })

  it('deletes the whole account, and only for a signed-in device', async () => {
    const { core, storage } = vault()
    const a = await core.createSession()
    await core.sync(a, 0, [put(ride('r'), T0)])
    expect(await core.deleteAccount('session-unknown000000')).toBe(false)
    expect(storage.map.size).toBeGreaterThan(0)
    expect(await core.deleteAccount(a)).toBe(true)
    expect(storage.map.size).toBe(0)
    expect(await core.sync(a, 0, [])).toBeNull()
  })
})

// The account's ride backup and sessions, kept by its RideVault Durable Object (worker/rideVault.ts) in the object's
// key-value storage. Written against a small storage interface so it runs in Node tests.
//
// Keys: "meta" (the change counter and counts), "s:<session>" (a signed-in device), "r:<ride id>" (a ride, or the marker
// of a deleted one, with the change number it was last written at), "q:<change number>" → ride id (rides in the order
// they changed, so a device asks for everything after the last change it has).
import { ACCOUNT, HISTORY } from '../src/config'
import type { RideChange, RidesSyncResponse } from '../src/api/contract'
import type { RideRecord } from '../src/history/rides'

/** The part of Durable Object storage used here (its KV API). */
export interface VaultStorage {
  get<T = unknown>(key: string): Promise<T | undefined>
  get<T = unknown>(keys: string[]): Promise<Map<string, T>>
  put(entries: Record<string, unknown>): Promise<void>
  delete(keys: string[]): Promise<number>
  list<T = unknown>(options: { prefix: string; start?: string; limit?: number }): Promise<Map<string, T>>
  deleteAll(): Promise<void>
}

interface Meta {
  /** The last change number given out. */
  seq: number
  /** Rides kept, and markers of deleted rides kept. */
  live: number
  deletes: number
  /** Rides kept with their route line (absent in a vault from before it was counted: counted at the next trim). */
  lined?: number
}

/**
 * Lines kept beyond HISTORY.maxRidesWithLine before the oldest are dropped: a trim reads every ride, so it runs once per
 * this many new rides rather than after each one.
 */
const LINE_SLACK = 50
const hasLine = (r: StoredRide | undefined): boolean => !!r?.ride?.line

interface Session {
  createdAtMs: number
  usedAtMs: number
}

interface StoredRide {
  seq: number
  updatedAtMs: number
  ride: RideRecord | null
}

/**
 * Durable Object storage takes at most 128 keys per get, put or delete (both storage backends; workerd on a computer
 * doesn't enforce it, Cloudflare does).
 */
const BATCH = 128
const META = 'meta'
const sessionKey = (id: string) => `s:${id}`
const rideKey = (id: string) => `r:${id}`
const seqKey = (seq: number) => `q:${String(seq).padStart(15, '0')}`
/** A session's last use is written at most this often (a sync every few minutes needn't write it every time). */
const USED_WRITE_EVERY_MS = 60 * 60_000

/** The values of `keys` that exist, read BATCH keys at a time. */
async function getMany<T>(storage: VaultStorage, keys: readonly string[]): Promise<Map<string, T>> {
  const out = new Map<string, T>()
  for (let i = 0; i < keys.length; i += BATCH) for (const [k, v] of await storage.get<T>(keys.slice(i, i + BATCH))) out.set(k, v)
  return out
}

/**
 * Deletes `keys`, then writes `entries`, as one atomic change: every call is made before any is awaited, which Durable
 * Object storage commits together (its write coalescing). Awaited one by one, a failure between them could leave the
 * change counter behind the change list it numbers.
 */
async function commit(storage: VaultStorage, keys: readonly string[], entries: Record<string, unknown>): Promise<void> {
  const list = Object.entries(entries)
  const calls: Promise<unknown>[] = []
  for (let i = 0; i < keys.length; i += BATCH) calls.push(storage.delete(keys.slice(i, i + BATCH)))
  for (let i = 0; i < list.length; i += BATCH) calls.push(storage.put(Object.fromEntries(list.slice(i, i + BATCH))))
  await Promise.all(calls)
}

/** One change per ride: the latest (a request that names a ride twice must not number it twice). */
function latestPerRide(changes: readonly RideChange[]): RideChange[] {
  const byId = new Map<string, RideChange>()
  for (const c of changes) {
    const seen = byId.get(c.id)
    if (!seen || c.updatedAtMs >= seen.updatedAtMs) byId.set(c.id, c)
  }
  return [...byId.values()]
}

export interface VaultDeps {
  storage: VaultStorage
  now: () => number
  newSessionId: () => string
}

export class RideVaultCore {
  private readonly deps: VaultDeps
  constructor(deps: VaultDeps) {
    this.deps = deps
  }

  private get storage() {
    return this.deps.storage
  }

  private async meta(): Promise<Meta> {
    return (await this.storage.get<Meta>(META)) ?? { seq: 0, live: 0, deletes: 0, lined: 0 }
  }

  /** A device signed in: a new session (the least recently used goes when there are more than ACCOUNT.maxSessions). */
  async createSession(): Promise<string> {
    const now = this.deps.now()
    const id = this.deps.newSessionId()
    await this.storage.put({ [sessionKey(id)]: { createdAtMs: now, usedAtMs: now } satisfies Session })
    const sessions = [...(await this.storage.list<Session>({ prefix: 's:' })).entries()]
    if (sessions.length > ACCOUNT.maxSessions) {
      const stale = sessions.sort((a, b) => a[1].usedAtMs - b[1].usedAtMs).slice(0, sessions.length - ACCOUNT.maxSessions)
      await commit(this.storage, stale.map(([k]) => k).filter((k) => k !== sessionKey(id)), {})
    }
    return id
  }

  /**
   * Whether the session is still signed in (and now used). Answered, not thrown: an error's details don't survive the
   * Durable Object call, so the Worker turns false into 401 itself.
   */
  private async useSession(id: string): Promise<boolean> {
    const now = this.deps.now()
    const s = await this.storage.get<Session>(sessionKey(id))
    if (!s) return false
    if (now - s.usedAtMs > ACCOUNT.sessionIdleMs) {
      await this.storage.delete([sessionKey(id)])
      return false
    }
    if (now - s.usedAtMs > USED_WRITE_EVERY_MS) await this.storage.put({ [sessionKey(id)]: { ...s, usedAtMs: now } satisfies Session })
    return true
  }

  async signOut(session: string): Promise<void> {
    await this.storage.delete([sessionKey(session)])
  }

  /** Deletes the account: every ride, marker and session. False: the session had ended (nothing deleted). */
  async deleteAccount(session: string): Promise<boolean> {
    if (!(await this.useSession(session))) return false
    await this.storage.deleteAll()
    return true
  }

  /**
   * Takes the device's changes (the later change of a ride wins; one the server already has is a no-op), then answers the
   * changes after `cursor` other than the ones just taken. Null: the session had ended.
   */
  async sync(session: string, cursor: number, sent: readonly RideChange[]): Promise<RidesSyncResponse | null> {
    if (!(await this.useSession(session))) return null
    const meta = await this.meta()
    const changes = latestPerRide(sent)
    const stored = await getMany<StoredRide>(this.storage, changes.map((c) => rideKey(c.id)))
    const writes: Record<string, unknown> = {}
    const stale: string[] = []
    /** Rides this request leaves as the device sent them: not echoed back. */
    const taken = new Set<string>()
    /**
     * Changes refused because the server's version is later: the device gets that version back, even when it is older
     * than the device's cursor (a phone whose clock runs slow edits a ride it already had: without this it would keep
     * its own copy, which the server never takes).
     */
    const lost = new Map<string, RideChange>()
    for (const c of changes) {
      const prev = stored.get(rideKey(c.id))
      if (prev && prev.updatedAtMs >= c.updatedAtMs) {
        if (prev.updatedAtMs === c.updatedAtMs && (prev.ride === null) === (c.ride === null)) taken.add(c.id) // sent again (an answer lost)
        else lost.set(c.id, { id: c.id, updatedAtMs: prev.updatedAtMs, ride: prev.ride })
        continue
      }
      // A deletion of a ride the server never had: nothing to keep, nothing for other devices to delete.
      if (!prev && c.ride === null) {
        taken.add(c.id)
        continue
      }
      const seq = ++meta.seq
      if (prev) stale.push(seqKey(prev.seq))
      const next: StoredRide = { seq, updatedAtMs: c.updatedAtMs, ride: c.ride }
      writes[rideKey(c.id)] = next
      writes[seqKey(seq)] = c.id
      stored.set(rideKey(c.id), next)
      taken.add(c.id)
      if (prev?.ride ?? null) meta.live--
      else if (prev) meta.deletes--
      if (c.ride) meta.live++
      else meta.deletes++
      if (meta.lined !== undefined) meta.lined += Number(hasLine(next)) - Number(hasLine(prev))
    }
    if (Object.keys(writes).length) {
      await commit(this.storage, stale, { ...writes, [META]: meta })
      await this.trim(meta)
    }
    const res = await this.changesAfter(Math.min(Math.max(0, cursor), meta.seq), meta.seq, taken)
    if (!lost.size) return res
    return { ...res, changes: [...lost.values(), ...res.changes.filter((c) => !lost.has(c.id))] }
  }

  /** Changes after `cursor`, a page at a time, without the ones the device itself just sent. */
  private async changesAfter(cursor: number, last: number, taken: ReadonlySet<string>): Promise<RidesSyncResponse> {
    if (cursor >= last) return { cursor: last, changes: [], more: false }
    const page = await this.storage.list<string>({ prefix: 'q:', start: seqKey(cursor + 1), limit: ACCOUNT.pullPageSize })
    const ids = [...page.values()].filter((id) => !taken.has(id))
    // A page (ACCOUNT.pullPageSize) can name more rides than one storage read takes.
    const rides = await getMany<StoredRide>(this.storage, ids.map(rideKey))
    const changes: RideChange[] = []
    for (const id of ids) {
      const r = rides.get(rideKey(id))
      if (r) changes.push({ id, updatedAtMs: r.updatedAtMs, ride: r.ride })
    }
    const lastKey = [...page.keys()].at(-1)
    const reached = lastKey ? Number(lastKey.slice(2)) : last
    const more = page.size >= ACCOUNT.pullPageSize && reached < last
    return { cursor: more ? reached : last, changes, more }
  }

  /**
   * Keeps the backup bounded like the device's history: at most HISTORY.maxRides rides (the oldest become deletions, as
   * every device drops them too), ACCOUNT.maxServerDeletes markers (the oldest are forgotten), and route lines on the
   * newest HISTORY.maxRidesWithLine rides only (a device keeps no more; a line is most of a ride's size, so without this
   * an account could hold ~2,000 × 40 kB, and a new device would download lines it drops at once). An older ride loses its
   * line quietly — same change number and time: devices dropped it already, and nothing else about the ride changed.
   */
  private async trim(meta: Meta): Promise<void> {
    const tooManyLines = meta.lined === undefined || meta.lined > HISTORY.maxRidesWithLine + LINE_SLACK
    if (meta.live <= HISTORY.maxRides && meta.deletes <= ACCOUNT.maxServerDeletes && !tooManyLines) return
    const all = [...(await this.storage.list<StoredRide>({ prefix: 'r:' })).entries()]
    const writes: Record<string, unknown> = {}
    const gone: string[] = []
    const rides = all.filter(([, r]) => r.ride !== null).sort((a, b) => a[1].ride!.startedAtMs - b[1].ride!.startedAtMs)
    const now = this.deps.now()
    const dropped = Math.max(0, rides.length - HISTORY.maxRides)
    for (const [key, r] of rides.slice(0, dropped)) {
      const seq = ++meta.seq
      gone.push(seqKey(r.seq))
      writes[key] = { seq, updatedAtMs: Math.max(now, r.updatedAtMs + 1), ride: null } satisfies StoredRide
      writes[seqKey(seq)] = key.slice(2)
      meta.live--
      meta.deletes++
    }
    // The kept rides, newest first: lines on the newest HISTORY.maxRidesWithLine only.
    const kept = rides.slice(dropped).reverse()
    for (const [key, r] of kept.slice(HISTORY.maxRidesWithLine)) if (hasLine(r)) writes[key] = { ...r, ride: { ...r.ride!, line: null } } satisfies StoredRide
    meta.lined = kept.slice(0, HISTORY.maxRidesWithLine).filter(([, r]) => hasLine(r)).length
    const markers = all.filter(([key, r]) => r.ride === null && !(key in writes)).sort((a, b) => a[1].updatedAtMs - b[1].updatedAtMs)
    for (const [key, r] of markers.slice(0, Math.max(0, meta.deletes - ACCOUNT.maxServerDeletes))) {
      gone.push(key, seqKey(r.seq))
      meta.deletes--
    }
    await commit(this.storage, gone, { ...writes, [META]: meta })
  }
}

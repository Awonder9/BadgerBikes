// Keeping the device's ride history in step with the account's backup (docs/ARCHITECTURE.md §8d): which local changes
// to send, what to forget once the server has them, and how the server's changes merge in. Of two versions of a ride
// the later change wins (`updatedAtMs`); a deletion is a change too, so a ride deleted on one device goes from the
// others. The ride being recorded is sent only once it has ended.
// Pure: no DOM, no storage, no clock (times are passed in).
import { ACCOUNT } from '../config'
import type { RideChange } from '../api/contract'
import { capRides, validateRide, type RideRecord } from './rides'

/** The part of the history store sync works on. */
export interface SyncState {
  /** Newest first. */
  rides: RideRecord[]
  /** The ride being recorded (never sent, never replaced by the server's copy). */
  active: { id: string } | null
  /** Rides changed on this device and not yet on the server: id → when it changed. */
  changed: Record<string, number>
  /** Rides deleted on this device and not yet on the server: id → when. */
  deleted: Record<string, number>
}

/** The next batch of this device's changes, oldest change first, within ACCOUNT.pushMaxRides and pushMaxBytes. */
export function pendingChanges(s: SyncState, maxRides: number = ACCOUNT.pushMaxRides, maxBytes: number = ACCOUNT.pushMaxBytes): RideChange[] {
  const byId = new Map(s.rides.map((r) => [r.id, r]))
  const all: RideChange[] = []
  for (const [id, at] of Object.entries(s.deleted)) all.push({ id, updatedAtMs: at, ride: null })
  for (const [id, at] of Object.entries(s.changed)) {
    const ride = byId.get(id)
    if (ride && ride.endedAtMs !== null && id !== s.active?.id) all.push({ id, updatedAtMs: at, ride })
  }
  all.sort((a, b) => a.updatedAtMs - b.updatedAtMs)
  const batch: RideChange[] = []
  let bytes = 0
  for (const c of all) {
    const size = JSON.stringify(c).length + 1
    if (batch.length >= maxRides || (batch.length > 0 && bytes + size > maxBytes)) break
    batch.push(c)
    bytes += size
  }
  return batch
}

/** True while the device has changes the server hasn't got (the ride being recorded doesn't count until it ends). */
export const hasPending = (s: SyncState): boolean => pendingChanges(s, 1).length > 0

/** The server has `sent`: forgets those changes — unless the ride changed again meanwhile (then that change is still to send). */
export function acknowledge(s: Pick<SyncState, 'changed' | 'deleted'>, sent: readonly RideChange[]): Pick<SyncState, 'changed' | 'deleted'> {
  const changed = { ...s.changed }
  const deleted = { ...s.deleted }
  for (const c of sent) {
    if (c.ride && changed[c.id] === c.updatedAtMs) delete changed[c.id]
    if (!c.ride && deleted[c.id] === c.updatedAtMs) delete deleted[c.id]
  }
  return { changed, deleted }
}

/**
 * Merges changes from the server (other devices' edits, rides, deletions). A ride this device changed later than the
 * server's version keeps the device's version (it is still to be sent); the ride being recorded is left alone. Records
 * from the server are validated like stored ones.
 */
export function applyServerChanges(s: SyncState, changes: readonly RideChange[]): Pick<SyncState, 'rides' | 'changed' | 'deleted'> {
  const rides = new Map(s.rides.map((r) => [r.id, r]))
  const changed = { ...s.changed }
  const deleted = { ...s.deleted }
  for (const c of changes) {
    if (c.id === s.active?.id) continue
    const mine = changed[c.id] ?? deleted[c.id]
    if (mine !== undefined && mine >= c.updatedAtMs) continue
    delete changed[c.id]
    delete deleted[c.id]
    if (c.ride === null) {
      rides.delete(c.id)
      continue
    }
    const ride = validateRide(c.ride)
    if (ride && ride.id === c.id && ride.endedAtMs !== null) rides.set(c.id, ride)
  }
  return { rides: capRides([...rides.values()]), changed, deleted }
}

/**
 * Every ride on the device marked to send (signing in: the rides recorded before go to the account). A ride's change
 * time is when it ended, so an edit made since on another device (a later change) is kept.
 */
export function stageAll(s: Pick<SyncState, 'rides' | 'changed'>): Record<string, number> {
  const changed = { ...s.changed }
  for (const r of s.rides) if (r.endedAtMs !== null && changed[r.id] === undefined) changed[r.id] = r.endedAtMs
  return changed
}

/** A deletion to remember, keeping at most ACCOUNT.maxPendingDeletes (the newest). */
export function withDeleted(deleted: Record<string, number>, ids: readonly string[], atMs: number, max: number = ACCOUNT.maxPendingDeletes): Record<string, number> {
  const next = { ...deleted }
  for (const id of ids) next[id] = atMs
  const entries = Object.entries(next)
  if (entries.length <= max) return next
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, max))
}

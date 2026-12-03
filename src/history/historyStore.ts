// The ride history store: rides recorded on this device (src/history/rides.ts), the ride being recorded now, and
// which reviews the rider has already opened. Persisted in localStorage (`bcycle.history`), validated on restore.
// Never sent anywhere — except a ride the rider chooses to send to Strava, and, while the rider is signed in, the
// account's ride backup (src/account/sync.ts), for which it remembers what changed here and isn't on the server yet.
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { RideChange } from '../api/contract'
import { requestPersistentStorage, safeStorage } from '../lib/storage'
import { capRides, validateRide, type RideRecord } from './rides'
import { acknowledge, applyServerChanges, stageAll, withDeleted } from './syncCore'

export interface HistoryState {
  /** Newest first. */
  rides: RideRecord[]
  /**
   * The ride being recorded (endedAtMs null), with the plan it follows (start dock, end, route) as a key; `ridden`: the
   * rider set off on that plan (opened its link, or unlocked a bike for it), so another plan after it is another ride,
   * not a change of plan.
   */
  active: { id: string; planKey: string; ridden: boolean } | null
  /** Reviews already opened: "week:2026-11-17", "month:2026-11", "year:2026". */
  seenReviews: string[]
  /** Rides are recorded (the rider can turn it off: then nothing new is kept, and the ride being recorded is dropped). */
  recording: boolean
  /** Rides changed on this device that the ride backup doesn't have yet: id → when (src/history/syncCore.ts). */
  changed: Record<string, number>
  /**
   * Rides deleted on this device that the ride backup still has: id → when. Kept only while `backup`: a deletion while
   * signed out stays on this device (the backup keeps that ride, as signing out said), and no list of deleted rides —
   * their ids say when they started — outlives a "Delete all rides".
   */
  deleted: Record<string, number>
  /** The history is kept in step with an account's ride backup (signed in): its deletions are remembered for it. */
  backup: boolean
  add(ride: RideRecord, planKey: string, ridden: boolean): void
  update(id: string, patch: Partial<RideRecord>): void
  /** The ride being recorded follows `planKey` now (the same plan updated, or another that replaced it). */
  follow(id: string, patch: Partial<RideRecord>, planKey: string, ridden: boolean): void
  /** Ends the active ride: its end (or, null, drops it: too short to have been a ride). */
  closeActive(end: { endedAtMs: number; endEstimated: boolean } | null): void
  remove(id: string): void
  markSeen(key: string): void
  setRecording(on: boolean): void
  /** Deletes every ride (and which reviews were seen) from this device — and, when signed in, from the backup. */
  clear(): void
  /** Sync: the server has these changes. */
  syncAcknowledge(sent: readonly RideChange[]): void
  /** Sync: other devices' changes, merged in (the later change of a ride wins). */
  syncApply(changes: readonly RideChange[]): void
  /** Sync: signing in — every ride on the device is to go to the account (deletions from before it don't). */
  syncStageAll(): void
  /** Sync: a signed-in device's history is backed up from now on (signing in, or a session from before `backup`). */
  syncBegin(): void
  /** Signing out: nothing more to send; `forgetRides` also takes the finished rides off this device (not off the backup). */
  syncReset(forgetRides: boolean): void
}

/** When a ride changed: now, and always after its previous change (two changes in one millisecond stay two). */
const stamp = (prev: number | undefined): number => Math.max(Date.now(), (prev ?? 0) + 1)
const withChanged = (changed: Record<string, number>, id: string): Record<string, number> => ({ ...changed, [id]: stamp(changed[id]) })
const without = (map: Record<string, number>, id: string): Record<string, number> => {
  if (!(id in map)) return map
  const { [id]: _gone, ...rest } = map
  return rest
}

const MAX_SEEN = 200
/** Where the history is kept (localStorage, by zustand's persist). */
const STORE_KEY = 'bcycle.history'

export const useHistoryStore = create<HistoryState>()(
  persist(
    (set) => ({
      rides: [],
      active: null,
      seenReviews: [],
      recording: true,
      changed: {},
      deleted: {},
      backup: false,
      add: (ride, planKey, ridden) =>
        set((s) => ({ rides: capRides([ride, ...s.rides.filter((r) => r.id !== ride.id)]), active: { id: ride.id, planKey, ridden }, changed: withChanged(s.changed, ride.id) })),
      update: (id, patch) =>
        set((s) => (s.rides.some((r) => r.id === id) ? { rides: s.rides.map((r) => (r.id === id ? { ...r, ...patch, id } : r)), changed: withChanged(s.changed, id) } : s)),
      follow: (id, patch, planKey, ridden) =>
        set((s) =>
          s.active?.id === id ? { rides: s.rides.map((r) => (r.id === id ? { ...r, ...patch, id } : r)), active: { id, planKey, ridden }, changed: withChanged(s.changed, id) } : s,
        ),
      closeActive: (end) =>
        set((s) => {
          if (!s.active) return s
          const id = s.active.id
          // Dropped (too short): it was never sent (a ride is sent once it has ended), so there is nothing to delete.
          if (!end) return { active: null, rides: s.rides.filter((r) => r.id !== id), changed: without(s.changed, id) }
          return { active: null, rides: s.rides.map((r) => (r.id === id ? { ...r, ...end } : r)), changed: withChanged(s.changed, id) }
        }),
      remove: (id) =>
        set((s) => ({
          rides: s.rides.filter((r) => r.id !== id),
          active: s.active?.id === id ? null : s.active,
          changed: without(s.changed, id),
          deleted: s.backup ? withDeleted(s.deleted, [id], stamp(s.deleted[id])) : {},
        })),
      markSeen: (key) => set((s) => (s.seenReviews.includes(key) ? s : { seenReviews: [...s.seenReviews, key].slice(-MAX_SEEN) })),
      setRecording: (on) =>
        set((s) =>
          on
            ? { recording: true }
            : { recording: false, active: null, rides: s.active ? s.rides.filter((r) => r.id !== s.active?.id) : s.rides, changed: s.active ? without(s.changed, s.active.id) : s.changed },
        ),
      clear: () =>
        set((s) => ({
          rides: [],
          active: null,
          seenReviews: [],
          changed: {},
          deleted: s.backup
            ? withDeleted(
                s.deleted,
                s.rides.filter((r) => r.endedAtMs !== null).map((r) => r.id),
                stamp(Object.values(s.deleted).reduce((a, b) => Math.max(a, b), 0)),
              )
            : {},
        })),
      syncAcknowledge: (sent) => set((s) => acknowledge(s, sent)),
      syncApply: (changes) => set((s) => applyServerChanges(s, changes)),
      syncStageAll: () => set((s) => ({ changed: stageAll(s), deleted: {}, backup: true })),
      syncBegin: () => set((s) => (s.backup ? s : { backup: true })),
      syncReset: (forgetRides) =>
        set((s) => {
          if (!forgetRides) return { changed: {}, deleted: {}, backup: false }
          // The ride being recorded stays: the rider is on the bike.
          const active = s.active ? s.rides.filter((r) => r.id === s.active?.id) : []
          const at = s.active ? s.changed[s.active.id] : undefined
          return { rides: active, seenReviews: [], changed: s.active && at !== undefined ? { [s.active.id]: at } : {}, deleted: {}, backup: false }
        }),
    }),
    {
      name: STORE_KEY,
      version: 1,
      storage: createJSONStorage(() => safeStorage('local')),
      partialize: (s) => ({ rides: s.rides, active: s.active, seenReviews: s.seenReviews, recording: s.recording, changed: s.changed, deleted: s.deleted, backup: s.backup }),
      merge: (persisted, current) => ({ ...current, ...restoreHistory(persisted) }),
    },
  ),
)

// Another tab of the app saved the history (it recorded, edited or deleted rides): this tab takes it over, or its next
// save would write its own older copy over those rides. (Reading it back writes nothing, so tabs don't ping-pong.)
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORE_KEY || e.key === null) void useHistoryStore.persist.rehydrate()
  })
  // Once there is a ride worth keeping, ask the browser not to evict the site's storage (to free space, or Safari's
  // deletion after days without a visit): once per page load, at launch if rides are already kept, else when the first
  // one ends. Not asked before: Firefox asks the rider, and the question only makes sense once there is history.
  let askedToKeep = false
  const askToKeep = (s: HistoryState) => {
    if (askedToKeep || !s.rides.some((r) => r.endedAtMs !== null)) return
    askedToKeep = true
    void requestPersistentStorage()
  }
  useHistoryStore.subscribe(askToKeep)
  askToKeep(useHistoryStore.getState())
}

/** A stored history, validated record by record (a bad one is dropped, not the whole history). */
export function restoreHistory(raw: unknown): Pick<HistoryState, 'rides' | 'active' | 'seenReviews' | 'recording' | 'changed' | 'deleted' | 'backup'> {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const rides = capRides(Array.isArray(o.rides) ? o.rides.map(validateRide).filter((r): r is RideRecord => r !== null) : [])
  const a = o.active as { id?: unknown; planKey?: unknown; ridden?: unknown } | null | undefined
  const active =
    a && typeof a.id === 'string' && typeof a.planKey === 'string' && rides.some((r) => r.id === a.id && r.endedAtMs === null)
      ? { id: a.id, planKey: a.planKey.slice(0, 300), ridden: a.ridden !== false }
      : null
  // A ride left open without being active can't be closed by anyone: drop it.
  const kept = rides.filter((r) => r.endedAtMs !== null || r.id === active?.id)
  const seenReviews = Array.isArray(o.seenReviews) ? o.seenReviews.filter((k): k is string => typeof k === 'string' && /^(week|month|year):[0-9-]{4,10}$/.test(k)).slice(-MAX_SEEN) : []
  const ids = new Set(kept.map((r) => r.id))
  const backup = o.backup === true
  return {
    rides: kept,
    active,
    seenReviews,
    recording: o.recording !== false,
    // Changes of rides that are gone have nothing to send; deletions are of rides that are gone (and only kept for a backup).
    changed: stamps(o.changed, (id) => ids.has(id)),
    deleted: backup ? stamps(o.deleted, (id) => !ids.has(id)) : {},
    backup,
  }
}

const RIDE_ID = /^[A-Za-z0-9_.:-]{1,120}$/

/** A stored id → time map (storage is untrusted). */
function stamps(v: unknown, keep: (id: string) => boolean): Record<string, number> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
  const out: Record<string, number> = {}
  for (const [id, at] of Object.entries(v as Record<string, unknown>)) if (RIDE_ID.test(id) && typeof at === 'number' && Number.isFinite(at) && at > 0 && keep(id)) out[id] = at
  return out
}

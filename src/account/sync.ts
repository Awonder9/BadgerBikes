// The ride backup on the device (docs/ARCHITECTURE.md §8d): while signed in, the history (src/history/historyStore.ts)
// is kept in step with the account's copy. A sync sends this device's changes in batches and takes other devices'
// changes a page at a time (merge rules: src/history/syncCore.ts). It runs a few seconds after the history changes,
// when the app comes back to the front or online, and again after a failure (backing off). Signing out and deleting the
// account are here too. Loaded only while signed in.
import { api } from '../api/client'
import type { RidesSyncRequest, RidesSyncResponse } from '../api/contract'
import { ACCOUNT } from '../config'
import { toAppError } from '../lib/errors'
import { useHistoryStore } from '../history/historyStore'
import { pendingChanges } from '../history/syncCore'
import { useAccountStore } from './accountStore'

export interface SyncDeps {
  ridesSync: (body: RidesSyncRequest) => Promise<RidesSyncResponse>
  now: () => number
}

const realDeps: SyncDeps = { ridesSync: (body) => api.ridesSync(body), now: () => Date.now() }

/** Requests in one sync at most (a first sync of a full history is a few dozen); the next sync goes on from there. */
const MAX_ROUNDS = 100

/** The session ended on the server (signed out elsewhere, expired, account deleted): signed out here, rides kept. */
function endedElsewhere(): void {
  useHistoryStore.getState().syncReset(false)
  useAccountStore.setState({ session: null, cursor: 0, lastSyncMs: null, status: 'idle', notice: 'signedOutElsewhere' })
}

let running: Promise<boolean> | null = null

/**
 * One sync, or the one already running. Resolves true when everything is in step, false when it failed (or there is no
 * session). Never rejects.
 */
export function syncNow(deps: SyncDeps = realDeps): Promise<boolean> {
  running ??= run(deps).finally(() => {
    running = null
  })
  return running
}

async function run(deps: SyncDeps): Promise<boolean> {
  const start = useAccountStore.getState().session
  if (!start) return false
  useAccountStore.setState({ status: 'syncing' })
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const account = useAccountStore.getState()
      // Signed out (or into another account) meanwhile: stop.
      if (account.session?.token !== start.token) return false
      const changes = pendingChanges(useHistoryStore.getState())
      const res = await deps.ridesSync({ token: start.token, cursor: account.cursor, changes })
      if (useAccountStore.getState().session?.token !== start.token) return false
      const history = useHistoryStore.getState()
      history.syncAcknowledge(changes)
      history.syncApply(res.changes)
      useAccountStore.setState({ cursor: res.cursor })
      if (!res.more && pendingChanges(useHistoryStore.getState(), 1).length === 0) {
        useAccountStore.setState({ status: 'idle', lastSyncMs: deps.now() })
        return true
      }
    }
    useAccountStore.setState({ status: 'idle' })
    return false
  } catch (e) {
    if (toAppError(e).code === 'unauthorized' && useAccountStore.getState().session?.token === start.token) endedElsewhere()
    else useAccountStore.setState({ status: 'error' })
    return false
  }
}

/**
 * Keeps the backup in step while signed in: a sync now, after each change of the history (ACCOUNT.debounceMs later), on
 * coming back to the app (at most every ACCOUNT.resyncAfterMs) or online, and after a failure (ACCOUNT.retryMs, doubling).
 * Returns the function that stops it.
 */
export function startSync(deps: SyncDeps = realDeps): () => void {
  // Signed in: deletions on this device are remembered for the backup from now on.
  useHistoryStore.getState().syncBegin()
  let timer: ReturnType<typeof setTimeout> | null = null
  let retryMs: number = ACCOUNT.retryMs
  let stopped = false
  const later = (ms: number) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(go, ms)
  }
  function go() {
    timer = null
    if (stopped) return
    void syncNow(deps).then((ok) => {
      if (stopped || !useAccountStore.getState().session) return
      if (ok) retryMs = ACCOUNT.retryMs
      else {
        later(retryMs)
        retryMs = Math.min(retryMs * 2, ACCOUNT.retryMaxMs)
      }
    })
  }
  const unsubscribe = useHistoryStore.subscribe((s, prev) => {
    if (s.changed !== prev.changed || s.deleted !== prev.deleted) {
      // Changes the sync itself made (acknowledging what it sent) need no new sync.
      if (pendingChanges(s, 1).length > 0) later(ACCOUNT.debounceMs)
    }
  })
  const onVisible = () => {
    const last = useAccountStore.getState().lastSyncMs
    if (document.visibilityState === 'visible' && (last === null || deps.now() - last >= ACCOUNT.resyncAfterMs)) later(0)
  }
  const onOnline = () => later(0)
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('online', onOnline)
  later(0)
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    unsubscribe()
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onOnline)
  }
}

/**
 * Signs this device out. The backup stays on the server. `forgetRides`: also takes the rides off this device (someone
 * else's phone); otherwise they stay here (and go to whichever account signs in next).
 */
export async function signOut(forgetRides: boolean): Promise<void> {
  const session = useAccountStore.getState().session
  useHistoryStore.getState().syncReset(forgetRides)
  useAccountStore.setState({ session: null, cursor: 0, lastSyncMs: null, status: 'idle' })
  if (session) await api.authSignOut(session.token).catch(() => {}) // already ended there, or offline: it expires unused
}

/**
 * Deletes the account and its backup (every device is signed out). The rides on this device stay. Rejects when it failed;
 * 'unauthorized': this device's session had ended (it is signed out now), so nothing was deleted — sign in again first.
 */
export async function deleteAccount(): Promise<void> {
  const session = useAccountStore.getState().session
  if (!session) return
  try {
    await api.accountDelete(session.token)
  } catch (e) {
    if (toAppError(e).code === 'unauthorized') endedElsewhere()
    throw e
  }
  useHistoryStore.getState().syncReset(false)
  useAccountStore.setState({ session: null, cursor: 0, lastSyncMs: null, status: 'idle' })
}

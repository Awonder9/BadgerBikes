// The account this device is signed in to (docs/ARCHITECTURE.md §8d): the session token, the email address to show,
// and how far the ride backup has synced. Persisted in localStorage (`bcycle.account`), validated on restore. Small on
// purpose: it loads at startup; signing in and syncing (google.ts, sync.ts) load only when needed.
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { safeStorage } from '../lib/storage'

export interface AccountSession {
  /** This app's session token (worker/auth.ts). */
  token: string
  /** The Google account's email address, for "Signed in as …"; null when Google didn't share a verified one. */
  email: string | null
}

/** How the last return from Google's sign-in page went (shown once in "Your rides"; not saved). */
export type SignInResult = 'signedIn' | 'denied' | 'failed'
/** Why the device is signed out without the rider asking (shown once). */
export type AccountNotice = SignInResult | 'signedOutElsewhere'

export interface AccountState {
  session: AccountSession | null
  /** The last change of the backup this device has (0: none yet). */
  cursor: number
  /** When the device last finished a sync. */
  lastSyncMs: number | null
  /** Not saved: what the sync is doing now. */
  status: 'idle' | 'syncing' | 'error'
  notice: AccountNotice | null
}

const SESSION_TOKEN_RE = /^v1\.[0-9a-f]{64}\.[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{43}$/

/** A stored account (storage is untrusted). */
export function restoreAccount(raw: unknown): Pick<AccountState, 'session' | 'cursor' | 'lastSyncMs'> {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const s = typeof o.session === 'object' && o.session !== null ? (o.session as Record<string, unknown>) : null
  const session = s && typeof s.token === 'string' && SESSION_TOKEN_RE.test(s.token) ? { token: s.token, email: typeof s.email === 'string' ? s.email.slice(0, 254) : null } : null
  const cursor = session && typeof o.cursor === 'number' && Number.isInteger(o.cursor) && o.cursor >= 0 ? o.cursor : 0
  const lastSyncMs = session && typeof o.lastSyncMs === 'number' && Number.isFinite(o.lastSyncMs) ? o.lastSyncMs : null
  return { session, cursor, lastSyncMs }
}

export const useAccountStore = create<AccountState>()(
  persist(() => ({ session: null, cursor: 0, lastSyncMs: null, status: 'idle', notice: null }) as AccountState, {
    name: 'bcycle.account',
    version: 1,
    storage: createJSONStorage(() => safeStorage('local')),
    partialize: (s) => ({ session: s.session, cursor: s.cursor, lastSyncMs: s.lastSyncMs }),
    merge: (persisted, current) => ({ ...current, ...restoreAccount(persisted) }),
  }),
)

// Another tab signed in or out, or synced: this tab takes it over (its next sync would otherwise start from an old cursor).
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'bcycle.account' || e.key === null) void useAccountStore.persist.rehydrate()
  })
}

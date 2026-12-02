// "Sign in with Google" on the device (docs/ARCHITECTURE.md §8d): to Google's sign-in page with a random `state` and a
// PKCE challenge (RFC 7636), and back to this site with a code the Worker swaps for the rider's identity. The verifier
// never leaves the device until the swap, so a code intercepted on its way back is useless to anyone else.
import { api } from '../api/client'
import { ACCOUNT, ENDPOINTS } from '../config'
import { bytesToBase64url } from '../lib/base64url'
import { safeStorage } from '../lib/storage'
import { useHistoryStore } from '../history/historyStore'
import { useAccountStore, type SignInResult } from './accountStore'
import { redirectUri, type GoogleCallback } from './googleCallback'

const OAUTH_KEY = 'bcycle.google.oauth'

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))

/** The PKCE challenge of a verifier: base64url(SHA-256(verifier)). */
export async function pkceChallenge(verifier: string): Promise<string> {
  return bytesToBase64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

/** Google's sign-in page for this device; remembers the `state` and PKCE verifier to use on the way back. */
export async function googleSignInUrl(clientId: string, origin: string, nowMs = Date.now()): Promise<string> {
  const state = bytesToBase64url(random(16))
  const verifier = bytesToBase64url(random(32))
  safeStorage('local').setItem(OAUTH_KEY, JSON.stringify({ state, verifier, atMs: nowMs }))
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(origin),
    response_type: 'code',
    scope: ACCOUNT.scope,
    state,
    code_challenge: await pkceChallenge(verifier),
    code_challenge_method: 'S256',
    prompt: ACCOUNT.prompt,
  })
  return `${ENDPOINTS.googleAuth}?${q.toString()}`
}

/**
 * Finishes signing in: the `state` must be the one this device sent (else it is someone else's link) and recent; then the
 * Worker swaps the code. Signed in, every ride on the device is marked to go to the account, and the sync starts
 * (src/ui/account/useRideSync.ts sees the session).
 */
export async function finishGoogleSignIn(cb: GoogleCallback, origin: string, nowMs = Date.now()): Promise<SignInResult> {
  const storage = safeStorage('local')
  let saved: { state?: unknown; verifier?: unknown; atMs?: unknown } | null
  try {
    saved = JSON.parse(storage.getItem(OAUTH_KEY) ?? 'null') as typeof saved
  } catch {
    saved = null
  }
  storage.removeItem(OAUTH_KEY)
  if (cb.error) return cb.error === 'access_denied' ? 'denied' : 'failed'
  const fresh = saved && typeof saved.atMs === 'number' && nowMs - saved.atMs <= ACCOUNT.stateMaxAgeMs
  if (!cb.code || !cb.state || !fresh || saved?.state !== cb.state || typeof saved.verifier !== 'string') return 'failed'
  try {
    const { token, email } = await api.authGoogle({ code: cb.code, codeVerifier: saved.verifier, redirectUri: redirectUri(origin) })
    useHistoryStore.getState().syncStageAll()
    useAccountStore.setState({ session: { token, email }, cursor: 0, lastSyncMs: null, status: 'idle' })
    return 'signedIn'
  } catch {
    return 'failed'
  }
}

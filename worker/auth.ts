// Accounts (docs/ARCHITECTURE.md §8d): Google sign-in and this app's own sessions.
//
// Signing in: the device sends the code from Google's redirect with its PKCE verifier; the Worker swaps them, with the
// client secret, at Google's token endpoint and reads the ID token it gets back. That token comes straight from Google
// over TLS, so (OpenID Connect Core §3.1.3.7) its issuer, audience and expiry are checked but not its signature: no
// Google keys to fetch. Google is not asked again until the next sign-in.
//
// The account: an HMAC of Google's account id (`sub`) under AUTH_SECRET names its RideVault Durable Object. No email
// address, name or Google id is stored. Changing AUTH_SECRET would file every account under a new name: the backups
// would be unreachable, so it is set once.
//
// A session token: "v1.<account>.<session>.<signature>" — the account key, a random session id, and an HMAC of both.
// The signature keeps anyone from making up tokens; the session must also still exist in the account's RideVault (signing
// out, deleting the account or ACCOUNT.sessionIdleMs without use ends it).
import { ACCOUNT, ENDPOINTS } from '../src/config'
import type { AuthGoogleRequest } from '../src/api/contract'
import { base64urlToBytes, bytesToBase64url } from '../src/lib/base64url'
import { AppError } from '../src/lib/errors'
import type { UpstreamFetch } from '../src/lib/upstream'

/** Worker secrets for accounts (optional: without all three the feature is off). */
export interface AccountSecrets {
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  AUTH_SECRET?: string
}

export interface GoogleApp {
  clientId: string
  clientSecret: string
  /** Signs sessions and names accounts (at least 32 characters). */
  authSecret: string
}

/** The deployment's Google sign-in, or null (not set up): then /api/meta reports no client id and the feature is hidden. */
export function googleAppFrom(env: AccountSecrets): GoogleApp | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim()
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim()
  const authSecret = env.AUTH_SECRET?.trim()
  if (!clientId || !/^[A-Za-z0-9._-]{10,200}\.apps\.googleusercontent\.com$/.test(clientId) || !clientSecret || !authSecret || authSecret.length < 32) return null
  return { clientId, clientSecret, authSecret }
}

export interface GoogleIdentity {
  /** Google's stable account id. */
  sub: string
  /** Shown on the device only; null when Google hasn't verified it. */
  email: string | null
}

/** The claims of an ID token received directly from Google's token endpoint (issuer, audience, expiry checked). */
export function idTokenIdentity(idToken: string, clientId: string, nowMs: number): GoogleIdentity {
  const parts = idToken.split('.')
  const payload = parts.length === 3 ? base64urlToBytes(parts[1]!) : null
  let claims: Record<string, unknown>
  try {
    claims = payload ? (JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>) : {}
  } catch {
    claims = {}
  }
  const fail = (why: string) => new AppError('bad_response', `Google ID token: ${why}`, { provider: 'google' })
  if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') throw fail('issuer')
  const aud = claims.aud
  if (!(aud === clientId || (Array.isArray(aud) && aud.includes(clientId)))) throw fail('audience')
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < nowMs - 60_000) throw fail('expired')
  if (typeof claims.sub !== 'string' || !/^[0-9A-Za-z_-]{1,255}$/.test(claims.sub)) throw fail('subject')
  const email = claims.email_verified === true && typeof claims.email === 'string' && claims.email.length <= 254 && /^[^\s<>@]+@[^\s<>@]+$/.test(claims.email) ? claims.email : null
  return { sub: claims.sub, email }
}

/** Swaps the authorization code (with the device's PKCE verifier and the client secret) for the rider's Google identity. */
export async function googleSignIn(up: UpstreamFetch, app: GoogleApp, req: AuthGoogleRequest, nowMs: number, signal?: AbortSignal): Promise<GoogleIdentity> {
  let raw: { id_token?: unknown }
  try {
    raw = await up<{ id_token?: unknown }>({
      url: ENDPOINTS.googleToken,
      method: 'POST',
      group: null,
      priority: 'interactive',
      provider: 'google',
      signal,
      form: {
        grant_type: 'authorization_code',
        code: req.code,
        code_verifier: req.codeVerifier,
        redirect_uri: req.redirectUri,
        client_id: app.clientId,
        client_secret: app.clientSecret,
      },
    })
  } catch (e) {
    // invalid_grant (a used or expired code, a wrong verifier) and other refusals: sign in again.
    if (e instanceof AppError && e.code === 'http' && e.status !== undefined && e.status < 500) throw new AppError('unauthorized', 'Google refused the sign-in.', { status: 401, provider: 'google' })
    throw e
  }
  if (typeof raw.id_token !== 'string') throw new AppError('bad_response', 'Google token response', { provider: 'google' })
  return idTokenIdentity(raw.id_token, app.clientId, nowMs)
}

// ─── Account keys and session tokens ──────────────────────────────────────────────────────────────

const enc = new TextEncoder()
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

async function hmac(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)))
}

/** The account's name (its RideVault): 64 hex characters, not reversible to the Google id without AUTH_SECRET. */
export async function accountKey(secret: string, sub: string): Promise<string> {
  return hex(await hmac(secret, `account:google:${sub}`))
}

/** A new random session id. */
export function newSessionId(): string {
  const bytes = new Uint8Array(18)
  crypto.getRandomValues(bytes)
  return bytesToBase64url(bytes)
}

const TOKEN_RE = /^v1\.([0-9a-f]{64})\.([A-Za-z0-9_-]{24})\.([A-Za-z0-9_-]{43})$/

export async function signSession(secret: string, account: string, session: string): Promise<string> {
  return `v1.${account}.${session}.${bytesToBase64url(await hmac(secret, `session:v1.${account}.${session}`))}`
}

/** The account and session a token names, or null when it isn't one this server signed. Constant-time comparison. */
export async function verifySession(secret: string, token: string): Promise<{ account: string; session: string } | null> {
  const m = TOKEN_RE.exec(token)
  if (!m) return null
  const [, account, session, sig] = m as unknown as [string, string, string, string]
  const expected = await hmac(secret, `session:v1.${account}.${session}`)
  const given = base64urlToBytes(sig)
  if (!given || given.length !== expected.length) return null
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected[i]! ^ given[i]!
  return diff === 0 ? { account, session } : null
}

/** 401: the session is not (or no longer) signed in; the device signs out. */
export const signedOut = () => new AppError('unauthorized', 'Signed out', { status: 401 })

/** A session token, checked; else 401. */
export async function requireSession(app: GoogleApp, token: string): Promise<{ account: string; session: string }> {
  const s = await verifySession(app.authSecret, token)
  if (!s) throw signedOut()
  return s
}

/** The redirect URI a device may use: this site's callback page (https), or the dev server's (http://localhost). */
export function validRedirectUri(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 300) return false
  let url: URL
  try {
    url = new URL(v)
  } catch {
    return false
  }
  const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  return (url.protocol === 'https:' || local) && url.pathname === ACCOUNT.callbackPath && !url.search && !url.hash && !url.username && !url.password
}

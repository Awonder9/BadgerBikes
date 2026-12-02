import { describe, expect, it } from 'vitest'
import { ACCOUNT } from '../src/config'
import { bytesToBase64url } from '../src/lib/base64url'
import { AppError } from '../src/lib/errors'
import type { UpstreamRequest } from '../src/lib/upstream'
import type { RideRecord } from '../src/history/rides'
import { createApp, type RideVaultRpc } from './app'
import { accountKey, googleAppFrom, idTokenIdentity, signSession, validRedirectUri, verifySession, type GoogleApp } from './auth'
import { RideVaultCore, type VaultStorage } from './rideVaultCore'

const NOW = 1_800_000_000_000
const google: GoogleApp = { clientId: '1234567890-abcdef.apps.googleusercontent.com', clientSecret: 'shh', authSecret: 'x'.repeat(43) }
const json = (o: unknown) => bytesToBase64url(new TextEncoder().encode(JSON.stringify(o)))
const idToken = (claims: Record<string, unknown>) =>
  `${json({ alg: 'RS256' })}.${json({ iss: 'https://accounts.google.com', aud: google.clientId, sub: '1098765', email: 'rider@example.com', email_verified: true, exp: NOW / 1000 + 3600, ...claims })}.sig`

/** Durable Object storage in memory, just enough for the vault. */
function memoryStorage(): VaultStorage {
  const map = new Map<string, unknown>()
  return {
    get: (async (k: string | string[]) => (Array.isArray(k) ? new Map(k.filter((x) => map.has(x)).map((x) => [x, structuredClone(map.get(x))])) : structuredClone(map.get(k)))) as VaultStorage['get'],
    put: async (e) => void Object.entries(e).forEach(([k, v]) => map.set(k, structuredClone(v))),
    delete: async (keys) => keys.filter((k) => map.delete(k)).length,
    list: (async ({ prefix, start, limit }: { prefix: string; start?: string; limit?: number }) => {
      const keys = [...map.keys()].filter((k) => k.startsWith(prefix) && (!start || k >= start)).sort()
      return new Map(keys.slice(0, limit ?? keys.length).map((k) => [k, structuredClone(map.get(k))]))
    }) as VaultStorage['list'],
    deleteAll: async () => map.clear(),
  }
}

function appWith(tokenAnswer: (r: UpstreamRequest) => unknown = () => ({ id_token: idToken({}) }), accounts: boolean = true) {
  const asked: UpstreamRequest[] = []
  const vaults = new Map<string, RideVaultRpc>()
  let n = 0
  const vault = (account: string) => {
    let v = vaults.get(account)
    if (!v) {
      const core = new RideVaultCore({ storage: memoryStorage(), now: () => NOW, newSessionId: () => `s${String(++n).padStart(23, '0')}` })
      v = { createSession: () => core.createSession(), signOut: (s) => core.signOut(s), deleteAccount: (s) => core.deleteAccount(s), sync: (s, c, ch) => core.sync(s, c, ch) }
      vaults.set(account, v)
    }
    return v
  }
  const app = createApp({
    upstream: (async (r: UpstreamRequest) => {
      asked.push(r)
      return tokenAnswer(r)
    }) as never,
    createRouter: () => ({}) as never,
    fetchStationsSnapshot: async () => ({}) as never,
    fetchSystemDetails: async () => ({}) as never,
    searchPlaces: async () => [],
    reversePlace: async () => null,
    fetchWeather: async () => ({}) as never,
    now: () => NOW,
    contactEmail: null,
    version: 'test',
    accounts: accounts ? { google, vault } : null,
  })
  const post = async (path: string, body: unknown) => {
    const res = await app.fetch(new Request(`https://x.test${path}`, { method: 'POST', body: JSON.stringify(body) }))
    return { status: res.status, body: (await res.json()) as Record<string, unknown> }
  }
  return { app, asked, post, vaults }
}

const signIn = { code: '4/0AeanS0abc-def_ghi.jkl', codeVerifier: 'v'.repeat(64), redirectUri: `https://badgerbikes.example${ACCOUNT.callbackPath}` }
const ride = (id: string): RideRecord => ({
  id,
  systemId: 'bcycle_madison',
  startedAtMs: NOW - 3_600_000,
  endedAtMs: NOW - 3_000_000,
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
})

describe('accounts: Google sign-in and sessions', () => {
  it('is set up only with a Google web client id, its secret and a long AUTH_SECRET; /api/meta tells the app', async () => {
    expect(googleAppFrom({ GOOGLE_CLIENT_ID: google.clientId, GOOGLE_CLIENT_SECRET: 's', AUTH_SECRET: 'x'.repeat(43) })).toEqual({ clientId: google.clientId, clientSecret: 's', authSecret: 'x'.repeat(43) })
    expect(googleAppFrom({ GOOGLE_CLIENT_ID: google.clientId, GOOGLE_CLIENT_SECRET: 's', AUTH_SECRET: 'short' })).toBeNull()
    expect(googleAppFrom({ GOOGLE_CLIENT_ID: 'not-a-client', GOOGLE_CLIENT_SECRET: 's', AUTH_SECRET: 'x'.repeat(43) })).toBeNull()
    expect(googleAppFrom({})).toBeNull()
    const on = appWith()
    expect(await (await on.app.fetch(new Request('https://x.test/api/meta'))).json()).toMatchObject({ googleClientId: google.clientId })
    const off = appWith(undefined, false)
    expect(await (await off.app.fetch(new Request('https://x.test/api/meta'))).json()).toMatchObject({ googleClientId: null })
    expect((await off.post('/api/auth/google', signIn)).status).toBe(404)
  })

  it('reads the ID token Google’s token endpoint answers: issuer, audience, expiry, and the email only when verified', () => {
    expect(idTokenIdentity(idToken({}), google.clientId, NOW)).toEqual({ sub: '1098765', email: 'rider@example.com' })
    expect(idTokenIdentity(idToken({ email_verified: false }), google.clientId, NOW).email).toBeNull()
    expect(() => idTokenIdentity(idToken({ iss: 'https://evil.example' }), google.clientId, NOW)).toThrow(/issuer/)
    expect(() => idTokenIdentity(idToken({ aud: 'someone-else' }), google.clientId, NOW)).toThrow(/audience/)
    expect(() => idTokenIdentity(idToken({ exp: NOW / 1000 - 3600 }), google.clientId, NOW)).toThrow(/expired/)
    expect(() => idTokenIdentity('not.a-token', google.clientId, NOW)).toThrow(AppError)
  })

  it('signs sessions it can check, and refuses altered ones', async () => {
    const account = await accountKey(google.authSecret, '1098765')
    expect(account).toMatch(/^[0-9a-f]{64}$/)
    expect(await accountKey(google.authSecret, '1098765')).toBe(account)
    expect(await accountKey('y'.repeat(43), '1098765')).not.toBe(account)
    const token = await signSession(google.authSecret, account, 'A'.repeat(24))
    expect(await verifySession(google.authSecret, token)).toEqual({ account, session: 'A'.repeat(24) })
    expect(await verifySession(google.authSecret, token.replace(`.${'A'.repeat(24)}.`, `.${'B'.repeat(24)}.`))).toBeNull()
    expect(await verifySession('y'.repeat(43), token)).toBeNull()
  })

  it('accepts only this site’s callback page (or the dev server’s) as the redirect URI', () => {
    expect(validRedirectUri(`https://badgerbikes.example${ACCOUNT.callbackPath}`)).toBe(true)
    expect(validRedirectUri(`http://localhost:5173${ACCOUNT.callbackPath}`)).toBe(true)
    expect(validRedirectUri(`http://badgerbikes.example${ACCOUNT.callbackPath}`)).toBe(false)
    expect(validRedirectUri(`https://badgerbikes.example/elsewhere`)).toBe(false)
    expect(validRedirectUri(`https://badgerbikes.example${ACCOUNT.callbackPath}?next=evil`)).toBe(false)
  })

  it('signs in: swaps the code with the verifier and secret, and answers a session and the email (stored nowhere)', async () => {
    const { post, asked } = appWith()
    const res = await post('/api/auth/google', signIn)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ email: 'rider@example.com' })
    expect(res.body.token).toMatch(/^v1\./)
    expect(asked[0]).toMatchObject({ url: 'https://oauth2.googleapis.com/token', method: 'POST' })
    expect(asked[0]!.form).toMatchObject({ grant_type: 'authorization_code', code: signIn.code, code_verifier: signIn.codeVerifier, redirect_uri: signIn.redirectUri, client_secret: 'shh' })
  })

  it('answers 401 when Google refuses the code', async () => {
    const { post } = appWith(() => {
      throw new AppError('http', 'invalid_grant', { status: 400, provider: 'google' })
    })
    const res = await post('/api/auth/google', signIn)
    expect(res.status).toBe(401)
  })

  it('backs rides up between devices of one account, and signs out and deletes with the session', async () => {
    const { post } = appWith()
    const phone = (await post('/api/auth/google', signIn)).body.token as string
    const laptop = (await post('/api/auth/google', signIn)).body.token as string
    const pushed = await post('/api/rides/sync', { token: phone, cursor: 0, changes: [{ id: 'r1', updatedAtMs: NOW - 1000, ride: ride('r1') }, { id: 'bad', updatedAtMs: NOW, ride: { nope: true } }] })
    expect(pushed).toMatchObject({ status: 200, body: { cursor: 1, changes: [], more: false } })
    const pulled = await post('/api/rides/sync', { token: laptop, cursor: 0, changes: [] })
    expect((pulled.body.changes as Array<{ id: string }>).map((c) => c.id)).toEqual(['r1'])

    expect((await post('/api/auth/signout', { token: laptop })).status).toBe(200)
    expect((await post('/api/rides/sync', { token: laptop, cursor: 0, changes: [] })).status).toBe(401)
    expect((await post('/api/account/delete', { token: phone })).status).toBe(200)
    expect((await post('/api/rides/sync', { token: phone, cursor: 0, changes: [] })).status).toBe(401)
  })

  it('refuses made-up and malformed tokens with 401, and brings change times from the future back to now', async () => {
    const { post } = appWith()
    expect((await post('/api/rides/sync', { token: 'v1.nope', cursor: 0, changes: [] })).status).toBe(401)
    const forged = await signSession('y'.repeat(43), 'a'.repeat(64), 'A'.repeat(24))
    expect((await post('/api/rides/sync', { token: forged, cursor: 0, changes: [] })).status).toBe(401)
    const phone = (await post('/api/auth/google', signIn)).body.token as string
    const laptop = (await post('/api/auth/google', signIn)).body.token as string
    await post('/api/rides/sync', { token: phone, cursor: 0, changes: [{ id: 'r1', updatedAtMs: NOW + 365 * 86_400_000, ride: ride('r1') }] })
    const pulled = await post('/api/rides/sync', { token: laptop, cursor: 0, changes: [] })
    expect((pulled.body.changes as Array<{ updatedAtMs: number }>)[0]!.updatedAtMs).toBe(NOW + ACCOUNT.clockSkewMs)
  })
})

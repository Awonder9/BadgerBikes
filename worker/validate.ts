// Request validation for the Worker API. Everything from the client is untrusted.
import type { AuthGoogleRequest, RideChange, RidesSyncRequest, SessionRequest, StravaTokenRequest, StravaUploadRequest, StravaUploadStatusRequest, LoopApiRequest, PushRideRequest, PushSubscriptionJson, RouteApiRequest, UsageFirst, UsagePlatform, UsageRequest } from '../src/api/contract'
import { ACCOUNT, APP, GEOCODE, HTTP, LOOP, PUSH, RIDE, ROUTE_DETAILS, ROUTING, STRAVA, USAGE } from '../src/config'
import { SYSTEMS, withinReach } from '../src/data/systems'
import { LANGS, type Lang } from '../src/i18n/lang'
import { base64urlToBytes } from '../src/lib/base64url'
import { AppError } from '../src/lib/errors'
import { bboxContains, haversine, isValidLngLat } from '../src/lib/geo'
import { decodePolyline } from '../src/lib/polyline'
import { validateRide } from '../src/history/rides'
import { validRedirectUri } from './auth'
import type { BcycleSystem, LngLat } from '../src/types'

const bad = (msg: string) => new AppError('bad_request', msg)
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const ID_RE = /^[A-Za-z0-9_.-]{1,80}$/

const systemsById = new Map(SYSTEMS.map((s) => [s.id, s]))

export function requireSystem(id: unknown): BcycleSystem {
  const s = typeof id === 'string' ? systemsById.get(id) : undefined
  if (!s) throw new AppError('unknown_system', 'Unknown bike-share system')
  return s
}

export function lngLat(v: unknown, what: string): LngLat {
  if (!isValidLngLat(v)) throw bad(`Invalid ${what} coordinates`)
  return [v[0], v[1]]
}

export function latLonParams(params: URLSearchParams): LngLat {
  const lat = Number(params.get('lat'))
  const lon = Number(params.get('lon'))
  const c: LngLat = [lon, lat]
  if (params.get('lat') === null || params.get('lon') === null || !isValidLngLat(c)) throw bad('lat and lon are required')
  return c
}

const optId = (v: unknown) => (typeof v === 'string' && ID_RE.test(v) ? v : undefined)

/**
 * A route's ends must be within reach of the city's stations (ROUTING.maxOutsideSystemMeters): a ride out of town is
 * fine, a route across the country is not this app's to ask the public routing servers for.
 */
function reachable(sys: BcycleSystem, ...points: LngLat[]): void {
  if (!points.every((c) => withinReach(sys, c))) throw new AppError('no_route', 'Too far from this city’s bikes.', { retryable: false })
}

export function routeRequest(body: unknown): RouteApiRequest {
  if (!isObj(body)) throw bad('Invalid body')
  const role = body.role === 'toPickup' || body.role === 'ride' || body.role === 'toDestination' ? body.role : 'walkOnly'
  const sys = requireSystem(body.systemId)
  const from = lngLat(body.from, 'from')
  const to = lngLat(body.to, 'to')
  reachable(sys, from, to)
  const r: RouteApiRequest = {
    systemId: sys.id,
    role,
    mode: body.mode === 'bike' ? 'bike' : 'walk',
    from,
    to,
    units: body.units === 'metric' ? 'metric' : 'imperial',
    language: APP.language,
    priority: body.priority === 'background' ? 'background' : 'interactive',
  }
  if (typeof body.headingDeg === 'number' && Number.isFinite(body.headingDeg)) r.headingDeg = ((body.headingDeg % 360) + 360) % 360
  const sid = optId(body.stationId)
  if (sid) r.stationId = sid
  if (body.fromIsUserPoint === true) r.fromIsUserPoint = true
  if (body.toIsUserPoint === true) r.toIsUserPoint = true
  if (body.bikeKind === 'electric') r.bikeKind = 'electric'
  return r
}

/**
 * POST /api/loop body: a bike route request plus 1–LOOP.maxVia via points, all of it within LOOP.maxRadiusMeters of
 * the start (a loop is a ride around town, never a request for a long route across the country).
 */
export function loopRequest(body: unknown): LoopApiRequest {
  const r = routeRequest(body)
  const raw = isObj(body) ? body.via : undefined
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > LOOP.maxVia) throw bad('Invalid via points')
  const via = raw.map((v) => {
    if (!isObj(v)) throw bad('Invalid via point')
    return { coord: lngLat(v.coord, 'via'), synthetic: v.synthetic === true }
  })
  if ([r.to, ...via.map((v) => v.coord)].some((c) => haversine(r.from, c) > LOOP.maxRadiusMeters)) throw bad('Loop too large')
  return { ...r, mode: 'bike', role: 'ride', via }
}

const TOKEN_RE = /^[A-Za-z0-9]{10,200}$/
const token = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !TOKEN_RE.test(v)) throw bad(`Invalid ${what}`)
  return v
}

/** POST /api/strava/token body: an authorization code or a refresh token (opaque alphanumerics). */
export function stravaTokenRequest(body: unknown): StravaTokenRequest {
  if (!isObj(body)) throw bad('Invalid body')
  return body.code !== undefined ? { code: token(body.code, 'code') } : { refreshToken: token(body.refreshToken, 'refresh token') }
}

/** Text the rider typed: no control characters or angle brackets, trimmed and bounded. */
function riderText(v: unknown, max: number): string {
  if (typeof v !== 'string') throw bad('Invalid text')
  return Array.from(v)
    .filter((ch) => {
      const c = ch.codePointAt(0) ?? 0
      return (c >= 0x20 || c === 0x0a) && c !== 0x7f && ch !== '<' && ch !== '>'
    })
    .join('')
    .trim()
    .slice(0, max)
}

/** POST /api/strava/upload body; times must be a plausible past ride. */
export function stravaUploadRequest(body: unknown, nowMs: number): StravaUploadRequest {
  if (!isObj(body)) throw bad('Invalid body')
  const lang: Lang | undefined = LANGS.find((l) => l === body.lang)
  if (!lang) throw bad('Invalid language')
  // The rider's own ride, from any city, to their own account: no routing server is asked about it.
  const { polyline } = polyline6(body.polyline)
  const startedAtMs = body.startedAtMs
  const elapsedS = body.elapsedS
  if (typeof startedAtMs !== 'number' || !Number.isInteger(startedAtMs) || startedAtMs < nowMs - 3 * 365 * 86_400_000 || startedAtMs > nowMs + 60_000) throw bad('Invalid start')
  if (typeof elapsedS !== 'number' || !Number.isInteger(elapsedS) || elapsedS < 60 || elapsedS > 12 * 3600) throw bad('Invalid elapsed time')
  // The track's times run to the ride's end: one still ahead would put the activity in the future.
  if (startedAtMs + elapsedS * 1000 > nowMs + 60_000) throw bad('The ride has not ended yet')
  const name = riderText(body.name, STRAVA.maxNameLength)
  if (!name) throw bad('Invalid name')
  const externalId = typeof body.externalId === 'string' && /^badgerbikes-[A-Za-z0-9_.:-]{1,100}$/.test(body.externalId) ? body.externalId : null
  if (!externalId) throw bad('Invalid external id')
  return {
    accessToken: token(body.accessToken, 'token'),
    lang,
    polyline,
    startedAtMs,
    elapsedS,
    name,
    description: riderText(body.description ?? '', STRAVA.maxDescriptionLength),
    sportType: body.sportType === 'EBikeRide' ? 'EBikeRide' : 'Ride',
    commute: body.commute === true,
    externalId,
  }
}

export function stravaUploadStatusRequest(body: unknown): StravaUploadStatusRequest {
  if (!isObj(body) || typeof body.uploadId !== 'string' || !/^\d{1,24}$/.test(body.uploadId)) throw bad('Invalid upload id')
  return { accessToken: token(body.accessToken, 'token'), uploadId: body.uploadId }
}

export function stravaRevokeRequest(body: unknown): { token: string } {
  if (!isObj(body)) throw bad('Invalid body')
  return { token: token(body.token, 'token') }
}

/** Route geometry as an encoded polyline6: printable polyline characters only, bounded size, real coordinates. */
function polyline6(v: unknown): { polyline: string; coords: LngLat[] } {
  const polyline = typeof v === 'string' ? v : ''
  if (polyline.length < 4 || polyline.length > ROUTE_DETAILS.maxPolylineChars || !/^[\x3f-\x7e]+$/.test(polyline)) throw bad('Invalid polyline')
  let coords: LngLat[]
  try {
    coords = decodePolyline(polyline, 6)
  } catch {
    throw bad('Invalid polyline')
  }
  if (coords.length < 2 || coords.length > ROUTE_DETAILS.maxPoints || !coords.every(isValidLngLat)) throw bad('Invalid polyline')
  return { polyline, coords }
}

/**
 * POST /api/route-details body: a route of this city's — around its stations, as far as any route it plans can go (a
 * "Just ride" loop may reach LOOP.maxRadiusMeters past a start at the edge of its reach).
 */
export function routeDetailsRequest(body: unknown): { systemId: string; polyline: string } {
  if (!isObj(body)) throw bad('Invalid body')
  const { polyline, coords } = polyline6(body.polyline)
  const sys = requireSystem(body.systemId)
  if (!coords.every((c) => bboxContains(sys.bbox, c, ROUTING.maxOutsideSystemMeters + LOOP.maxRadiusMeters))) throw bad('Route outside this city')
  return { systemId: sys.id, polyline }
}

export function geocodeQuery(raw: string | null): string {
  const q = (raw ?? '').trim().replace(/\s+/g, ' ').slice(0, GEOCODE.maxQueryLength)
  if (q.length < GEOCODE.minChars) throw bad(`Query must be at least ${GEOCODE.minChars} characters`)
  return q
}

/**
 * A push endpoint the Worker may send to: https on a known push service (PUSH.endpointHosts) — never an
 * arbitrary URL, so a subscription can't turn the Worker into a request relay.
 */
export function pushEndpoint(v: unknown): string {
  if (typeof v !== 'string' || v.length > PUSH.maxEndpointLength) throw bad('Invalid push endpoint')
  let url: URL
  try {
    url = new URL(v)
  } catch {
    throw bad('Invalid push endpoint')
  }
  const host = url.hostname.toLowerCase()
  const known = PUSH.endpointHosts.some((h) => host === h || host.endsWith(`.${h}`))
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !known) throw bad('Unsupported push service')
  return url.href
}

function pushSubscription(v: unknown): PushSubscriptionJson {
  if (!isObj(v) || !isObj(v.keys)) throw bad('Invalid push subscription')
  const { p256dh, auth } = v.keys
  const key = typeof p256dh === 'string' ? base64urlToBytes(p256dh) : null
  const secret = typeof auth === 'string' ? base64urlToBytes(auth) : null
  if (!key || key.length !== 65 || key[0] !== 4 || !secret || secret.length !== 16) throw bad('Invalid push subscription keys')
  return { endpoint: pushEndpoint(v.endpoint), keys: { p256dh: p256dh as string, auth: auth as string } }
}

/** An integer in [min, max], or null when `v` is null; anything else is a bad request. */
function intOrNull(v: unknown, min: number, max: number, what: string): number | null {
  if (v === null) return null
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw bad(`Invalid ${what}`)
  return v
}

/** POST /api/push/ride body. Times must be plausible for a ride under way now. */
export function pushRideRequest(body: unknown, nowMs: number): PushRideRequest {
  if (!isObj(body)) throw bad('Invalid body')
  const lang: Lang | undefined = LANGS.find((l) => l === body.lang)
  if (!lang) throw bad('Invalid language')
  const partySize = intOrNull(body.partySize, 1, 4, 'party size')
  if (partySize === null) throw bad('Invalid party size')
  const end = body.endStationId
  const endStationId = end === null ? null : optId(end)
  if (endStationId === undefined) throw bad('Invalid end dock')
  return {
    subscription: pushSubscription(body.subscription),
    lang,
    systemId: requireSystem(body.systemId).id,
    endStationId,
    partySize,
    rideStartedAtMs: intOrNull(body.rideStartedAtMs, nowMs - PUSH.maxRideMs, nowMs + 60_000, 'ride start'),
    includedMinutes: intOrNull(body.includedMinutes, 1, RIDE.maxIncludedMinutes, 'included minutes'),
  }
}

/** POST /api/push/cancel body. */
export function pushCancelRequest(body: unknown): { endpoint: string } {
  if (!isObj(body)) throw bad('Invalid body')
  return { endpoint: pushEndpoint(body.endpoint) }
}

const PLATFORMS: readonly UsagePlatform[] = ['ios', 'android', 'desktop']

function usageFirst(v: unknown): UsageFirst {
  if (!isObj(v)) throw bad('Invalid usage report')
  const gap = v.gap === null ? null : intOrNull(v.gap ?? NaN, 1, USAGE.maxGapDays, 'gap')
  const platform = PLATFORMS.find((p) => p === v.platform)
  const lang = LANGS.find((l) => l === v.lang)
  // nativeApp: absent from reports by web app versions older than the iOS/Android apps.
  if (!platform || !lang || typeof v.installed !== 'boolean' || (v.nativeApp !== undefined && typeof v.nativeApp !== 'boolean')) throw bad('Invalid usage report')
  // A city this Worker doesn't know (an older or newer app) still counts the device, without the city.
  const systemId = typeof v.systemId === 'string' && systemsById.has(v.systemId) ? v.systemId : null
  const nativeApp = v.nativeApp === true
  return { gap, systemId, platform, installed: v.installed && !nativeApp, nativeApp, lang }
}

/** POST /api/usage body: only the known kinds, events and fields (see UsageRequest). */
export function usageRequest(body: unknown): UsageRequest {
  if (!isObj(body)) throw bad('Invalid body')
  if (body.kind === 'event') {
    const name = USAGE.events.find((e) => e === body.name)
    if (!name) throw bad('Unknown event')
    return { kind: 'event', name }
  }
  if (body.kind !== 'open' && body.kind !== 'beat') throw bad('Invalid kind')
  return { kind: body.kind, first: body.first === null || body.first === undefined ? null : usageFirst(body.first) }
}

/** ?days= for the dashboard: an integer in [1, USAGE.maxReportDays] (default 90). */
export function reportDays(raw: string | null): number {
  if (raw === null) return 90
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > USAGE.maxReportDays) throw bad('Invalid days')
  return n
}

/** The request's JSON body: at most HTTP.maxBodyBytes, also when it is streamed without a Content-Length. */
export async function readJsonBody(request: Request, maxBytes: number = HTTP.maxBodyBytes): Promise<unknown> {
  const len = Number(request.headers.get('content-length') ?? '0')
  if (len > maxBytes) throw bad('Body too large')
  const text = await readText(request, maxBytes)
  try {
    return JSON.parse(text)
  } catch {
    throw bad('Body must be JSON')
  }
}

/** Reads the body, refusing it as soon as it passes `max` bytes (never buffering a huge upload first). */
async function readText(request: Request, max: number): Promise<string> {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      throw bad('Body too large')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

// ─── Accounts and the ride backup ─────────────────────────────────────────────────────────────────

/** POST /api/auth/google body: Google's code (letters, digits, / _ . -), the PKCE verifier (RFC 7636) and the redirect URI. */
export function authGoogleRequest(body: unknown): AuthGoogleRequest {
  if (!isObj(body)) throw bad('Invalid body')
  const { code, codeVerifier, redirectUri } = body
  if (typeof code !== 'string' || !/^[A-Za-z0-9/_.-]{10,512}$/.test(code)) throw bad('Invalid code')
  if (typeof codeVerifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) throw bad('Invalid code verifier')
  if (!validRedirectUri(redirectUri)) throw bad('Invalid redirect URI')
  return { code, codeVerifier, redirectUri }
}

const SESSION_TOKEN_RE = /^v1\.[0-9a-f]{64}\.[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{43}$/
const sessionToken = (v: unknown): string => {
  if (typeof v !== 'string' || !SESSION_TOKEN_RE.test(v)) throw new AppError('unauthorized', 'Signed out', { status: 401 })
  return v
}

/** POST /api/auth/signout and /api/account/delete body. */
export function sessionRequest(body: unknown): SessionRequest {
  if (!isObj(body)) throw bad('Invalid body')
  return { token: sessionToken(body.token) }
}

const RIDE_ID_RE = /^[A-Za-z0-9_.:-]{1,120}$/
/** Before this no ride was recorded by the app (a change time earlier than it is a broken clock). */
const EARLIEST_MS = Date.UTC(2025, 0, 1)

/**
 * POST /api/rides/sync body. A change that isn't a valid finished ride (or deletion) is left out rather than refusing the
 * request: one bad record must not stop a device's other rides from being backed up. A change time ahead of the server's
 * clock (beyond ACCOUNT.clockSkewMs) is brought back to it, so a phone set to next year can't win every later edit.
 */
export function ridesSyncRequest(body: unknown, nowMs: number): RidesSyncRequest {
  if (!isObj(body)) throw bad('Invalid body')
  const session = sessionToken(body.token)
  const cursor = body.cursor
  if (typeof cursor !== 'number' || !Number.isInteger(cursor) || cursor < 0 || cursor > Number.MAX_SAFE_INTEGER) throw bad('Invalid cursor')
  if (!Array.isArray(body.changes) || body.changes.length > ACCOUNT.pushMaxRides) throw bad('Invalid changes')
  const changes: RideChange[] = []
  for (const c of body.changes) {
    if (!isObj(c) || typeof c.id !== 'string' || !RIDE_ID_RE.test(c.id)) continue
    if (typeof c.updatedAtMs !== 'number' || !Number.isFinite(c.updatedAtMs) || c.updatedAtMs < EARLIEST_MS) continue
    const updatedAtMs = Math.min(Math.round(c.updatedAtMs), nowMs + ACCOUNT.clockSkewMs)
    if (c.ride === null) {
      changes.push({ id: c.id, updatedAtMs, ride: null })
      continue
    }
    const ride = validateRide(c.ride)
    if (ride && ride.id === c.id && ride.endedAtMs !== null) changes.push({ id: c.id, updatedAtMs, ride })
  }
  return { token: session, cursor, changes }
}

// Cloudflare Worker entry: wires real dependencies into the API app. Static assets are served by
// Cloudflare before the Worker runs (wrangler.jsonc: run_worker_first only for /api/* and /.well-known/*).
import { NATIVE_APP } from '../src/config'
import { fetchStationsSnapshot, fetchSystemDetails } from '../src/data/gbfs'
import { reversePlace, searchPlaces } from '../src/geocode/photon'
import { fetchWeather } from '../src/weather/openMeteo'
import { createRouter } from '../src/routing'
import { createApp } from './app'
import { endpointKey, type PushSecrets } from './rideAlerts'
import { createUpstream } from './upstream'
import { USAGE_OBJECT } from './usage'
import { vapidKeysFrom } from './webPush'
import { stravaAppFrom, type StravaSecrets } from './strava'
import { googleAppFrom, type AccountSecrets } from './auth'

export { UpstreamGate } from './gate'
export { RideAlerts } from './rideAlerts'
export { Usage } from './usage'
export { RideVault } from './rideVault'

export default {
  async fetch(request, env, ctx): Promise<Response> {
    // Background ride alerts only when this deployment has VAPID keys (`npm run vapid-keys`).
    const vapid = vapidKeysFrom(env as Env & PushSecrets)
    const upstream = createUpstream({
      // Cache writes and gate releases finish after the response is sent.
      waitUntil: (work) => ctx.waitUntil(work),
      gateFor: (group) => {
        try {
          return env.UPSTREAM_GATE.get(env.UPSTREAM_GATE.idFromName(group))
        } catch {
          return null
        }
      },
      contactEmail: env.CONTACT_EMAIL || null,
      cache: typeof caches !== 'undefined' ? caches.default : null,
    })
    // Accounts and the ride backup only when set up (Worker secrets GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, AUTH_SECRET).
    const google = googleAppFrom(env as Env & AccountSecrets)
    const usage = () => env.USAGE.get(env.USAGE.idFromName(USAGE_OBJECT))
    const app = createApp({
      upstream,
      createRouter,
      fetchStationsSnapshot,
      fetchSystemDetails,
      searchPlaces,
      fetchWeather,
      reversePlace,
      now: () => Date.now(),
      contactEmail: env.CONTACT_EMAIL || null,
      version: env.APP_VERSION,
      limiters: { route: env.ROUTE_LIMITER, geocode: env.GEOCODE_LIMITER, push: env.PUSH_LIMITER, usage: env.USAGE_LIMITER, strava: env.STRAVA_LIMITER, account: env.ACCOUNT_LIMITER },
      // "Send to Strava" only when switched on (STRAVA.enabled) and set up (Worker secrets STRAVA_CLIENT_ID / _SECRET).
      strava: stravaAppFrom(env as Env & StravaSecrets),
      accounts: google ? { google, vault: (account) => env.RIDE_VAULT.get(env.RIDE_VAULT.idFromName(account)) } : null,
      push: vapid
        ? { publicKey: vapid.publicKey, rideAlerts: async (endpoint) => env.RIDE_ALERTS.get(env.RIDE_ALERTS.idFromName(await endpointKey(endpoint))) }
        : null,
      usage: { record: (req) => usage().record(req), count: (name) => usage().count(name), report: (days) => usage().report(days) },
      background: (work) => ctx.waitUntil(work),
      appLinks: { appId: NATIVE_APP.appId, appleTeamId: NATIVE_APP.appleTeamId, androidCertFingerprints: NATIVE_APP.androidCertFingerprints },
    })
    return app.fetch(request)
  },
} satisfies ExportedHandler<Env>

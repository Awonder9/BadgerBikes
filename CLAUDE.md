# Badger Bikes (BCycle live map + ride planning)

Mobile-first React web app: live BCycle bike-share station availability on a map, plus ride planning
(start dock → destination → route option → docks along the route) handed off to Google Maps for
turn-by-turn directions, with ride progress tracked in the app.
`docs/ARCHITECTURE.md` is the design contract — read the relevant sections before changing code.

## Commands
- `npm run dev` — app + Cloudflare Worker API on http://localhost:5173 (Worker runs in workerd via
  `@cloudflare/vite-plugin`; share links like `?start=<station id>&to=<lat,lon>` are handy)
- `npm run check` — typecheck (`tsc -b`) + lint (`oxlint`) + unit tests (`vitest run`)
- `npx vitest run src/<dir>` — run a subset of unit tests
- `npm run build` — production build to `$TMPDIR/bcycle-live-dist` (`BUILD_OUT_DIR=dist` overrides)
- `npm run preview` — build, then serve the production build in workerd locally
- `npm run deploy` — build + `wrangler deploy` to Cloudflare (needs `npx wrangler login` once)
- `npm run build:native` — the bundle for the iOS/Android apps (Vite mode `native`: `/api/*` on `VITE_WEB_ORIGIN`
  from `.env.native`, no Worker build, no service worker) into `$TMPDIR/bcycle-live-native`, then `cap sync`
- `npm run ios` / `npm run android` — `build:native`, then open Xcode / Android Studio
- `npm run cf-typegen` — regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc`
- `npm run e2e` — Playwright smoke tests (Chromium, network-free) in `e2e/`
- Dev-only debugging: `window.__bcycle.app` / `window.__bcycle.ride` expose the Zustand stores,
  `window.__bcycle.map.current` the map API (getViewport, fitBounds…; calls made before the lazily loaded
  map exists are applied when it is created)
- `npm run update-systems` — regenerate `src/data/systems.json` from the live BCycle feeds
- `npm run update-scenic [-- <system id>]` — regenerate `src/data/scenic/*.json` (trails + scenic places for
  "Just ride") from OpenStreetMap via Overpass; the public server is often busy (`OVERPASS_URL`, `OVERPASS_TIMEOUT_S`)
- `npm run vapid-keys` — print a VAPID key pair for background ride alerts (Worker secrets
  `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`; optional — without them push is off and in-app alerts remain)
- `npm run auth-secret` — print an `AUTH_SECRET` for accounts and the ride backup (with `GOOGLE_CLIENT_ID` /
  `GOOGLE_CLIENT_SECRET`; optional — without them sign-in is hidden). Set once: changing it orphans every backup

## Where code runs
- `worker/` — Cloudflare Worker: `/api/*` (stations, route options, geocoding, background ride alerts via
  Web Push from the `RideAlerts` Durable Object, Google sign-in and the ride backup in a `RideVault` Durable Object
  per account). All upstream API
  calls happen here, never from the browser — with one deliberate exception: place search asks Photon
  directly from the browser (`api.geocode` in `src/api/client.ts`), because Photon throttles by IP and the
  Worker's shared Cloudflare IPs made a third of searches fail; it falls back to `/api/geocode`.
- `src/` — the React client; docks-along-route, Google Maps links and ride progress run on the device.
  `src/analytics/` + `analytics.html` is the separate usage dashboard at `/analytics` (its own bundle; never
  link to it from the app or import it there). Usage counts carry no identifier (docs/ARCHITECTURE.md §8a).
- `ios/`, `android/` — Capacitor native shells around the same bundle (`capacitor.config.ts`; docs/ARCHITECTURE.md
  §12); their `public/` copies of it are generated and gitignored. There the page is cross-origin to the Worker
  (CORS allows only `NATIVE_APP.origins`); tell the app apart with `isNativeApp()` (`src/ui/platform.ts`).
  `src/native/` wraps the Capacitor plugins (location, local notifications, share links, back button, sharing a
  file). Android's Gradle builds outside the project (`android/gradle.properties`).
- Pure modules in `src/` that the Worker imports must be runtime-agnostic: no DOM, no Node APIs.
  `tsconfig.worker.json` (no DOM lib) enforces this for everything the Worker imports.

## Versions — newer than most training data
vite 8, react 19.3, maplibre-gl 6.19 (ESM-only), @tanstack/react-query 5, zustand 5, Tailwind 4
(`@tailwindcss/vite`, CSS-first config, no `tailwind.config.js`), vitest 5, TypeScript 7 (native `tsc`),
oxlint (not ESLint). Before using a library API you are not certain about, check its type definitions in
`node_modules/<pkg>/` rather than relying on memory.

## Rules
- Shared contracts live in `src/types.ts`, `src/config.ts`, and the interface files named in
  docs/ARCHITECTURE.md. Do not change a contract you do not own; if you need a change, say so in your
  final report instead.
- All network access goes through `src/lib/http.ts` (`fetchJson`: timeout, AbortSignal, typed errors,
  per-host rate limiting) — in the Worker via `worker/upstream.ts`, in the client via `src/api/client.ts`.
  Never call `fetch()` directly anywhere else.
- Never put feed/API strings into HTML: no `innerHTML`, no `dangerouslySetInnerHTML`, no maplibre
  `Popup.setHTML`. Station names contain `&` and other characters. Render text through React.
- Tunables (poll intervals, thresholds, speeds, URLs, limits) belong in `src/config.ts`, not inline.
- Pure logic (`src/lib`, `src/routing`, `src/ride` except `rideStore.ts`, formatting)
  must not import React, maplibre-gl, or touch browser globals; inject clocks, routers, and IO so tests
  are deterministic.
- Tests are colocated as `*.test.ts(x)` next to the module. Use the real captured API responses in
  `src/test/fixtures/` (see its README) instead of hand-written mock payloads.
- maplibre-gl is loaded on demand: import it (including `?url`/`?worker&url` imports of its files and its CSS)
  only in `src/map/maplibre.ts`, which also calls `setWorkerUrl()` (Vite's dependency pre-bundling breaks
  maplibre's default worker URL resolution). Everywhere else use `import type`: a static import would pull the
  ~1 MB library back into the startup bundle. Check with `npm run build`: index.html must not modulepreload it.
- Capacitor plugins (`@capacitor/*` except the CLI and platforms) are imported only in `src/native/plugins.ts`,
  loaded by `nativePlugins()` (`src/native/index.ts`) and only inside the apps (`isNativeApp()`), so the web app
  never downloads them; call them through the wrappers in `src/native/`. A new plugin needs `npm run build:native`
  (its `cap sync` registers it in both native projects).
- UI: buttons, chips and tiles come from `src/ui/primitives/Button.tsx` (pick a `variant`; never set colors through
  `className`), selects and switches from `Field.tsx`, colors from the role tokens in `src/index.css` (`bg-card`,
  `text-muted`, `text-accent` …), not palette shades. Teal is the one green; other greens are for bike paths.
  Every message exists in `src/i18n/en.ts`, `zhHans.ts` and `zhHant.ts`.
- `tsconfig` has `noUncheckedIndexedAccess`: array/record indexing returns `T | undefined`; handle it.
- Import paths omit file extensions (`import { x } from '../lib/geo'`), except in the root config files.
- Coordinates are `[lon, lat]` (`LngLat`) everywhere in app code, matching GeoJSON/maplibre. Distances
  are meters and durations are seconds internally; convert only for display (`src/lib/format.ts`).

import { expect, test, type BrowserContext, type Page } from '@playwright/test'

// Network-free smoke tests: every external request is aborted and /api/* is answered here, so these check
// the shell and the main flows without depending on live services.

type Json = Record<string, unknown>
const API = /^http:\/\/localhost:\d+\/api\//
const A: [number, number] = [-89.4, 43.07]
const B: [number, number] = [-89.39, 43.07]
const C: [number, number] = [-89.38, 43.07]

const station = (id: string, name: string, coord: [number, number], bikes: number, docks: number, ebikes: number | null = bikes, classic: number | null = 0) => ({
  id,
  name,
  address: null,
  coord,
  hasKiosk: true,
  status: { bikes, docks, ebikes, classic, isInstalled: true, isRenting: true, isReturning: true },
})
const stations = () => ({
  systemId: 'bcycle_madison',
  lastUpdatedMs: Date.now() - 20_000,
  fetchedAtMs: Date.now(),
  stations: [station('st_a', 'Alpha & Main', A, 6, 4, 2, 4), station('st_b', 'Bravo Park', B, 3, 5), station('st_c', 'Charlie Square', C, 2, 8)],
})
const leg = {
  role: 'ride',
  mode: 'bike',
  from: A,
  to: C,
  geometry: [A, B, C],
  snapFromM: 0,
  snapToM: 0,
  distance: 1620,
  duration: 420,
  maneuvers: [
    { kind: 'depart', instruction: 'Head east.', distance: 1620, duration: 420, location: A, beginIndex: 0, endIndex: 2 },
    { kind: 'arrive', instruction: 'Arrive.', distance: 0, duration: 0, location: C, beginIndex: 2, endIndex: 2 },
  ],
  provider: 'valhalla',
  units: 'imperial',
  language: 'en-US',
}
const down = { status: 503, json: { error: { code: 'upstream_unavailable', message: 'offline test', retryable: true } } }

const pass = (id: string, name: string, includedMinutes: number | null) => ({ id, name, price: 0, currency: 'USD', description: '', includedMinutes, url: null })
const systemDetails = {
  systemId: 'bcycle_madison',
  name: 'Madison BCycle',
  timezone: 'America/Chicago',
  phone: null,
  email: null,
  websiteUrl: null,
  rentalApps: { ios: null, android: null },
  passes: [pass('day', 'Day Pass', 30), pass('annual', 'Annual', 60)],
  defaultIncludedMinutes: 30,
}

/** Mocks every request; the returned object switches path details off and on during a test. */
async function mockApi(context: BrowserContext, o: { stations?: 'ok' | 'down' | 'slow'; routes?: 'ok' | 'busy'; system?: Json; routeDetailsDown?: boolean; push?: boolean; strava?: boolean } = {}) {
  const control = { routeDetailsDown: o.routeDetailsDown ?? false }
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort())
  await context.route(API, async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/stations') {
      if (o.stations === 'down') return route.fulfill(down)
      if (o.stations === 'slow') await new Promise((r) => setTimeout(r, 1500))
      return route.fulfill({ json: stations() as Json })
    }
    if (path === '/api/routes') return route.fulfill(o.routes === 'ok' ? { json: { routes: [leg, leg] } } : down)
    if (path === '/api/locate') return route.fulfill({ json: { systemId: 'bcycle_madison' } })
    // "Just ride": a loop back to where it started, or one way to the dock asked for.
    if (path === '/api/loop') {
      const body = route.request().postDataJSON() as { from: [number, number]; to: [number, number]; stationId: string }
      return route.fulfill({ json: { route: { ...leg, from: body.from, to: body.to, stationId: body.stationId, geometry: [body.from, [B[0], 43.075], [C[0], 43.078], body.to], distance: 3400, duration: 900 } } })
    }
    if (path === '/api/meta' && o.strava) return route.fulfill({ json: { contactEmail: null, version: 'test', pushPublicKey: null, stravaClientId: '12345' } })
    if (path === '/api/strava/upload') return route.fulfill({ json: { uploadId: '777' } })
    if (path === '/api/strava/upload-status') return route.fulfill({ json: { state: 'ready', activityId: '424242' } })
    // A server with background alerts set up (a VAPID public key; never used to send in these tests).
    if (path === '/api/meta' && o.push) return route.fulfill({ json: { contactEmail: null, version: 'test', pushPublicKey: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4' } })
    if (path === '/api/system' && o.system) return route.fulfill({ json: o.system })
    if (path === '/api/route-details') {
      if (control.routeDetailsDown) return route.fulfill(down)
      return route.fulfill({ json: { breakdown: [{ kind: 'bikePath', meters: 1200 }, { kind: 'sharedLane', meters: 420 }], elevation: { gainM: 18, lossM: 3, minM: 270, maxM: 288, profile: [[100, 270], [800, 280], [1500, 288]] } } })
    }
    return route.fulfill(down)
  })
  return control
}

/** Skips the first-visit install tip. */
async function skipInstallTip(page: Page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('bcycle.app')) localStorage.setItem('bcycle.app', JSON.stringify({ state: { settings: { installTipSeen: true } }, version: 1 }))
  })
}

/** A search field as it waits: on a phone a button that opens the search, on a computer the field itself. */
const searchField = (page: Page, label: string) => page.getByRole('button', { name: new RegExp(`^${label}`) }).or(page.getByRole('combobox', { name: label }))

/** Types into a search field (on a phone, on the screen it opens). */
async function search(page: Page, label: string, text: string) {
  const field = page.getByRole('combobox', { name: label })
  await searchField(page, label).first().waitFor()
  if (!(await field.isVisible())) await searchField(page, label).click()
  await field.fill(text)
}

test('launch screen shows while the latest counts load, then gets out of the way', async ({ page, context }) => {
  await mockApi(context, { stations: 'slow' })
  await skipInstallTip(page)
  await page.goto('/')
  await expect(page.getByText('Pulling the latest bike and dock counts…')).toBeVisible()
  await expect(page.getByText('Pulling the latest bike and dock counts…')).toBeHidden({ timeout: 10_000 })
  await expect(searchField(page, 'Search stations or places')).toBeVisible()
})

test('when BCycle is unreachable the launch screen says so, with retry and continue', async ({ page, context }) => {
  await mockApi(context, { stations: 'down' })
  await page.goto('/')
  await expect(page.getByText('Couldn’t reach BCycle’s live data')).toBeVisible({ timeout: 15_000 }) // after the retries
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('Live data unavailable')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0) // no install tip without live data
})

test('home-screen install steps are offered once, after the app has been of use, for this phone', async ({ page, context, isMobile }) => {
  await mockApi(context)
  await page.goto('/')
  const dialog = page.getByRole('dialog')
  // Not the first thing a rider sees.
  await expect(page.getByRole('button', { name: 'All stations' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'All stations' }).click()
  await page.getByRole('button', { name: /Bravo Park/ }).click()
  await page.getByRole('region', { name: 'Station Bravo Park' }).getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toBeVisible()
  if (isMobile) {
    // An Android phone: its own steps, without asking; the iPhone's are a tap away.
    await expect(dialog.getByText('Open this page in Chrome.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Show the iPhone (iOS) steps' }).click()
  } else {
    await expect(page.getByRole('dialog', { name: /on your phone/ })).toBeVisible()
    await dialog.getByRole('button', { name: 'iPhone (iOS)' }).click()
  }
  await expect(page.getByRole('dialog', { name: 'Add to your iPhone home screen' })).toBeVisible()
  await expect(dialog.getByText('Open this page in Safari.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Got it' }).click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: 'All stations' }).click()
  await page.getByRole('button', { name: /Bravo Park/ }).click()
  await page.getByRole('region', { name: 'Station Bravo Park' }).getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('button', { name: 'All stations' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
})

test('picks the default city from the rider location; the city can be changed in Settings', async ({ page, context }) => {
  await mockApi(context)
  await skipInstallTip(page)
  const calls: string[] = []
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.pathname === '/api/stations' || u.pathname === '/api/locate') calls.push(u.pathname + u.search)
  })
  await page.goto('/')
  await expect(searchField(page, 'Search stations or places')).toBeVisible()
  // First visit: one request picks the city and loads its stations (no separate city lookup first).
  expect(calls).toEqual(['/api/stations?system=nearest'])
  await page.getByRole('button', { name: 'Settings' }).click()
  const city = page.getByRole('combobox', { name: /^City/ })
  await expect(city).toHaveValue('bcycle_madison')
  await city.selectOption('bcycle_indego')
  await expect(city).toHaveValue('bcycle_indego')
  await expect(page.getByText(/stored on this device only/)).toBeVisible()
  calls.length = 0
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('combobox', { name: /^City/ })).toHaveValue('bcycle_indego') // remembered
  expect(calls[0]).toBe('/api/stations?system=bcycle_indego')
})

test('a shared ride link opens the planner; a busy route server asks to retry in a few seconds', async ({ page, context, isMobile }) => {
  await mockApi(context, { routes: 'busy' })
  await skipInstallTip(page)
  await page.goto(`/?start=st_a&to=${C[1]},${C[0]}&toName=Charlie%20Square&toStation=st_c&route=1`)
  await expect(page.getByRole('heading', { name: 'Plan a ride' })).toBeVisible()
  await expect(page.getByText('Alpha & Main')).toBeVisible()
  await expect(page.getByText('2 e-bikes · 4 classic')).toBeVisible()
  if (isMobile) await expect(searchField(page, 'Destination')).toContainText('Charlie Square')
  else await expect(searchField(page, 'Destination')).toHaveValue('Charlie Square')
  await expect(page.getByText('Route server busy')).toBeVisible()
  await expect(page.getByRole('button', { name: /Try again in \ds/ })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled({ timeout: 8_000 })
})

test('a ride plan is saved until the last Google Maps link is opened', async ({ page, context }) => {
  await mockApi(context, { routes: 'ok' })
  await skipInstallTip(page)
  // A destination past the last dock, so the trip ends with a walking link.
  await page.goto(`/?start=st_a&to=${C[1]},${(C[0] + 0.004).toFixed(5)}&toName=Coffee%20Shop`)
  const open = page.getByRole('link', { name: /Open in Google Maps|Part 1/ })
  await expect(open).toBeVisible()
  await expect(page.getByRole('radio', { name: /^Direct:/ })).toBeChecked()
  let popup = context.waitForEvent('page')
  await open.click()
  await (await popup).close()
  await expect(page.getByRole('region', { name: 'Ride in progress' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Your ride' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Ride in progress' })).toContainText('Riding')
  await expect(page.getByRole('link', { name: /opened/ })).toBeVisible()
  // The last link (the walk) ends saving: the next visit starts fresh.
  popup = context.waitForEvent('page')
  await page.getByRole('link', { name: /walk to your destination/ }).click()
  await (await popup).close()
  await page.reload()
  await expect(searchField(page, 'Search stations or places')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your ride' })).toHaveCount(0)
})

test('a trip with several stops: each leg is planned as its own ride, and a finished leg asks whether it is done and docked', async ({ page, context }) => {
  await mockApi(context, { routes: 'ok' })
  await skipInstallTip(page)
  await page.goto(`/?start=st_a&to=${C[1]},${C[0]}&toName=Charlie%20Square&toStation=st_c`)
  await expect(page.getByRole('link', { name: /Open in Google Maps|Part 1/ })).toBeVisible()
  await page.getByRole('button', { name: 'Add a stop' }).click()
  await search(page, 'Next stop', 'Bravo')
  await page.getByRole('option', { name: /Bravo Park/ }).click()
  const stops = page.getByRole('region', { name: 'Stops' })
  await expect(stops.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByText('Leg 1 of 2', { exact: true })).toBeVisible()
  // Adding a stop leaves leg 1's plan (and its docks) as it was.
  const trip = page.getByRole('region', { name: 'Your trip' })
  await expect(trip).toContainText('Charlie Square')
  await expect(page.getByRole('link', { name: /Open in Google Maps|Part 1/ })).toBeVisible()

  // Leg 2 starts at the dock of stop 1.
  await stops.getByRole('button', { name: 'Plan leg 2, to Bravo Park' }).click()
  await expect(page.getByText('Leg 2 of 2', { exact: true })).toBeVisible()
  await expect(trip).toContainText('Charlie Square')
  await expect(trip).toContainText('Bravo Park')
  await stops.getByRole('button', { name: 'Plan leg 1, to Charlie Square' }).click()
  await expect(trip).toContainText('Alpha & Main')
  await expect(trip).toContainText('Charlie Square')

  // Opening leg 1's last link finishes it: the planner asks whether it's done and the bike docked, also after a
  // reload (the plan and its ride timer stay saved until then). Meanwhile the leg can't be switched away from.
  const popup = context.waitForEvent('page')
  await page.getByRole('link', { name: /Open in Google Maps|Part 1/ }).last().click()
  await (await popup).close()
  const question = page.getByRole('region', { name: 'Finished leg 1 at Charlie Square?' })
  await expect(question).toBeVisible()
  await page.getByRole('button', { name: 'Full plan' }).click()
  await expect(stops.getByRole('button', { name: 'Plan leg 2, to Bravo Park' })).toBeDisabled()
  await page.reload()
  await expect(question).toBeVisible()
  await expect(page.getByRole('region', { name: 'Ride in progress' })).toContainText('Riding')

  // Docked: leg 1 leaves the trip, the timer stops, and what's left (one stop) is an ordinary ride from that dock.
  await question.getByRole('checkbox', { name: 'I’ve docked my bike' }).check()
  await expect(question).toContainText('The ride timer stops')
  await question.getByRole('button', { name: 'Finish leg 1' }).click()
  await expect(question).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Stops' })).toHaveCount(0)
  await expect(page.getByText(/Leg \d of \d/)).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Ride in progress' })).toHaveCount(0)
  await expect(trip).toContainText('Bravo Park')
  await expect(page.getByText('On your bike from the last leg')).toHaveCount(0)
})

test('finishing a trip leg without docking keeps the same ride and its timer going into the next leg', async ({ page, context }) => {
  await mockApi(context, { routes: 'ok' })
  await skipInstallTip(page)
  await page.goto(`/?system=bcycle_madison&start=st_a&stop=${B[1]},${B[0]},st_b,Bravo_Park&stop=${A[1]},${A[0]},st_a,Alpha_Home&toName=Charlie_Square&to=${C[1]},${C[0]}&toStation=st_c`)
  const popup = context.waitForEvent('page')
  await page.getByRole('link', { name: /Open in Google Maps|Part 1/ }).last().click()
  await (await popup).close()
  const question = page.getByRole('region', { name: 'Finished leg 1 at Charlie Square?' })
  await expect(question.getByRole('checkbox', { name: 'I’ve docked my bike' })).not.toBeChecked()
  await expect(question).toContainText('ride timer keeps running')
  await question.getByRole('button', { name: 'Finish leg 1' }).click()

  // Only the legs left are shown, numbered from the new start; the ride is still under way on the same bike.
  const stops = page.getByRole('region', { name: 'Stops' })
  await expect(stops.getByRole('listitem')).toHaveCount(2)
  await expect(stops).not.toContainText('Charlie Square')
  await expect(stops.getByRole('listitem').first()).toContainText('Bravo Park')
  await expect(page.getByText('Leg 1 of 2', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Your trip' })).toContainText('Bravo Park')
  await expect(page.getByText('On your bike from the last leg: the ride timer keeps running.')).toBeVisible()
  const ride = page.getByRole('region', { name: 'Ride in progress' })
  await expect(ride).toContainText(/Riding \d+:\d\d/)
  await page.reload()
  await expect(ride).toContainText(/Riding \d+:\d\d/)
  await expect(page.getByText('On your bike from the last leg: the ride timer keeps running.')).toBeVisible()
})

test('a shared trip link carries every stop and the leg shown, and Share sends the whole trip again', async ({ page, context }) => {
  await mockApi(context, { routes: 'ok' })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(() => Reflect.deleteProperty(Navigator.prototype, 'share'))
  await skipInstallTip(page)
  const cafe = `${C[1].toFixed(6)},${(C[0] + 0.004).toFixed(6)}`
  await page.goto(`/?system=bcycle_madison&start=st_a&stop=${B[1]},${B[0]},st_b,Bravo_Park&stop=${cafe},,Coffee_Shop&toName=Charlie_Square&to=${C[1]},${C[0]}&toStation=st_c&leg=2`)
  const stops = page.getByRole('region', { name: 'Stops' })
  await expect(stops.getByRole('listitem')).toHaveCount(3)
  await expect(stops).toContainText('Charlie Square')
  await expect(stops).toContainText('Coffee Shop')
  await expect(page.getByText('Leg 2 of 3', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Your trip' })).toContainText('Bravo Park')
  await expect(page.getByRole('link', { name: /Open in Google Maps|Part 1/ })).toBeVisible()

  await page.getByRole('button', { name: 'Share' }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
  const link = new URL(await page.evaluate(() => navigator.clipboard.readText()))
  expect(link.search).not.toMatch(/[\s+]/)
  expect(link.searchParams.get('start')).toBe('st_a')
  expect(link.searchParams.get('toName')).toBe('Charlie_Square')
  expect(link.searchParams.getAll('stop')).toEqual([`${B[1].toFixed(6)},${B[0].toFixed(6)},st_b,Bravo_Park`, `${cafe},,Coffee_Shop`])
  expect(link.searchParams.get('leg')).toBe('2')

  // The copied link opens the same trip on the same leg.
  await page.goto(link.pathname + link.search)
  await expect(page.getByText('Leg 2 of 3', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Your trip' })).toContainText('Bravo Park')
  await expect(page.getByRole('region', { name: 'Stops' }).getByRole('listitem')).toHaveCount(3)
})

test('the exact route downloads as a GPX file for Komoot / OsmAnd and starts the ride', async ({ page, context }) => {
  await mockApi(context, { routes: 'ok' })
  await skipInstallTip(page)
  await page.goto(`/?start=st_a&to=${C[1]},${(C[0] + 0.004).toFixed(5)}&toName=Caf%C3%A9%20%26%20Co`)
  // Folded away at first: only its title shows.
  const button = page.getByRole('button', { name: /Exact route for Komoot/ })
  await expect(button).toHaveCount(0)
  await page.getByRole('button', { name: 'Prefer Komoot or OsmAnd?' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/komoot-folded.png' })
  await page.getByRole('button', { name: 'Prefer Komoot or OsmAnd?' }).click()
  await expect(button).toBeVisible()
  const download = page.waitForEvent('download')
  await button.click()
  const file = await download
  expect(file.suggestedFilename()).toBe('bike-ride-to-cafe-co.gpx')
  const { readFile } = await import('node:fs/promises')
  const gpx = await readFile((await file.path())!, 'utf8')
  expect(gpx).toContain('<gpx version="1.1"')
  expect(gpx).toContain('Start: Alpha &amp; Main')
  expect(gpx).toContain('Destination: Café &amp; Co')
  expect(gpx).toContain('<trkpt ')
  await expect(page.getByRole('region', { name: 'Ride in progress' })).toBeVisible()
})

test('start from my location: walk to the best dock, trip total, walk-instead, path details; timer waits for unlock', async ({ page, context }) => {
  await mockApi(context, { routes: 'ok' })
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: A[1] + 0.003, longitude: A[0] - 0.002 }) // ~400 m from Alpha & Main
  await skipInstallTip(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan a ride' }).click()
  // Location is already allowed and a dock is near: the plan starts there by itself.
  await expect(page.getByText('My location')).toBeVisible()
  await expect(page.getByText(/walk \(.*\) to pick up at/)).toBeVisible()
  await page.evaluate(([lon, lat]) => (window as unknown as { __bcycle: { ride: { getState: () => { setDestination: (p: unknown) => void } } } }).__bcycle.ride.getState().setDestination({ kind: 'search', name: 'Coffee Shop', coord: [lon + 0.004, lat] }), C)
  await expect(page.getByText(/^Total ~/)).toBeVisible()
  await expect(page.getByText(/Walk straight there: ~/)).toBeVisible()
  // Direct (the default): Google picks the streets, so the path details are for the suggested route and say so.
  await expect(page.getByText(/The line is a preview/)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Path details' })).toContainText('For the suggested route')
  await expect(page.getByRole('region', { name: 'Path details' })).toContainText('74% bike path')
  await page.getByRole('radio', { name: /^Bike-friendly:/ }).click()
  await expect(page.getByRole('region', { name: 'Path details' })).not.toContainText('For the suggested route')
  await expect(page.getByRole('region', { name: 'Path details' })).toContainText('74% bike path')
  await expect(page.getByRole('region', { name: 'Path details' })).toContainText('▲ 59 ft')
  // Walking first: opening Part 1 shows "Walking to …" and the timer waits for the unlock.
  const popup = context.waitForEvent('page')
  await page.getByRole('link', { name: /Open in Google Maps|Part 1/ }).click()
  await (await popup).close()
  const card = page.getByRole('region', { name: 'Ride in progress' })
  await expect(card).toContainText('Walking to')
  await card.getByRole('button', { name: "I've unlocked a bike" }).click()
  await expect(card).toContainText('Riding 0:0')
})

test('Home, Work and favorites can be set from Settings and starred from the planner', async ({ page, context }) => {
  await mockApi(context, { routes: 'ok' })
  await skipInstallTip(page)
  await page.goto('/')
  await expect(page.getByText(/press and hold the map/)).toBeVisible() // how to drop a pin, until something is saved
  await page.getByRole('button', { name: 'Settings' }).click()
  const savedSection = page.getByRole('region', { name: 'Saved places' })
  await expect(savedSection).toContainText('Not set')
  await savedSection.getByRole('button', { name: 'Set' }).first().click()
  await search(page, 'Search a place, address or dock', 'Bravo')
  await page.getByRole('option', { name: /Bravo Park/ }).click()
  await expect(savedSection).toContainText('Bravo Park')
  await savedSection.getByRole('button', { name: 'Add a favorite place' }).click()
  await search(page, 'Search a place, address or dock', 'Charlie')
  await page.getByRole('option', { name: /Charlie Square/ }).click()
  await expect(savedSection.getByRole('button', { name: 'Remove Charlie Square' })).toBeVisible()
  await savedSection.getByRole('button', { name: 'Remove Charlie Square' }).click()
  await expect(savedSection.getByRole('button', { name: 'Remove Charlie Square' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Back' }).click()
  const savedList = page.getByRole('list', { name: 'Saved places' })
  await expect(savedList).toContainText('Home')
  await expect(savedList).toContainText('Bravo Park')
  // The planner's destination can be starred (a dock: same star as on its station card).
  await page.goto(`/?start=st_a&to=${C[1]},${C[0]}&toName=Charlie%20Square&toStation=st_c&route=1`)
  await page.getByRole('button', { name: 'Save to favorites' }).click()
  await expect(page.getByRole('button', { name: 'Remove from favorites' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('list', { name: 'Starred stations' })).toContainText('Charlie Square')
})

test('a station card has walking directions and a share link that opens that card', async ({ page, context }) => {
  await mockApi(context)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  // A phone without a share sheet: the link goes to the clipboard.
  await page.addInitScript(() => Reflect.deleteProperty(Navigator.prototype, 'share'))
  await skipInstallTip(page)
  await page.goto('/?station=st_a')
  const card = page.getByRole('region', { name: 'Station Alpha & Main' })
  await expect(card).toBeVisible()
  const directions = new URL((await card.getByRole('link', { name: 'Walk to Alpha & Main in Google Maps' }).getAttribute('href'))!)
  expect(directions.searchParams.get('travelmode')).toBe('walking')
  expect(directions.searchParams.get('destination')).toBe(`${A[1].toFixed(6)},${A[0].toFixed(6)}`)
  await card.getByRole('button', { name: 'Share' }).click()
  await expect(card.getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/\?system=bcycle_madison&station=st_a$/)
})

test('a dock opened from a link or from the station list is brought into view, at street level', async ({ page, context }) => {
  await mockApi(context)
  await skipInstallTip(page)
  const viewport = () =>
    page.evaluate(() => (window as unknown as { __bcycle: { map: { current: { getViewport: () => { center: [number, number]; zoom: number } | null } | null } } }).__bcycle.map.current?.getViewport() ?? null)
  const near = async ([lon, lat]: [number, number]) => {
    const v = await viewport()
    return !!v && v.zoom >= 15 && Math.abs(v.center[0] - lon) < 0.001 && Math.abs(v.center[1] - lat) < 0.001
  }
  await page.goto('/?station=st_a')
  await expect(page.getByRole('region', { name: 'Station Alpha & Main' })).toBeVisible()
  await expect.poll(() => near(A)).toBe(true)
  await page.getByRole('region', { name: 'Station Alpha & Main' }).getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'All stations' }).click()
  await page.getByRole('button', { name: /Charlie Square/ }).click()
  await expect(page.getByRole('region', { name: 'Station Charlie Square' })).toBeVisible()
  await expect.poll(() => near(C)).toBe(true)
})

test('"Nearest dock" opens the closest dock with room, on the docks map', async ({ page, context }) => {
  await mockApi(context)
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: B[1] + 0.0005, longitude: B[0] }) // next to Bravo Park
  await skipInstallTip(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Nearest dock' }).click()
  await expect(page.getByRole('region', { name: 'Station Bravo Park' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Docks', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('"Nearest bike" opens the closest dock with bikes, on the bikes map', async ({ page, context }) => {
  await mockApi(context)
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: B[1] + 0.0005, longitude: B[0] }) // next to Bravo Park
  await skipInstallTip(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Docks', exact: true }).click()
  await page.getByRole('button', { name: 'Nearest bike' }).click()
  await expect(page.getByRole('region', { name: 'Station Bravo Park' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Bikes', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('an offline banner shows while there is no connection', async ({ page, context }) => {
  await mockApi(context)
  await skipInstallTip(page)
  await page.goto('/')
  await expect(page.getByText(/^Live · /)).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByText(/You’re offline/)).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByText(/You’re offline/)).toBeHidden()
})

test('Settings: prefer e-bikes in a city with both kinds, and clear recent places', async ({ page, context }) => {
  await mockApi(context)
  const recent = [
    { kind: 'search', name: 'Coffee Shop', coord: [-89.39, 43.07] },
    { kind: 'search', name: 'Library', coord: [-89.38, 43.07] },
  ]
  await page.addInitScript((r) => localStorage.setItem('bcycle.app', JSON.stringify({ state: { settings: { installTipSeen: true }, recentPlaces: r }, version: 1 })), recent)
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByText('2 places')).toBeVisible()
  await page.getByRole('button', { name: 'Clear recent places' }).click()
  await expect(page.getByText('0 places')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Clear recent places' })).toBeDisabled()
  await page.getByRole('checkbox', { name: /Prefer e-bikes/ }).check()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('button', { name: 'E-bikes' })).toHaveAttribute('aria-pressed', 'true')
})

test('the first ride asks which pass the rider has, and path details can be retried', async ({ page, context }) => {
  const api = await mockApi(context, { routes: 'ok', system: systemDetails, routeDetailsDown: true })
  await skipInstallTip(page)
  await page.goto(`/?start=st_a&to=${C[1]},${C[0]}&toName=Charlie%20Square&toStation=st_c&route=1`)
  await expect(page.getByText('Path details are unavailable right now.')).toBeVisible()
  api.routeDetailsDown = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('region', { name: 'Path details' })).toContainText('74% bike path')
  const passQuestion = page.getByRole('combobox', { name: /Which pass do you have/ })
  await passQuestion.selectOption('annual')
  await expect(passQuestion).toHaveCount(0) // asked once
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('combobox', { name: /^My pass/ })).toHaveValue('annual')
})

test.describe('on a Taiwanese (zh-TW) browser', () => {
  test.use({ locale: 'zh-TW' })

  test('the app follows the browser language; Settings switches to Simplified, English, and back to automatic', async ({ page, context }) => {
    await mockApi(context)
    await skipInstallTip(page)
    await page.goto('/')
    // Traditional Chinese by default; station names stay as BCycle sends them.
    await expect(page.getByRole('button', { name: '規劃騎乘' })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW')
    await page.getByRole('button', { name: '設定' }).click()
    const language = page.getByRole('combobox', { name: /^語言/ })
    await expect(language).toHaveValue('auto')
    await language.selectOption('zh-Hans')
    await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await page.getByRole('combobox', { name: /^语言/ }).selectOption('en')
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
    await page.reload()
    await page.getByRole('button', { name: 'Settings' }).click() // remembered
    await page.getByRole('combobox', { name: /^Language/ }).selectOption('auto')
    await expect(page.getByRole('heading', { name: '設定' })).toBeVisible()
  })
})

/** Opens a shared ride and its first Google Maps part: the ride is under way and the ride card shows. */
async function startRide(page: Page, context: BrowserContext) {
  await page.goto(`/?start=st_a&to=${C[1]},${(C[0] + 0.004).toFixed(5)}&toName=Coffee%20Shop`)
  const popup = context.waitForEvent('page')
  await page.getByRole('link', { name: /Open in Google Maps|Part 1/ }).click()
  await (await popup).close()
  const card = page.getByRole('region', { name: 'Ride in progress' })
  await expect(card).toBeVisible()
  return card
}

test('"I re-docked" restarts only the ride timer (with undo); the plan and its opened links stay', async ({ page, context }) => {
  await mockApi(context, { routes: 'ok' })
  await skipInstallTip(page)
  const card = await startRide(page, context)
  // Twelve minutes into the ride.
  await page.evaluate(() => (window as unknown as { __bcycle: { ride: { setState: (p: object) => void } } }).__bcycle.ride.setState({ rideStartedAtMs: Date.now() - 12 * 60_000 }))
  await expect(card).toContainText(/Riding 12:\d\d/)
  await card.getByRole('button', { name: 'I re-docked: restart the timer' }).click()
  await expect(card).toContainText(/Riding 0:0\d/)
  await expect(card.getByRole('status')).toContainText('Timer restarted for your new ride.')
  await card.getByRole('button', { name: 'Undo' }).click()
  await expect(card).toContainText(/Riding 12:\d\d/)

  await card.getByRole('button', { name: 'I re-docked: restart the timer' }).click()
  await expect(card).toContainText(/Riding 0:0\d/)
  // Nothing else changed: the link opened before is still marked opened, and it all survives a reload.
  await expect(page.getByRole('link', { name: /opened/ })).toBeVisible()
  await page.reload()
  await expect(card).toContainText(/Riding 0:\d\d/)
  await expect(page.getByRole('link', { name: /opened/ })).toBeVisible()
  await page.getByRole('button', { name: 'Full plan' }).click()
  await expect(page.getByRole('region', { name: 'Your trip' })).toContainText('Coffee Shop')
})

test('mid-ride the plan cannot be changed by a stray tap: End ride asks again, and the rest is locked until then', async ({ page, context }) => {
  await mockApi(context, { routes: 'ok' })
  await skipInstallTip(page)
  const card = await startRide(page, context)
  // The end dock's room is always on the ride screen.
  await expect(card).toContainText('docks open at your end dock')
  await expect(page.getByRole('button', { name: 'Clear this plan' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Full plan' }).click()
  await expect(page.getByRole('region', { name: 'Your trip' }).getByRole('button', { name: 'Edit' })).toHaveCount(0)
  await expect(page.getByText('The plan stays as it is during the ride. End the ride to change it.')).toBeVisible()
  await page.getByRole('button', { name: 'Back to ride' }).click()
  await card.getByRole('button', { name: 'End ride' }).click()
  await expect(card).toContainText(/Riding \d+:\d\d/)
  await card.getByRole('button', { name: 'Tap again to end' }).click()
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Clear this plan' })).toBeVisible()
})

test.describe('ride alerts on an Android phone (Chrome tab)', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' })

  test('says what tapping "Turn on alerts" does, and how to allow alerts again after blocking them', async ({ page, context }) => {
    await mockApi(context, { routes: 'ok', push: true })
    await skipInstallTip(page)
    // Not asked yet; the rider taps Block in the browser's prompt.
    await page.addInitScript(() => {
      let permission: NotificationPermission = 'default'
      Object.defineProperty(Notification, 'permission', { get: () => permission, configurable: true })
      Notification.requestPermission = async () => (permission = 'denied')
    })
    const card = await startRide(page, context)
    await expect(card.getByText(/even while Google Maps is open\. If Android also asks about notifications for Chrome/)).toBeVisible()
    await card.getByRole('button', { name: /Turn on alerts/ }).click()
    await expect(card.getByText('Notifications are blocked for this app — how to turn them on')).toBeVisible()
    await expect(card.getByText('Tap the icon left of the web address, tap Permissions, and turn on Notifications.')).toBeVisible()
    await expect(card.getByRole('button', { name: /Turn on alerts/ })).toHaveCount(0)
  })
})

test.describe('ride alerts on an iPhone (Safari tab)', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' })

  test('explains, before and during the ride, that alerts need the app on the Home Screen', async ({ page, context }) => {
    await mockApi(context, { routes: 'ok', push: true })
    await skipInstallTip(page)
    // Safari tabs have no notifications or push at all.
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, 'Notification')
      Reflect.deleteProperty(window, 'PushManager')
    })
    // Before the ride: one folded line above the Google Maps button; the steps open with a tap.
    await page.goto(`/?start=st_a&to=${C[1]},${(C[0] + 0.004).toFixed(5)}&toName=Coffee%20Shop`)
    const hint = page.getByText('To get alerts while Google Maps is open, add the app to your Home Screen')
    await expect(hint).toBeVisible()
    await expect(page.getByText('Tap “Add to Home Screen”, then Add.')).toBeHidden()
    await hint.click()
    await expect(page.getByText('Tap “Add to Home Screen”, then Add.')).toBeVisible()
    // Once the ride is under way, the ride card shows the steps instead.
    const card = await startRide(page, context)
    await expect(card.getByText('To get alerts while Google Maps is open, add the app to your Home Screen')).toBeVisible()
    await expect(card.getByText('Tap “Add to Home Screen”, then Add.')).toBeVisible()
    await expect(card.getByText(/plan your ride there, and tap “Turn on alerts”/)).toBeVisible()
    await expect(card.getByText(/Needs iOS 16\.4 or later\. Safari tabs can’t receive alerts/)).toBeVisible()
    await expect(card.getByRole('button', { name: /Turn on alerts/ })).toHaveCount(0)
  })

  test('the Home Screen help can be hidden from the planner; it moves to Settings, and can come back', async ({ page, context }) => {
    await mockApi(context, { routes: 'ok', push: true })
    await skipInstallTip(page)
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, 'Notification')
      Reflect.deleteProperty(window, 'PushManager')
    })
    await page.goto(`/?start=st_a&to=${C[1]},${(C[0] + 0.004).toFixed(5)}&toName=Coffee%20Shop`)
    const title = 'To get alerts while Google Maps is open, add the app to your Home Screen'
    await expect(page.getByText(title)).toBeVisible()
    await page.getByRole('button', { name: 'Hide this (it moves to Settings)' }).click()
    await expect(page.getByText(title)).toHaveCount(0)
    await expect(page.getByText('Moved to Settings → Alerts during a ride.')).toBeVisible()
    // Hidden on the ride card too, and still after a reload.
    const card = await startRide(page, context)
    await expect(card.getByText(title)).toHaveCount(0)
    await page.reload()
    await expect(card).toBeVisible()
    await expect(page.getByText(title)).toHaveCount(0)

    // In Settings instead, with a way back.
    await page.getByRole('button', { name: 'Settings' }).click()
    const section = page.getByRole('region', { name: 'Alerts during a ride' })
    await section.getByText(title).click()
    await expect(section.getByText('Tap “Add to Home Screen”, then Add.')).toBeVisible()
    await section.getByRole('button', { name: 'Show it in the ride planner again' }).click()
    await expect(section).toHaveCount(0)
    await page.getByRole('button', { name: 'Back' }).click()
    await page.getByRole('button', { name: /Ride in progress|Your ride/ }).first().click()
    await expect(page.getByRole('region', { name: 'Ride in progress' }).getByText(title)).toBeVisible()
  })
})

/** 180 days of plausible dashboard numbers (GET /api/analytics), growing over time, ending today. */
function statsFixture() {
  const today = new Date()
  const days = Array.from({ length: 180 }, (_, i) => {
    const d = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() - (179 - i)))
    const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6
    const users = Math.round((20 + i * 0.6) * (weekend ? 1.3 : 1))
    const newUsers = Math.round(users * 0.2)
    return {
      day: d.toISOString().slice(0, 10),
      users,
      users7: Math.round(users * 3.1),
      users30: Math.round(users * 7.4),
      users90: Math.round(users * 12),
      newUsers,
      opens: users * 3,
      peakActive: Math.round(users / 6),
      beats: Array.from({ length: 24 }, (_hour, h) => (h >= 7 && h <= 21 ? Math.round(users * (h === 8 || h === 17 ? 2.2 : 1)) : 0)),
      counts: { routes: Math.round(users * 0.9), ride_start: Math.round(users * 0.4), nearest_bike: 6, nearest_dock: 5, directions: 7, share: 2, gpx: 1, alerts_on: 3, alerts_sent: 4, routes_busy: 1 },
      cities: { bcycle_madison: users - 3, bcycle_boulder: 3 },
      platforms: { ios: Math.round(users * 0.6), android: users - Math.round(users * 0.6) },
      installed: Math.round(users * 0.3),
      apps: { ios: Math.round(users * 0.2), android: Math.round(users * 0.1) },
      langs: { en: users - 2, 'zh-Hans': 2 },
    }
  })
  return { timeZone: 'America/Chicago', generatedAtMs: Date.now(), activeNow: 4, allTimeUsers: 2950, since: days[0]!.day, dashboardViews: { allTime: 57, since: days[0]!.day }, days }
}

test('the usage dashboard at /analytics shows unique users, active now, charts and tables', async ({ page, context }) => {
  const fixture = statsFixture()
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort())
  await context.route(/\/api\/analytics/, (route) => route.fulfill({ json: fixture }))
  await page.goto('/analytics')

  const last = fixture.days.at(-1)!
  const hero = page.getByRole('region', { name: 'Unique users' })
  await expect(hero).toContainText('Unique users, last 30 days')
  await expect(hero).toContainText(last.users30.toLocaleString('en-US'))
  await expect(page.getByText('Active now', { exact: true })).toBeVisible()
  await expect(page.getByText('2,950')).toBeVisible() // all-time users
  await expect(page.getByRole('slider', { name: /Daily users, last 30 days/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Cities' })).toContainText('Madison')
  // How it is used: a browser tab, the Home Screen web app, or the iOS/Android app (by platform).
  const how = page.getByRole('region', { name: 'Browser, Home Screen or app' })
  for (const label of ['Browser', 'Home Screen web app', 'iPhone / iPad app', 'Android app']) await expect(how).toContainText(label)

  // The range scopes everything (and is remembered); each chart has its table.
  await page.getByRole('radio', { name: 'Last 7 days' }).click()
  await expect(hero).toContainText(last.users7.toLocaleString('en-US'))
  const daily = page.getByRole('figure').filter({ hasText: 'Daily users' })
  await daily.getByRole('button', { name: 'Table' }).click()
  await expect(daily.getByRole('row')).toHaveCount(8) // header + 7 days
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Last 7 days' })).toBeChecked()
})

test('the app has no way into the dashboard', async ({ page, context }) => {
  await mockApi(context)
  await skipInstallTip(page)
  await page.goto('/')
  await expect(searchField(page, 'Search stations or places')).toBeVisible()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.locator('a[href*="analytics"]')).toHaveCount(0)
  expect(await page.content()).not.toContain('/analytics')
})

test('"Just ride": a ride with no destination, back to the start or ending at another dock', async ({ page, context }) => {
  await mockApi(context, { routes: 'ok' })
  await skipInstallTip(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan a ride' }).click()
  await search(page, 'Start', 'Alpha')
  await page.getByRole('option', { name: /Alpha & Main/ }).click()
  await page.getByRole('button', { name: /Just ride — no destination/ }).click()
  await expect(page.getByText('Starts and ends at Alpha & Main')).toBeVisible()
  await expect(page.getByText(/loop · /)).toBeVisible()
  // Google Maps is held to the loop's shape: it starts and ends at the dock.
  const link = new URL((await page.getByRole('link', { name: /Open in Google Maps|Part 1/ }).first().getAttribute('href'))!)
  expect(link.searchParams.get('origin')).toBe(link.searchParams.get('destination'))
  await page.screenshot({ path: 'test-results/just-ride.png', fullPage: true })
  // A short one-way ride ends at a dock with space far enough away.
  await page.getByRole('button', { name: 'Edit' }).click()
  const card = page.getByRole('region', { name: 'Just ride' })
  await card.getByRole('button', { name: '15 min' }).click()
  await card.getByRole('radio', { name: 'At another dock' }).click()
  await expect(page.getByText('Ends at Charlie Square')).toBeVisible()
  // Searching a destination ends "Just ride".
  await card.getByRole('button', { name: 'Pick a destination' }).click()
  await expect(searchField(page, 'Destination')).toBeVisible()
})

/** Rides already on this device (the history store), the newest an hour ago. */
async function seedRides(page: Page) {
  await page.addInitScript(() => {
    const now = Date.now()
    const ride = (i: number, o: Record<string, unknown> = {}) => ({
      id: `seed-${i}`, systemId: 'bcycle_madison', startedAtMs: now - (i + 1) * 3_600_000, endedAtMs: now - (i + 1) * 3_600_000 + 14 * 60_000, endEstimated: false,
      startName: 'Alpha & Main', startStationId: 'st_a', endName: 'Charlie Square', endStationId: 'st_c', destName: 'Charlie Square', meters: 2400, plannedS: 700,
      electric: false, kind: 'ride', line: '_ibcqA~|pp`DoAgAoAgA', pathM: { bikePath: 1800, quietStreet: 600 }, climbM: 12, highlights: [], stravaActivityId: null, ...o,
    })
    localStorage.setItem('bcycle.history', JSON.stringify({ state: { rides: [ride(0), ride(1, { kind: 'loop', destName: null, endName: 'Alpha & Main', endStationId: 'st_a', highlights: ['Lake Mendota'] })], active: null, seenReviews: [] }, version: 1 }))
  })
}

test('your rides: the history on this device and its review, as story cards', async ({ page, context }) => {
  await mockApi(context)
  await skipInstallTip(page)
  await seedRides(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Your rides & reviews' }).click()
  await expect(page.getByRole('heading', { name: 'Your rides' })).toBeVisible()
  await expect(page.getByText('Scenic ride from Alpha & Main')).toBeVisible()
  await page.getByRole('radio', { name: 'Week' }).click()
  await page.screenshot({ path: 'test-results/rides.png', fullPage: true })
  await page.getByRole('button', { name: /Play your week in review/ }).click()
  const story = page.getByRole('dialog')
  await expect(story).toContainText('Your week on two wheels')
  await story.click({ position: { x: 300, y: 400 } })
  await expect(story).toContainText('You rode')
  await expect(story).toContainText('2 rides')
  await page.screenshot({ path: 'test-results/review.png' })
  await page.keyboard.press('Escape')
  await expect(story).toHaveCount(0)
  // No Strava on this server: nothing about it shows.
  await expect(page.getByText(/Strava/)).toHaveCount(0)
  await page.getByText('Alpha & Main → Charlie Square').click()
  await expect(page.getByRole('button', { name: 'Delete this ride' })).toBeVisible()
  await expect(page.getByText('Send to Strava')).toHaveCount(0)
})

test('a ride is sent to Strava once connected, then links to the activity', async ({ page, context }) => {
  await mockApi(context, { strava: true })
  await skipInstallTip(page)
  await seedRides(page)
  await page.addInitScript(() => localStorage.setItem('bcycle.strava', JSON.stringify({ state: { auth: { accessToken: 'A'.repeat(40), refreshToken: 'R'.repeat(40), expiresAtMs: Date.now() + 3_600_000, athleteName: 'Pat' } }, version: 1 })))
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Your rides & reviews' }).click()
  await expect(page.getByText('Connected as Pat')).toBeVisible()
  await page.getByText('Alpha & Main → Charlie Square').click()
  await expect(page.getByRole('textbox', { name: 'Activity name' })).toHaveValue('Bike-share ride: Alpha & Main → Charlie Square')
  await page.getByRole('button', { name: 'Send to Strava' }).click()
  const view = page.getByRole('link', { name: 'View on Strava' })
  await expect(view).toHaveAttribute('href', 'https://www.strava.com/activities/424242', { timeout: 10_000 })
})


test('backing up rides: signing in with Google, the first sync, rides from another device, signing out', async ({ page, context }) => {
  await mockApi(context)
  const clientId = '1234567890-abc.apps.googleusercontent.com'
  const token = `v1.${'a'.repeat(64)}.${'B'.repeat(24)}.${'c'.repeat(43)}`
  const synced: Json[] = []
  const now = Date.now()
  const theirs = {
    id: 'laptop-1', systemId: 'bcycle_madison', startedAtMs: now - 600_000 - 30 * 60_000, endedAtMs: now - 30 * 60_000, endEstimated: false,
    startName: 'Bravo Park', startStationId: 'st_b', endName: 'Charlie Square', endStationId: 'st_c', destName: null, meters: 1500, plannedS: 500,
    electric: true, kind: 'ride', line: null, pathM: {}, climbM: null, highlights: [], stravaActivityId: null,
  }
  await context.route(API, async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/meta') return route.fulfill({ json: { contactEmail: null, version: 'test', pushPublicKey: null, googleClientId: clientId } })
    if (path === '/api/auth/google') return route.fulfill({ json: { token, email: 'rider@example.com' } })
    if (path === '/api/rides/sync') {
      const body = route.request().postDataJSON() as Json
      synced.push(body)
      return route.fulfill({ json: { cursor: 3, changes: body.cursor === 0 ? [{ id: theirs.id, updatedAtMs: now, ride: theirs }] : [], more: false } })
    }
    if (path === '/api/auth/signout') return route.fulfill({ json: { ok: true } })
    return route.fallback()
  })
  await skipInstallTip(page)
  await seedRides(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Your rides & reviews' }).click()
  const card = page.getByRole('region', { name: 'Back up your rides' })
  await expect(card.getByText(/Sign in so your rides survive/)).toBeVisible()
  await page.screenshot({ path: 'test-results/backup-signed-out.png', fullPage: true })

  // To Google's sign-in page, with a PKCE challenge and a state to check on the way back.
  const toGoogle = page.waitForRequest(/^https:\/\/accounts\.google\.com\//)
  await card.getByRole('button', { name: 'Sign in with Google' }).click()
  const google = new URL((await toGoogle).url())
  expect(Object.fromEntries(google.searchParams)).toMatchObject({ client_id: clientId, response_type: 'code', scope: 'openid email', code_challenge_method: 'S256' })
  expect(google.searchParams.get('redirect_uri')).toMatch(/^http:\/\/localhost:\d+\/auth\/google$/)
  expect(google.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)

  // Back from Google: signed in, the rides on this device go up, the one from the laptop comes down.
  await page.goto(`/auth/google?code=4/0AeanS0-test_code&state=${google.searchParams.get('state')}`)
  await expect(page.getByText('You’re signed in. Your rides are being backed up.')).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
  await expect(card.getByText('Backed up to rider@example.com')).toBeVisible()
  await expect(card.getByText(/Last backed up/)).toBeVisible()
  await expect(page.getByText('Bravo Park → Charlie Square')).toBeVisible()
  expect(synced[0]).toMatchObject({ token, cursor: 0 })
  expect(((synced[0]!.changes as Json[]) ?? []).map((c) => c.id).sort()).toEqual(['seed-0', 'seed-1'])
  await expect(page.getByText('Your rides are saved on this device and backed up to your account.')).toBeVisible()
  await page.screenshot({ path: 'test-results/backup-signed-in.png', fullPage: true })

  // Signing out, keeping the rides here.
  await card.getByRole('button', { name: 'Sign out' }).click()
  await card.getByRole('button', { name: 'Keep them here' }).click()
  await expect(card.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
  await expect(page.getByText('Bravo Park → Charlie Square')).toBeVisible()
})

test('a return from Google with someone else’s state does not sign in', async ({ page, context }) => {
  await mockApi(context)
  let asked = false
  await context.route(API, async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/meta') return route.fulfill({ json: { contactEmail: null, version: 'test', pushPublicKey: null, googleClientId: '1234567890-abc.apps.googleusercontent.com' } })
    if (path === '/api/auth/google') {
      asked = true
      return route.fulfill({ json: { token: 'x', email: null } })
    }
    return route.fallback()
  })
  await skipInstallTip(page)
  await page.goto('/auth/google?code=4/0AeanS0-test_code&state=forged-state')
  await expect(page.getByText('Couldn’t sign in. Try again.')).toBeVisible()
  expect(asked).toBe(false)
})

test('when no dock has anything to offer, the app says BCycle has likely closed for the season', async ({ page, context }) => {
  await mockApi(context)
  await context.route(/\/api\/stations/, (route) => {
    const s = stations()
    return route.fulfill({ json: { ...s, stations: s.stations.map((x) => ({ ...x, status: { ...x.status, bikes: 0, isRenting: false, isReturning: false } })) } as Json })
  })
  await skipInstallTip(page)
  // A winter day in Madison: the usual reason is given; in summer it isn't claimed.
  await page.clock.setFixedTime(new Date('2027-01-10T18:00:00Z'))
  await page.goto('/')
  await expect(page.getByText('No stations are available right now')).toBeVisible()
  await expect(page.getByText(/likely closed for the season.*from sometime in December until sometime in March/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Plan a ride' })).toHaveCount(0)
  await page.clock.setFixedTime(new Date('2026-07-10T18:00:00Z'))
  await page.reload()
  await expect(page.getByText('No stations are available right now')).toBeVisible()
  await expect(page.getByText(/December/)).toHaveCount(0)
})

test('searching on a phone opens a screen of its own; the sheet behind it stays as it was', async ({ page, context, isMobile }) => {
  test.skip(!isMobile, 'a phone’s keyboard')
  await mockApi(context)
  await skipInstallTip(page)
  await page.goto('/')
  const label = 'Search stations or places'
  const size = () => page.locator('button[aria-label^="Panel size"]').getAttribute('aria-label')
  const field = page.getByRole('combobox', { name: label })
  await searchField(page, label).click()
  await expect(field).toBeFocused()
  // At the top of the screen, whole: nothing may have scrolled it away (or cut its highlight off).
  const box = (await field.boundingBox())!
  expect(box.y).toBeGreaterThan(4)
  expect(box.y).toBeLessThan(80)
  await field.fill('Bravo')
  await expect(page.getByRole('option', { name: /Bravo Park/ })).toBeVisible()
  expect(await size()).toContain('peek')
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  // Giving up.
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(field).toHaveCount(0)
  expect(await size()).toContain('peek')
  // Choosing a dock opens its card, small, with the map around it.
  await search(page, label, 'Bravo')
  await page.getByRole('option', { name: /Bravo Park/ }).click()
  await expect(page.getByRole('region', { name: 'Station Bravo Park' })).toBeVisible()
  expect(await size()).toContain('peek')
})

test('a phone held sideways plans in the side panel', async ({ page, context, isMobile }) => {
  test.skip(!isMobile, 'a phone')
  await mockApi(context, { routes: 'ok' })
  await skipInstallTip(page)
  await page.setViewportSize({ width: 852, height: 393 })
  await page.goto(`/?start=st_a&to=${C[1]},${C[0]}&toName=Charlie%20Square&toStation=st_c`)
  await expect(page.getByRole('link', { name: /Open in Google Maps|Part 1/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Panel size/ })).toHaveCount(0)
})

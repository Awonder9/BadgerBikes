// The single map (mounted once at the app root). The maplibre runtime is loaded on demand from ./maplibre
// (this file imports only its types): it is most of the app's JavaScript, so it downloads in parallel with
// the first station request instead of before it. Until it has loaded, the map API queues camera changes.
import type { GeoJSONSource, MapGeoJSONFeature, MapMouseEvent, Map as MlMap } from 'maplibre-gl'
import { useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { BIKE_ROUTING, MAP, UI } from '../config'
import { getSystem } from '../data/systems'
import { useStationsSnapshot } from '../data/hooks'
import { AppError } from '../lib/errors'
import { fleetComposition } from '../lib/stationState'
import { useAppStore } from '../store/appStore'
import { useI18n } from '../i18n/useT'
import { useLocationStore } from '../location/locationStore'
import type { BBox, LngLat } from '../types'
import { endDockState, replacementDocks } from '../ride/rideProgress'
import { useRideStore, rideActive } from '../ride/rideStore'
import { useTripStore } from '../ride/tripStore'
import { isDarkStyle, usePrefersDark } from '../ui/useMediaQuery'
import { useRidePlan } from '../ui/ride/useRidePlan'
import { useRideLines } from '../ui/ride/useRideLines'
import { tuneBaseMap } from './baseMap'
import { PATH_COLORS, pathColor, ROUTE_COLORS, STAR_GOLD, USER_PUCK } from './colors'
import { markMapSettled } from './mapSettled'
import { addSavedIcons, savedImageId } from './savedIcons'
import { addStationIcons, pinImageId } from './stationIcons'
import { stationDotColor, stationDotStroke, stationIcon, stationText, stationTextColor, type StationLook, type StationView } from './stationStyle'
import { useRouteDetails } from '../data/routeDetails'
import type { PathKind } from '../routing/details'
import { buildEndpointFeatures, buildSavedPlaceFeatures, buildPastLegFeatures, buildPathKindFeatures, clipSegments, buildRouteFeatures, buildWalkFeatures, buildStationFeatures, buildUserFeatures, emptyCollection, rideRoles } from './features'
import { LAYER_IDS as L, SOURCE_IDS as S, type MapViewProps, type Padding } from './types'

// Starts downloading the map runtime as soon as the app starts. A failure is reported when the map is created.
const runtime = import('./maplibre')
runtime.catch(() => {})

// Opened beside the app: in the Home Screen app there is no browser bar to come back from another site.
const link = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`
const ATTRIBUTION = [
  `Routing: ${link('https://valhalla1.openstreetmap.de', 'Valhalla')} &amp; OSRM by FOSSGIS`,
  `Search: ${link('https://photon.komoot.io', 'Photon')}`,
  link('https://www.openstreetmap.org/fixthemap', 'Report a map problem'),
]

function pathColorExpr(dark: boolean) {
  const entries = (Object.keys(PATH_COLORS) as PathKind[]).flatMap((k) => [k, pathColor(k, dark)])
  return ['match', ['get', 'kind'], ...entries, '#0f766e'] as never
}

/** Marker sizes by zoom: the dock images (36 px) and what is drawn around them. */
const ICON_SIZE = ['interpolate', ['linear'], ['zoom'], MAP.countZoom, 0.76, 14, 0.96, 16, 1.14] as never
const atZoom = (far: number, near: number, close: number) => ['interpolate', ['linear'], ['zoom'], 10, far, MAP.countZoom, near, 16, close] as never

/** Dots are seen only where the counts aren't. */
const dotOpacity = (countsFrom: number) => (countsFrom > 0 ? ['step', ['zoom'], 1, countsFrom, 0] : 0) as never

function ensureLayers(map: MlMap, look: StationLook) {
  const { dark } = look
  const rc = dark ? ROUTE_COLORS.dark : ROUTE_COLORS.light
  tuneBaseMap(map, dark)
  if (!map.getSource(S.route)) map.addSource(S.route, { type: 'geojson', data: emptyCollection() })
  if (!map.getSource(S.stations)) map.addSource(S.stations, { type: 'geojson', data: emptyCollection(), promoteId: 'id' })
  if (!map.getSource(S.routeKinds)) map.addSource(S.routeKinds, { type: 'geojson', data: emptyCollection() })
  if (!map.getSource(S.endpoints)) map.addSource(S.endpoints, { type: 'geojson', data: emptyCollection() })
  if (!map.getSource(S.user)) map.addSource(S.user, { type: 'geojson', data: emptyCollection() })
  if (!map.getSource(S.saved)) map.addSource(S.saved, { type: 'geojson', data: emptyCollection() })
  addSavedIcons(map)
  addStationIcons(map, dark)
  if (!map.getLayer(L.routeBikeCasing))
    map.addLayer({ id: L.routeBikeCasing, type: 'line', source: S.route, filter: ['==', ['get', 'mode'], 'bike'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': rc.bikeCasing, 'line-width': ['case', ['==', ['get', 'light'], 1], 8, ['==', ['get', 'past'], 1], 7, 10] } })
  if (!map.getLayer(L.routeBike))
    map.addLayer({ id: L.routeBike, type: 'line', source: S.route, filter: ['==', ['get', 'mode'], 'bike'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'past'], 1], rc.past, rc.bike], 'line-width': ['case', ['==', ['get', 'light'], 1], 3.5, ['==', ['get', 'past'], 1], 4.5, 6], 'line-opacity': ['case', ['==', ['get', 'done'], 1], 0.45, ['==', ['get', 'light'], 1], 0.7, ['==', ['get', 'past'], 1], 0.85, 1] } })
  // The chosen route colored by kind of way (bike path, lane, shared lane, quiet street, busy road…), drawn
  // over the plain line once its details have loaded.
  if (!map.getLayer(L.routeKinds))
    map.addLayer({ id: L.routeKinds, type: 'line', source: S.routeKinds, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': pathColorExpr(dark), 'line-width': 6 } })
  // Walks on top: they often follow the same streets as a route line, which would hide them.
  if (!map.getLayer(L.routeWalk))
    map.addLayer({ id: L.routeWalk, type: 'line', source: S.route, filter: ['==', ['get', 'mode'], 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': rc.walk, 'line-width': 4, 'line-dasharray': [0.1, 2], 'line-opacity': ['case', ['==', ['get', 'done'], 1], 0.35, 1] } })
  if (!map.getLayer(L.stationSelected))
    map.addLayer({ id: L.stationSelected, type: 'circle', source: S.stations, paint: { 'circle-radius': atZoom(8, 15, 21), 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 4, ['!=', ['get', 'planRole'], ''], 3, 0], 'circle-stroke-color': ['case', ['==', ['get', 'planRole'], 'backup'], '#94a3b8', '#2563eb'] } })
  // Starred docks: a gold ring just outside the marker.
  if (!map.getLayer(L.stationStarred))
    map.addLayer({ id: L.stationStarred, type: 'circle', source: S.stations, filter: STARRED_FILTER, paint: { 'circle-radius': atZoom(6, 13, 18.5), 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': STAR_GOLD, 'circle-stroke-width': atZoom(2, 2.5, 3.5) } })
  // Zoomed out, docks are dots; from MAP.countZoom on they are rings with their counts (the dots stay underneath,
  // unseen, as what a tap hits).
  if (!map.getLayer(L.stationCircle))
    map.addLayer({
      id: L.stationCircle,
      type: 'circle',
      source: S.stations,
      paint: {
        'circle-radius': atZoom(4, 7, 14),
        'circle-color': stationDotColor(look) as never,
        'circle-stroke-color': stationDotStroke(look) as never,
        'circle-stroke-width': 1.5,
        'circle-opacity': dotOpacity(MAP.countZoom),
        'circle-stroke-opacity': dotOpacity(MAP.countZoom),
      },
    })
  if (!map.getLayer(L.stationCount))
    map.addLayer({
      id: L.stationCount,
      type: 'symbol',
      source: S.stations,
      minzoom: MAP.countZoom,
      layout: {
        'icon-image': stationIcon(look) as never,
        'icon-size': ICON_SIZE,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'text-field': stationText(look) as never,
        'text-font': [...MAP.labelFont],
        'text-size': ['interpolate', ['linear'], ['zoom'], MAP.countZoom, 11, 14, 13, 16, 16],
        'text-allow-overlap': true,
        'text-ignore-placement': true,
        // The plan's own docks over the others, then those with the most to offer.
        'symbol-sort-key': ['+', ['case', ['==', ['get', 'planRole'], ''], 0, 1000], ['get', 'bikes']],
      },
      paint: { 'text-color': stationTextColor(look) as never },
    })
  if (!map.getLayer(L.endpoints))
    map.addLayer({ id: L.endpoints, type: 'circle', source: S.endpoints, filter: ['in', ['get', 'kind'], ['literal', ['origin', 'tripStop']]], paint: { 'circle-radius': ['match', ['get', 'kind'], 'tripStop', 6, 7], 'circle-color': ['match', ['get', 'kind'], 'tripStop', '#7c3aed', '#0f172a'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } })
  // Home, Work and favorite places, above stations and route (but under the rider's own dot).
  if (!map.getLayer(L.savedPlaces))
    map.addLayer({ id: L.savedPlaces, type: 'symbol', source: S.saved, layout: { 'icon-image': ['match', ['get', 'icon'], 'home', savedImageId('home'), 'work', savedImageId('work'), savedImageId('star')], 'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.7, 14, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true } })
  // The destination, and a spot the rider dropped a pin on.
  if (!map.getLayer(L.endpointPins))
    map.addLayer({ id: L.endpointPins, type: 'symbol', source: S.endpoints, filter: ['in', ['get', 'kind'], ['literal', ['destination', 'pin']]], layout: { 'icon-image': ['match', ['get', 'kind'], 'pin', pinImageId('dropped'), pinImageId('destination')], 'icon-anchor': 'bottom', 'icon-offset': [0, 3], 'icon-allow-overlap': true, 'icon-ignore-placement': true } })
  if (!map.getLayer(L.userAccuracy))
    map.addLayer({ id: L.userAccuracy, type: 'fill', source: S.user, filter: ['==', ['get', 'part'], 'accuracy'], paint: { 'fill-color': USER_PUCK.accuracy } })
  if (!map.getLayer(L.userPuck))
    map.addLayer({ id: L.userPuck, type: 'circle', source: S.user, filter: ['==', ['get', 'part'], 'puck'], paint: { 'circle-radius': 8, 'circle-color': ['match', ['get', 'quality'], 'good', USER_PUCK.fill, USER_PUCK.degraded], 'circle-stroke-color': USER_PUCK.stroke, 'circle-stroke-width': 3 } })
}

const STARRED_FILTER = ['==', ['get', 'starred'], true] as never

const source = (map: MlMap, id: string) => map.getSource(id) as GeoJSONSource | undefined

/** The point feature of `layer` nearest to a tap, within MAP.tapSlopPx, and its distance in px. */
function featureNear(map: MlMap, at: { x: number; y: number }, layer: string): { feature: MapGeoJSONFeature; px: number } | null {
  if (!map.getLayer(layer)) return null
  const slop = MAP.tapSlopPx
  const box: [[number, number], [number, number]] = [
    [at.x - slop, at.y - slop],
    [at.x + slop, at.y + slop],
  ]
  let best: { feature: MapGeoJSONFeature; px: number } | null = null
  for (const feature of map.queryRenderedFeatures(box, { layers: [layer] })) {
    if (feature.geometry.type !== 'Point') continue
    const p = map.project(feature.geometry.coordinates as [number, number])
    const px = Math.hypot(p.x - at.x, p.y - at.y)
    if (!best || px < best.px) best = { feature, px }
  }
  return best
}

/** Whether `coord` shows in the map's unobscured part (inside the padding: not under the panel or map buttons). */
function inView(map: MlMap, coord: LngLat, pad: Padding | null): boolean {
  const p = map.project(coord)
  const el = map.getContainer()
  const m = MAP.revealMarginPx
  return p.x >= (pad?.left ?? 0) + m && p.x <= el.clientWidth - (pad?.right ?? 0) - m && p.y >= (pad?.top ?? 0) + m && p.y <= el.clientHeight - (pad?.bottom ?? 0) - m
}

const EMPTY_PADDING: Padding = { top: 0, bottom: 0, left: 0, right: 0 }
const samePadding = (a: Padding, b: Padding) => a.top === b.top && a.bottom === b.bottom && a.left === b.left && a.right === b.right

/**
 * Gives the map its padding without moving what is on screen, so a camera move that starts now is worked out for the
 * part of the map the rider will see. (Padding set any other way re-centers the map, and cancels a move under way.)
 */
function settlePadding(map: MlMap, p: Padding): void {
  if (samePadding({ ...EMPTY_PADDING, ...map.getPadding() }, p)) return
  const el = map.getContainer()
  const center = map.unproject([(el.clientWidth + p.left - p.right) / 2, (el.clientHeight + p.top - p.bottom) / 2])
  map.jumpTo({ center, padding: p })
}

/** The city's opening view: its docks' center, close enough for the counts; a city that fits closer is shown whole. */
function openCity(map: MlMap, sys: { center: LngLat; bbox: BBox }): void {
  const whole = map.cameraForBounds([[sys.bbox[0], sys.bbox[1]], [sys.bbox[2], sys.bbox[3]]], { padding: MAP.framePaddingPx, maxZoom: MAP.maxOpenZoom })
  if (whole?.center && (whole.zoom ?? 0) >= MAP.openZoom) map.jumpTo({ center: whole.center, zoom: whole.zoom })
  else map.jumpTo({ center: sys.center, zoom: MAP.openZoom })
}

/** A camera change asked for before the map runtime had loaded (applied without animation once it has). */
type PendingCamera = { kind: 'fly'; center: LngLat; zoom?: number } | { kind: 'fit'; bbox: BBox; maxZoom?: number }

export function MapView({ ref, onStationClick, onBackgroundClick, onMapPick, onError }: MapViewProps) {
  const container = useRef<HTMLDivElement>(null)
  const { t: msg } = useI18n()
  const mapRef = useRef<MlMap | null>(null)
  const readyRef = useRef(false)
  const lastStationsKey = useRef('')
  /** The style URL the map has (or is loading), so an unchanged theme never reloads it. */
  const appliedStyle = useRef<string | null>(null)
  /** The station whose feature-state is `selected` on the map. */
  const selectedOnMap = useRef<string | null>(null)
  /** The selected station already brought into view (each selection moves the camera at most once). */
  const revealed = useRef<string | null>(null)
  /** The station dot last tapped, and when: a tap selects what the rider is looking at, so the map stays put. */
  const lastTap = useRef<{ id: string; atMs: number } | null>(null)
  const pendingCamera = useRef<PendingCamera | null>(null)
  const padding = useRef<Padding>(EMPTY_PADDING)
  /** The camera move under way, run again if the sheet resizes meanwhile (its target depends on the padding). */
  const moving = useRef<(() => void) | null>(null)
  /** Mouse only: the dock under the pointer, and where its label goes. */
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null)
  const { systemId, mode, selectedStationId, settings, starred, saved, pin } = useAppStore(
    useShallow((s) => ({ systemId: s.systemId, mode: s.mapMode, selectedStationId: s.selectedStationId, settings: s.settings, starred: s.starredStations, saved: s.savedPlaces, pin: s.pin })),
  )
  const ride = useRideStore(useShallow((s) => ({ route: s.route, routes: s.routes, routeIndex: s.routeIndex, pastLegs: s.pastLegs, startId: s.startId, stopIds: s.stopIds, destination: s.destination, origin: s.origin })))
  const riding = useRideStore(rideActive)
  const rolesKey = `${ride.startId ?? ''}|${ride.stopIds.join(',')}|${riding ? 1 : 0}`
  const dark = isDarkStyle(settings.mapStyle, usePrefersDark())
  const styleUrl = dark ? MAP.styles.dark : MAP.styles.light
  const { snapshot } = useStationsSnapshot(systemId)
  const mixedFleet = useMemo(() => !!snapshot && fleetComposition(snapshot.stations) === 'mixed', [snapshot])
  // A route option that lets Google Maps pick the streets (Direct) is drawn thin under its road-type colors, so
  // when those can't load it still reads as a preview.
  const preview = BIKE_ROUTING.options[ride.routeIndex]?.handoff === 'docks'
  const { details, pending: colorsPending } = useRouteDetails(systemId, ride.route)
  // With the planner open on a route, only the docks that matter stay on the map: the start dock, the chosen
  // stops and the other docks offered along the route (the planner's own list, so the two never disagree). Mid-ride
  // also the end dock's replacements once it is low or full, and a dock the rider picked (say "Nearest dock")
  // is always shown. The browse panel shows every dock.
  const panel = useAppStore((s) => s.panel)
  const plan = useRidePlan()
  const routeDockKey = useMemo(() => {
    if (panel !== 'ride' || !ride.route || !ride.startId) return null
    const ids = [ride.startId, ...ride.stopIds, ...plan.along.map((d) => d.station.id)]
    const end = plan.end?.station
    if (riding && end && snapshot && endDockState(end, settings.partySize) !== 'ok') {
      ids.push(...replacementDocks(snapshot.stations, end.id, ride.destination?.coord ?? end.coord, settings.partySize).map((r) => r.station.id))
    }
    if (selectedStationId) ids.push(selectedStationId)
    // A string, so a station poll that changes nothing doesn't re-apply the filter.
    return [...new Set(ids)].join('\n')
  }, [panel, riding, ride.route, ride.startId, ride.stopIds, ride.destination, plan.along, plan.end, snapshot, settings.partySize, selectedStationId])
  const routeDockIds = useMemo(() => (routeDockKey === null ? null : routeDockKey.split('\n')), [routeDockKey])
  // Choosing docks along a route, what matters at each is room to return the bike, whatever the map's mode.
  const startView = settings.preferEbikes && mixedFleet ? 'ebikes' : 'bikes'
  const view: StationView = routeDockKey !== null ? 'docks' : mode === 'bikes' ? startView : mode
  const look = useMemo<StationLook>(() => ({ view, startView, dark }), [view, startView, dark])
  // The ride up to its end dock and the walks around it (routed once loaded; useRideLines keeps them stable
  // across station polls, so the route isn't re-uploaded every poll).
  const otherRoutes = useMemo(() => ride.routes.filter((r) => r !== ride.route), [ride.routes, ride.route])
  const lines = useRideLines(systemId, plan, ride.route, otherRoutes)
  const endAlong = plan.end?.along
  // Everything the station features depend on: the city (revisions restart at 1 in each city), its data
  // revision, the party size (availability colors), plan roles and stars.
  const stationsKey = snapshot ? `${snapshot.systemId}|${snapshot.revision}|${settings.partySize}|${rolesKey}|${starred.join(',')}` : ''
  // A multi-stop trip's other stops (not the leg on screen's destination, drawn as the destination).
  const { tripStopList, tripLeg } = useTripStore(useShallow((s) => ({ tripStopList: s.stops, tripLeg: s.leg })))
  const tripStops = useMemo(() => (tripStopList.length >= 2 ? tripStopList.filter((_, i) => i !== tripLeg).map((p) => p.coord) : []), [tripStopList, tripLeg])
  // Everything the route layers depend on.
  const routeScene = useMemo(
    () => ({ route: ride.route, routes: ride.routes, destination: ride.destination, origin: ride.origin, segments: details?.segments, track: lines.track, walks: lines.walks, others: lines.others, endAlong, endId: ride.stopIds.at(-1), tripStops, preview, pastLegs: ride.pastLegs, colorsPending, pin }),
    [ride.route, ride.routes, ride.destination, ride.origin, ride.stopIds, details, lines.track, lines.walks, lines.others, endAlong, tripStops, preview, ride.pastLegs, colorsPending, pin],
  )

  const emitStation = useEffectEvent((id: string) => onStationClick(id))
  const emitBackground = useEffectEvent(() => onBackgroundClick())
  const emitPick = useEffectEvent((c: [number, number]) => onMapPick(c))
  const emitError = useEffectEvent((e: AppError) => onError(e))
  const applyDockFilter = useEffectEvent((ids: readonly string[] | null) => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    const filter = ids ? (['in', ['get', 'id'], ['literal', ids]] as never) : null
    for (const id of [L.stationCircle, L.stationCount, L.stationSelected]) if (map.getLayer(id)) map.setFilter(id, filter)
    // The few docks along a route show their counts however far out the route is framed.
    const countsFrom = ids ? 0 : MAP.countZoom
    if (map.getLayer(L.stationCount)) map.setLayerZoomRange(L.stationCount, countsFrom, 24)
    if (map.getLayer(L.stationCircle)) for (const p of ['circle-opacity', 'circle-stroke-opacity'] as const) map.setPaintProperty(L.stationCircle, p, dotOpacity(countsFrom))
    if (map.getLayer(L.stationStarred)) map.setFilter(L.stationStarred, filter ? (['all', STARRED_FILTER, filter] as never) : STARRED_FILTER)
  })
  const syncSaved = useEffectEvent((places: typeof saved, sid: string | null) => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    void source(map, S.saved)?.setData(buildSavedPlaceFeatures(places, sid) as never)
  })
  const syncStations = useEffectEvent((key: string) => {
    const map = mapRef.current
    if (!map || !readyRef.current || !snapshot || key === lastStationsKey.current) return
    lastStationsKey.current = key
    const sid = snapshot.systemId
    const star = new Set(starred.filter((k) => k.startsWith(`${sid}:`)).map((k) => k.slice(sid.length + 1)))
    void source(map, S.stations)?.setData(buildStationFeatures(snapshot, { partySize: settings.partySize, starred: star, roles: rideRoles(ride.startId, ride.stopIds, riding) }) as never)
  })
  const applySelection = useEffectEvent((id: string | null) => {
    const map = mapRef.current
    if (!map || !readyRef.current || !map.getSource(S.stations)) return
    const prev = selectedOnMap.current
    if (prev && prev !== id) map.setFeatureState({ source: S.stations, id: prev }, { selected: false })
    if (id) map.setFeatureState({ source: S.stations, id }, { selected: true })
    selectedOnMap.current = id
  })
  const syncRoute = useEffectEvent((scene: typeof routeScene) => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    const { destination } = scene
    // The route appears together with its road-type colors: while those load it isn't drawn (when they can't load,
    // the plain line is). Other route options faded underneath, the chosen one on top — only as far as its end dock.
    const route = scene.colorsPending ? null : scene.route
    const others = route ? scene.routes.filter((r) => r !== scene.route).map((r, i) => ({ ...r, geometry: scene.others[i] ?? r.geometry })) : []
    const chosen = route && scene.track ? { ...route, geometry: scene.track } : route
    const routes = buildRouteFeatures(chosen ? [...others, chosen] : [], others.length, scene.preview)
    // A trip's finished legs, in one muted color, under everything else.
    routes.features.unshift(...buildPastLegFeatures(scene.pastLegs))
    // Walking legs: from a starting place to the pickup dock, and from the end dock to the destination.
    const origin = scene.origin && !scene.origin.stationId ? scene.origin.coord : null
    if (route) routes.features.push(...buildWalkFeatures(scene.walks))
    void source(map, S.route)?.setData(routes as never)
    const segments = route ? (scene.segments ?? []) : []
    void source(map, S.routeKinds)?.setData(buildPathKindFeatures(scene.endAlong !== undefined ? clipSegments(segments, scene.endAlong) : segments) as never)
    // A destination that is the end dock itself is marked by that dock's ring; a pin there would hide its count.
    const dest = destination && !(destination.stationId && destination.stationId === scene.endId) ? destination.coord : null
    void source(map, S.endpoints)?.setData(buildEndpointFeatures(dest, origin, scene.tripStops, scene.pin) as never)
  })
  // User location dot, outside React.
  const drawUser = useEffectEvent(() => {
    const map = mapRef.current
    const fix = useLocationStore.getState().fix
    if (!map || !readyRef.current) return
    void source(map, S.user)?.setData(buildUserFeatures(fix, fix && fix.accuracy <= 30 ? 'good' : 'degraded', fix?.heading ?? null) as never)
  })
  /** Everything onto a freshly loaded style (first load, or after a theme change). */
  const redraw = useEffectEvent(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    ensureLayers(map, look)
    applyDockFilter(routeDockIds)
    // A (re)loaded style starts with empty sources and no feature-state.
    lastStationsKey.current = ''
    selectedOnMap.current = null
    syncStations(stationsKey)
    applySelection(selectedStationId)
    syncRoute(routeScene)
    syncSaved(saved, systemId)
    drawUser()
  })

  /** Creates the map once the runtime has loaded, with the current theme, padding and camera. */
  const createMap = useEffectEvent((ml: typeof import('./maplibre')): (() => void) | undefined => {
    const el = container.current
    if (!el) return
    const sys = getSystem(systemId)
    let map: MlMap
    try {
      map = new ml.Map({
        container: el,
        style: styleUrl,
        center: sys?.center ?? [-96, 39],
        zoom: sys ? MAP.openZoom : 3,
        // North stays up: nothing in the app needs a turned map, and there would be no way back from one.
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        // Phones show the map's own credit (its license asks for it); the services behind search and routing are in
        // About, and beside the map where there is room.
        attributionControl: { compact: true, customAttribution: Math.min(window.innerWidth, window.innerHeight) >= UI.desktopMinHeightPx ? ATTRIBUTION : [] },
        // Automated browsers (screenshots/e2e) need the buffer kept; real users skip the cost.
        canvasContextAttributes: { contextType: 'webgl2', preserveDrawingBuffer: typeof navigator !== 'undefined' && navigator.webdriver === true },
      })
      map.touchZoomRotate.disableRotation()
      map.keyboard.disableRotation()
    } catch (err) {
      markMapSettled()
      emitError(new AppError('webgl_unavailable', err instanceof ml.GPUInitializationError ? 'WebGL2 is unavailable' : 'Map failed to start', { cause: err }))
      return
    }
    map.once('load', markMapSettled)
    mapRef.current = map
    appliedStyle.current = styleUrl
    // What the rest of the app asked for while the runtime was loading.
    map.setPadding(padding.current)
    const pending = pendingCamera.current
    pendingCamera.current = null
    if (pending?.kind === 'fly') map.jumpTo({ center: pending.center, zoom: pending.zoom ?? 15 })
    else if (pending?.kind === 'fit') map.fitBounds([[pending.bbox[0], pending.bbox[1]], [pending.bbox[2], pending.bbox[3]]], { padding: MAP.framePaddingPx, maxZoom: pending.maxZoom ?? 16, duration: 0 })
    else if (sys) openCity(map, sys)

    map.on('style.load', () => {
      readyRef.current = true
      redraw()
    })
    // The map's credit starts folded behind its ⓘ button (tap to read it). maplibre's compact credit opens itself
    // when it first gets text (and again after a resize makes it compact) until the first drag: folded right after.
    // Registered after the control's own listeners, so this runs once the credit is filled in.
    let creditFolded = false
    const foldCredit = () => {
      const credit = map?.getContainer().querySelector('.maplibregl-ctrl-attrib')
      if (!credit) return
      const compact = credit.classList.contains('maplibregl-compact')
      if (compact && !creditFolded) credit.classList.remove('maplibregl-compact-show')
      creditFolded = compact
    }
    map.on('styledata', foldCredit)
    map.on('sourcedata', foldCredit)
    map.on('resize', foldCredit)
    // One long press can produce both our touch timer and the browser's contextmenu (Android), and then a
    // click: one pick, and the press's own click doesn't count as a tap on the map.
    let lastPickAt = -Infinity
    const pick = (c: [number, number]) => {
      if (Date.now() - lastPickAt < MAP.afterPickIgnoreMs) return
      lastPickAt = Date.now()
      emitPick(c)
    }
    map.on('click', (e: MapMouseEvent) => {
      if (Date.now() - lastPickAt < MAP.afterPickIgnoreMs) return
      // A saved place (marker drawn on top) opens its place card at the exact saved spot; otherwise the
      // nearest station dot within reach of the finger.
      const savedHit = featureNear(map, e.point, L.savedPlaces)
      const stationHit = featureNear(map, e.point, L.stationCircle)
      const savedPlace = savedHit && (!stationHit || savedHit.px <= stationHit.px) ? useAppStore.getState().savedPlaces.find((p) => p.id === savedHit.feature.properties?.id) : undefined
      if (savedPlace) return emitPick(savedPlace.place.coord)
      const id = stationHit?.feature.properties?.id
      if (typeof id === 'string') {
        lastTap.current = { id, atMs: Date.now() }
        emitStation(id)
      } else emitBackground()
    })
    // Long-press (touch) or right-click → pick a point.
    let timer: ReturnType<typeof setTimeout> | null = null
    let start: { x: number; y: number } | null = null
    const canvas = map.getCanvasContainer()
    const cancel = () => {
      if (timer) clearTimeout(timer)
      timer = null
    }
    map.on('contextmenu', (e: MapMouseEvent) => {
      cancel()
      pick([e.lngLat.lng, e.lngLat.lat])
    })
    const onTouchStart = (e: TouchEvent) => {
      cancel()
      if (e.touches.length !== 1) return
      const t = e.touches[0]!
      start = { x: t.clientX, y: t.clientY }
      timer = setTimeout(() => {
        timer = null
        if (!start) return
        const rect = canvas.getBoundingClientRect()
        const ll = map.unproject([start.x - rect.left, start.y - rect.top])
        pick([ll.lng, ll.lat])
      }, MAP.longPressMs)
    }
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0]
      if (e.touches.length !== 1 || (start && t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > MAP.longPressMovePx)) cancel()
    }
    canvas.addEventListener('touchstart', onTouchStart, { passive: true })
    canvas.addEventListener('touchmove', onTouchMove, { passive: true })
    canvas.addEventListener('touchend', cancel)
    canvas.addEventListener('touchcancel', cancel)
    // Where there is a mouse: a dock under the pointer says what it is and can be clicked.
    const mouse = window.matchMedia('(hover: hover) and (pointer: fine)')
    map.on('mousemove', (e: MapMouseEvent) => {
      if (!mouse.matches) return
      const hit = featureNear(map, e.point, L.stationCircle)
      const id = hit?.feature.properties?.id
      map.getCanvas().style.cursor = hit ? 'pointer' : ''
      if (hit && typeof id === 'string' && hit.feature.geometry.type === 'Point') {
        const at = map.project(hit.feature.geometry.coordinates as [number, number])
        setHover((h) => (h?.id === id && h.x === at.x && h.y === at.y ? h : { id, x: at.x, y: at.y }))
      } else setHover(null)
    })
    for (const type of ['mouseout', 'movestart'] as const) map.on(type, () => setHover(null))
    map.on('error', (e) => console.warn('[map]', (e as unknown as { error?: Error }).error?.message ?? e))
    return () => {
      cancel()
      canvas.removeEventListener('touchstart', onTouchStart)
      canvas.removeEventListener('touchmove', onTouchMove)
      canvas.removeEventListener('touchend', cancel)
      canvas.removeEventListener('touchcancel', cancel)
      readyRef.current = false
      mapRef.current = null
      appliedStyle.current = null
      map.remove()
    }
  })

  // Create the map once, when its runtime has loaded.
  useEffect(() => {
    let cancelled = false
    let destroy: (() => void) | undefined
    runtime.then(
      (ml) => {
        if (!cancelled) destroy = createMap(ml)
      },
      (err: unknown) => {
        markMapSettled()
        if (!cancelled) emitError(new AppError('network', 'The map could not be loaded', { cause: err }))
      },
    )
    return () => {
      cancelled = true
      destroy?.()
    }
  }, [])

  /** Runs a camera move, worked out for the part of the map that will be visible (padding), and remembers it until it ends. */
  const moveCamera = (map: MlMap, run: () => void) => {
    settlePadding(map, padding.current)
    // Stopped, and listened for, before the move: one without animation ends at once.
    map.stop()
    moving.current = run
    map.once('moveend', () => {
      if (moving.current === run) moving.current = null
    })
    run()
  }

  // Before the map exists, camera changes are kept and applied when it is created (see createMap).
  useImperativeHandle(
    ref,
    () => ({
      flyTo: (center, o) => {
        const map = mapRef.current
        if (!map) pendingCamera.current = { kind: 'fly', center, zoom: o?.zoom }
        else moveCamera(map, () => map.flyTo({ center, zoom: o?.zoom ?? Math.max(map.getZoom(), 15), duration: o?.durationMs ?? 800 }))
      },
      fitBounds: (b, o) => {
        const map = mapRef.current
        if (!map) pendingCamera.current = { kind: 'fit', bbox: b, maxZoom: o?.maxZoom }
        else moveCamera(map, () => map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: MAP.framePaddingPx, maxZoom: o?.maxZoom ?? 16, duration: o?.durationMs ?? 800 }))
      },
      setPadding: (p) => {
        if (samePadding(padding.current, p)) return
        padding.current = p
        const map = mapRef.current
        if (!map) return
        // The map shifts along with the sheet; a camera move under way starts over for the new room instead.
        if (moving.current) moveCamera(map, moving.current)
        else map.easeTo({ padding: p, duration: MAP.paddingMs })
      },
      getViewport: () => {
        const m = mapRef.current
        if (!m) return null
        const b = m.getBounds()
        const c = m.getCenter()
        return { center: [c.lng, c.lat], bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], zoom: m.getZoom() }
      },
    }),
    [],
  )

  // Theme: only a different style is loaded (the map already has the one it was created with).
  useEffect(() => {
    const map = mapRef.current
    if (!map || appliedStyle.current === styleUrl) return
    appliedStyle.current = styleUrl
    readyRef.current = false
    map.setStyle(styleUrl)
  }, [styleUrl])

  // Bikes / Docks / e-bikes, or docks along a route → paint/layout only (data unchanged).
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current || !map.getLayer(L.stationCircle)) return
    map.setPaintProperty(L.stationCircle, 'circle-color', stationDotColor(look) as never)
    map.setPaintProperty(L.stationCircle, 'circle-stroke-color', stationDotStroke(look) as never)
    map.setLayoutProperty(L.stationCount, 'text-field', stationText(look) as never)
    map.setLayoutProperty(L.stationCount, 'icon-image', stationIcon(look) as never)
    map.setPaintProperty(L.stationCount, 'text-color', stationTextColor(look) as never)
  }, [look])

  useEffect(() => {
    syncStations(stationsKey)
  }, [stationsKey])
  useEffect(() => {
    syncRoute(routeScene)
  }, [routeScene])
  useEffect(() => {
    applyDockFilter(routeDockIds)
  }, [routeDockIds])
  useEffect(() => {
    syncSaved(saved, systemId)
  }, [saved, systemId])
  // Selection via feature-state.
  useEffect(() => {
    applySelection(selectedStationId)
  }, [selectedStationId])

  // Fly to the system when it changes (the first one is framed when the map is created).
  useEffect(() => {
    const sys = getSystem(systemId)
    const map = mapRef.current
    if (!sys || !map) return
    settlePadding(map, padding.current)
    openCity(map, sys)
  }, [systemId])

  // A station opened anywhere but on the map (search, the list, a star, a share link) is brought into view at
  // street level: it was off screen, under the panel, or a dot among the whole city's. A tapped dot is what the
  // rider is looking at, and a camera move someone else just started (Nearest dock) is left alone. After
  // the city's framing above, so a link to another city's dock isn't framed away.
  const reveal = useEffectEvent((id: string | null, coord: LngLat | undefined) => {
    if (id === null) revealed.current = null
    if (id === null || revealed.current === id || !coord) return // no position yet: once the stations have loaded
    revealed.current = id
    const tap = lastTap.current
    if (tap?.id === id && Date.now() - tap.atMs < 1_000) return
    const map = mapRef.current
    if (!map) pendingCamera.current = { kind: 'fly', center: coord, zoom: MAP.revealZoom }
    else if (!moving.current && (map.getZoom() < MAP.revealZoom || !inView(map, coord, padding.current))) {
      moveCamera(map, () => map.easeTo({ center: coord, zoom: Math.max(map.getZoom(), MAP.revealZoom), duration: MAP.revealDurationMs }))
    }
  })
  // A pin dropped where the rider pressed is on screen; one from a link may not be.
  const revealPin = useEffectEvent((at: LngLat | null) => {
    const map = mapRef.current
    if (!at) return
    if (!map) pendingCamera.current = { kind: 'fly', center: at, zoom: MAP.revealZoom }
    else if (!inView(map, at, padding.current)) moveCamera(map, () => map.easeTo({ center: at, duration: MAP.revealDurationMs }))
  })
  useEffect(() => {
    revealPin(pin)
  }, [pin])
  const selectedCoord = selectedStationId ? snapshot?.byId.get(selectedStationId)?.coord : undefined
  useEffect(() => {
    reveal(selectedStationId, selectedCoord)
  }, [selectedStationId, selectedCoord])

  useEffect(() => useLocationStore.subscribe((s) => s.fix, () => drawUser()), [])

  const hovered = hover ? snapshot?.byId.get(hover.id) : undefined
  // Wrapper owns positioning: maplibre's CSS sets .maplibregl-map { position: relative } on the inner div.
  return (
    <div className="absolute inset-0">
      <div ref={container} className="h-full w-full" role="application" aria-label={msg.mapAria} />
      {hover && hovered && (
        <div aria-hidden className="pointer-events-none absolute left-0 top-0 z-10 rounded-xl bg-raised px-3 py-2 text-sm shadow-lg" style={{ transform: `translate(${hover.x}px, ${hover.y}px) translate(-50%, calc(-100% - 22px))` }}>
          <span className="block max-w-60 truncate font-semibold">{hovered.name}</span>
          {hovered.status && <span className="block text-muted">{msg.stationCounts(hovered.status.bikes, hovered.status.docks)}</span>}
        </div>
      )}
    </div>
  )
}

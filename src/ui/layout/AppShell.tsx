// Layout: the single MapView + overlays. Phone held upright: bottom sheet (peek/half/full). Wider screens, and a phone
// held sideways: side panel.
import { Component, lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { useShallow } from 'zustand/react/shallow'
import { APP, MAP, UI } from '../../config'
import { latestSnapshot, useStationsSnapshot } from '../../data/hooks'
import { getSystem } from '../../data/systems'
import { bboxContains } from '../../lib/geo'
import { locationAllowed } from '../../location/geoSource'
import { fleetComposition } from '../../lib/stationState'
import { MapApiContext } from '../../map/mapApiContext'
import { mapSettled } from '../../map/mapSettled'
import { MapView } from '../../map/MapView'
import type { MapApi } from '../../map/types'
import { useAppStore } from '../../store/appStore'
import { currentMessages, useI18n } from '../../i18n/useT'
import { useLocationStore, waitForFix } from '../../location/locationStore'
import type { Panel } from '../../store/types'
import { startAppUpdateChecks } from './appUpdateChecks'
import { InstallTip } from './InstallTip'
import { BrowsePanel } from '../browse/HomePanel'
import { PinCard } from '../browse/PinCard'
import { AboutPanel, SettingsPanel } from '../browse/SettingsPanel'
import { StationList } from '../browse/StationList'
import { BottomSheet } from './BottomSheet'
import { StationCard } from '../browse/StationCard'
import { Button, IconButton } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { Spinner } from '../primitives/Spinner'
import { useBackgroundRideAlerts } from '../ride/backgroundAlerts'
import { useNativeRideAlerts } from '../ride/nativeRideAlerts'
import { rideMapTap } from '../ride/rideActions'
import { useRideUi } from '../ride/rideUi'
import { RideBanner } from '../ride/RideProgress'
import { useRidePlan } from '../ride/useRidePlan'
import { useArrivalCheck, useRideAlerts } from '../ride/useRideStatus'
import { useMediaQuery } from '../useMediaQuery'
import { useOnline } from '../useOnline'
import { locationProblemText } from '../platform'
import { useRideStore, rideActive } from '../../ride/rideStore'
import { tripResumedAtLaunch } from '../../ride/tripStore'
import { LoadingScreen } from './LoadingScreen'
import { RideRecorder } from '../ride/RideRecorder'

/** The side panel instead of the sheet: wide and tall screens, a mouse with room, or a phone held sideways. */
const SIDE_LAYOUT = [
  `((min-width: ${UI.desktopMinWidthPx}px) and (min-height: ${UI.desktopMinHeightPx}px))`,
  `((hover: hover) and (pointer: fine) and (min-width: ${UI.desktopMinWidthPx}px))`,
  `((orientation: landscape) and (max-height: ${UI.landscapeMaxHeightPx}px) and (min-width: ${UI.landscapeMinWidthPx}px))`,
].join(', ')
/** A phone held sideways leaves the map its half. */
const SIDE_WIDTH = `min(${UI.sidePanelPx}px, 46vw)`

/**
 * The ride planner is the largest panel and isn't needed for the first screen, so its code loads on its own:
 * fetched in the background once startup has settled (AfterStartup), or when the planner opens first.
 */
const loadRidePlanner = () => import('../ride/RidePlannerPanel').then((m) => ({ default: m.RidePlannerPanel }))
let RidePlannerPanel = lazy(loadRidePlanner)

/**
 * The planner, once its code is here. If the download failed (offline before it was fetched) it says so, with
 * Try again (a fresh download: React keeps a failed lazy component failed).
 */
class RidePlannerHost extends Component<object, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (this.state.failed) {
      return (
        <PanelLoadFailed
          onRetry={() => {
            RidePlannerPanel = lazy(loadRidePlanner)
            this.setState({ failed: false })
          }}
        />
      )
    }
    return (
      <Suspense fallback={<PanelLoading />}>
        <RidePlannerPanel />
      </Suspense>
    )
  }
}

/** "Your rides" loads on demand too (its own chunk: history, reviews, Strava). */
const loadRidesPanel = () => import('../rides/RidesPanel').then((m) => ({ default: m.RidesPanel }))
let RidesPanel = lazy(loadRidesPanel)

class RidesPanelHost extends Component<object, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (this.state.failed) {
      return (
        <PanelLoadFailed
          onRetry={() => {
            RidesPanel = lazy(loadRidesPanel)
            this.setState({ failed: false })
          }}
        />
      )
    }
    return (
      <Suspense fallback={<PanelLoading />}>
        <RidesPanel />
      </Suspense>
    )
  }
}

function PanelLoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n()
  return (
    <div role="alert" className="space-y-3 p-4">
      <p className="font-medium">{t.somethingWrong}</p>
      <p className="text-sm text-muted">{t.checkConnection}</p>
      <Button size="sm" onClick={onRetry}>
        {t.tryAgain}
      </Button>
    </div>
  )
}

function PanelLoading() {
  return (
    <div className="flex justify-center p-6">
      <Spinner className="text-accent" />
    </div>
  )
}

function PanelHost({ panel }: { panel: Panel }) {
  switch (panel) {
    case 'station':
      return <StationCard />
    case 'pin':
      return <PinCard />
    case 'ride':
      return <RidePlannerHost />
    case 'list':
      return <StationList />
    case 'settings':
      return <SettingsPanel />
    case 'about':
      return <AboutPanel />
    case 'rides':
      return <RidesPanelHost />
    default:
      return <BrowsePanel />
  }
}

/**
 * A new version was deployed: stays on screen until the rider refreshes (no "Later"), so nobody keeps
 * running an old version against a changed API. Held back while a ride is in progress (the same rule as the
 * ride banner) so it never interrupts a rider at a dock; it appears as soon as the ride ends.
 */
function UpdatePrompt() {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>()
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({ onRegisteredSW: (_url, reg) => setRegistration(reg) })
  // Keep looking for new deployments while the app is open or resumed from the background.
  useEffect(() => {
    if (!registration) return
    return startAppUpdateChecks(registration, {
      document,
      window,
      isOnline: () => navigator.onLine,
      now: () => Date.now(),
    })
  }, [registration])
  const riding = useRideStore(rideActive)
  const [refreshing, setRefreshing] = useState(false)
  const { t } = useI18n()
  if (!needRefresh || riding) return null
  const refresh = () => {
    setRefreshing(true)
    void updateServiceWorker(true)
    // If the new service worker doesn't take over and reload on its own, reload anyway.
    setTimeout(() => window.location.reload(), 3_000)
  }
  return (
    <div role="alertdialog" aria-live="assertive" aria-label={t.updateAvailable} className="absolute inset-x-3 top-20 z-[60] flex animate-panel-in items-center gap-3 rounded-2xl bg-slate-900 p-3 text-white shadow-xl">
      <span className="flex-1 text-sm font-medium">{t.newVersion(APP.name)}</span>
      <Button size="sm" disabled={refreshing} onClick={refresh}>
        {refreshing ? t.refreshing : t.refresh}
      </Button>
    </div>
  )
}

/**
 * True once startup has settled: the first station counts have arrived and the map has drawn (or can't), or
 * UI.deferredStartMaxMs after the wait began. On a first visit the service worker precaches the whole app
 * (~2 MB, the map runtime included); registered at launch it downloaded the map runtime a second time while
 * the page was still fetching it, slowing the first counts and the map on phones. Registered after, it finds
 * those files in the browser's HTTP cache.
 */
function useStartupSettled(): boolean {
  const systemId = useAppStore((s) => s.systemId)
  const hasData = useStationsSnapshot(systemId).snapshot !== undefined
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (settled) return
    let cancelled = false
    const done = () => {
      if (!cancelled) setSettled(true)
    }
    const timer = setTimeout(done, UI.deferredStartMaxMs)
    if (hasData) void mapSettled.then(done)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [hasData, settled])
  return settled
}

/** Startup work that can wait (a leaf, so station polls re-render only this): the service worker, the planner's code. */
function AfterStartup() {
  const settled = useStartupSettled()
  useEffect(() => {
    if (settled) loadRidePlanner().catch(() => {}) // opening the planner later is instant
  }, [settled])
  return settled ? <UpdatePrompt /> : null
}

/**
 * A message over the map with a dismiss button; `autoHideMs` hides it on its own (key it by the message). `warn`: something
 * didn't work; otherwise good news (a bike freed up).
 */
function Toast({ message, tone, onDismiss, autoHideMs }: { message: string; tone: 'good' | 'warn'; onDismiss: () => void; autoHideMs?: number }) {
  const { t } = useI18n()
  const dismiss = useEffectEvent(onDismiss)
  useEffect(() => {
    if (!autoHideMs) return
    const id = setTimeout(() => dismiss(), autoHideMs)
    return () => clearTimeout(id)
  }, [autoHideMs])
  const look = tone === 'good' ? 'bg-brand-700 text-white' : 'bg-warn-bg text-warn ring-1 ring-warn/30'
  return (
    <div role="alert" className={`pointer-events-auto flex animate-panel-in items-center gap-2 rounded-2xl p-3 shadow-xl ${look}`}>
      <Icon name={tone === 'good' ? 'bell' : 'warning'} size={20} className="shrink-0" />
      <span className="flex-1 text-sm font-medium">{message}</span>
      <IconButton icon="close" variant="bare" label={t.dismiss} className="-my-1" onClick={onDismiss} />
    </div>
  )
}

/** "Tell me when a bike/dock frees up" while the app is open. Its own component: polls re-render only this. */
function StationWatchToast() {
  const { systemId, watched } = useAppStore(useShallow((s) => ({ systemId: s.systemId, watched: s.watchedStation })))
  const { snapshot } = useStationsSnapshot(systemId, { active: watched !== null })
  const [message, setMessage] = useState<string | null>(null)
  // Subscribing to the external snapshot: notify once when the watched count becomes available.
  const st = watched && snapshot ? snapshot.byId.get(watched.stationId) : undefined
  const n = watched && st ? (watched.want === 'bikes' ? st.status?.bikes : st.status?.docks) : undefined
  const ready = !!(watched && st && n !== undefined && n > watched.baseline)
  useEffect(() => {
    if (!ready || !watched || !st || n === undefined) return
    const text = currentMessages().watchReady(st.name, n, watched.want, watched.baseline)
    if (typeof navigator.vibrate === 'function') navigator.vibrate([200, 100, 200])
    useAppStore.getState().watchStation(null)
    queueMicrotask(() => setMessage(text))
  }, [ready, watched, st, n])
  return message ? <Toast tone="good" message={message} onDismiss={() => setMessage(null)} /> : null
}

/** Ride alerts (in the app and in the background) and the arrival check, in a leaf: the ride clock re-renders only this. */
function RideWatchers() {
  const plan = useRidePlan()
  useRideAlerts(plan)
  useBackgroundRideAlerts(plan)
  useNativeRideAlerts(plan)
  useArrivalCheck()
  return null
}

/**
 * Bikes / Docks; "E-bikes" when the rider prefers them in a city that has both kinds (the map counts e-bikes then). Not
 * while a route is planned or ridden: each dock's place in the plan decides what it counts there.
 */
function MapModeToggle() {
  const { systemId, mode, preferEbikes, planner } = useAppStore(useShallow((s) => ({ systemId: s.systemId, mode: s.mapMode, preferEbikes: s.settings.preferEbikes, planner: s.panel === 'ride' })))
  const routed = useRideStore((s) => s.route !== null)
  const { snapshot } = useStationsSnapshot(systemId)
  const { t } = useI18n()
  if (planner && routed) return <span />
  const ebikes = preferEbikes && !!snapshot && fleetComposition(snapshot.stations) === 'mixed'
  return (
    <div className="pointer-events-auto flex items-center rounded-full bg-raised p-0.5 shadow-md" role="group" aria-label={t.mapShows}>
      {(['bikes', 'docks'] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          className={`flex h-11 min-w-[4.75rem] items-center justify-center whitespace-nowrap rounded-full px-4 text-sm font-semibold transition-colors ${mode === m ? 'bg-brand-700 text-white' : 'text-ink'}`}
          onClick={() => useAppStore.getState().setMapMode(m)}
        >
          {m === 'docks' ? t.docksMode : ebikes ? t.ebikesMode : t.bikesMode}
        </button>
      ))}
    </div>
  )
}

/** No connection: the counts on screen are the last ones received (they refresh when the connection is back). */
function OfflineBanner() {
  const online = useOnline()
  const { t } = useI18n()
  if (online) return null
  return (
    <p role="status" className="flex items-center gap-2 rounded-2xl bg-slate-900 px-3 py-2 text-sm font-medium text-white shadow-xl">
      <Icon name="warning" size={18} className="shrink-0" />
      {t.offline}
    </p>
  )
}

/** The panel's width as the map needs it: the part of the map it covers. */
function SidePanel({ panel, onWidth, children }: { panel: Panel; onWidth: (px: number) => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const report = useEffectEvent((px: number) => onWidth(px))
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => report(el.offsetWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (ref.current && panel) ref.current.scrollTop = 0
  }, [panel])
  return (
    <aside ref={ref} className="absolute inset-y-0 left-0 z-20 overflow-y-auto overflow-x-hidden bg-surface pl-[env(safe-area-inset-left)] pt-[max(1rem,env(safe-area-inset-top))] shadow-xl" style={{ width: SIDE_WIDTH }}>
      {children}
    </aside>
  )
}

/**
 * At launch, when location is already allowed (never asks), opens the map on the rider — if they are by this city's
 * docks, and unless they have already gone somewhere else.
 */
function useOpenOnRider(mapRef: RefObject<MapApi | null>, touched: RefObject<boolean>) {
  const open = useEffectEvent((coord: [number, number]) => {
    const { systemId, panel } = useAppStore.getState()
    const sys = getSystem(systemId)
    if (panel === 'browse' && !touched.current && sys && bboxContains(sys.bbox, coord, MAP.openOnRiderMeters)) mapRef.current?.flyTo(coord, { zoom: MAP.riderZoom })
  })
  useEffect(() => {
    let left = false
    void locationAllowed().then((allowed) => (allowed ? waitForFix() : null)).then((coord) => {
      if (coord && !left) open(coord)
    })
    return () => {
      left = true
    }
  }, [])
}

export function AppShell() {
  const mapRef = useRef<MapApi | null>(null)
  const side = useMediaQuery(SIDE_LAYOUT)
  const panel = useAppStore((s) => s.panel)
  const [webglFailed, setWebglFailed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { t } = useI18n()
  /** The rider has moved the map (or opened something on it): it is theirs now. */
  const touched = useRef(false)
  useOpenOnRider(mapRef, touched)
  /** Locate: the known position right away, then a fresh one; says why when location isn't available. */
  const locate = () => {
    touched.current = true
    const known = useLocationStore.getState().fix
    if (known) mapRef.current?.flyTo(known.coord, { zoom: MAP.riderZoom })
    void waitForFix().then((coord) => {
      if (coord && coord !== known?.coord) mapRef.current?.flyTo(coord, { zoom: MAP.riderZoom })
      else if (!coord) setNotice(locationProblemText(currentMessages(), useLocationStore.getState().geoError === 'geo_denied'))
    })
  }
  // Coming back mid-ride (e.g. after Google Maps, or the page was reloaded), or to a trip's next leg: show the
  // plan right away.
  useEffect(() => {
    if (rideActive(useRideStore.getState()) || tripResumedAtLaunch()) useAppStore.getState().setPanel('ride')
  }, [])

  // Dev-only: expose the map API next to the stores for debugging and browser checks.
  useEffect(() => {
    if (import.meta.env.DEV) Object.assign((window as unknown as { __bcycle?: object }).__bcycle ?? {}, { map: mapRef })
  }, [])

  /** What covers the map: the sheet or the side panel. The map's credit stays in sight above the sheet. */
  const cover = (c: { bottom?: number; left?: number; full?: boolean }) => {
    const root = document.documentElement.style
    root.setProperty('--sheet', `${c.bottom ?? 0}px`)
    root.setProperty('--map-credit', c.full ? 'none' : 'block')
    mapRef.current?.setPadding({ top: c.bottom ? UI.sheet.topGapPx : 20, bottom: c.bottom ?? 20, left: c.left ?? 0, right: 0 })
  }

  // A dock's or pin's card, and the ride, are as tall as their content.
  const rideMode = useRideStore(rideActive)
  const fullPlan = useRideUi((s) => s.fullPlan)
  const card = panel === 'station' || panel === 'pin'
  const fit = card ? 'peek' : panel === 'ride' && rideMode && !fullPlan ? 'half' : null
  const closeCard = () => {
    useAppStore.getState().selectStation(null)
    useAppStore.getState().dropPin(null)
    useAppStore.getState().setPanel('browse')
  }

  const content = (
    <div key={webglFailed ? 'list' : panel} className="animate-panel-in">
      {webglFailed ? <StationList /> : <PanelHost panel={panel} />}
    </div>
  )
  const beside = side ? { left: SIDE_WIDTH } : undefined

  return (
    <MapApiContext value={mapRef}>
      <main className="relative h-dvh w-full overflow-clip">
        <div className="contents" onPointerDownCapture={() => (touched.current = true)} onWheelCapture={() => (touched.current = true)}>
          <MapView
            ref={mapRef}
            onStationClick={(id) => {
              // While planning a ride, a tapped dock fills the planner instead of leaving it.
              const st = latestSnapshot(useAppStore.getState().systemId)?.byId.get(id)
              if (useAppStore.getState().panel === 'ride' && st) rideMapTap(id, st.name, st.coord)
              else useAppStore.getState().selectStation(id)
            }}
            onBackgroundClick={() => {
              if (useAppStore.getState().panel === 'station' || useAppStore.getState().panel === 'pin') closeCard()
            }}
            onMapPick={(c) => useAppStore.getState().dropPin(c)}
            onError={(e) => {
              // No WebGL2, or the map's code couldn't be downloaded: the station list stands in for the map.
              if (e.code === 'webgl_unavailable' || e.code === 'network') setWebglFailed(true)
            }}
          />
        </div>

        {/* Locate left · Bikes/Docks centered · Settings right (equal side columns keep the toggle centered). */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-2 p-3 pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))]" style={beside}>
          <div className="flex justify-start">
            <IconButton floating icon="locate" label={t.showMyLocation} className="pointer-events-auto" onClick={locate} />
          </div>
          <MapModeToggle />
          <div className="flex justify-end">
            <IconButton floating icon="settings" label={t.settings} className="pointer-events-auto" onClick={() => useAppStore.getState().setPanel('settings')} />
          </div>
        </div>

        {side ? (
          <SidePanel panel={panel} onWidth={(left) => cover({ left })}>
            {content}
          </SidePanel>
        ) : (
          <BottomSheet panel={panel} fit={fit} onHeight={(bottom, full) => cover({ bottom, full })} onDismiss={card ? closeCard : undefined}>
            {content}
          </BottomSheet>
        )}

        {/* Status banners and messages stack under the map buttons (and beside the side panel). */}
        <div className="pointer-events-none absolute inset-x-3 top-[calc(max(0.75rem,env(safe-area-inset-top))+3.5rem)] z-40 flex flex-col gap-2" style={side ? { left: `calc(${SIDE_WIDTH} + 12px)` } : undefined}>
          <OfflineBanner />
          <RideBanner />
          <StationWatchToast />
          {notice && <Toast key={notice} tone="warn" message={notice} onDismiss={() => setNotice(null)} autoHideMs={UI.noticeMs} />}
        </div>
        <RideWatchers />
        <RideRecorder />
        <AfterStartup />
        <InstallTip />
        <LoadingScreen />
      </main>
    </MapApiContext>
  )
}

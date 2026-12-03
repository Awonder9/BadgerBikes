// Station details: status, live counts + trend, walk estimate, actions and the BCycle app hand-off.
import { useShallow } from 'zustand/react/shallow'
import { useNow, useStationsSnapshot, useSystemDetails } from '../../data/hooks'
import { getTrend, trendDelta } from '../../data/trend'
import { bikeMix, formatDuration, formatTimeAgo } from '../../lib/format'
import { classifyStation, fleetComposition } from '../../lib/stationState'
import { appLaunchUrl, buildStationShareUrl, safeExternalUrl, LINK_HOSTS } from '../../lib/urlParams'
import { directionsFromHereUrl, streetViewUrl } from '../../ride/googleMaps'
import { estimateBetween } from '../../routing/estimates'
import { useAppStore } from '../../store/appStore'
import { useI18n } from '../../i18n/useT'
import type { Messages } from '../../i18n'
import { useLocationStore } from '../../location/locationStore'
import { rideUnderWay, useRideStore } from '../../ride/rideStore'
import type { Station, SystemDetails } from '../../types'
import { AvailabilityStat } from '../primitives/Availability'
import { ActionTile, ActionTileLink, Button, ButtonLink, IconButton, TextButton } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { ShareButton } from '../primitives/ShareButton'
import { isNativeApp, platform, shareOrigin } from '../platform'
import { rideTo, startRideAt } from '../ride/rideActions'
import { countUse } from '../usage'

function statusBanner(st: Station, t: Messages): string | null {
  const s = st.status
  if (!s || !s.isInstalled) return t.statusOffline
  if (!s.isRenting && !s.isReturning) return t.statusClosed
  if (!s.isRenting) return t.statusNotRenting
  if (!s.isReturning) return t.statusNotReturning
  return null
}

/**
 * Where "BCycle" leads. iPhone: BCycle's App Store page (shows Open when installed, Get when not) — the app answers no
 * web link, so it can't be opened directly. Android: launches the app, or its Play Store page when it isn't installed.
 * In our own Android app its Play Store page too: only Chrome can open the intent:// link that launches it (the app's
 * web view hands it to the system, which drops it). Null on a computer, or when the city names no app.
 */
function bcycleHref(details: SystemDetails | undefined): string | null {
  const p = platform()
  if (p === 'desktop') return null
  const link = details?.rentalApps[p]
  const store = safeExternalUrl(link?.storeUri, LINK_HOSTS.appStores)
  return (p === 'android' && isNativeApp() ? null : appLaunchUrl(p, link?.discoveryUri ?? null, store)) ?? store
}

export function AppHandoff({ details }: { details: SystemDetails | undefined }) {
  const href = bcycleHref(details)
  return href ? (
    <ActionTileLink icon="external" href={href}>
      BCycle
    </ActionTileLink>
  ) : null
}

export function StationCard() {
  const { systemId, selectedId, mapMode, partySize, starred, watched } = useAppStore(
    useShallow((s) => ({ systemId: s.systemId, selectedId: s.selectedStationId, mapMode: s.mapMode, partySize: s.settings.partySize, starred: s.starredStations, watched: s.watchedStation })),
  )
  const { snapshot } = useStationsSnapshot(systemId, { active: true })
  const { details } = useSystemDetails(systemId)
  const fix = useLocationStore((s) => s.fix)
  // Mid-ride a dock's card is where "Nearest dock" and a tap on the map lead: it must not re-plan the ride.
  const riding = useRideStore(rideUnderWay)
  const now = useNow(10_000)
  const { t, lang } = useI18n()
  const st = selectedId ? snapshot?.byId.get(selectedId) : undefined
  const close = () => {
    useAppStore.getState().selectStation(null)
    useAppStore.getState().setPanel('browse')
  }
  if (!st || !systemId || !snapshot) {
    return (
      <div className="px-4 pb-4 text-muted">
        {t.stationNotFound} <TextButton onClick={close}>{t.back}</TextButton>
      </div>
    )
  }
  const a = classifyStation(st, partySize)
  const fleet = fleetComposition(snapshot.stations)
  const banner = statusBanner(st, t)
  const trend = trendDelta(getTrend(systemId, st.id), mapMode, 10 * 60_000)
  const walk = fix ? estimateBetween(fix.coord, st.coord, 'walk') : null
  const isStarred = starred.includes(`${systemId}:${st.id}`)
  const watching = watched?.stationId === st.id
  const bikes = st.status?.bikes ?? 0
  const docks = st.status?.docks ?? 0
  const place = [walk ? t.walkTime(formatDuration(walk.duration, lang)) : null, st.address && st.address !== st.name ? st.address : null].filter(Boolean).join(' · ')

  return (
    <section aria-label={t.stationAria(st.name)} className="space-y-3 px-4 pb-4">
      <header className="flex items-start">
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 className="text-xl font-semibold leading-tight">{st.name}</h2>
          {place && <p className="truncate text-sm text-muted">{place}</p>}
        </div>
        <IconButton icon="star" variant={isStarred ? 'starred' : 'ghost'} label={isStarred ? t.unstar : t.star} pressed={isStarred} className="-mt-1" onClick={() => useAppStore.getState().toggleStar(systemId, st.id)} />
        <IconButton icon="close" label={t.close} className="-mr-2 -mt-1" onClick={close} />
      </header>
      {banner && (
        <p role="status" className="flex items-center gap-2 rounded-xl bg-warn-bg px-3 py-2 text-sm font-medium text-warn">
          <Icon name="warning" size={18} className="shrink-0" />
          {banner}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <AvailabilityStat
          kind="bikes"
          count={bikes}
          state={a.bikeState}
          ebikes={fleet === 'mixed' ? (st.status?.ebikes ?? null) : null}
          label={t.bikesReady(bikes, fleet === 'electric')}
          detail={fleet === 'mixed' && bikes > 0 && st.status && st.status.ebikes !== null && st.status.classic !== null ? bikeMix(st.status.ebikes, st.status.classic, lang) : undefined}
        />
        <AvailabilityStat kind="docks" count={docks} state={a.dockState} label={t.docksOpen(docks)} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        {/* Not mid-ride: a new start would clear the ride's timer and alerts (said below). */}
        <Button size="lg" onClick={() => startRideAt(st)} disabled={riding || a.bikeState === 'unavailable' || a.bikeState === 'none'}>
          {t.startRideHere}
        </Button>
        {riding ? (
          // Mid-ride: bike directions from where the rider is (like the ride card's other docks), keeping the plan,
          // the ride timer and its alerts. Re-planning would start from the first dock and clear the timer.
          <ButtonLink size="lg" variant="tonal" href={directionsFromHereUrl(st.coord, 'bicycling')} aria-label={t.bikeDirectionsAria(st.name)}>
            {t.rideToHere}
          </ButtonLink>
        ) : (
          <Button size="lg" variant="tonal" onClick={() => rideTo({ kind: 'station', name: st.name, coord: st.coord, stationId: st.id })}>
            {t.rideToHere}
          </Button>
        )}
      </div>
      {riding && <p className="text-sm text-muted">{t.planLockedMidRide}</p>}
      <div className="flex gap-2">
        <ActionTileLink icon="walk" href={directionsFromHereUrl(st.coord, 'walking')} onClick={() => countUse('directions')} aria-label={t.directionsAria(st.name)}>
          {t.directions}
        </ActionTileLink>
        {/* What the dock looks like from the street, to spot it on arrival. */}
        <ActionTileLink icon="eye" href={streetViewUrl(st.coord)} aria-label={t.streetViewAria(st.name)}>
          {t.street}
        </ActionTileLink>
        {/* Alerts when more free up than right now, so it never fires the moment it's tapped. */}
        <ActionTile
          icon="bell"
          pressed={watching}
          aria-label={watching ? t.watching : t.tellMeWhen(mapMode)}
          onClick={() => useAppStore.getState().watchStation(watching ? null : { stationId: st.id, want: mapMode, baseline: mapMode === 'bikes' ? bikes : docks })}
        >
          {watching ? t.watching : t.notify}
        </ActionTile>
        <ShareButton tile title={t.shareStationTitle(st.name)} url={() => buildStationShareUrl(shareOrigin(), systemId, st.id)} />
        <AppHandoff details={details} />
      </div>
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
        <span>{t.updated(formatTimeAgo((now - snapshot.lastUpdatedMs) / 1000, lang))}</span>
        {trend && trend.delta !== 0 && (
          <span className="font-medium text-ink">
            · {trend.delta < 0 ? '▼' : '▲'} {t.trend(Math.abs(trend.delta), mapMode, Math.round(trend.spanMs / 60_000))}
          </span>
        )}
        {st.hasKiosk && <span>· {t.kiosk}</span>}
        {platform() === 'desktop' && <span className="w-full">{t.unlockOnPhone}</span>}
      </p>
    </section>
  )
}

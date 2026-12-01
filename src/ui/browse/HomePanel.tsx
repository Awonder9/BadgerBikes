// The home panel: where to, plan or just ride, and the docks nearest the rider with both counts.
import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { MAP, UI } from '../../config'
import { useStationsSnapshot } from '../../data/hooks'
import { getSystem } from '../../data/systems'
import { useI18n } from '../../i18n/useT'
import { formatDistance, formatDuration } from '../../lib/format'
import { haversine } from '../../lib/geo'
import { canRent, canReturn, classifyStation } from '../../lib/stationState'
import { useLocationStore, waitForFix } from '../../location/locationStore'
import { useMapApiGetter } from '../../map/mapApiContext'
import { useRideStore } from '../../ride/rideStore'
import { useTripStore } from '../../ride/tripStore'
import { estimateBetween } from '../../routing/estimates'
import { useAppStore } from '../../store/appStore'
import type { Place, Station } from '../../types'
import { locationProblemText } from '../platform'
import { AvailabilityCount } from '../primitives/Availability'
import { Button, TextButton } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { planRide, rideTo } from '../ride/rideActions'
import { useDefaultMinutes } from '../ride/useDefaultMinutes'
import { RidesEntry } from '../rides/RidesEntry'
import { FreshnessButton } from './Freshness'
import { SearchBox } from './SearchBox'
import { ServiceNotice } from './ServiceNotice'
import { useNearestStation } from './useNearestOpenDock'
import { useServiceClosed } from './useServiceClosed'
import { WeatherChip, WeatherStrip } from './WeatherStrip'

/** A dock in a list: name, how far, and both counts. */
export function DockRow({ station, detail, partySize }: { station: Station; detail?: string | null; partySize: number }) {
  const a = classifyStation(station, partySize)
  return (
    <button type="button" className="flex min-h-14 w-full items-center gap-1 rounded-xl px-2 py-1.5 text-left transition-colors active:bg-field" onClick={() => useAppStore.getState().selectStation(station.id)}>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium leading-snug">{station.name}</span>
        {detail && <span className="block truncate text-sm text-muted">{detail}</span>}
      </span>
      <AvailabilityCount kind="bikes" count={station.status?.bikes ?? 0} state={a.bikeState} />
      <AvailabilityCount kind="docks" count={station.status?.docks ?? 0} state={a.dockState} />
    </button>
  )
}

/**
 * The nearest docks that have what the map shows (a bike to take, or room to return one): from the rider, else from the
 * city's center, which the heading says.
 */
function NearbyDocks() {
  const { systemId, mode, partySize, units } = useAppStore(useShallow((s) => ({ systemId: s.systemId, mode: s.mapMode, partySize: s.settings.partySize, units: s.settings.units })))
  const { snapshot } = useStationsSnapshot(systemId)
  const here = useLocationStore((s) => s.fix?.coord ?? null)
  const { t, lang } = useI18n()
  const getMap = useMapApiGetter()
  const [problem, setProblem] = useState<string | null>(null)
  const system = getSystem(systemId)
  const rows = useMemo(() => {
    const from = here ?? system?.center
    if (!snapshot || !from) return []
    const has = mode === 'bikes' ? canRent : canReturn
    return snapshot.stations
      .filter((s) => has(s, partySize))
      .map((station) => ({ station, meters: haversine(from, station.coord) }))
      .sort((a, b) => a.meters - b.meters)
      .slice(0, UI.nearbyDocks)
  }, [snapshot, here, system, mode, partySize])
  if (!system) return null
  const title = here ? t.nearYou(mode) : t.nearCity(mode, system.city.split(',')[0] ?? system.name)
  const findMe = () => {
    setProblem(null)
    void waitForFix().then((coord) => {
      if (coord) getMap()?.flyTo(coord, { zoom: MAP.riderZoom })
      else setProblem(locationProblemText(t, useLocationStore.getState().geoError === 'geo_denied'))
    })
  }
  return (
    <section aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 truncate text-base font-semibold">{title}</h2>
        <FreshnessButton className="shrink-0" />
      </div>
      {!here && snapshot && (
        <button type="button" onClick={findMe} className="mb-1 flex min-h-12 w-full items-center gap-3 rounded-xl bg-field px-3 text-left active:bg-field-press">
          <Icon name="locate" size={20} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1">
            <span className="block font-medium leading-snug text-accent">{t.useMyLocation}</span>
            <span className="block truncate text-sm text-muted">{t.useMyLocationHelp}</span>
          </span>
        </button>
      )}
      {problem && (
        <p role="status" className="pb-1 text-sm text-warn">
          {problem}
        </p>
      )}
      {!snapshot ? null : rows.length === 0 ? (
        <p className="py-2 text-sm text-muted">{mode === 'bikes' ? t.noBikesNow : t.noOpenDocks}</p>
      ) : (
        <ul className="-mx-2">
          {rows.map(({ station, meters }) => (
            <li key={station.id}>
              <DockRow station={station} partySize={partySize} detail={here ? `${t.walkTime(formatDuration(estimateBetween(here, station.coord, 'walk').duration, lang))} · ${formatDistance(meters, units, lang)}` : station.address !== station.name ? station.address : null} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Where's the closest bike, and where can I return one? One tap opens that dock's card. */
function NearestButtons() {
  const bike = useNearestStation('bike')
  const dock = useNearestStation('dock')
  const { t } = useI18n()
  const message = bike.message ?? dock.message
  return (
    <>
      <div className="-mx-2 flex flex-wrap">
        <TextButton icon="list" onClick={() => useAppStore.getState().setPanel('list')}>
          {t.stationList}
        </TextButton>
        <TextButton icon="bike" disabled={bike.finding} onClick={bike.find}>
          {bike.finding ? t.findingYou : t.nearestBike}
        </TextButton>
        <TextButton icon="dock" disabled={dock.finding} onClick={dock.find}>
          {dock.finding ? t.findingYou : t.nearestDockShort}
        </TextButton>
      </div>
      {message && (
        <p role="status" className="text-sm text-warn">
          {message}
        </p>
      )}
    </>
  )
}

export function BrowsePanel() {
  const { systemId, saved, starred, partySize } = useAppStore(useShallow((s) => ({ systemId: s.systemId, saved: s.savedPlaces, starred: s.starredStations, partySize: s.settings.partySize })))
  const { snapshot } = useStationsSnapshot(systemId)
  const closed = useServiceClosed()
  const minutes = useDefaultMinutes()
  const [weatherOpen, setWeatherOpen] = useState(false)
  const { t } = useI18n()
  const starredStations = (snapshot && systemId ? starred.filter((k) => k.startsWith(`${systemId}:`)).map((k) => snapshot.byId.get(k.slice(systemId.length + 1))) : []).filter((s) => !!s)
  const savedHere = saved.filter((s) => s.systemId === systemId)
  const select = (p: Place) => {
    if (p.stationId) useAppStore.getState().selectStation(p.stationId)
    else rideTo(p)
  }
  const justRide = () => {
    // A ride with no destination isn't one of a multi-stop trip's legs.
    useTripStore.getState().clear()
    useRideStore.getState().startLoop({ minutes, roundTrip: true })
    planRide()
  }
  if (closed)
    return (
      <div className="space-y-3 px-4 pb-4">
        <ServiceNotice />
        <RidesEntry />
        <TextButton icon="list" className="-mx-2" onClick={() => useAppStore.getState().setPanel('list')}>
          {t.stationList}
        </TextButton>
      </div>
    )
  return (
    <div className="space-y-3 px-4 pb-4">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <SearchBox label={t.searchStationsOrPlaces} placeholder={t.whereTo} onSelect={select} />
        </div>
        <WeatherChip open={weatherOpen} onToggle={() => setWeatherOpen(!weatherOpen)} />
      </div>
      {weatherOpen && <WeatherStrip />}
      <div className="grid grid-cols-2 gap-2">
        <Button size="nav" icon="bike" onClick={planRide}>
          {t.planARide}
        </Button>
        <Button size="nav" variant="tonal" icon="loop" onClick={justRide}>
          {t.justRide.title}
        </Button>
      </div>
      <NearbyDocks />
      <NearestButtons />
      <RidesEntry />
      {starredStations.length > 0 && (
        <section>
          <h2 className="pb-1 text-base font-semibold">{t.starredShort}</h2>
          <ul className="-mx-2" aria-label={t.starredStations}>
            {starredStations.map((st) => (
              <li key={st.id}>
                <DockRow station={st} partySize={partySize} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {savedHere.length > 0 ? (
        <section>
          <h2 className="pb-1 text-base font-semibold">{t.savedPlaces}</h2>
          <ul className="-mx-2" aria-label={t.savedPlaces}>
            {savedHere.map((s) => (
              <li key={s.id}>
                <button type="button" className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-left transition-colors active:bg-field" onClick={() => rideTo(s.place)}>
                  <Icon name={s.icon} size={20} className={`shrink-0 ${s.icon === 'star' ? 'text-amber-500' : 'text-muted'}`} />
                  <span className="shrink-0 font-medium">{s.icon === 'star' ? s.place.name : s.icon === 'home' ? t.home : t.work}</span>
                  {s.icon !== 'star' && <span className="truncate text-sm text-muted">{s.place.name}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="text-sm text-muted">{t.pinHint}</p>
      )}
    </div>
  )
}

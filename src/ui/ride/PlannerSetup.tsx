// The planner before there is a route: where to (or just ride), and where from — the rider's own position when location
// is already allowed, so most plans need only a destination.
import { useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { RIDE } from '../../config'
import { useStationsSnapshot } from '../../data/hooks'
import { getSystem, placesForCity } from '../../data/systems'
import { useI18n } from '../../i18n/useT'
import { bikeMix, formatDistance, formatDuration } from '../../lib/format'
import { kNearest } from '../../lib/geo'
import { canRent, classifyStation } from '../../lib/stationState'
import { waitForFix } from '../../location/locationStore'
import { useRideStore } from '../../ride/rideStore'
import { findSavedPlace, useAppStore } from '../../store/appStore'
import type { Place, Station } from '../../types'
import { SearchBox } from '../browse/SearchBox'
import { AvailabilityPill } from '../primitives/Availability'
import { Button, Chip, TextButton } from '../primitives/Button'
import { Icon, type IconName } from '../primitives/Icon'
import { Spinner } from '../primitives/Spinner'
import type { RidePlan } from './useRidePlan'

export function StepTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-2">
      <h3 className="text-base font-semibold">{children}</h3>
      {aside}
    </div>
  )
}

export function WhereTo() {
  const dest = useRideStore((s) => s.destination)
  const { t } = useI18n()
  return (
    <div className="space-y-2">
      <StepTitle>{t.stepWhereTo}</StepTitle>
      <SearchBox key={`dest:${dest?.name ?? ''}`} label={t.destination} placeholder={t.destinationPlaceholder} initialValue={dest?.name ?? ''} onSelect={(p) => useRideStore.getState().setDestination(p)} />
      {!dest && <QuickDestinations />}
    </div>
  )
}

export function From({ plan, partySize, units, finding }: { plan: RidePlan; partySize: number; units: 'imperial' | 'metric'; finding: boolean }) {
  const ride = useRideStore(useShallow((s) => ({ bikeAt: s.bikeAt, origin: s.origin, continuing: s.continuingRide })))
  const { t } = useI18n()
  const { start } = plan
  return (
    <div className="space-y-2">
      <StepTitle>{t.stepStart}</StepTitle>
      {ride.bikeAt ? (
        <OnBikeStart />
      ) : ride.origin && !ride.origin.stationId ? (
        <StartFromPlace plan={plan} partySize={partySize} units={units} />
      ) : start ? (
        <StartDock station={start} partySize={partySize} onBike={ride.continuing} canChange={!ride.continuing} />
      ) : finding ? (
        <p role="status" className="flex min-h-14 items-center gap-2 rounded-2xl bg-card px-3.5 text-muted">
          <Spinner className="text-accent" /> {t.findingYou}
        </p>
      ) : (
        <StartPicker />
      )}
    </div>
  )
}

/** One line of where the ride starts, with what can be done about it. */
function StartLine({ icon, title, detail, children }: { icon: IconName; title: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center gap-3 rounded-2xl bg-card px-3.5 py-2">
      <Icon name={icon} size={20} className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 font-medium leading-snug">{title}</span>
        {detail && <span className="block text-sm text-muted">{detail}</span>}
      </span>
      {children}
    </div>
  )
}

const ChangeStart = () => {
  const { t } = useI18n()
  return (
    <TextButton className="-mr-2" onClick={() => useRideStore.getState().setStart(null)}>
      {t.change}
    </TextButton>
  )
}

/** `onBike`: the rider is on the bike kept from the previous leg of a trip — the dock is only where this leg starts. */
function StartDock({ station, partySize, canChange = true, onBike = false }: { station: Station; partySize: number; canChange?: boolean; onBike?: boolean }) {
  const { t, lang } = useI18n()
  const s = station.status
  const mix = s && s.ebikes !== null && s.classic !== null && s.bikes > 0 ? bikeMix(s.ebikes, s.classic, lang) : null
  return (
    <>
      <StartLine icon="bike" title={station.name} detail={onBike ? t.onBikeFromLastLeg : mix}>
        {!onBike && <AvailabilityPill kind="bikes" count={s?.bikes ?? 0} state={classifyStation(station, partySize).bikeState} />}
        {canChange && <ChangeStart />}
      </StartLine>
      {!onBike && !canRent(station, partySize) && <p className="text-sm text-warn">{t.noBikesAtDock}</p>}
    </>
  )
}

/** No start yet: my location, a searched place or dock, or a dock tapped on the map. */
function StartPicker() {
  const systemId = useAppStore((s) => s.systemId)
  const { snapshot } = useStationsSnapshot(systemId)
  const [locating, setLocating] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const { t } = useI18n()
  const fromHere = async () => {
    setMsg(null)
    setLocating(true)
    const here = await waitForFix()
    setLocating(false)
    if (!here) return setMsg(t.locationUnavailable)
    useRideStore.getState().setOrigin({ kind: 'myLocation', name: t.myLocation, coord: here })
  }
  return (
    <>
      <Button block size="lg" variant="tonal" icon="locate" disabled={locating || !snapshot} onClick={() => void fromHere()}>
        {locating ? t.findingYou : t.startFromMyLocation}
      </Button>
      {msg && <p className="text-sm text-warn">{msg}</p>}
      <SearchBox key="start" label={t.start} placeholder={t.startPlaceholder} onSelect={(p) => useRideStore.getState().setOrigin(p)} />
      <AlreadyOnBike />
    </>
  )
}

/**
 * "I'm already on a bike": asks when the bike was unlocked (the ride timer starts then), finds the rider, and plans
 * from there — the dock nearest them is kept as the plan's start dock (rideStore.startOnBike).
 */
function AlreadyOnBike() {
  const systemId = useAppStore((s) => s.systemId)
  const { snapshot } = useStationsSnapshot(systemId)
  const [open, setOpen] = useState(false)
  const [locating, setLocating] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const { t } = useI18n()
  const start = async (minutesAgo: number) => {
    setMsg(null)
    setLocating(true)
    const here = await waitForFix()
    setLocating(false)
    if (!here) return setMsg(t.locationUnavailable)
    const nearest = snapshot ? kNearest(here, snapshot.stations.filter((s) => s.status?.isInstalled), (s) => s.coord, 1)[0]?.item : undefined
    if (!nearest) return setMsg(t.locationUnavailable)
    useRideStore.getState().startOnBike(here, { kind: 'station', name: nearest.name, coord: nearest.coord, stationId: nearest.id }, Date.now() - minutesAgo * 60_000)
  }
  if (!open)
    return (
      <TextButton icon="bike" className="-ml-2" disabled={!snapshot} onClick={() => setOpen(true)}>
        {t.alreadyOnBike}
      </TextButton>
    )
  return (
    <div className="space-y-2 rounded-2xl bg-card p-3.5" role="group" aria-label={t.alreadyOnBike}>
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">{locating ? t.findingYou : t.unlockedWhen}</p>
        <TextButton className="-mr-2" onClick={() => setOpen(false)}>
          {t.cancel}
        </TextButton>
      </div>
      <div className="flex flex-wrap gap-2">
        {RIDE.onBikeUnlockedAgoMinutes.map((m) => (
          <Chip key={m} disabled={locating} onClick={() => void start(m)}>
            {t.unlockedAgo(m)}
          </Chip>
        ))}
      </div>
      {msg && <p className="text-sm text-warn">{msg}</p>}
    </div>
  )
}

/** Planning from where the rider already is on a bike (the ride timer is running). */
function OnBikeStart() {
  const { t } = useI18n()
  return (
    <StartLine icon="bike" title={t.onBikeHere} detail={t.onBikeHereHelp}>
      <ChangeStart />
    </StartLine>
  )
}

/** Starting from a place: where you start, the dock to walk to, and other nearby docks to choose from. */
function StartFromPlace({ plan, partySize, units }: { plan: RidePlan; partySize: number; units: 'imperial' | 'metric' }) {
  const { origin, start, walkToDock, pickups } = plan
  const { t, lang } = useI18n()
  if (!origin) return null
  const others = pickups.filter((p) => p.station.id !== start?.id)
  return (
    <>
      <StartLine icon={origin.kind === 'myLocation' ? 'locate' : 'pin'} title={origin.kind === 'myLocation' ? t.myLocation : origin.name}>
        <ChangeStart />
      </StartLine>
      {start ? (
        <>
          <p className="flex items-center gap-1.5 text-sm text-muted">
            <Icon name="walk" size={16} className="shrink-0" />
            {walkToDock ? t.walkToPickUp(formatDuration(walkToDock.seconds, lang), formatDistance(walkToDock.meters, units, lang)) : t.pickUpAt}
          </p>
          <StartDock station={start} partySize={partySize} canChange={false} />
          {others.length > 0 && (
            <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" aria-label={t.otherStartDocks}>
              {others.map((o) => (
                <li key={o.station.id} className="shrink-0">
                  <Chip className="max-w-[16rem]" onClick={() => useRideStore.getState().setStart(o.station.id)}>
                    <span className="truncate">{o.station.name}</span>
                    <span className="shrink-0 font-normal text-muted">
                      {formatDuration(o.walkS, lang)} · {t.count(o.station.status?.bikes ?? 0, 'bikes')}
                    </span>
                  </Chip>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="text-sm text-warn">{t.noDockNearby}</p>
      )}
    </>
  )
}

/** One-tap destinations: saved places (Home, Work, starred), then recent ones. Stored on this device. */
function QuickDestinations() {
  const { systemId, saved, recent } = useAppStore(useShallow((s) => ({ systemId: s.systemId, saved: s.savedPlaces, recent: s.recentPlaces })))
  const { snapshot } = useStationsSnapshot(systemId)
  const { t } = useI18n()
  const chips: Array<{ key: string; icon: 'home' | 'work' | 'star' | 'clock'; label: string; place: Place }> = []
  for (const s of saved.filter((p) => p.systemId === systemId)) chips.push({ key: `s:${s.id}`, icon: s.icon, label: s.icon === 'home' ? t.home : s.icon === 'work' ? t.work : s.label, place: s.place })
  // Recents are kept across cities: only this city's.
  for (const [i, r] of placesForCity(recent, getSystem(systemId), snapshot ? (id) => snapshot.byId.has(id) : undefined).entries()) {
    if (chips.some((c) => c.place.name === r.name)) continue
    chips.push({ key: `r:${i}`, icon: 'clock', label: r.name, place: r })
  }
  if (chips.length === 0) return null
  return (
    <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" aria-label={t.quickDestinations}>
      {chips.slice(0, 8).map((c) => (
        <li key={c.key} className="shrink-0">
          <Chip
            icon={c.icon}
            className="max-w-[12rem]"
            onClick={() => {
              useAppStore.getState().pushRecent(c.place)
              useRideStore.getState().setDestination(c.place)
            }}
          >
            <span className="truncate">{c.label}</span>
          </Chip>
        </li>
      ))}
    </ul>
  )
}

/** ☆ on the destination: a dock is starred like on its station card; any other place becomes a favorite. */
export function FavoriteToggle({ systemId, place }: { systemId: string; place: Place }) {
  const { saved, starred } = useAppStore(useShallow((s) => ({ saved: s.savedPlaces, starred: s.starredStations })))
  const { t } = useI18n()
  const stationKey = place.stationId ? `${systemId}:${place.stationId}` : null
  const existing = stationKey ? undefined : findSavedPlace(saved, systemId, 'star', place.coord)
  const on = stationKey ? starred.includes(stationKey) : !!existing
  const toggle = () => {
    const store = useAppStore.getState()
    if (place.stationId) store.toggleStar(systemId, place.stationId)
    else if (existing) store.removeSavedPlace(existing.id)
    else store.savePlace({ systemId, icon: 'star', label: place.name, place: { ...place, kind: 'saved' } })
  }
  return (
    <TextButton icon="star" tone={on ? 'starred' : 'accent'} pressed={on} aria-label={on ? t.removeFromFavorites : t.saveToFavorites} onClick={toggle}>
      {on ? t.placeSaved : t.saveToFavorites}
    </TextButton>
  )
}

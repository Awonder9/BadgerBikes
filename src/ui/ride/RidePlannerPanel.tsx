// Ride planner: where to and where from → the route, with what it takes first → docks → open in Google Maps. Once the
// rider has set off it is the ride screen (RideMode), with the plan one tap away.
import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useStationsSnapshot } from '../../data/hooks'
import { bboxOf } from '../../lib/geo'
import { buildRideShareUrl } from '../../lib/urlParams'
import { useMapApiGetter } from '../../map/mapApiContext'
import { loadLoopRoute, loadRideRoute, reoptimizeStops, rideActive, routeChoiceLocked, useRideStore } from '../../ride/rideStore'
import { isTrip, useTripStore } from '../../ride/tripStore'
import { useAppStore } from '../../store/appStore'
import { useI18n } from '../../i18n/useT'
import type { Place } from '../../types'
import { PanelHeader } from '../browse/PanelHeader'
import { ServiceNotice } from '../browse/ServiceNotice'
import { TextButton } from '../primitives/Button'
import { ShareButton } from '../primitives/ShareButton'
import { Spinner } from '../primitives/Spinner'
import { shareOrigin } from '../platform'
import { ExactRouteFile, PlannerFooter } from './HandOff'
import { JustRideButton, JustRideCard, JustRideExtras } from './JustRide'
import { FavoriteToggle, From, WhereTo } from './PlannerSetup'
import { RideMode, RideStrip } from './RideMode'
import { useRideUi } from './rideUi'
import { Docks, LoopRouteSummary, RouteError, RouteExtras, RouteOptions, TripCard, TripTotal } from './RouteResults'
import { AddStop, LegCompleteCard, LegIndicator, TripStops } from './TripStops'
import { useRidePlan } from './useRidePlan'
import { useStartAtRider } from './useStartAtRider'

export function RidePlannerPanel() {
  const { systemId, units, partySize } = useAppStore(useShallow((s) => ({ systemId: s.systemId, units: s.settings.units, partySize: s.settings.partySize })))
  const ride = useRideStore()
  const { snapshot } = useStationsSnapshot(systemId, { active: true })
  const plan = useRidePlan()
  const { start, along, end, rideParts, maxRideMinutes } = plan
  const getMap = useMapApiGetter()
  const { t } = useI18n()
  const finding = useStartAtRider()
  const { fullPlan, setFullPlan } = useRideUi()
  const inTrip = useTripStore(isTrip)

  // Frame the whole trip once its route arrives: the walk to the dock and the destination too, not just the bike line.
  useEffect(() => {
    if (!ride.route) return
    const r = useRideStore.getState()
    const b = bboxOf([...ride.route.geometry, ...(r.origin ? [r.origin.coord] : []), ...(r.destination ? [r.destination.coord] : [])])
    if (b) getMap()?.fitBounds(b, { maxZoom: 16 })
  }, [ride.route, getMap])

  // Starting from a place: use the best pickup dock for this trip until the rider picks one. Only before
  // routing (new start or destination), so live count changes never re-route a plan on screen.
  const bestPickup = plan.pickups[0]?.station.id
  const { origin, pickupPinned, openedParts, startId, status, autoPickup } = ride
  useEffect(() => {
    if (origin && !origin.stationId && !pickupPinned && bestPickup && openedParts.length === 0 && (startId === null || status === 'idle')) autoPickup(bestPickup)
  }, [bestPickup, origin, pickupPinned, openedParts, startId, status, autoPickup])

  // Route whenever both ends are known ("Just ride": once the start is; the ride decides where it ends).
  const isLoop = ride.loop !== null
  useEffect(() => {
    if (!systemId || !snapshot || !ride.startId || ride.status !== 'idle') return
    if (isLoop) void loadLoopRoute(systemId, snapshot, units, partySize)
    else if (ride.destination) void loadRideRoute(systemId, snapshot, units, partySize)
  }, [systemId, snapshot, ride.startId, ride.destination, ride.status, units, partySize, isLoop])

  // The max-ride setting changed since these stops were picked (e.g. in Settings): re-pick the optimized
  // stops, unless mid-ride. Reopening the planner without a change keeps the rider's own choices.
  useEffect(() => {
    if (snapshot) reoptimizeStops(snapshot, partySize, maxRideMinutes)
  }, [maxRideMinutes, snapshot, partySize])

  // Set off: the ride screen. A ride carried over on the same bike is still being planned until its first link.
  const active = rideActive(ride)
  const setOff = active && ride.route !== null && (routeChoiceLocked(ride) || ride.walkToDockOpened)
  useEffect(() => {
    if (!setOff) setFullPlan(false)
  }, [setOff, setFullPlan])

  // Editing a plan that has its route: the choices come back until it has a new one, or Done.
  const [editing, setEditing] = useState(false)
  const ends = `${ride.startId ?? ''}|${ride.destination?.coord.join(',') ?? ''}`
  const [editedFrom, setEditedFrom] = useState(ends)
  // ("Just ride" finds its end anew at every change: its choices stay open until Done.)
  if (editing && !isLoop && editedFrom !== ends) setEditing(false)
  const edit = () => {
    setEditedFrom(ends)
    setEditing(true)
  }

  if (setOff && !fullPlan) return <RideMode plan={plan} />

  const dest = ride.destination
  // Mid-ride, changing an end (or clearing the plan) would clear the ride's timer and alerts: not from here.
  const locked = routeChoiceLocked(ride)
  const ready = ride.status === 'ready' && ride.route !== null && !!start
  const planned = ready && !!dest && !editing

  return (
    <section aria-label={t.planARide} className="space-y-3 px-4 pb-4">
      <PanelHeader title={setOff ? t.yourRide : t.planARide} onBack={() => useAppStore.getState().setPanel('browse')}>
        {systemId && start && dest && ready && !isLoop && <ShareRideButton systemId={systemId} startId={start.id} destination={dest} routeIndex={ride.routeIndex} />}
        {!locked && (ride.origin || ride.startId || ride.destination) && (
          <TextButton aria-label={t.clearPlan} onClick={ride.reset}>
            {t.clear}
          </TextButton>
        )}
      </PanelHeader>
      <ServiceNotice />
      <LegIndicator />
      <LegCompleteCard />
      <RideStrip plan={plan} onBack={setOff ? () => setFullPlan(false) : null} />

      {planned ? (
        <>
          <TripCard plan={plan} onEdit={locked ? null : edit} />
          {locked && <p className="text-sm text-muted">{t.planLockedMidRide}</p>}
        </>
      ) : (
        <>
          {isLoop ? (
            <JustRideCard />
          ) : (
            <div className="space-y-2">
              <WhereTo />
              {!dest && <JustRideButton />}
            </div>
          )}
          <From plan={plan} partySize={partySize} units={units} finding={finding} />
          {editing && ready && (
            <TextButton className="-ml-2" icon="check" onClick={() => setEditing(false)}>
              {t.done}
            </TextButton>
          )}
        </>
      )}

      {inTrip && !isLoop && <TripStops />}

      {ride.status === 'routing' && (
        <p className="flex items-center gap-2 text-muted" role="status">
          <Spinner className="text-accent" />
          {isLoop ? t.justRide.finding : t.findingRoute}
        </p>
      )}
      {ride.status === 'error' && ride.error && <RouteError error={ride.error} loop={isLoop} />}

      {ready && ride.route && start && (
        <>
          {isLoop ? (
            <>
              <LoopRouteSummary plan={plan} units={units} />
              <JustRideExtras />
            </>
          ) : (
            <>
              <TripTotal plan={plan} />
              <RouteOptions plan={plan} snapshot={snapshot} partySize={partySize} units={units} />
              {dest && !locked && (
                <div className="-mx-2 flex flex-wrap items-center">
                  {!inTrip && <AddStop />}
                  {systemId && dest.kind !== 'myLocation' && <FavoriteToggle systemId={systemId} place={dest} />}
                </div>
              )}
            </>
          )}
          <Docks plan={plan} partySize={partySize} units={units} />
          <RouteExtras plan={plan} units={units} />
          {rideParts.length > 0 && end && <ExactRouteFile plan={plan} />}
          {rideParts.length > 0 ? <PlannerFooter plan={plan} /> : along.length > 0 && <p className="text-sm text-muted">{t.keepOneDock}</p>}
        </>
      )}
    </section>
  )
}

/**
 * Shares the plan on screen; in a multi-stop trip the whole trip (from leg 1's start dock, every stop, and the leg
 * shown). A trip whose leg 1 has no start dock yet is shared as the leg on screen.
 */
function ShareRideButton({ systemId, startId, destination, routeIndex }: { systemId: string; startId: string; destination: Place; routeIndex: number }) {
  const { stops, leg, firstStart } = useTripStore(useShallow((s) => ({ stops: s.stops, leg: s.leg, firstStart: s.firstStart })))
  const { t } = useI18n()
  const tripStartId = isTrip({ stops }) ? (leg === 0 ? startId : firstStart?.startId) : null
  const first = stops[0]
  const url = () =>
    tripStartId && first
      ? buildRideShareUrl(shareOrigin(), {
          systemId,
          startId: tripStartId,
          to: { coord: first.coord, name: first.name },
          toStationId: first.stationId ?? null,
          stops: stops.slice(1).map((s) => ({ coord: s.coord, name: s.name, stationId: s.stationId ?? null })),
          leg,
          routeIndex,
        })
      : buildRideShareUrl(shareOrigin(), { systemId, startId, to: { coord: destination.coord, name: destination.name }, toStationId: destination.stationId ?? null, routeIndex })
  const title = tripStartId ? t.shareTripTitle(stops.map((s) => s.name)) : t.shareTitle(destination.name)
  return <ShareButton title={title} url={url} />
}

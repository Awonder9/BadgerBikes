// Entry points into the ride planner from anywhere in the UI. Mid-ride they never replace the plan in use: a new start,
// destination or loop would clear the ride's timer, its opened links and its alerts (docs/ARCHITECTURE.md §7), and the
// home panel and the cards stay reachable during a ride.
import { useRideStore, rideActive, rideUnderWay, routeChoiceLocked } from '../../ride/rideStore'
import { useTripStore } from '../../ride/tripStore'
import { useAppStore } from '../../store/appStore'
import type { LngLat, Place } from '../../types'

function openRide() {
  useAppStore.getState().setPanel('ride')
}

/** The ride's start can't change now: a timer runs (a kept bike's too) or a link was opened. The cards say so. */
const startLocked = (): boolean => rideUnderWay(useRideStore.getState())

/**
 * A dock tapped on the map while planning: it becomes the start, or (once there is one) the destination.
 * Mid-ride the plan is in use, so the tap just opens the dock's card: replacing the destination would also
 * clear the ride timer and the parts already opened.
 */
export function rideMapTap(stationId: string, name: string, coord: LngLat): void {
  const ride = useRideStore.getState()
  if (rideActive(ride)) useAppStore.getState().selectStation(stationId)
  else if (!ride.origin && !ride.startId) ride.setOrigin({ kind: 'station', name, coord, stationId })
  else if (stationId !== ride.startId) ride.setDestination({ kind: 'station', name, coord, stationId })
}

/** Start at a dock ("Start ride here"). Not mid-ride (startLocked). */
export function startRideAt(station: { id: string; name: string; coord: LngLat }): void {
  if (startLocked()) return
  useRideStore.getState().setOrigin({ kind: 'station', name: station.name, coord: station.coord, stationId: station.id })
  openRide()
}

/** Start from a place: the planner picks the best dock to walk to. Not mid-ride (startLocked). */
export function startRideFrom(place: Place): void {
  if (startLocked()) return
  useRideStore.getState().setOrigin(place)
  openRide()
}

/**
 * Plans a ride to `destination`. Mid-ride (the route locked, as in the planner) it opens the place's own card instead —
 * a dock's, or a pin's — whose "Ride here" is a Google Maps bike link from where the rider is, as a share link opened
 * mid-ride does: the ride's plan, timer and alerts stay. (On the bike kept from a trip's last leg, before this leg's
 * first link, a new destination keeps the timer: the planner allows it, and so does this.)
 */
export function rideTo(destination: Place): void {
  if (routeChoiceLocked(useRideStore.getState())) {
    const app = useAppStore.getState()
    if (destination.stationId) app.selectStation(destination.stationId)
    else app.dropPin(destination.coord)
    return
  }
  useRideStore.getState().setDestination(destination)
  openRide()
}

export function planRide(): void {
  openRide()
}

/** "Just ride" from the home panel: a loop of `minutes`, back to its dock. Mid-ride the ride under way shows instead. */
export function justRide(minutes: number): void {
  if (!routeChoiceLocked(useRideStore.getState())) {
    // A ride with no destination isn't one of a multi-stop trip's legs.
    useTripStore.getState().clear()
    useRideStore.getState().startLoop({ minutes, roundTrip: true })
  }
  openRide()
}

/** Switch city from Settings: the current ride plan belongs to the old city's stations, so it is cleared. */
export function changeCity(systemId: string): void {
  const app = useAppStore.getState()
  if (systemId === app.systemId) return
  if (app.setSystem(systemId)) useRideStore.getState().reset()
}

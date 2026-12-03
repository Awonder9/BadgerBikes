import { beforeEach, describe, expect, it } from 'vitest'
import { useRideStore } from '../../ride/rideStore'
import { useTripStore } from '../../ride/tripStore'
import { initialAppState, useAppStore } from '../../store/appStore'
import { justRide, rideMapTap, rideTo, startRideAt, startRideFrom } from './rideActions'

describe('ride actions', () => {
  beforeEach(() => {
    useRideStore.getState().reset()
    useAppStore.setState({ ...initialAppState })
  })

  it('a dock tapped on the map becomes the start, then the destination', () => {
    rideMapTap('a', 'Dock A', [-89.4, 43.07])
    expect(useRideStore.getState().startId).toBe('a')
    rideMapTap('a', 'Dock A', [-89.4, 43.07]) // tapping the start again changes nothing
    expect(useRideStore.getState().destination).toBeNull()
    rideMapTap('b', 'Dock B', [-89.38, 43.08])
    expect(useRideStore.getState().destination).toMatchObject({ kind: 'station', stationId: 'b', name: 'Dock B' })
  })

  it('mid-ride, a tapped dock opens its card instead of replacing the destination (and the ride progress)', () => {
    rideMapTap('a', 'Dock A', [-89.4, 43.07])
    rideMapTap('b', 'Dock B', [-89.38, 43.08])
    useRideStore.getState().markPartOpened(0, true)
    rideMapTap('c', 'Dock C', [-89.37, 43.08])
    expect(useRideStore.getState()).toMatchObject({ destination: { stationId: 'b' }, openedParts: [0] })
    expect(useAppStore.getState()).toMatchObject({ panel: 'station', selectedStationId: 'c' })
  })

  it('mid-ride, the home panel and the cards never replace the ride (its timer, links and alerts)', () => {
    rideMapTap('a', 'Dock A', [-89.4, 43.07])
    rideMapTap('b', 'Dock B', [-89.38, 43.08])
    useRideStore.getState().markPartOpened(0, true)
    const before = useRideStore.getState()
    const kept = { startId: 'a', destination: { stationId: 'b' }, openedParts: [0], rideStartedAtMs: before.rideStartedAtMs }
    // A place chosen from search (or a saved place): its pin card, whose "Ride here" is a link from the rider.
    rideTo({ kind: 'search', name: 'Library', coord: [-89.39, 43.075] })
    expect(useRideStore.getState()).toMatchObject(kept)
    expect(useAppStore.getState()).toMatchObject({ panel: 'pin', pin: [-89.39, 43.075] })
    // A dock: its card.
    rideTo({ kind: 'station', name: 'Dock C', coord: [-89.37, 43.08], stationId: 'c' })
    expect(useAppStore.getState()).toMatchObject({ panel: 'station', selectedStationId: 'c' })
    // "Start here" on a card, and "Just ride" on the home panel.
    startRideAt({ id: 'c', name: 'Dock C', coord: [-89.37, 43.08] })
    startRideFrom({ kind: 'mapPick', name: 'Pin', coord: [-89.39, 43.075] })
    useTripStore.getState().addStop({ kind: 'search', name: 'Later', coord: [-89.36, 43.09] })
    justRide(30)
    expect(useRideStore.getState()).toMatchObject({ ...kept, loop: null })
    expect(useTripStore.getState().stops.length).toBeGreaterThan(0)
    expect(useAppStore.getState().panel).toBe('ride') // Just ride shows the ride under way
    useTripStore.getState().clear()
  })

  it('on the bike kept from a trip’s last leg (no link opened yet), a new destination keeps the timer, as in the planner', () => {
    const startedAt = Date.now() - 10 * 60_000
    useRideStore.getState().startOnBike([-89.4, 43.07], { kind: 'station', name: 'Dock A', coord: [-89.4, 43.07], stationId: 'a' }, startedAt)
    rideTo({ kind: 'search', name: 'Library', coord: [-89.39, 43.075] })
    expect(useRideStore.getState()).toMatchObject({ destination: { name: 'Library' }, rideStartedAtMs: startedAt, continuingRide: true })
    // Its start (the dock nearest the rider) can't be changed from a card.
    startRideAt({ id: 'c', name: 'Dock C', coord: [-89.37, 43.08] })
    expect(useRideStore.getState()).toMatchObject({ startId: 'a', rideStartedAtMs: startedAt })
  })

  it('opening the planner grows a peeking sheet but never shrinks a full one', () => {
    startRideAt({ id: 'a', name: 'Dock A', coord: [-89.4, 43.07] })
    expect(useAppStore.getState().sheet).toBe('half')
    useAppStore.getState().setSheet('full')
    startRideAt({ id: 'b', name: 'Dock B', coord: [-89.38, 43.08] })
    expect(useAppStore.getState()).toMatchObject({ sheet: 'full', panel: 'ride' })
  })

  it('going back to browse from a full sheet shrinks it', () => {
    useAppStore.setState({ panel: 'ride', sheet: 'full' })
    useAppStore.getState().setPanel('browse')
    expect(useAppStore.getState().sheet).toBe('peek')
  })
})

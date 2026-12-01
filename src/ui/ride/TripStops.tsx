// Multi-stop trips in the planner (src/ride/tripStore.ts): "Add a stop" under the destination, the list of
// stops with the leg on screen, and "Finished leg 1?" once a leg's last link is opened (or the rider arrived).
// Each leg is planned like a one-stop ride, docks along the route included; nothing here touches the choice of docks.
import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { RIDE } from '../../config'
import { latestSnapshot } from '../../data/hooks'
import { useI18n } from '../../i18n/useT'
import { kNearest } from '../../lib/geo'
import { rideUnderWay, useRideStore } from '../../ride/rideStore'
import { useAppStore } from '../../store/appStore'
import { isTrip, useTripStore } from '../../ride/tripStore'
import type { Place } from '../../types'
import { SearchBox } from '../browse/SearchBox'
import { Button, IconButton, TextButton } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { useRideLines } from './useRideLines'
import { useRidePlan } from './useRidePlan'

function useTripView() {
  const trip = useTripStore(useShallow((s) => ({ stops: s.stops, leg: s.leg, finishedLeg: s.finishedLeg })))
  const ride = useRideStore(useShallow((s) => ({ destination: s.destination, openedParts: s.openedParts, rideStartedAtMs: s.rideStartedAtMs, finished: s.finished })))
  // Mid-ride the leg on screen is in use (timer, alerts, opened links): no switching legs or editing its ends —
  // also once it is finished, until the rider says whether it is done (LegCompleteCard) or ends the ride.
  const locked = rideUnderWay(ride)
  return { ...trip, ride, locked, active: isTrip(trip) }
}

/** "Leg 2 of 3", above the planner's steps while a trip is planned. */
export function LegIndicator() {
  const { active, leg, stops } = useTripView()
  const { t } = useI18n()
  if (!active) return null
  return <p className="text-sm font-semibold text-accent">{t.legOf(leg + 1, stops.length)}</p>
}

/**
 * Where a kept bike starts the next leg: the stop's own dock, else the dock nearest the stop (only the route's
 * starting point — the rider already has a bike, so its counts don't matter). Null without live stations.
 */
function bikeDockAt(stop: Place): Place | null {
  if (stop.stationId) return stop
  const stations = latestSnapshot(useAppStore.getState().systemId)?.stations.filter((s) => s.status?.isInstalled) ?? []
  const near = kNearest(stop.coord, stations, (s) => s.coord, 1)[0]?.item
  return near ? { kind: 'station', name: near.name, coord: near.coord, stationId: near.id } : null
}

/**
 * The leg's last link was opened (or the rider arrived) and another leg follows: is this leg done, and was the bike
 * docked? Finishing removes it (and every earlier stop) from the trip; docked stops the ride timer, otherwise the
 * next leg is ridden on the same bike and the timer runs on. Until then the leg, its ride and timer stay as they are.
 */
export function LegCompleteCard() {
  const { active, leg, stops, finishedLeg } = useTripView()
  const stop = stops[leg]
  // Only while it shows: the card works out the leg's drawn line, which costs a ride plan of its own.
  if (!active || finishedLeg < leg || !stop || !stops[leg + 1]) return null
  return <LegComplete leg={leg} stop={stop} />
}

function LegComplete({ leg, stop }: { leg: number; stop: Place }) {
  const timerRunning = useRideStore((s) => s.rideStartedAtMs !== null)
  const [docked, setDocked] = useState(false)
  const { t } = useI18n()
  // The leg as the map draws it (up to its end dock), kept on the map in a muted color once the leg is done.
  const systemId = useAppStore((s) => s.systemId)
  const route = useRideStore((s) => s.route)
  const { track } = useRideLines(systemId, useRidePlan(), route)
  const finish = () => {
    const keepBike = timerRunning && !docked
    useTripStore.getState().completeLeg(!keepBike, keepBike ? bikeDockAt(stop) : null, track)
    setDocked(false)
  }
  return (
    <section aria-label={t.legDoneQuestion(leg + 1, stop.name)} className="space-y-2 rounded-2xl bg-tint p-4">
      <p className="font-semibold">{t.legDoneQuestion(leg + 1, stop.name)}</p>
      {timerRunning && (
        <>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={docked} onChange={(e) => setDocked(e.target.checked)} />
            <span className="font-medium">{t.dockedBike}</span>
          </label>
          <p className="text-sm text-muted">{docked ? t.dockedHelp(stop.name) : t.keptBikeHelp}</p>
        </>
      )}
      <Button block icon="check" onClick={finish}>
        {t.finishLeg(leg + 1)}
      </Button>
    </section>
  )
}

/** "Add a stop": the destination becomes leg 1's end, and the place chosen here the next one's. */
export function AddStop() {
  const full = useTripStore((s) => s.stops.length >= RIDE.maxTripStops)
  const [adding, setAdding] = useState(false)
  const { t } = useI18n()
  if (full) return null
  if (!adding)
    return (
      <TextButton icon="plus" onClick={() => setAdding(true)}>
        {t.addStop}
      </TextButton>
    )
  return (
    <div className="w-full px-2">
      <SearchBox
        key="add-stop"
        label={t.nextStopLabel}
        placeholder={t.nextStopPlaceholder}
        autoFocus
        onSelect={(p) => {
          useTripStore.getState().addStop(p)
          setAdding(false)
        }}
        onCancel={() => setAdding(false)}
      />
    </div>
  )
}

/** The stops of a trip, and the leg on screen. */
export function TripStops() {
  const { active, stops, leg, finishedLeg, locked } = useTripView()
  const { t } = useI18n()
  if (!active) return null
  return (
    <section aria-label={t.tripStops} className="space-y-2">
      <div>
        <h3 className="text-base font-semibold">{t.tripStops}</h3>
        <p className="text-sm text-muted">{t.tripHelp}</p>
      </div>
      <ol className="divide-y divide-line overflow-hidden rounded-2xl bg-card">
        {stops.map((s, i) => {
          const shown = i === leg
          const done = i <= finishedLeg
          const from = i === 0 ? t.legStart : stops[i - 1]!.name
          // Mid-ride, the leg on screen keeps its ends (the stop it starts from and its destination): no edit may move them.
          const keepRemove = locked && (i === leg || i === leg - 1)
          const keepMove = locked && i >= leg - 1 && i <= leg + 1
          return (
            <li key={`${i}:${s.coord.join(',')}`} className={`flex items-center pl-3.5 pr-1 ${shown ? 'bg-tint' : ''}`}>
              <button
                type="button"
                disabled={shown || locked}
                aria-current={shown ? 'step' : undefined}
                aria-label={shown ? undefined : t.planLeg(i + 1, s.name)}
                onClick={() => useTripStore.getState().goToLeg(i)}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-1 text-left disabled:cursor-default"
              >
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${done || shown ? 'bg-brand-700 text-white' : 'bg-field-press text-ink'}`} aria-hidden>
                  {done ? <Icon name="check" size={16} /> : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{s.name}</span>
                  <span className="block truncate text-sm text-muted">
                    {t.legOf(i + 1, stops.length)} · {t.legRoute(from, s.name)}
                  </span>
                </span>
                {shown ? <span className="shrink-0 rounded-full bg-brand-700 px-2 py-0.5 text-xs font-semibold text-white">{t.legShown}</span> : done && <span className="shrink-0 text-sm text-muted">{t.legDone}</span>}
              </button>
              {i > 0 && <IconButton icon="chevronUp" label={t.moveStopUp(s.name)} disabled={keepMove} onClick={() => useTripStore.getState().moveStopUp(i)} />}
              <IconButton icon="close" label={t.removeStop(s.name)} disabled={keepRemove} onClick={() => useTripStore.getState().removeStop(i)} />
            </li>
          )
        })}
      </ol>
      {locked && <p className="text-sm text-muted">{t.stopsLockedMidRide}</p>}
      <div className="-mx-2">
        <AddStop />
      </div>
    </section>
  )
}

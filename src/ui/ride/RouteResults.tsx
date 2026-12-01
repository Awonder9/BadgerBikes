// The planner once there is a route: what the rider asked for first (how long, when they'd arrive, where they dock), then
// the route options, the docks to stop at, and the details.
import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { BIKE_ROUTING, RIDE } from '../../config'
import { useNow, useSystemDetails } from '../../data/hooks'
import { useRouteDetails } from '../../data/routeDetails'
import { getSystem } from '../../data/systems'
import { useI18n } from '../../i18n/useT'
import { formatClockTime, formatDistance, formatDuration, unitWord } from '../../lib/format'
import { classifyCount } from '../../lib/stationState'
import { pathColor } from '../../map/colors'
import { streetViewUrl, viaPointCount } from '../../ride/googleMaps'
import { passChoiceMatters } from '../../ride/rideProgress'
import { chooseRoute, docksAlong, routeChoiceLocked, useRideStore, type RideErrorKind } from '../../ride/rideStore'
import { rideSeconds, type RouteDock } from '../../ride/stationsAlongRoute'
import { sameRoute } from '../../routing/sameRoute'
import { useAppStore } from '../../store/appStore'
import type { RouteLeg, StationsSnapshot } from '../../types'
import { PassSelect } from '../browse/PassSelect'
import { WeatherStrip } from '../browse/WeatherStrip'
import { AvailabilityPill } from '../primitives/Availability'
import { Button, TextButton } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { Emphasized } from '../primitives/Text'
import { useDark } from '../useDark'
import { StepTitle } from './PlannerSetup'
import type { RidePlan } from './useRidePlan'

type Units = 'imperial' | 'metric'

/** Start and destination in two lines; Edit opens the full choices. */
export function TripCard({ plan, onEdit }: { plan: RidePlan; onEdit: (() => void) | null }) {
  const { destination, bikeAt, continuing, loop } = useRideStore(useShallow((s) => ({ destination: s.destination, bikeAt: s.bikeAt, continuing: s.continuingRide, loop: s.loop })))
  const { origin, start, walkToDock } = plan
  const { t, lang } = useI18n()
  const to = loop ? `${t.justRide.title} · ${t.minutes(loop.minutes)}` : destination?.name
  const fromPlace = origin && !origin.stationId
  const from = bikeAt ? t.onBikeHere : fromPlace ? (origin.kind === 'myLocation' ? t.myLocation : origin.name) : start?.name
  const detail = bikeAt
    ? t.onBikeHereHelp
    : continuing
      ? t.onBikeFromLastLeg
      : start
        ? [fromPlace ? (walkToDock ? t.walkTo(formatDuration(walkToDock.seconds, lang), start.name) : start.name) : null, t.count(start.status?.bikes ?? 0, 'bikes')].filter(Boolean).join(' · ')
        : null
  return (
    <section aria-label={t.yourTrip} className="flex items-stretch gap-3 rounded-2xl bg-card py-3 pl-4 pr-2">
      <span className="flex flex-col items-center py-1.5" aria-hidden>
        <span className="h-2.5 w-2.5 rounded-full ring-2 ring-brand-700 dark:ring-brand-300" />
        <span className="my-1 w-0.5 flex-1 rounded bg-edge" />
        <span className={`h-2.5 w-2.5 ${loop ? 'rounded-full bg-brand-600' : 'rounded-[3px] bg-red-600'}`} />
      </span>
      <span className="min-w-0 flex-1 space-y-1.5">
        <span className="block">
          <span className="block truncate font-medium leading-snug">{from}</span>
          {detail && <span className="block truncate text-sm leading-snug text-muted">{detail}</span>}
        </span>
        <span className="block truncate font-medium leading-snug">{to}</span>
      </span>
      {onEdit && (
        <TextButton className="self-center" onClick={onEdit}>
          {t.edit}
        </TextButton>
      )}
    </section>
  )
}

/** The whole trip: how long, when that is, walk → ride → walk to scale, and where the bike is docked. */
export function TripTotal({ plan }: { plan: RidePlan }) {
  const { totalSeconds, walkToDock, rideSeconds: rideS, walkFromDock, end } = plan
  const systemId = useAppStore((s) => s.systemId)
  const now = useNow(30_000)
  const { t, lang } = useI18n()
  if (totalSeconds === null || rideS === null) return null
  const legs = [
    ...(walkToDock ? [{ kind: 'toDock' as const, icon: 'walk' as const, s: walkToDock.seconds }] : []),
    { kind: 'ride' as const, icon: 'bike' as const, s: rideS },
    ...(walkFromDock ? [{ kind: 'toDestination' as const, icon: 'walk' as const, s: walkFromDock.seconds }] : []),
  ]
  return (
    <div className="space-y-2">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="sr-only">{t.total(formatDuration(totalSeconds, lang))}</span>
        <span aria-hidden className="text-3xl font-bold leading-tight tracking-tight tabular-nums">
          {formatDuration(totalSeconds, lang)}
        </span>
        <span className="text-sm text-muted">{t.arriveAround(formatClockTime(now + totalSeconds * 1000, getSystem(systemId)?.timezone, lang))}</span>
      </p>
      <ol className="flex gap-1">
        {legs.map((l) => (
          // To scale, but never too narrow for its minutes.
          <li
            key={l.kind}
            aria-label={t.legAria(formatDuration(l.s, lang), l.kind)}
            style={{ flexGrow: Math.max(l.s, totalSeconds * 0.18) }}
            className={`flex h-8 min-w-0 basis-0 items-center justify-center gap-1 overflow-hidden rounded-lg text-sm font-semibold tabular-nums ${l.kind === 'ride' ? 'bg-brand-700 text-white' : 'bg-field text-ink'}`}
          >
            <Icon name={l.icon} size={15} className="shrink-0" /> {Math.max(1, Math.round(l.s / 60))}
          </li>
        ))}
      </ol>
      {end && (
        <p className="truncate text-sm text-muted">
          <Emphasized strong parts={t.dockAt(end.station.name, end.station.status?.docks ?? 0)} />
        </p>
      )}
    </div>
  )
}

/** What a route rides on, as a thin bar (the colors of the line on the map): gray while it loads, and only its height
 *  where it isn't known (an option that hasn't been chosen yet). */
function MixBar({ route, chosen }: { route: RouteLeg; chosen: boolean }) {
  const systemId = useAppStore((s) => s.systemId)
  const dark = useDark()
  const { details, pending } = useRouteDetails(systemId, route, !chosen)
  const total = details?.breakdown.reduce((s, b) => s + b.meters, 0) || 1
  return (
    <span aria-hidden className={`flex h-1.5 w-full gap-px overflow-hidden rounded-full ${pending ? 'bg-field-press' : ''}`}>
      {details?.breakdown.map((b) => <span key={b.kind} style={{ width: `${(b.meters / total) * 100}%`, background: pathColor(b.kind, dark) }} />)}
    </span>
  )
}

export function RouteOptions({ plan, snapshot, partySize, units }: { plan: RidePlan; snapshot: StationsSnapshot | undefined; partySize: number; units: Units }) {
  const { maxRideMinutes, preferEbikes } = useAppStore(useShallow((s) => ({ maxRideMinutes: s.settings.maxRideMinutes, preferEbikes: s.settings.preferEbikes })))
  const ride = useRideStore(useShallow((s) => ({ routes: s.routes, routeIndex: s.routeIndex, destination: s.destination, locked: routeChoiceLocked(s) })))
  const { t, lang } = useI18n()
  const { start } = plan
  const dockCounts = useMemo(
    () => (snapshot && start && ride.destination ? ride.routes.map((r) => docksAlong(r, snapshot, start.id, ride.destination!, partySize).filter((s) => s.reason === 'onRoute' && (s.station.status?.docks ?? 0) > 0).length) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- maxRideMinutes and preferEbikes are read inside docksAlong
    [ride.routes, snapshot, start, ride.destination, partySize, maxRideMinutes, preferEbikes],
  )
  // For each option, the earlier option it duplicates (the same path), or -1.
  const sameAsIndex = useMemo(
    () => ride.routes.map((r, i) => ride.routes.findIndex((o, j) => j < i && sameRoute(o.geometry, r.geometry, BIKE_ROUTING.duplicateRouteMeters))),
    [ride.routes],
  )
  // What each option's waypoints cost in Google Maps (its hand-off's via points), shown on its card.
  const viaCounts = useMemo(() => ride.routes.map((r, i) => viaPointCount(r, BIKE_ROUTING.options[i]?.handoff ?? 'docks')), [ride.routes])
  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label={t.routeOptions} className={`grid gap-2 ${ride.routes.length >= 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {ride.routes.map((r, i) => {
          const opt = BIKE_ROUTING.options[i]
          const label = opt ? (t.routeOption[opt.key] ?? opt.label) : t.optionN(i + 1)
          const dup = sameAsIndex[i] ?? -1
          const dupOpt = dup >= 0 ? BIKE_ROUTING.options[dup] : undefined
          const sameAs = dupOpt ? (t.routeOption[dupOpt.key] ?? dupOpt.label) : null
          const taps = t.waypoints(viaCounts[i] ?? 0)
          const on = i === ride.routeIndex
          return (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={t.routeAria(label, formatDuration(r.duration, lang), formatDistance(r.distance, units, lang), sameAs, dockCounts[i] ?? 0, taps)}
              disabled={ride.locked && !on}
              onClick={() => snapshot && !ride.locked && chooseRoute(i, snapshot, partySize)}
              className={`flex min-h-20 flex-col justify-center gap-1.5 rounded-2xl px-3 py-2.5 text-left text-[0.9375rem] transition duration-150 active:scale-[0.98] disabled:opacity-50 ${on ? 'bg-tint ring-2 ring-brand-700 dark:ring-brand-400' : 'ring-1 ring-edge'}`}
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="font-semibold leading-tight">{label}</span>
                <span className="font-bold leading-tight tabular-nums">{formatDuration(r.duration, lang)}</span>
              </span>
              <MixBar route={r} chosen={on} />
              <span className="text-xs leading-snug text-muted">{sameAs ? t.sameAs(sameAs) : `${formatDistance(r.distance, units, lang)} · ${taps.toLowerCase()}`}</span>
            </button>
          )
        })}
      </div>
      <p className="text-xs leading-snug text-muted">{ride.locked ? t.routeLockedMidRide : t.handoffHelp(plan.handoff, plan.viaCount)}</p>
    </div>
  )
}

/** "Just ride": the one route's time, length and where it ends (instead of the route options). */
export function LoopRouteSummary({ plan, units }: { plan: RidePlan; units: Units }) {
  const { route, loop, destination } = useRideStore(useShallow((s) => ({ route: s.route, loop: s.loop, destination: s.destination })))
  const { t, lang } = useI18n()
  if (!route || !loop) return null
  return (
    <div className="space-y-1">
      <p className="text-2xl font-bold leading-tight tracking-tight">{t.justRide.summary(formatDuration(route.duration, lang), formatDistance(route.distance, units, lang), loop.roundTrip && !loop.fellBack)}</p>
      {destination && <p className="text-sm text-muted">{loop.roundTrip || loop.fellBack ? t.justRide.endsBack(destination.name) : t.justRide.endsAt(destination.name)}</p>}
      <p className="text-xs leading-snug text-muted">{t.handoffHelp(plan.handoff, plan.viaCount)}</p>
    </div>
  )
}

/** The docks to stop at (preselected), and the others on the way. */
export function Docks({ plan, partySize, units }: { plan: RidePlan; partySize: number; units: Units }) {
  const { along, optimizedIds, maxRideMinutes } = plan
  const { t } = useI18n()
  const order = along.map((s) => s.station.id)
  if (along.length === 0)
    return (
      <div className="space-y-1">
        <StepTitle>{t.stepStops}</StepTitle>
        <p className="text-sm text-warn">{t.noDocksOnRoute}</p>
      </div>
    )
  const optional = along.filter((d) => !optimizedIds.has(d.station.id))
  return (
    <>
      <div className="space-y-2">
        <div>
          <StepTitle>{t.stepOptimized}</StepTitle>
          <p className="text-sm text-muted">{t.optimizedHelp(maxRideMinutes)}</p>
        </div>
        <DockList docks={along.filter((d) => optimizedIds.has(d.station.id))} order={order} plan={plan} partySize={partySize} units={units} />
        <p className="text-sm text-muted">
          {t.maxBetweenDocks(maxRideMinutes)}
          <TextButton className="align-middle" onClick={() => useAppStore.getState().setPanel('settings')}>
            {t.change}
          </TextButton>
        </p>
      </div>
      {optional.length > 0 && (
        <div className="space-y-2">
          <div>
            <StepTitle>{t.optionalStops}</StepTitle>
            <p className="text-sm text-muted">{t.optionalHelp}</p>
          </div>
          <DockList docks={optional} order={order} plan={plan} partySize={partySize} units={units} />
        </div>
      )}
    </>
  )
}

function DockList({ docks, order, plan, partySize, units }: { docks: readonly RouteDock[]; order: readonly string[]; plan: RidePlan; partySize: number; units: Units }) {
  const stopIds = useRideStore((s) => s.stopIds)
  const { end, segments, electric, pace, maxRideMinutes, chosen } = plan
  const { t, lang } = useI18n()
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-card">
      {docks.map((s) => {
        // The ride to this dock from the stop before it (the last chosen one earlier on the route, else the start):
        // for a chosen dock that's its ride segment, for an optional one the ride it would be if added.
        const prev = chosen.filter((c) => c.along < s.along && c.station.id !== s.station.id).at(-1)
        const legSeconds = rideSeconds(Math.max(0, s.along - (prev?.along ?? 0)) + s.offset, electric, pace)
        const checked = stopIds.includes(s.station.id)
        const isEnd = end?.station.id === s.station.id
        const docksFree = s.station.status?.docks ?? 0
        const accepts = !!s.station.status?.isReturning && docksFree > 0
        const seg = segments.find((g) => g.toId === s.station.id)
        return (
          <li key={s.station.id}>
            <label className="flex min-h-14 cursor-pointer items-center gap-3 px-3.5 py-2.5">
              <input type="checkbox" className="h-5 w-5 shrink-0" checked={checked} onChange={() => useRideStore.getState().toggleStop(s.station.id, order)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium leading-snug">{s.station.name}</span>
                {isEnd && <span className="block text-sm font-semibold text-accent">{t.rideEndsHere}</span>}
                <span className="block text-sm text-muted">{t.rideFrom(formatDuration(legSeconds, lang), !prev, formatDistance(s.offset, units, lang))}</span>
                {s.reason === 'redock' && <span className="block text-sm text-muted">{t.offRouteRedock(maxRideMinutes)}</span>}
                {s.reason === 'nearDestination' && <span className="block text-sm text-muted">{t.offRouteNearDestination}</span>}
                {checked && seg?.overIncluded && <span className="block text-sm text-warn">{t.rideOverMax(maxRideMinutes)}</span>}
                {checked && !accepts && <span className="block text-sm text-danger">{t.noOpenDocks}</span>}
                {/* What the dock looks like from the street (a link, so it doesn't toggle the checkbox). */}
                <a
                  href={streetViewUrl(s.station.coord)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t.streetViewAria(s.station.name)}
                  onClick={(e) => e.stopPropagation()}
                  className="inline-block py-1 text-sm font-medium text-accent underline underline-offset-2"
                >
                  {t.streetView}
                </a>
              </span>
              <AvailabilityPill kind="docks" count={docksFree} state={accepts ? classifyCount(docksFree, partySize) : 'none'} />
            </label>
          </li>
        )
      })}
    </ul>
  )
}

export function RouteError({ error, loop = false }: { error: { kind: RideErrorKind; message: string }; loop?: boolean }) {
  const [until] = useState(() => Date.now() + RIDE.busyRetrySeconds * 1000)
  // The countdown clock runs only until "Try again" is enabled (it used to re-render twice a second for as
  // long as the message stayed on screen).
  const [counting, setCounting] = useState(error.kind === 'busy')
  useEffect(() => {
    if (!counting) return
    const id = setTimeout(() => setCounting(false), Math.max(0, until - Date.now()))
    return () => clearTimeout(id)
  }, [counting, until])
  const now = useNow(500, counting)
  const { t } = useI18n()
  const message = { busy: t.errorBusy, unroutable: t.errorUnroutable, noRoute: t.errorNoRoute, offline: t.errorRouteOffline, tooClose: t.errorTooClose, tooFar: t.errorTooFar, other: t.errorRouteFailed }[error.kind]
  const wait = counting ? Math.max(1, Math.ceil((until - now) / 1000)) : 0
  return (
    <div role="alert" className={`space-y-2 rounded-2xl p-4 ${error.kind === 'busy' ? 'bg-warn-bg text-warn' : 'bg-danger-bg text-danger'}`}>
      {error.kind === 'busy' && <p className="font-semibold">{t.routeServerBusy}</p>}
      <p className="text-sm">{message}</p>
      {/* A destination right at the start (or out of the city's reach) stays so however often it is tried: the rider
          picks another. */}
      {error.kind !== 'tooClose' && error.kind !== 'tooFar' && (
        <Button
          size="sm"
          variant="secondary"
          disabled={wait > 0}
          // "Just ride" that found no route: another one (a new seed) rather than the same one again.
          onClick={() => (loop && error.kind === 'noRoute' ? useRideStore.getState().shuffleLoop() : useRideStore.setState({ status: 'idle' }))}
        >
          {wait > 0 ? t.tryAgainIn(wait) : loop && error.kind === 'noRoute' ? t.justRide.tryAnother : t.tryAgain}
        </Button>
      )}
    </div>
  )
}

/** Below the stops: what the route rides on and its hills, walking instead, the weather, and the first-ride question. */
export function RouteExtras({ plan, units }: { plan: RidePlan; units: Units }) {
  const systemId = useAppStore((s) => s.systemId)
  return (
    <>
      {/* On Direct, Google picks the streets: the details are for the suggested route, and say so. */}
      <RouteDetailsCard systemId={systemId} units={units} suggested={plan.handoff === 'docks'} />
      <WalkInstead plan={plan} units={units} />
      <WeatherStrip />
      {systemId && <PassPrompt systemId={systemId} />}
    </>
  )
}

/** Walking all the way, for comparison. */
function WalkInstead({ plan, units }: { plan: RidePlan; units: Units }) {
  const { totalSeconds, walkAll } = plan
  const { t, lang } = useI18n()
  if (!walkAll || totalSeconds === null) return null
  return (
    <div className="flex min-h-14 items-center gap-3 rounded-2xl bg-card px-3.5 py-2 text-sm">
      <Icon name="walk" size={20} className="shrink-0 text-muted" />
      <span className="min-w-0 flex-1">
        {t.walkStraight(formatDuration(walkAll.seconds, lang), formatDistance(walkAll.meters, units, lang))}
        {walkAll.seconds <= totalSeconds + RIDE.walkComparableSeconds && <span className="block font-medium text-accent">{t.aboutAsFast}</span>}
      </span>
      <a href={walkAll.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 font-medium text-accent">
        {t.walk}
      </a>
    </div>
  )
}

/**
 * First ride in this city: which pass the rider has, so the ride timer warns before their included time runs
 * out. Asked once (any answer, "Not sure" included, is remembered; Settings → My pass changes it), and only
 * when the city's passes include different times.
 */
function PassPrompt({ systemId }: { systemId: string }) {
  const answered = useAppStore((s) => !!s.settings.passBySystem[systemId])
  const { details } = useSystemDetails(systemId)
  const { t } = useI18n()
  if (answered || !details || !passChoiceMatters(details.passes)) return null
  return (
    <label className="block space-y-2 rounded-2xl bg-tint p-4">
      <span className="block font-medium">{t.whichPass}</span>
      <span className="block text-sm text-muted">{t.whichPassHelp}</span>
      <PassSelect systemId={systemId} details={details} placeholder={t.choosePass} className="w-full" />
    </label>
  )
}

/**
 * What the chosen route rides on (same colors as the line on the map), and its hills. One request per route.
 * `suggested`: Google Maps picks its own streets on this option (Direct), so these describe the suggested route.
 */
function RouteDetailsCard({ systemId, units, suggested = false }: { systemId: string | null; units: Units; suggested?: boolean }) {
  const route = useRideStore((s) => s.route)
  const { details, pending, failed, retrying, retry } = useRouteDetails(systemId, route)
  const dark = useDark()
  const { t, lang } = useI18n()
  if (!route) return null
  if (pending)
    return (
      <p className="text-sm text-muted" role="status">
        {t.loadingPathDetails}
      </p>
    )
  if (!details)
    return (
      <p className="flex items-center gap-2 text-sm text-muted" role="status">
        <span className="min-w-0 flex-1">{retrying ? t.loadingPathDetails : t.pathDetailsUnavailable}</span>
        {failed && (
          <TextButton disabled={retrying} onClick={retry}>
            {t.tryAgain}
          </TextButton>
        )}
      </p>
    )
  const { breakdown, elevation } = details
  const total = breakdown.reduce((s, b) => s + b.meters, 0) || 1
  const pct = (m: number) => Math.round((m / total) * 100)
  const ft = (m: number) => (units === 'imperial' ? `${Math.round(m * 3.28084)} ${unitWord('ft', lang)}` : `${Math.round(m)} ${unitWord('m', lang)}`)
  return (
    <section aria-label={t.pathDetails} className="space-y-2.5 rounded-2xl bg-card p-4">
      <h3 className="text-base font-semibold">{t.pathDetails}</h3>
      {suggested && <p className="text-sm text-muted">{t.pathDetailsSuggested}</p>}
      <div className="flex h-3 w-full gap-px overflow-hidden rounded-full" aria-hidden>
        {breakdown.map((b) => (
          <span key={b.kind} style={{ width: `${(b.meters / total) * 100}%`, background: pathColor(b.kind, dark) }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        {breakdown
          .filter((b) => pct(b.meters) >= 1)
          .map((b) => (
            <li key={b.kind} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: pathColor(b.kind, dark) }} aria-hidden />
              {t.pathShare(pct(b.meters), t.pathKind[b.kind])}
            </li>
          ))}
      </ul>
      {elevation && (
        <div className="flex items-center gap-3">
          <span className="shrink-0 text-sm font-medium tabular-nums">
            ▲ {ft(elevation.gainM)} · ▼ {ft(elevation.lossM)}
          </span>
          <ElevationSparkline profile={elevation.profile} min={elevation.minM} max={elevation.maxM} label={t.elevationProfile} />
        </div>
      )}
    </section>
  )
}

function ElevationSparkline({ profile, min, max, label }: { profile: Array<[number, number]>; min: number; max: number; label: string }) {
  const w = 160
  const h = 32
  const total = profile.at(-1)![0] || 1
  const span = Math.max(max - min, 10) // flat routes stay flat-looking
  const pts = profile.map(([a, e]) => `${((a / total) * w).toFixed(1)},${(h - 2 - ((e - min) / span) * (h - 4)).toFixed(1)}`)
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-9 min-w-0 flex-1 text-accent" preserveAspectRatio="none" role="img" aria-label={label}>
      <polyline points={`0,${h} ${pts.join(' ')} ${w},${h}`} fill="currentColor" fillOpacity="0.15" stroke="none" />
      <polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

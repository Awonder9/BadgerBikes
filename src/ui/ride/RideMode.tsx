// The ride screen: everything a rider glances at, large. How much of the pass's time is left, whether the end dock still
// has room (with docks nearby that do, when it doesn't), and the next thing to open. The full plan is one tap away.
//
// The page cannot run while Google Maps is in front: with alerts on, the server pushes them then (backgroundAlerts.ts;
// AlertsHelp says what this phone needs for that), otherwise they fire while this app is open — e.g. when the rider comes
// back for the next part. Counts refresh as soon as the app is visible again.
import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { RIDE, UI } from '../../config'
import { useNow } from '../../data/hooks'
import { formatDistance } from '../../lib/format'
import { directionsFromHereUrl } from '../../ride/googleMaps'
import { clock, type RideTimer } from '../../ride/rideProgress'
import { useRideStore } from '../../ride/rideStore'
import { useAppStore } from '../../store/appStore'
import { useI18n } from '../../i18n/useT'
import { useNearestOpenDock } from '../browse/useNearestOpenDock'
import { PanelHeader } from '../browse/PanelHeader'
import { LiveCount } from '../primitives/Availability'
import { Button, ButtonLink, TextButton } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { AlertsHelp } from './AlertsHelp'
import { openPart } from './openPart'
import { useRideUi } from './rideUi'
import { LegCompleteCard, LegIndicator } from './TripStops'
import type { RidePlan } from './useRidePlan'
import { useRideStatus } from './useRideStatus'

/** "Riding 12:25 · 18 min left on your pass", for screen readers and the compact line. */
function useTimerText(timer: RideTimer): string {
  const { t } = useI18n()
  return `${t.ridingFor(clock(timer.elapsedS))}${timer.leftS === null ? '' : timer.leftS > 0 ? t.leftOnPass(Math.ceil(timer.leftS / 60)) : t.overPass(Math.ceil(-timer.leftS / 60))}`
}

const TONE = {
  ok: { area: 'bg-tint', text: 'text-on-tint', ring: 'text-brand-700 dark:text-brand-400' },
  warn: { area: 'bg-warn-bg', text: 'text-warn', ring: 'text-amber-500' },
  over: { area: 'bg-danger-bg', text: 'text-danger', ring: 'text-red-600 dark:text-red-500' },
}

const R = 50
const AROUND = 2 * Math.PI * R

function TimerCard({ timer, included }: { timer: RideTimer; included: number | null }) {
  const { t } = useI18n()
  const text = useTimerText(timer)
  const tone = TONE[timer.state === 'over' ? 'over' : timer.state === 'warn' ? 'warn' : 'ok']
  const share = included ? Math.min(1, timer.elapsedS / (included * 60)) : 0
  const left = timer.leftS
  return (
    <div className={`flex items-center gap-4 rounded-3xl p-4 ${tone.area}`}>
      <p className="sr-only">{text}</p>
      <svg viewBox="0 0 120 120" className="h-28 w-28 shrink-0" aria-hidden>
        <circle cx="60" cy="60" r={R} fill="none" stroke="currentColor" strokeOpacity="0.14" strokeWidth="10" />
        {share > 0 && (
          <circle cx="60" cy="60" r={R} fill="none" stroke="currentColor" className={tone.ring} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${AROUND * share} ${AROUND}`} transform="rotate(-90 60 60)" style={{ transition: 'stroke-dasharray 1s linear' }} />
        )}
        <text x="60" y={included ? 60 : 69} textAnchor="middle" fontSize={timer.elapsedS >= 3600 ? 21 : 27} fontWeight="800" fill="currentColor" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {clock(timer.elapsedS)}
        </text>
        {included && (
          <text x="60" y="79" textAnchor="middle" fontSize="14" fill="currentColor" opacity="0.75">
            {t.ofIncluded(included)}
          </text>
        )}
      </svg>
      <div className="min-w-0 flex-1" aria-hidden>
        <p className={`text-[1.65rem] font-bold leading-tight ${tone.text}`}>{left === null ? t.riding : left > 0 ? t.minutesLeft(Math.ceil(left / 60)) : t.minutesOver(Math.ceil(-left / 60))}</p>
        {left !== null && <p className="text-sm text-muted">{timer.state === 'over' ? t.extraFees : timer.state === 'warn' ? t.dockSoon : t.noFeesYet}</p>}
      </div>
    </div>
  )
}

/** Walking to the dock (its directions one tap away): the timer waits for the bike. */
function WalkingCard({ plan }: { plan: RidePlan }) {
  const { t } = useI18n()
  const { start, walkToDock } = plan
  return (
    <div className="space-y-3 rounded-3xl bg-tint p-4">
      <div className="flex items-center gap-3">
        <Icon name="walk" size={28} className="shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="text-xl font-bold leading-tight text-on-tint">{start ? t.walkingTo(start.name) : t.rideInProgress}</p>
          <p className="text-sm text-muted">{t.timerStartsNote}</p>
        </div>
        {start && walkToDock && (
          <ButtonLink size="sm" variant="secondary" href={walkToDock.url} aria-label={t.walkToDockAria(start.name, true)} className="shrink-0">
            {t.walk}
          </ButtonLink>
        )}
      </div>
      <Button block size="lg" icon="bike" onClick={() => useRideStore.getState().startRideTimer()}>
        {t.unlockedBike}
      </Button>
    </div>
  )
}

/** The end dock's room, always; when it runs low or fills up, docks nearby that have space. */
function EndDock({ status }: { status: ReturnType<typeof useRideStatus> }) {
  const { endStation, dock, replacements } = status
  const units = useAppStore((s) => s.settings.units)
  const { t, lang } = useI18n()
  if (!endStation) return null
  const n = endStation.status?.docks ?? 0
  const color = dock === 'ok' ? 'text-accent' : dock === 'low' ? 'text-warn' : 'text-danger'
  return (
    <div role={dock === 'ok' ? undefined : 'alert'} className={`rounded-2xl px-4 py-3 ${dock === 'ok' ? 'bg-card' : dock === 'low' ? 'bg-warn-bg' : 'bg-danger-bg'}`}>
      <div className="flex items-center gap-4">
        <span className={`min-w-9 text-center text-3xl font-bold leading-none ${color}`}>
          <LiveCount n={n} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm leading-tight text-muted">{t.docksAtEnd(n)}</span>
          <span className="block truncate font-semibold">{endStation.name}</span>
        </span>
      </div>
      {dock !== 'ok' && (
        <div className="mt-2 space-y-2 border-t border-ink/10 pt-2 text-sm">
          <p className={`font-semibold ${color}`}>{dock === 'full' ? t.endDockFull(endStation.name) : t.endDockLow(endStation.name, n)}</p>
          {replacements.length > 0 ? (
            <ul className="space-y-1.5">
              {replacements.map(({ station, meters }) => (
                <li key={station.id} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">{t.replacement(station.name, station.status?.docks ?? 0, formatDistance(meters, units, lang))}</span>
                  <ButtonLink size="sm" href={directionsFromHereUrl(station.coord, 'bicycling')} className="shrink-0">
                    {t.rideThere}
                  </ButtonLink>
                </li>
              ))}
            </ul>
          ) : (
            <p>{t.noOtherDocks}</p>
          )}
        </div>
      )}
    </div>
  )
}

/** The next Google Maps link (or the last one again), and the walk once the rides are opened. */
function NextLinks({ plan }: { plan: RidePlan }) {
  const { openedParts, walkOpened } = useRideStore(useShallow((s) => ({ openedParts: s.openedParts, walkOpened: s.walkToDockOpened })))
  const nearest = useNearestOpenDock()
  const { t } = useI18n()
  const { rideParts, walkLink, nextPart } = plan
  const i = nextPart ?? rideParts.length - 1
  const part = rideParts[i]
  const opened = openedParts.includes(i)
  const many = rideParts.length > 1
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {part && (
          <ButtonLink size="nav" icon={opened ? 'check' : 'external'} href={part.url} onClick={() => openPart(plan, i)} aria-label={t.partAria(many ? t.partN(i + 1) : t.openInGoogleMaps, part.endLabel, opened)}>
            <span className="truncate">{nextPart !== null && many ? t.openRide(nextPart + 1) : t.googleMaps}</span>
          </ButtonLink>
        )}
        <Button size="nav" variant="tonal" icon="dock" disabled={nearest.finding} onClick={nearest.find} className={part ? '' : 'col-span-2'}>
          <span className="truncate">{nearest.finding ? t.findingYou : t.nearestDockShort}</span>
        </Button>
      </div>
      {nearest.message && (
        <p role="status" className="text-sm text-warn">
          {nearest.message}
        </p>
      )}
      {many && nextPart !== null && openedParts.length > 0 && <p className="text-sm text-muted">{t.nextPart(nextPart + 1, part?.endLabel ?? null)}</p>}
      {walkLink && nextPart === null && (openedParts.length > 0 || walkOpened) && (
        <ButtonLink size="lg" variant="secondary" icon="walk" href={walkLink.url} onClick={() => useRideStore.getState().finishPlan()} aria-label={t.walkToDestinationAria} className="w-full">
          {t.walk}
        </ButtonLink>
      )}
    </div>
  )
}

/**
 * "I re-docked": the rider docked at a dock the plan didn't stop at and took a bike again (a new BCycle ride). Only the
 * timer restarts — and its alerts with it, which follow the timer's start; the plan, its opened links and the trip stay.
 * Undo for a moment, since a stray tap would lose the ride time. "End ride" asks for a second tap.
 */
function RideActions({ timerRunning }: { timerRunning: boolean }) {
  const [undo, setUndo] = useState<{ previous: number; until: number } | null>(null)
  const [ending, setEnding] = useState(false)
  const now = useNow(1000, undo !== null)
  const { t } = useI18n()
  useEffect(() => {
    if (!ending) return
    const id = setTimeout(() => setEnding(false), UI.endRideConfirmMs)
    return () => clearTimeout(id)
  }, [ending])
  return (
    <div className="space-y-2">
      {undo && now < undo.until && (
        <p role="status" className="flex min-h-11 items-center gap-2 text-sm">
          <Icon name="check" size={18} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1">{t.timerRestarted}</span>
          <TextButton
            onClick={() => {
              useRideStore.getState().undoRedock(undo.previous)
              setUndo(null)
            }}
          >
            {t.undo}
          </TextButton>
        </p>
      )}
      <div className="grid auto-cols-fr grid-flow-col gap-2">
        {timerRunning && !(undo && now < undo.until) && (
          <Button
            size="lg"
            variant="secondary"
            aria-label={t.redockedAlongWay}
            onClick={() => {
              const previous = useRideStore.getState().redockAlongWay()
              if (previous !== null) setUndo({ previous, until: Date.now() + RIDE.redockUndoSeconds * 1000 })
            }}
          >
            {t.reDocked}
          </Button>
        )}
        <Button size="lg" variant={ending ? 'danger' : 'dangerQuiet'} onClick={() => (ending ? useRideStore.getState().endRide() : setEnding(true))}>
          {ending ? t.tapAgainToEnd : t.endRide}
        </Button>
      </div>
    </div>
  )
}

export function RideMode({ plan }: { plan: RidePlan }) {
  const status = useRideStatus(plan)
  const { t } = useI18n()
  const { timer } = status
  return (
    <section aria-label={t.rideInProgress} className="space-y-3 px-4 pb-4">
      <PanelHeader title={t.yourRide} onBack={() => useAppStore.getState().setPanel('browse')}>
        <TextButton onClick={() => useRideUi.getState().setFullPlan(true)}>{t.fullPlan}</TextButton>
      </PanelHeader>
      <LegIndicator />
      <LegCompleteCard />
      {timer ? <TimerCard timer={timer} included={plan.includedMinutes} /> : <WalkingCard plan={plan} />}
      <EndDock status={status} />
      <NextLinks plan={plan} />
      <RideActions timerRunning={timer !== null} />
      <AlertsHelp />
    </section>
  )
}

/** The ride in one line, over the plan: while it is being looked at, or planned on a bike the rider already has. */
export function RideStrip({ plan, onBack }: { plan: RidePlan; onBack: (() => void) | null }) {
  const status = useRideStatus(plan)
  const { t } = useI18n()
  if (!status.active) return null
  return (
    <section aria-label={t.rideInProgress} className="space-y-2 rounded-2xl bg-tint p-3.5">
      <RideStripLine status={status} plan={plan} onBack={onBack} />
      {!onBack && (
        <>
          <EndDock status={status} />
          <RideActions timerRunning={status.timer !== null} />
          <AlertsHelp />
        </>
      )}
    </section>
  )
}

function RideStripLine({ status, plan, onBack }: { status: ReturnType<typeof useRideStatus>; plan: RidePlan; onBack: (() => void) | null }) {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-2">
      <Icon name="clock" size={20} className="shrink-0 text-accent" />
      <p className="min-w-0 flex-1 font-semibold leading-snug text-on-tint">{status.timer ? <TimerText timer={status.timer} /> : plan.start ? t.walkingTo(plan.start.name) : t.rideInProgress}</p>
      {onBack && (
        <TextButton className="-mr-1.5 shrink-0" onClick={onBack}>
          {t.backToRide}
        </TextButton>
      )}
    </div>
  )
}

function TimerText({ timer }: { timer: RideTimer }) {
  return <>{useTimerText(timer)}</>
}

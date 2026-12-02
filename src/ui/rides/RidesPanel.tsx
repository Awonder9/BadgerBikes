// "Your rides": the rides recorded on this device, their weekly / monthly / yearly reviews (ReviewStory), backing them
// up to an account (BackupCard), and sending a ride to Strava. Its own lazily loaded chunk, like the planner.
import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { HISTORY, STRAVA } from '../../config'
import { useMeta } from '../../data/hooks'
import { useHistoryStore } from '../../history/historyStore'
import { useAccountStore } from '../../account/accountStore'
import { AccountNotice, BackupCard } from '../account/BackupCard'
import { buildReview, nextPeriod, periodContaining, previousPeriod, ridesIn, type Period, type PeriodKind } from '../../history/review'
import { rideSecondsOf, type RideRecord } from '../../history/rides'
import { defaultElapsedS, disconnectStrava, sendToStrava, stravaConnectUrl, useStravaStore } from '../../history/strava'
import { useI18n } from '../../i18n/useT'
import { LANG_TAGS } from '../../i18n/lang'
import { formatDistance, formatDuration } from '../../lib/format'
import { toAppError } from '../../lib/errors'
import { dayKey } from '../../lib/usage'
import { useAppStore } from '../../store/appStore'
import { Button, Segmented, TextButton } from '../primitives/Button'
import { Switch } from '../primitives/Field'
import { Icon } from '../primitives/Icon'
import { Spinner } from '../primitives/Spinner'
import { shareOrigin } from '../platform'
import { PanelHeader } from '../browse/PanelHeader'
import { ReviewStory } from './ReviewStory'
import { RouteThumb } from './RouteArt'
import { periodLabel, deviceTimeZone } from './labels'

export function RidesPanel() {
  const rides = useHistoryStore((s) => s.rides)
  const units = useAppStore((s) => s.settings.units)
  const { t } = useI18n()
  const [story, setStory] = useState<Period | null>(null)
  const finished = rides.filter((r) => r.endedAtMs !== null)
  return (
    <section aria-label={t.rides.title} className="space-y-4 px-4 pb-6">
      <PanelHeader title={t.rides.title} onBack={() => useAppStore.getState().setPanel('browse')} />
      <StravaNotice />
      <AccountNotice />
      <Reviews onPlay={setStory} />
      <BackupCard />
      <StravaConnection />
      <div className="space-y-2">
        <h3 className="text-base font-semibold">{t.rides.history}</h3>
        {finished.length === 0 ? <p className="text-sm text-muted">{t.rides.empty}</p> : <RideList rides={finished} units={units} />}
      </div>
      <HistorySettings count={finished.length} />
      {story && <ReviewStory period={story} onClose={() => setStory(null)} />}
    </section>
  )
}

/** The result of coming back from Strava's connect page, once. */
function StravaNotice() {
  const { notice } = useStravaStore(useShallow((s) => ({ notice: s.notice })))
  const { t } = useI18n()
  if (!notice) return null
  return (
    <p role="status" className={`flex items-start gap-2 rounded-2xl p-3.5 text-sm ${notice === 'connected' ? 'bg-tint' : 'bg-warn-bg text-warn'}`}>
      <span className="flex-1">{t.strava.connectResult[notice]}</span>
      <button type="button" aria-label={t.dismiss} className="min-h-6 shrink-0" onClick={() => useStravaStore.setState({ notice: null })}>
        <Icon name="close" size={16} />
      </button>
    </p>
  )
}

/** "16 h 41 min" and "16 小时 41 分钟" keep to one line (a Chinese character is about two letters wide). */
function statSize(value: string): string {
  const letters = [...value].reduce((n, c) => n + (c > '\u2e7f' ? 2 : 1), 0)
  return letters > 12 ? 'text-base' : letters > 8 ? 'text-lg' : 'text-2xl'
}

/** Week / month / year, a period to step through, its totals, and "Play" for the story. */
function Reviews({ onPlay }: { onPlay: (p: Period) => void }) {
  const rides = useHistoryStore((s) => s.rides)
  const units = useAppStore((s) => s.settings.units)
  const { t, lang } = useI18n()
  const tz = deviceTimeZone()
  const [kind, setKind] = useState<PeriodKind>('month')
  const [today] = useState(() => dayKey(Date.now(), tz))
  // The latest period there is something to see in (on the 1st of a month, this one is still empty).
  const latest = (k: PeriodKind) => {
    const now = periodContaining(k, today)
    const newest = rides.find((r) => r.endedAtMs !== null)
    return newest && ridesIn(rides, now, tz).length === 0 ? periodContaining(k, dayKey(newest.startedAtMs, tz)) : now
  }
  const [period, setPeriod] = useState<Period>(() => latest('month'))
  const review = useMemo(() => buildReview(rides, period, tz), [rides, period, tz])
  const isCurrent = period.last >= today
  const pick = (k: PeriodKind) => {
    setKind(k)
    setPeriod(latest(k))
  }
  return (
    <section aria-label={t.rides.reviews} className="space-y-3 rounded-3xl bg-gradient-to-br from-brand-700 to-brand-900 p-4 text-white">
      <Segmented onBrand label={t.rides.reviews} value={kind} options={(['week', 'month', 'year'] as const).map((k) => ({ value: k, label: t.rides.periodKind[k] }))} onChange={pick} />
      <div className="flex items-center gap-2">
        <button type="button" aria-label={t.rides.previous} onClick={() => setPeriod(previousPeriod(period))} className="flex min-h-11 min-w-11 items-center justify-center rounded-full active:bg-white/15">
          <Icon name="back" size={22} />
        </button>
        <p className="flex-1 text-center font-semibold">{periodLabel(period, lang, t)}</p>
        <button type="button" aria-label={t.rides.next} disabled={isCurrent} onClick={() => setPeriod(nextPeriod(period))} className="flex min-h-11 min-w-11 items-center justify-center rounded-full active:bg-white/15 disabled:opacity-30">
          <Icon name="chevronRight" size={22} />
        </button>
      </div>
      <dl className="grid grid-cols-[1fr_1fr_1.35fr] gap-2 text-center">
        {(
          [
            [t.rides.ridesLabel, String(review.rides)],
            [t.rides.distanceLabel, review.rides ? formatDistance(review.meters, units, lang) : t.rides.none],
            [t.rides.timeLabel, review.rides ? formatDuration(review.seconds, lang) : t.rides.none],
          ] as const
        ).map(([name, value]) => (
          <div key={name}>
            <dt className="text-sm text-white/85">{name}</dt>
            <dd className={`whitespace-nowrap font-bold leading-8 tabular-nums ${statSize(value)}`}>{value}</dd>
          </div>
        ))}
      </dl>
      <Button
        block
        size="lg"
        variant="inverse"
        icon={review.rides === 0 ? undefined : 'sparkle'}
        disabled={review.rides === 0}
        onClick={() => {
          useHistoryStore.getState().markSeen(period.key)
          onPlay(period)
        }}
      >
        {review.rides === 0 ? t.rides.noRidesInPeriod : t.rides.playReview(t.rides.periodKind[period.kind])}
      </Button>
    </section>
  )
}

function StravaConnection() {
  const clientId = useMeta()?.stravaClientId ?? null
  const auth = useStravaStore((s) => s.auth)
  const { t } = useI18n()
  if (!clientId) return null
  return (
    <section aria-label="Strava" className="flex items-center gap-3 rounded-2xl bg-card p-4">
      <span className="min-w-0 flex-1 text-sm">
        <span className="block font-semibold">Strava</span>
        <span className="block text-muted">{auth ? t.strava.connectedAs(auth.athleteName) : t.strava.connectHelp}</span>
      </span>
      {auth ? (
        <TextButton className="shrink-0" onClick={() => void disconnectStrava()}>
          {t.strava.disconnect}
        </TextButton>
      ) : (
        // Strava's brand guidelines: "Connect with Strava", in Strava orange, linking to its authorize page.
        <a
          href="#strava"
          onClick={(e) => {
            e.preventDefault()
            window.location.assign(stravaConnectUrl(clientId, shareOrigin()))
          }}
          className="flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm font-bold text-white"
          style={{ background: STRAVA.brandColor }}
        >
          {t.strava.connect}
        </a>
      )}
    </section>
  )
}

/** Whether rides are recorded on this device, and deleting all of them (they hold where and when the rider rode). */
function HistorySettings({ count }: { count: number }) {
  const recording = useHistoryStore((s) => s.recording)
  const strava = !!useMeta()?.stravaClientId
  const backedUp = useAccountStore((s) => !!s.session)
  const { t } = useI18n()
  const [confirming, setConfirming] = useState(false)
  return (
    <section aria-label={t.rides.recordRides} className="space-y-2 rounded-2xl bg-card p-4">
      <label className="flex min-h-11 items-center gap-3">
        <span className="min-w-0 flex-1 font-medium">
          {t.rides.recordRides}
          <span className="block text-sm font-normal text-muted">{backedUp ? t.rides.backedUp : t.rides.deviceOnly(strava)}</span>
        </span>
        <Switch checked={recording} onChange={(e) => useHistoryStore.getState().setRecording(e.target.checked)} />
      </label>
      {confirming ? (
        <div role="group" aria-label={t.rides.deleteAll} className="space-y-2">
          <p className="text-sm">{backedUp ? t.rides.deleteAllConfirmBackup(count) : t.rides.deleteAllConfirm(count)}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                useHistoryStore.getState().clear()
                setConfirming(false)
              }}
            >
              {t.rides.deleteAll}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setConfirming(false)}>
              {t.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <TextButton tone="danger" className="-ml-2" disabled={count === 0} onClick={() => setConfirming(true)}>
          {t.rides.deleteAll}
        </TextButton>
      )}
    </section>
  )
}

function RideList({ rides, units }: { rides: RideRecord[]; units: 'imperial' | 'metric' }) {
  const { t, lang } = useI18n()
  const [open, setOpen] = useState<string | null>(null)
  // A page at a time: a long history (HISTORY.maxRides) is kept, and every ride in it can be opened and deleted.
  const [shown, setShown] = useState<number>(HISTORY.listPageSize)
  const day = new Intl.DateTimeFormat(LANG_TAGS[lang], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const more = Math.min(HISTORY.listPageSize, rides.length - shown)
  return (
    <>
      <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-card">
        {rides.slice(0, shown).map((r) => (
          <li key={r.id}>
            <RideRow ride={r} when={day.format(r.startedAtMs)} units={units} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} />
          </li>
        ))}
      </ul>
      {more > 0 && (
        <Button block size="sm" variant="secondary" onClick={() => setShown(shown + HISTORY.listPageSize)}>
          {t.rides.showMore(more)}
        </Button>
      )}
    </>
  )
}

function RideRow({ ride, when, units, open, onToggle }: { ride: RideRecord; when: string; units: 'imperial' | 'metric'; open: boolean; onToggle: () => void }) {
  const { t, lang } = useI18n()
  const secs = rideSecondsOf(ride)
  return (
    <>
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-16 w-full items-center gap-3 px-3 py-2 text-left transition-colors active:bg-field">
        <RouteThumb line={ride.line} loop={ride.kind === 'loop'} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{ride.kind === 'loop' ? t.rides.loopFrom(ride.startName) : t.rides.fromTo(ride.startName, ride.endName)}</span>
          <span className="block truncate text-sm text-muted">{when}</span>
          <span className="block text-sm tabular-nums">
            {formatDistance(ride.meters, units, lang)} · {ride.endEstimated ? '~' : ''}
            {formatDuration(secs, lang)}
          </span>
        </span>
        {ride.stravaActivityId && (
          <span className="shrink-0 text-xs font-bold" style={{ color: STRAVA.brandColor }}>
            Strava ✓
          </span>
        )}
        <Icon name="chevronDown" size={18} className={`shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <RideDetails ride={ride} units={units} />}
    </>
  )
}

function RideDetails({ ride, units }: { ride: RideRecord; units: 'imperial' | 'metric' }) {
  const { t, lang } = useI18n()
  const backedUp = useAccountStore((s) => !!s.session)
  const [minutes, setMinutes] = useState(() => Math.round(defaultElapsedS(ride) / 60))
  // A stray tap must not lose a ride: deleting asks first.
  const [confirmDelete, setConfirmDelete] = useState(false)
  const fix = () => {
    const m = Math.min(12 * 60, Math.max(1, Math.round(minutes)))
    useHistoryStore.getState().update(ride.id, { endedAtMs: ride.startedAtMs + m * 60_000, endEstimated: false })
  }
  return (
    <div className="animate-panel-in space-y-3 px-4 pb-4 pt-1 text-sm">
      {ride.destName && ride.kind === 'ride' && <p>{t.rides.goingTo(ride.destName)}</p>}
      {ride.highlights.length > 0 && <p>{t.rides.passed(ride.highlights.join(' · '))}</p>}
      {ride.climbM !== null && <p>{t.rides.climb(formatDistance(ride.climbM, units, lang))}</p>}
      <label className="flex flex-wrap items-center gap-2">
        <span>{ride.endEstimated ? t.rides.estimatedTime : t.rides.rideTime}</span>
        <input type="number" inputMode="numeric" min={1} max={720} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className="min-h-11 w-20 rounded-xl bg-field px-3 text-base" />
        <span>{t.rides.minutesWord}</span>
        {Math.round(rideSecondsOf(ride) / 60) !== minutes && (
          <Button size="sm" variant="tonal" onClick={fix}>
            {t.rides.saveTime}
          </Button>
        )}
      </label>
      <SendToStrava ride={ride} />
      {confirmDelete ? (
        <div role="group" aria-label={t.rides.deleteRide} className="flex flex-wrap items-center gap-2">
          <span className="w-full">{backedUp ? t.rides.deleteRideConfirmBackup : t.rides.deleteRideConfirm}</span>
          <Button size="sm" variant="danger" onClick={() => useHistoryStore.getState().remove(ride.id)}>
            {t.rides.confirmDelete}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setConfirmDelete(false)}>
            {t.cancel}
          </Button>
        </div>
      ) : (
        <TextButton tone="danger" className="-ml-2" onClick={() => setConfirmDelete(true)}>
          {t.rides.deleteRide}
        </TextButton>
      )}
    </div>
  )
}

function SendToStrava({ ride }: { ride: RideRecord }) {
  const clientId = useMeta()?.stravaClientId ?? null
  const auth = useStravaStore((s) => s.auth)
  const { t, lang } = useI18n()
  const [name, setName] = useState(() => (ride.kind === 'loop' ? t.strava.loopName(ride.startName) : t.strava.rideName(ride.startName, ride.endName)))
  const [commute, setCommute] = useState(false)
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'sending' } | { kind: 'error'; message: string }>({ kind: 'idle' })
  // When the ride's details were opened (whether its time has ended yet; reopening them looks again).
  const [openedAtMs] = useState(() => Date.now())
  if (!clientId) return null
  if (ride.stravaActivityId) {
    return (
      // Strava's guidelines: "View on Strava", bold, in Strava orange.
      <a href={`${STRAVA.activityUrl}${ride.stravaActivityId}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-bold underline" style={{ color: STRAVA.brandColor }}>
        {t.strava.view}
      </a>
    )
  }
  if (!auth) return <p className="text-muted">{t.strava.connectFirst}</p>
  if (!ride.line) return <p className="text-muted">{t.strava.noLine}</p>
  // An estimated end still ahead (the app reopened mid-ride, after the plan was gone): its track would end in the future.
  if (ride.endedAtMs !== null && ride.endedAtMs > openedAtMs) return <p className="text-muted">{t.strava.notOverYet}</p>
  const send = async () => {
    setState({ kind: 'sending' })
    try {
      await sendToStrava(ride, { name: name.trim() || t.strava.rideName(ride.startName, ride.endName), description: '', elapsedS: defaultElapsedS(ride), commute, lang })
      setState({ kind: 'idle' })
    } catch (e) {
      const code = toAppError(e).code
      setState({ kind: 'error', message: code === 'unauthorized' ? t.strava.reconnect : code === 'timeout' ? t.strava.slow : code === 'rate_limited' ? t.strava.busy : t.strava.failed })
    }
  }
  return (
    <div className="space-y-2 rounded-2xl bg-field p-4">
      <label className="block space-y-1">
        <span className="font-medium">{t.strava.activityName}</span>
        <input value={name} maxLength={STRAVA.maxNameLength} onChange={(e) => setName(e.target.value)} className="min-h-11 w-full rounded-xl bg-raised px-3 text-base" />
      </label>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" className="h-5 w-5" checked={commute} onChange={(e) => setCommute(e.target.checked)} />
        {t.strava.commute}
      </label>
      <p className="text-sm text-muted">{t.strava.plannedNote}</p>
      {ride.endEstimated && <p className="text-sm text-warn">{t.strava.estimatedWarning}</p>}
      <button
        type="button"
        disabled={state.kind === 'sending'}
        onClick={() => void send()}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl font-bold text-white disabled:opacity-60"
        style={{ background: STRAVA.brandColor }}
      >
        {state.kind === 'sending' ? <Spinner /> : <Icon name="share" size={18} />} {state.kind === 'sending' ? t.strava.sending : t.strava.send}
      </button>
      {state.kind === 'error' && <p role="alert" className="text-danger">{state.message}</p>}
    </div>
  )
}

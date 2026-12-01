// A period's review as full-screen story cards ("your year in rides"), each with its own picture: tap the right side for
// the next card, the left for the one before; cards advance on their own (HISTORY.storyCardMs) unless held. Cards
// without data are skipped. Everything shown comes from the rides on this device (src/history/review.ts), and so does the
// picture it can be shared as.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { HISTORY } from '../../config'
import { useHistoryStore } from '../../history/historyStore'
import { decodeLine } from '../../history/rides'
import { buildReview, ridesIn, type Period, type Persona, type Review } from '../../history/review'
import { rideLines } from '../../history/routeArt'
import { useI18n } from '../../i18n/useT'
import { formatDistance, formatDuration } from '../../lib/format'
import { useAppStore } from '../../store/appStore'
import type { LngLat } from '../../types'
import { Button } from '../primitives/Button'
import { Icon, type IconName } from '../primitives/Icon'
import { shareImageFile, shareText } from '../../native/share'
import { openOverlay } from '../layout/backButton'
import { isNativeApp } from '../platform'
import { deviceTimeZone, monthInitial, periodLabel, weekdayName } from './labels'
import { RouteArt } from './RouteArt'
import { drawReviewImage, toBase64 } from './shareImage'

interface Card {
  key: string
  bg: string
  body: ReactNode
}

export function ReviewStory({ period, onClose }: { period: Period; onClose: () => void }) {
  const rides = useHistoryStore((s) => s.rides)
  const units = useAppStore((s) => s.settings.units)
  const { t, lang } = useI18n()
  const review = useMemo(() => buildReview(rides, period, deviceTimeZone()), [rides, period])
  const inPeriod = useMemo(() => ridesIn(rides, period, deviceTimeZone()), [rides, period])
  const lines = useMemo(() => rideLines(inPeriod), [inPeriod])
  const loopLines = useMemo(() => rideLines(inPeriod.filter((r) => r.kind === 'loop')), [inPeriod])
  const cards = useMemo(() => storyCards(review, lines, loopLines, units, lang, t), [review, lines, loopLines, units, lang, t])
  const [i, setI] = useState(0)
  const [held, setHeld] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  /** When the current press began: a long press only pauses the story. */
  const downAt = useRef(0)
  const last = cards.length - 1

  // Focus moves into the story, and back to where it was (the Play button) when it closes.
  useEffect(() => {
    const before = document.activeElement
    closeRef.current?.focus()
    return () => {
      if (before instanceof HTMLElement) before.focus()
    }
  }, [])
  // Android's back button closes the story first, not the panel under it.
  useEffect(() => openOverlay(onClose), [onClose])
  useEffect(() => {
    if (held || i >= last) return
    const id = setTimeout(() => setI((n) => Math.min(last, n + 1)), HISTORY.storyCardMs)
    return () => clearTimeout(id)
  }, [i, held, last])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') setI((n) => Math.min(last, n + 1))
      if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [last, onClose])

  // The cards can change under an open story (a ride recorded meanwhile): never past the last.
  const card = cards[Math.min(i, last)]!
  // On the page itself, not inside the panel: the panel's stacking context would leave the ride and offline banners
  // and notices (drawn above the panel) on top of this full-screen story.
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={t.review.title(periodLabel(period, lang, t))} className={`fixed inset-0 z-50 flex flex-col overflow-hidden text-white transition-colors duration-500 ${card.bg}`}>
      <div className="flex gap-1 px-3 pt-[calc(0.75rem+env(safe-area-inset-top))]" aria-hidden>
        {cards.map((c, n) => (
          <span key={c.key} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
            <span className={`block h-full bg-white ${n < i ? 'w-full' : n === i && !held && i < last ? 'story-progress' : n === i && i === last ? 'w-full' : 'w-0'}`} style={n === i ? { animationDuration: `${HISTORY.storyCardMs}ms` } : undefined} />
          </span>
        ))}
      </div>
      <div className="flex items-center justify-between px-3 pt-2">
        <p className="text-sm font-semibold text-white/90">{periodLabel(period, lang, t)}</p>
        <button ref={closeRef} type="button" aria-label={t.close} onClick={onClose} className="flex min-h-11 min-w-11 items-center justify-center rounded-full focus-visible:outline-white">
          <Icon name="close" size={24} />
        </button>
      </div>
      <div
        className="relative flex flex-1 select-none flex-col items-center justify-center px-8 pb-[calc(2rem+env(safe-area-inset-bottom))] text-center"
        onPointerDown={() => {
          downAt.current = Date.now()
          setHeld(true)
        }}
        onPointerUp={(e) => {
          setHeld(false)
          // Holding paused the story; letting go resumes it on the same card. A tap steps back or forward.
          if (Date.now() - downAt.current > HISTORY.storyTapMaxMs) return
          const r = e.currentTarget.getBoundingClientRect()
          setI((n) => (e.clientX - r.left < r.width / 3 ? Math.max(0, n - 1) : Math.min(last, n + 1)))
        }}
        onPointerCancel={() => setHeld(false)}
      >
        <div key={card.key} className="story-card w-full max-w-md space-y-5" aria-live="polite">
          {card.body}
        </div>
      </div>
      {i === last && (
        <div className="flex justify-center gap-2 px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          <ShareReview review={review} lines={lines} units={units} />
          <Button size="lg" variant="glass" icon="refresh" onClick={() => setI(0)}>
            {t.review.replay}
          </Button>
        </div>
      )}
    </div>,
    document.body,
  )
}

const Big = ({ children }: { children: ReactNode }) => <p className="text-6xl font-black leading-none tracking-tight">{children}</p>
const Line = ({ children }: { children: ReactNode }) => <p className="text-2xl font-bold leading-snug">{children}</p>
const Small = ({ children }: { children: ReactNode }) => <p className="text-base text-white/90">{children}</p>

/** Rides per day (week, month) or month (year): a little bar chart. */
function Bars({ buckets, labels }: { buckets: number[]; labels?: string[] }) {
  const max = Math.max(1, ...buckets)
  return (
    <div className="mx-auto flex h-40 w-full max-w-xs items-end gap-1" aria-hidden>
      {buckets.map((b, n) => (
        <div key={n} className="flex flex-1 flex-col items-center gap-1">
          <div className="w-full rounded-t bg-white/90" style={{ height: `${Math.max(b ? 10 : 2, (b / max) * 132)}px`, opacity: b ? 1 : 0.35 }} />
          {labels && <span className="text-xs text-white/80">{labels[n]}</span>}
        </div>
      ))}
    </div>
  )
}

/** The docks rides began at most, as ranked bars. */
function Ranked({ items }: { items: ReadonlyArray<{ name: string; count: number }> }) {
  const max = Math.max(1, ...items.map((x) => x.count))
  return (
    <ol className="space-y-3 text-left">
      {items.map((x) => (
        <li key={x.name}>
          <span className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate font-semibold">{x.name}</span>
            <span className="shrink-0 font-bold tabular-nums">{x.count}</span>
          </span>
          <span className="mt-1 block h-2.5 rounded-full bg-white/20">
            <span className="block h-full rounded-full bg-white" style={{ width: `${(x.count / max) * 100}%` }} />
          </span>
        </li>
      ))}
    </ol>
  )
}

const RING = 2 * Math.PI * 52

/** A share of a whole, as a ring around its percentage. */
function Ring({ share }: { share: number }) {
  return (
    <svg viewBox="0 0 120 120" className="mx-auto h-48 w-48" role="img" aria-label={`${Math.round(share * 100)}%`}>
      <circle cx="60" cy="60" r="52" fill="none" stroke="white" strokeOpacity="0.22" strokeWidth="11" />
      {share > 0 && <circle cx="60" cy="60" r="52" fill="none" stroke="white" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${RING * share} ${RING}`} transform="rotate(-90 60 60)" />}
      <text x="60" y="72" textAnchor="middle" fontSize="33" fontWeight="900" fill="white">
        {Math.round(share * 100)}%
      </text>
    </svg>
  )
}

/** Rides by the hour they started, around a 24-hour clock (midnight on top). */
function HoursDial({ hours }: { hours: readonly number[] }) {
  const max = Math.max(1, ...hours)
  return (
    <svg viewBox="0 0 200 200" className="mx-auto h-56 w-56" aria-hidden>
      {hours.map((n, h) => {
        const a = (h / 24) * 2 * Math.PI - Math.PI / 2
        const [x, y] = [Math.cos(a), Math.sin(a)]
        const out = 46 + (n / max) * 40
        return <line key={h} x1={100 + x * 40} y1={100 + y * 40} x2={100 + x * Math.max(out, 42)} y2={100 + y * Math.max(out, 42)} stroke="white" strokeOpacity={n ? 1 : 0.3} strokeWidth="7" strokeLinecap="round" />
      })}
      {(['0', '6', '12', '18'] as const).map((label, i) => {
        const a = (i / 4) * 2 * Math.PI - Math.PI / 2
        return (
          <text key={label} x={100 + Math.cos(a) * 24} y={104 + Math.sin(a) * 24} textAnchor="middle" fontSize="12" fontWeight="600" fill="white" fillOpacity="0.85">
            {label}
          </text>
        )
      })}
    </svg>
  )
}

/** One leaf per kilogram (per several, when there are many). */
function Leaves({ kg }: { kg: number }) {
  const per = Math.max(1, Math.ceil(kg / 40))
  const n = Math.max(1, Math.round(kg / per))
  return (
    <div className="mx-auto flex max-w-xs flex-wrap justify-center gap-1.5" aria-hidden>
      {Array.from({ length: Math.min(40, n) }, (_, i) => (
        <Icon key={i} name="leaf" size={26} strokeWidth={2.2} />
      ))}
    </div>
  )
}

const PERSONA_ICON: Record<Persona, IconName> = { trailblazer: 'map', explorer: 'pin', commuter: 'work', earlyBird: 'sun', nightOwl: 'moon', weekendWarrior: 'star', loopLover: 'loop', steady: 'bike' }

type T = ReturnType<typeof useI18n>['t']

function storyCards(r: Review, lines: LngLat[][], loopLines: LngLat[][], units: 'imperial' | 'metric', lang: ReturnType<typeof useI18n>['lang'], t: T): Card[] {
  const dist = (m: number) => formatDistance(m, units, lang)
  const label = t.rides.periodKind[r.period.kind]
  const longest = r.longest ? decodeLine(r.longest.line) : null
  const cards: Card[] = [
    {
      key: 'intro',
      bg: 'bg-gradient-to-br from-brand-700 via-brand-800 to-slate-900',
      body: (
        <>
          {lines.length > 0 ? <RouteArt lines={lines} w={340} h={300} width={3} opacity={lines.length > 12 ? 0.35 : 0.6} className="mx-auto w-full max-w-sm" /> : <Icon name="sparkle" size={56} className="mx-auto" />}
          <Line>{t.review.intro(label)}</Line>
          <Small>{t.review.introSub}</Small>
        </>
      ),
    },
    {
      key: 'totals',
      bg: 'bg-gradient-to-br from-brand-600 to-brand-900',
      body: (
        <>
          <Small>{t.review.youRode}</Small>
          <Big>{dist(r.meters)}</Big>
          <Line>{t.review.ridesAndTime(r.rides, formatDuration(r.seconds, lang))}</Line>
          <Bars buckets={r.buckets} labels={r.period.kind === 'year' ? r.buckets.map((_, m) => monthInitial(m, lang)) : undefined} />
          {r.vsPrevious !== null && Math.abs(r.vsPrevious) >= 0.05 && <Small>{t.review.vsPrevious(Math.round(r.vsPrevious * 100), label)}</Small>}
        </>
      ),
    },
  ]
  if (lines.length > 1)
    cards.push({
      key: 'map',
      bg: 'bg-gradient-to-br from-slate-800 to-slate-950',
      body: (
        <>
          <Line>{t.review.map}</Line>
          <RouteArt lines={lines} w={340} h={380} width={lines.length > 20 ? 2.5 : 3.5} opacity={lines.length > 20 ? 0.45 : 0.75} className="mx-auto w-full max-w-sm text-brand-300" />
          <Small>{t.review.mapSub(lines.length)}</Small>
        </>
      ),
    })
  if (r.topStart)
    cards.push({
      key: 'docks',
      bg: 'bg-gradient-to-br from-indigo-600 to-violet-900',
      body: (
        <>
          <Small>{t.review.favoriteDock}</Small>
          <Line>{r.topStart.name}</Line>
          {r.starts.length > 1 ? <Ranked items={r.starts} /> : <Small>{t.review.timesFrom(r.topStart.count)}</Small>}
          {r.topRoute && <Small>{t.review.topRoute(r.topRoute.from, r.topRoute.to, r.topRoute.count)}</Small>}
          {r.docks > 2 && <Small>{t.review.docksVisited(r.docks)}</Small>}
        </>
      ),
    })
  if (r.trailShare !== null)
    cards.push({
      key: 'trails',
      bg: 'bg-gradient-to-br from-emerald-700 to-green-950',
      body: (
        <>
          <Ring share={r.trailShare} />
          <Small>{t.review.onTrails}</Small>
          <Line>{t.review.trailDistance(dist(r.trailMeters))}</Line>
          {r.climbM >= 10 && <Small>{t.review.climbed(units === 'imperial' ? `${Math.round(r.climbM * 3.28084).toLocaleString(lang)} ft` : `${Math.round(r.climbM).toLocaleString(lang)} m`)}</Small>}
        </>
      ),
    })
  if (r.longest)
    cards.push({
      key: 'longest',
      bg: 'bg-gradient-to-br from-orange-700 to-rose-900',
      body: (
        <>
          <Small>{t.review.longest}</Small>
          <Big>{dist(r.longest.meters)}</Big>
          {longest && <RouteArt lines={[longest]} w={320} h={240} width={5} className="mx-auto w-full max-w-xs" />}
          <Line>{r.longest.kind === 'loop' ? t.rides.loopFrom(r.longest.startName) : t.rides.fromTo(r.longest.startName, r.longest.endName)}</Line>
        </>
      ),
    })
  if (r.timeOfDay && r.busiestWeekday !== null)
    cards.push({
      key: 'habits',
      bg: 'bg-gradient-to-br from-sky-700 to-blue-950',
      body: (
        <>
          <Small>{t.review.habits}</Small>
          <Line>{t.review.timeOfDay[r.timeOfDay]}</Line>
          <HoursDial hours={r.hours} />
          <Small>{t.review.busiestDay(weekdayName(r.busiestWeekday, lang))}</Small>
          {r.longestStreak >= 2 && <Small>{t.review.streak(r.longestStreak)}</Small>}
        </>
      ),
    })
  if (r.loops > 0)
    cards.push({
      key: 'loops',
      bg: 'bg-gradient-to-br from-cyan-700 to-cyan-950',
      body: (
        <>
          {loopLines.length > 0 ? <RouteArt lines={loopLines} w={320} h={240} width={4} className="mx-auto w-full max-w-xs" /> : <Icon name="loop" size={56} className="mx-auto" />}
          <Line>{t.review.loops(r.loops)}</Line>
          {r.places.length > 0 && <Small>{t.review.places(r.places.map((p) => p.name).join(' · '))}</Small>}
        </>
      ),
    })
  cards.push(
    {
      key: 'impact',
      bg: 'bg-gradient-to-br from-green-700 to-emerald-950',
      body: (
        <>
          <Leaves kg={r.co2Kg} />
          <Small>{t.review.impact}</Small>
          <Big>{t.review.co2(r.co2Kg < 10 ? r.co2Kg.toFixed(1) : Math.round(r.co2Kg).toLocaleString(lang))}</Big>
          <Line>{t.review.kcal(Math.round(r.kcal).toLocaleString(lang))}</Line>
          <p className="text-sm text-white/80">{t.review.estimates}</p>
        </>
      ),
    },
    {
      key: 'persona',
      bg: 'bg-gradient-to-br from-fuchsia-700 via-purple-800 to-indigo-950',
      body: (
        <>
          <span className="mx-auto grid h-32 w-32 place-items-center rounded-full bg-white/15 ring-8 ring-white/10">
            <Icon name={PERSONA_ICON[r.persona]} size={64} strokeWidth={1.75} />
          </span>
          <Small>{t.review.youAre(label)}</Small>
          <p className="text-5xl font-black leading-tight">{t.review.persona[r.persona].name}</p>
          <Line>{t.review.persona[r.persona].why}</Line>
        </>
      ),
    },
  )
  return cards
}

/** Shares the review as a picture; where files can't be shared, the same in words (and on a computer, the file). */
function ShareReview({ review, lines, units }: { review: Review; lines: LngLat[][]; units: 'imperial' | 'metric' }) {
  const { t, lang } = useI18n()
  const [done, setDone] = useState<string | null>(null)
  const kind = t.rides.periodKind[review.period.kind]
  const distance = formatDistance(review.meters, units, lang)
  const text = t.review.shareText(kind, review.rides, distance, t.review.persona[review.persona].name)
  const share = async () => {
    const title = t.review.title(periodLabel(review.period, lang, t))
    const blob = await drawReviewImage({
      period: periodLabel(review.period, lang, t),
      headline: t.review.intro(kind),
      persona: t.review.persona[review.persona].name,
      lines,
      stats: [
        { value: String(review.rides), label: t.rides.ridesLabel },
        { value: distance, label: t.rides.distanceLabel },
        { value: formatDuration(review.seconds, lang), label: t.rides.timeLabel },
      ],
    }).catch(() => null)
    const name = `badger-bikes-${review.period.key.replace(/[^a-z0-9]+/gi, '-')}.png`
    try {
      const file = blob ? new File([blob], name, { type: 'image/png' }) : null
      if (file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) return await navigator.share({ files: [file], text })
      // Android's web view (our Android app) has no Web Share: the phone's own share sheet.
      if (isNativeApp()) return void (blob ? await shareImageFile(name, await toBase64(blob), title) : await shareText(title, text))
      if (typeof navigator.share === 'function') return await navigator.share({ text })
      if (blob) {
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = name
        a.click()
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
        return setDone(t.review.imageSaved)
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
    }
    try {
      await navigator.clipboard.writeText(text)
      setDone(t.copied)
    } catch {
      /* nothing to fall back to */
    }
  }
  return (
    <Button size="lg" variant="inverse" icon="share" onClick={() => void share()}>
      {done ?? t.share}
    </Button>
  )
}

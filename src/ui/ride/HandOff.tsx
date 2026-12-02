// Handing the plan over: the Google Maps links in order (walk, ride, walk), and the exact route as a file for Komoot or
// OsmAnd.
import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useI18n } from '../../i18n/useT'
import { shareTextFile } from '../../native/share'
import { gpxFileName, rideGpx } from '../../ride/gpx'
import { useRideStore } from '../../ride/rideStore'
import { useAppStore } from '../../store/appStore'
import { Button } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { Emphasized, NamedText } from '../primitives/Text'
import { isNativeApp } from '../platform'
import { countUse } from '../usage'
import { IosAlertsHint } from './AlertsHelp'
import { openPart } from './openPart'
import { useRideLines } from './useRideLines'
import type { RidePlan } from './useRidePlan'

/** At the panel's bottom edge: the trip's links, numbered in the order they are used. */
export function PlannerFooter({ plan }: { plan: RidePlan }) {
  const ride = useRideStore(useShallow((s) => ({ openedParts: s.openedParts, walkToDockOpened: s.walkToDockOpened })))
  const { t } = useI18n()
  const { start, rideParts, walkLink, nextPart } = plan
  const riding = ride.openedParts.length > 0
  const many = rideParts.length > 1
  if (!start) return null
  const several = many || !!plan.walkToDock || !!walkLink

  const steps = [
    ...(plan.walkToDock ? [{ key: 'walk-to-dock', kind: 'walk' as const, url: plan.walkToDock.url, label: t.walk, aria: t.walkToDockAria(start.name, ride.walkToDockOpened), done: ride.walkToDockOpened, next: !ride.walkToDockOpened && !riding, open: () => useRideStore.getState().openWalkToDock() }] : []),
    ...rideParts.map((l, i) => {
      const done = ride.openedParts.includes(i)
      return { key: l.url, kind: 'ride' as const, url: l.url, label: many ? t.rideStep : several ? t.googleMaps : t.openInGoogleMaps, aria: t.partAria(many ? t.partN(i + 1) : t.openInGoogleMaps, l.endLabel, done), done, next: riding && i === nextPart, open: () => openPart(plan, i) }
    }),
    ...(walkLink ? [{ key: 'walk-to-destination', kind: 'walk' as const, url: walkLink.url, label: t.walk, aria: t.walkToDestinationAria, done: false, next: riding && nextPart === null, open: () => useRideStore.getState().finishPlan() }] : []),
  ]
  // At most 4 links to a row.
  const rows = Math.ceil(steps.length / 4)
  const perRow = Math.ceil(steps.length / rows)
  const note = !many ? null : nextPart === null ? t.allPartsOpened : riding ? t.nextPart(nextPart + 1, rideParts[nextPart]?.endLabel ?? null) : t.googleStopLimit
  return (
    <div className="sticky bottom-0 -mx-4 -mb-[calc(1rem+env(safe-area-inset-bottom))] space-y-2 border-t border-line bg-surface px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
      {/* Reaches the bottom edge of the screen: the negative margin covers the panel's bottom padding and the
          home-bar spacer after it; the footer pads itself so the buttons stay clear of the home bar. */}
      {note && <p className="text-sm leading-snug text-muted">{note}</p>}
      {!riding && <IosAlertsHint />}
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex gap-2">
          {steps.slice(r * perRow, (r + 1) * perRow).map((s, n) => (
            <a
              key={s.key}
              href={s.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={s.open}
              className={`flex min-h-13 items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-3 font-semibold transition duration-150 active:scale-[0.98] ${s.kind === 'ride' ? 'min-w-0 flex-1' : 'shrink-0'} ${
                s.kind === 'ride' && (!s.done || s.next) ? 'bg-brand-700 text-white' : s.next ? 'bg-tint text-on-tint ring-2 ring-brand-600' : 'bg-field text-ink'
              }`}
            >
              {steps.length > 1 && (
                <span aria-hidden className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${s.kind === 'ride' && (!s.done || s.next) ? 'bg-white/20' : 'bg-field-press'}`}>
                  {s.done ? <Icon name="check" size={14} /> : r * perRow + n + 1}
                </span>
              )}
              {steps.length === 1 && <Icon name={s.done ? 'check' : 'external'} size={18} className="shrink-0" />}
              <span className="min-w-0 truncate">
                <NamedText name={steps.length > 1 ? t.stepN(r * perRow + n + 1, s.aria) : s.aria} label={s.label} />
              </span>
            </a>
          ))}
        </div>
      ))}
    </div>
  )
}

/**
 * The exact route as one GPX file for apps that follow a track turn by turn (Komoot, OsmAnd): no 3-stop
 * limit and no detours, since the app follows our line instead of choosing its own. Shared through the
 * phone's share sheet when the browser allows .gpx files there, else downloaded. Folded away until the rider opens
 * it: most ride with the Google Maps links above.
 */
export function ExactRouteFile({ plan }: { plan: RidePlan }) {
  const { route, destination, bikeAt } = useRideStore(useShallow((s) => ({ route: s.route, destination: s.destination, bikeAt: s.bikeAt })))
  const [msg, setMsg] = useState<string | null>(null)
  // One file at a time: a second tap while the share sheet is open would be refused and fall back to a download.
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState(false)
  const { t } = useI18n()
  const systemId = useAppStore((s) => s.systemId)
  // The routed last stretch to an off-route end dock (the map's request, shared), so the track reaches it on streets.
  const { tail } = useRideLines(systemId, plan, route)
  const { start, chosen, rideParts, walkLink } = plan
  if (!route || !start || chosen.length === 0) return null
  const save = async () => {
    setMsg(null)
    const name = t.gpxName(destination?.name ?? chosen.at(-1)!.station.name)
    const gpx = rideGpx({
      name,
      route: route.geometry,
      start: bikeAt ? { name: t.myLocation, coord: bikeAt } : { name: start.name, coord: start.coord },
      stops: chosen.map((s) => ({ name: s.station.name, coord: s.station.coord, along: s.along })),
      destination: destination ? { name: destination.name, coord: destination.coord } : null,
      timeIso: new Date().toISOString(),
      ...(tail ? { tail } : {}),
    })
    const fileName = gpxFileName(destination?.name ?? null)
    const file = new File([gpx], fileName, { type: 'application/gpx+xml' })
    // The ride starts with this file instead of the Google Maps parts — once it was actually handed over
    // (closing the share sheet without choosing an app changes nothing).
    const started = () => {
      countUse('gpx')
      const ride = useRideStore.getState()
      rideParts.forEach((l, i) => ride.markPartOpened(i, i === 0 && l.fromDock, !plan.walkToDock))
      if (!walkLink) ride.finishPlan()
    }
    try {
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name })
        return started()
      }
      // The Android app's web view has no Web Share, and the apps can't download: the phone's share sheet.
      if (isNativeApp()) {
        if (await shareTextFile(fileName, gpx, name)) started()
        return
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      if (isNativeApp()) return setMsg(t.gpxShareFailed)
    }
    const url = URL.createObjectURL(file)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    started()
    setMsg(t.gpxSaved(fileName))
  }
  return (
    <div className="rounded-2xl bg-card">
      <h3 className="text-base font-semibold">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="exact-route-file"
          onClick={() => setOpen(!open)}
          className="flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 py-2 text-left transition-colors active:bg-field"
        >
          <span className="flex-1">{t.preferKomoot}</span>
          <Icon name="chevronDown" size={18} className={`shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      {open && (
        <div id="exact-route-file" className="animate-panel-in space-y-2.5 px-4 pb-4">
          <p className="text-sm text-muted">{t.komootIntro}</p>
          <Button
            block
            size="sm"
            variant="secondary"
            icon="download"
            disabled={saving}
            onClick={() => {
              setSaving(true)
              void save().finally(() => setSaving(false))
            }}
          >
            {t.exactRouteButton}
          </Button>
          <details className="text-sm text-muted">
            <summary className="flex min-h-11 cursor-pointer items-center">{t.howToOpen}</summary>
            <ul className="list-disc space-y-1 pl-5">
              <li>
                <strong>Komoot</strong>: <Emphasized parts={t.komootSteps} />
              </li>
              <li>
                <strong>OsmAnd</strong>
                {t.osmandFree}: <Emphasized parts={t.osmandSteps} />
              </li>
              {walkLink && <li>{t.gpxEndsAtDock}</li>}
            </ul>
          </details>
          {msg && (
            <p role="status" className="text-sm text-muted">
              {msg}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

// "Just ride": a ride with no destination. The rider picks how long and whether to end back at the start dock or at
// another dock; the ride follows bike trails past scenic places (src/routing/loop.ts, rideStore.loadLoopRoute).
import { useShallow } from 'zustand/react/shallow'
import { LOOP } from '../../config'
import { useI18n } from '../../i18n/useT'
import { routeChoiceLocked, useRideStore } from '../../ride/rideStore'
import { useTripStore } from '../../ride/tripStore'
import type { Highlight } from '../../routing/scenic'
import { Button, Chip, Segmented, TextButton } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { StepTitle } from './PlannerSetup'
import { useDefaultMinutes } from './useDefaultMinutes'
import { useIncludedMinutes } from './useRidePlan'

/** Under "Where to?" when there is no destination yet: one tap plans a ride of the default length back to the start. */
export function JustRideButton() {
  const minutes = useDefaultMinutes()
  const { t } = useI18n()
  return (
    <button
      type="button"
      onClick={() => {
        // A ride with no destination isn't one of a multi-stop trip's legs.
        useTripStore.getState().clear()
        useRideStore.getState().startLoop({ minutes, roundTrip: true })
      }}
      className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-tint px-4 py-2.5 text-left transition duration-150 active:scale-[0.98]"
    >
      <Icon name="loop" size={22} className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-on-tint">{t.justRide.button}</span>
        <span className="block text-sm text-muted">{t.justRide.buttonHelp}</span>
      </span>
    </button>
  )
}

/** Replaces the destination search while "Just ride" is on: its length and where it ends. */
export function JustRideCard() {
  const { loop, startId, locked } = useRideStore(useShallow((s) => ({ loop: s.loop, startId: s.startId, locked: routeChoiceLocked(s) })))
  const included = useIncludedMinutes()
  const { t } = useI18n()
  if (!loop) return null
  const set = (patch: Partial<{ minutes: number; roundTrip: boolean }>) => useRideStore.getState().startLoop({ minutes: loop.minutes, roundTrip: loop.roundTrip, ...patch })
  return (
    <section aria-label={t.justRide.title} className="space-y-3">
      <StepTitle aside={!locked && <TextButton className="-mr-2" onClick={() => useRideStore.getState().setDestination(null)}>{t.justRide.pickDestination}</TextButton>}>{t.justRide.title}</StepTitle>
      <fieldset disabled={locked} className="space-y-2">
        <legend className="text-sm text-muted">{t.justRide.howLong}</legend>
        <div className="flex flex-wrap gap-2">
          {LOOP.minuteChoices.map((m) => (
            <Chip key={m} pressed={loop.minutes === m} onClick={() => loop.minutes !== m && set({ minutes: m })}>
              {t.minutes(m)}
            </Chip>
          ))}
        </div>
        {included !== null && <p className="text-sm text-muted">{t.justRide.passNote(included)}</p>}
      </fieldset>
      <div className="space-y-2">
        <p className="text-sm text-muted">{t.justRide.endWhere}</p>
        <Segmented
          label={t.justRide.endWhere}
          value={loop.roundTrip ? 'back' : 'other'}
          disabled={locked}
          options={[
            { value: 'back', label: t.justRide.backToStart },
            { value: 'other', label: t.justRide.anotherDock },
          ]}
          onChange={(v) => set({ roundTrip: v === 'back' })}
        />
      </div>
      {!startId && <p className="text-sm text-muted">{t.justRide.needStart}</p>}
    </section>
  )
}

/** What the ride passes, and another one instead. */
export function JustRideExtras() {
  const { loop, locked } = useRideStore(useShallow((s) => ({ loop: s.loop, locked: routeChoiceLocked(s) })))
  const { t } = useI18n()
  if (!loop) return null
  return (
    <div className="space-y-3">
      <Highlights loop={loop} />
      {!locked && (
        <Button block size="lg" variant="tonal" icon="refresh" onClick={() => useRideStore.getState().shuffleLoop()}>
          {t.justRide.tryAnother}
        </Button>
      )}
    </div>
  )
}

function Highlights({ loop }: { loop: { highlights: Highlight[]; fellBack: boolean } }) {
  const { t } = useI18n()
  const icon = { trail: 'bike', park: 'pin', water: 'pin', viewpoint: 'eye' } as const
  return (
    <div className="space-y-2">
      {loop.fellBack && <p className="text-sm text-warn">{t.justRide.fellBack}</p>}
      {loop.highlights.length > 0 ? (
        <>
          <p className="text-sm text-muted">{t.justRide.alongTheWay}</p>
          <ul className="flex flex-wrap gap-2">
            {loop.highlights.map((h) => (
              <li key={`${h.kind}|${h.name}`} className="flex min-h-9 max-w-full items-center gap-1.5 rounded-full bg-field px-3 text-sm">
                <Icon name={icon[h.kind]} size={15} className="shrink-0 text-accent" />
                <span className="truncate">{t.justRide.highlight(h.kind, h.name)}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">{t.justRide.osmCredit}</p>
        </>
      ) : (
        <p className="text-sm text-muted">{t.justRide.noHighlights}</p>
      )}
    </div>
  )
}

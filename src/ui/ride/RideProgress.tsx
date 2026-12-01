// The ride over the map: a banner back to it from anywhere in the app while the ride screen (RideMode.tsx) is closed.
import { clock } from '../../ride/rideProgress'
import { rideActive, useRideStore } from '../../ride/rideStore'
import { useAppStore } from '../../store/appStore'
import { useI18n } from '../../i18n/useT'
import { Icon } from '../primitives/Icon'
import { useRidePlan } from './useRidePlan'
import { useRideStatus } from './useRideStatus'

/** Shown over the map when a ride is in progress and the planner is closed (placed by AppShell's banner stack). */
export function RideBanner() {
  const hidden = useAppStore((s) => s.panel === 'ride')
  const active = useRideStore(rideActive)
  // Only while it shows: its ride plan and once-a-second clock would otherwise run under the open planner too.
  return active && !hidden ? <RideBannerShown /> : null
}

function RideBannerShown() {
  const plan = useRidePlan()
  const { timer, dock, endStation } = useRideStatus(plan)
  const { t } = useI18n()
  // Without an end dock (stations still loading after a reload, or every stop unchecked) there is none to be full.
  const alert = (!!endStation && dock !== 'ok') || timer?.state === 'over'
  const next = plan.nextPart !== null && plan.rideParts.length > 1 ? t.nextShort(plan.nextPart + 1) : null
  return (
    <button
      type="button"
      onClick={() => useAppStore.getState().setPanel('ride')}
      className={`pointer-events-auto flex min-h-12 w-full animate-panel-in items-center gap-2 rounded-2xl px-3.5 py-2 text-left text-white shadow-xl ${alert ? 'bg-red-700' : timer?.state === 'warn' ? 'bg-amber-700' : 'bg-brand-700'}`}
    >
      <Icon name="bike" size={20} />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold tabular-nums">
        {dock === 'full' && endStation ? t.bannerFull(endStation.name) : `${timer || !plan.start ? t.rideInProgress : t.walkingTo(plan.start.name)}${timer ? ` · ${clock(timer.elapsedS)}` : ''}${timer?.leftS != null && timer.leftS > 0 ? t.minLeft(Math.ceil(timer.leftS / 60)) : ''}${next ? ` · ${next}` : ''}`}
      </span>
      <Icon name="chevronRight" size={20} />
    </button>
  )
}

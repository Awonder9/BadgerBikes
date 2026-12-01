// How current the counts are ("Live · 20 s ago"), and refreshing them now instead of at the next poll (~1 min).
import { useNow, useStationsSnapshot } from '../../data/hooks'
import { freshnessOf } from '../../data/snapshot'
import { useI18n } from '../../i18n/useT'
import { formatTimeAgo } from '../../lib/format'
import { useAppStore } from '../../store/appStore'
import { Icon } from '../primitives/Icon'

/** Ages on its own clock, so its parents don't re-render with it. Tapping it refreshes. */
export function FreshnessButton({ className = '' }: { className?: string }) {
  const systemId = useAppStore((s) => s.systemId)
  const { snapshot, error, refetch, isFetching } = useStationsSnapshot(systemId)
  const now = useNow(10_000)
  const { t, lang } = useI18n()
  const lastUpdatedMs = snapshot?.lastUpdatedMs
  const freshness = freshnessOf({ hasData: !!snapshot, isError: !!error, lastUpdatedMs, nowMs: now })
  const age = lastUpdatedMs ? formatTimeAgo((now - lastUpdatedMs) / 1000, lang) : ''
  const look = {
    loading: { text: t.loadingLive, color: 'text-muted', dot: 'bg-edge' },
    error: { text: t.liveUnavailable, color: 'font-medium text-danger', dot: 'bg-red-600' },
    stale: { text: t.stale(age), color: 'font-medium text-warn', dot: 'bg-amber-500' },
    fresh: { text: t.live(age), color: 'text-muted', dot: 'bg-brand-500' },
  }[freshness]
  return (
    <button type="button" onClick={refetch} disabled={isFetching} className={`inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg px-1 text-xs active:bg-field ${look.color} ${className}`}>
      <span className={`h-2 w-2 shrink-0 rounded-full ${look.dot}`} aria-hidden />
      <span>{look.text}</span>
      <Icon name="refresh" size={14} className={`shrink-0 ${isFetching ? 'motion-safe:animate-spin' : 'opacity-60'}`} />
      <span className="sr-only">{isFetching ? t.refreshingDataAria : t.refreshDataAria}</span>
    </button>
  )
}

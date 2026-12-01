// One consistent availability display: the pill in lists and the planner, the plain count in rows, and the large
// numbers on a dock's card. Color is never alone: the count, its icon and a full sentence for screen readers say it too.
import type { AvailabilityState } from '../../types'
import { useT } from '../../i18n/useT'
import { Icon } from './Icon'

type Kind = 'bikes' | 'docks'

const TEXT: Record<AvailabilityState, string> = {
  ok: 'text-accent',
  low: 'text-warn',
  none: 'text-danger',
  unavailable: 'text-muted',
}
const AREA: Record<AvailabilityState, string> = {
  ok: 'bg-tint',
  low: 'bg-warn-bg',
  none: 'bg-danger-bg',
  unavailable: 'bg-field',
}

const icon = (kind: Kind) => (kind === 'bikes' ? 'bike' : 'dock')

/** A live number that briefly moves when it changes, so an update is noticed. */
export function LiveCount({ n, className = '' }: { n: number | string; className?: string }) {
  return (
    <span key={n} className={`inline-block animate-count-in tabular-nums ${className}`}>
      {n}
    </span>
  )
}

function useLabel(kind: Kind, count: number, state: AvailabilityState, ebikes: number | null): string {
  const t = useT()
  return state === 'unavailable' ? t.pillUnavailable(kind) : t.pillLabel(kind, count, kind === 'bikes' ? ebikes : null, state === 'low' || state === 'none' ? state : null)
}

export interface AvailabilityPillProps {
  kind: Kind
  count: number
  state: AvailabilityState
  /** Show "⚡ n" for e-bikes (mixed fleets only; pass null to hide). */
  ebikes?: number | null
}

/** Icon and count in a tinted pill; unavailable shows ✕ instead of a number. */
export function AvailabilityPill({ kind, count, state, ebikes = null }: AvailabilityPillProps) {
  const label = useLabel(kind, count, state, ebikes)
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-sm font-semibold ${AREA[state]} ${TEXT[state]}`}>
      <span className="sr-only">{label}</span>
      <span aria-hidden className="inline-flex items-center gap-1">
        <Icon name={icon(kind)} size={16} />
        {state === 'unavailable' ? '✕' : <LiveCount n={count} />}
        {ebikes !== null && kind === 'bikes' && state !== 'unavailable' && (
          <span className="inline-flex items-center text-xs">
            <Icon name="bolt" size={12} />
            {ebikes}
          </span>
        )}
      </span>
    </span>
  )
}

/** Count over its icon: one column of a list of docks. */
export function AvailabilityCount({ kind, count, state }: { kind: Kind; count: number; state: AvailabilityState }) {
  const label = useLabel(kind, count, state, null)
  return (
    <span className={`flex w-11 shrink-0 flex-col items-center leading-none ${TEXT[state]}`}>
      <span className="sr-only">{label}</span>
      <span aria-hidden className="text-xl font-bold leading-none">
        {state === 'unavailable' ? '✕' : <LiveCount n={count} />}
      </span>
      <Icon name={icon(kind)} size={15} className="mt-1 opacity-80" />
    </span>
  )
}

/** A dock's large number with its words ("5 · e-bikes ready"). */
export function AvailabilityStat({ kind, count, state, ebikes = null, label, detail }: AvailabilityPillProps & { label: string; detail?: string }) {
  const spoken = useLabel(kind, count, state, ebikes)
  return (
    <div className={`flex items-center gap-3 rounded-2xl px-3.5 py-2.5 ${AREA[state]}`}>
      <span className="sr-only">{spoken}</span>
      <span aria-hidden className={`text-4xl font-bold leading-none ${TEXT[state]}`}>
        {state === 'unavailable' ? '✕' : <LiveCount n={count} />}
      </span>
      <span aria-hidden className="min-w-0 text-sm font-medium leading-tight text-muted">
        <Icon name={icon(kind)} size={17} className="mb-0.5" />
        <span className="block">{label}</span>
        {detail && <span className="block text-xs">{detail}</span>}
      </span>
    </div>
  )
}

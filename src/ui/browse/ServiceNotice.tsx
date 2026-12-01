// The whole bike share looks closed (src/lib/season.ts): said once, where riders look first, with why when the time of
// year explains it.
import { useNow } from '../../data/hooks'
import { getSystem } from '../../data/systems'
import { useT } from '../../i18n/useT'
import { winterBreak } from '../../lib/season'
import { useAppStore } from '../../store/appStore'
import { Icon } from '../primitives/Icon'
import { useServiceClosed } from './useServiceClosed'

export function ServiceNotice() {
  const systemId = useAppStore((s) => s.systemId)
  const closed = useServiceClosed()
  const now = useNow(60_000, closed)
  const t = useT()
  if (!closed) return null
  return (
    <section role="status" className="flex gap-3 rounded-2xl bg-warn-bg p-4 text-warn">
      <Icon name="moon" size={22} className="mt-0.5 shrink-0" />
      <div className="min-w-0 space-y-1">
        <p className="font-semibold">{t.closedTitle}</p>
        <p className="text-sm">{winterBreak(systemId, now, getSystem(systemId)?.timezone) ? t.closedWinter : t.closedOther}</p>
      </div>
    </section>
  )
}

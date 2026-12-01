// Every dock of the city: found by name, filtered by what it has, nearest first. Accessible, and the fallback when the
// map can't render.
import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useStationsSnapshot } from '../../data/hooks'
import { useI18n } from '../../i18n/useT'
import { formatDistance } from '../../lib/format'
import { haversine } from '../../lib/geo'
import { canRent, canReturn } from '../../lib/stationState'
import { useLocationStore } from '../../location/locationStore'
import { useAppStore } from '../../store/appStore'
import { Chip } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { FreshnessButton } from './Freshness'
import { DockRow } from './HomePanel'
import { PanelHeader } from './PanelHeader'
import { ServiceNotice } from './ServiceNotice'

/** Text compared without case or accents, so "cafe" finds "Café". */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export function StationList() {
  const { systemId, partySize, units, starred } = useAppStore(useShallow((s) => ({ systemId: s.systemId, partySize: s.settings.partySize, units: s.settings.units, starred: s.starredStations })))
  const here = useLocationStore((s) => s.fix?.coord ?? null)
  const { snapshot } = useStationsSnapshot(systemId)
  const { t, lang } = useI18n()
  const [q, setQ] = useState('')
  const [bikes, setBikes] = useState(false)
  const [docks, setDocks] = useState(false)
  const [stars, setStars] = useState(false)
  // Each station's distance once per position (the list re-sorts and re-labels as the position updates).
  const sorted = useMemo(() => {
    if (!snapshot) return []
    const rows = snapshot.stations.map((station) => ({ station, meters: here ? haversine(here, station.coord) : null }))
    rows.sort((a, b) => (a.meters !== null && b.meters !== null ? a.meters - b.meters : a.station.name.localeCompare(b.station.name)))
    return rows
  }, [snapshot, here])
  const query = plain(q.trim())
  const shown = sorted.filter(
    ({ station: s }) =>
      (!query || plain(`${s.name} ${s.address ?? ''}`).includes(query)) && (!bikes || canRent(s, partySize)) && (!docks || canReturn(s, partySize)) && (!stars || starred.includes(`${systemId}:${s.id}`)),
  )
  const anyStars = starred.some((k) => k.startsWith(`${systemId}:`))
  return (
    <section aria-label={t.stations} className="space-y-3 px-4 pb-4">
      <PanelHeader title={t.stations} onBack={() => useAppStore.getState().setPanel('browse')}>
        <FreshnessButton />
      </PanelHeader>
      <ServiceNotice />
      <label className="flex items-center gap-2 rounded-xl bg-field px-3 ring-brand-600 focus-within:ring-2">
        <Icon name="search" size={20} className="shrink-0 text-muted" />
        <span className="sr-only">{t.filterStations}</span>
        <input type="search" className="min-h-11 w-full appearance-none bg-transparent text-base outline-none" placeholder={t.filterStations} value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Chip icon="bike" pressed={bikes} onClick={() => setBikes(!bikes)}>
          {t.hasBikes}
        </Chip>
        <Chip icon="dock" pressed={docks} onClick={() => setDocks(!docks)}>
          {t.hasDocks}
        </Chip>
        {anyStars && (
          <Chip icon="star" pressed={stars} onClick={() => setStars(!stars)}>
            {t.starredShort}
          </Chip>
        )}
      </div>
      <div>
        <div className="flex items-center gap-1 border-b border-line pb-1.5 text-xs font-medium text-muted" aria-hidden>
          <span className="flex-1">{here ? t.nearestFirst : t.byName}</span>
          <span className="w-11 text-center">{t.bikesMode}</span>
          <span className="w-11 pr-1 text-center">{t.docksMode}</span>
        </div>
        {shown.length === 0 ? (
          <p className="py-4 text-sm text-muted">{snapshot ? t.noStationsMatch : t.loadingLive}</p>
        ) : (
          <ul className="-mx-2 divide-y divide-line/60">
            {shown.map(({ station, meters }) => (
              <li key={station.id}>
                <DockRow station={station} partySize={partySize} detail={meters !== null ? formatDistance(meters, units, lang) : null} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

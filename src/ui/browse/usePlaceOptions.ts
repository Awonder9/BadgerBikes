// What a search offers: the city's docks by name (local, instant), then places; before anything is typed, saved and recent
// places. And what choosing one does, whichever way the search is shown (SearchBox.tsx, SearchScreen.tsx).
import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { GEOCODE } from '../../config'
import { useStationsSnapshot } from '../../data/hooks'
import { searchStations } from '../../data/stationSearch'
import { getSystem, placesForCity } from '../../data/systems'
import { normalizeQuery, useGeocodeSearch } from '../../geocode/hooks'
import { useI18n } from '../../i18n/useT'
import { useLocationStore } from '../../location/locationStore'
import { useAppStore } from '../../store/appStore'
import type { Place } from '../../types'
import type { IconName } from '../primitives/Icon'

export interface PlaceOption {
  key: string
  icon: IconName
  title: string
  detail?: string
  place: Place
}

/** The element id of an option (aria-activedescendant). */
export const optionId = (listId: string, i: number) => `${listId}-${i}`

const DOCKS_OFFERED = 4

/**
 * `typed`: whether the rider typed `q`. Place search (a request to the public geocoder) runs only for that, not for a
 * prefilled name or the result they just picked.
 */
export function usePlaceOptions(q: string, typed: boolean): { options: PlaceOption[]; loading: boolean; message: string | null } {
  const { systemId, recent, saved } = useAppStore(useShallow((s) => ({ systemId: s.systemId, recent: s.recentPlaces, saved: s.savedPlaces })))
  const fix = useLocationStore((s) => s.fix)
  const { snapshot } = useStationsSnapshot(systemId)
  const { places, loading, error } = useGeocodeSearch(typed ? q : '', systemId, fix?.coord ?? null)
  const { t } = useI18n()
  const options = useMemo<PlaceOption[]>(() => {
    const out: PlaceOption[] = []
    const query = q.trim()
    if (!query) {
      for (const s of saved.filter((p) => p.systemId === systemId)) out.push({ key: `saved:${s.id}`, icon: s.icon, title: s.icon === 'home' ? t.home : s.icon === 'work' ? t.work : s.place.name, detail: s.icon === 'star' ? s.place.detail : s.place.name, place: s.place })
      // Recents are kept across cities: only this city's.
      const here = placesForCity(recent, getSystem(systemId), snapshot ? (id) => snapshot.byId.has(id) : undefined)
      for (const [i, r] of here.entries()) out.push({ key: `recent:${i}`, icon: 'clock', title: r.kind === 'myLocation' ? t.myLocation : r.name, detail: r.detail, place: r })
      return out
    }
    if (snapshot) {
      for (const m of searchStations(snapshot.stations, query, DOCKS_OFFERED)) {
        const st = m.station
        out.push({ key: `st:${st.id}`, icon: 'bike', title: st.name, detail: st.status ? t.stationCounts(st.status.bikes, st.status.docks) : t.station, place: { kind: 'station', name: st.name, coord: st.coord, stationId: st.id } })
      }
    }
    for (const [i, p] of places.entries()) out.push({ key: `pl:${i}`, icon: 'pin', title: p.name, detail: p.detail, place: p })
    return out
  }, [q, saved, recent, systemId, snapshot, places, t])
  const searched = !!systemId && typed && normalizeQuery(q).length >= GEOCODE.minChars
  return { options, loading, message: searched && options.length === 0 ? (loading ? t.searchingDots : error ? t.searchUnavailable : t.noPlacesFound) : null }
}

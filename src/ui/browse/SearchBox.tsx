// Place/station search: local station names first (instant), then Photon places; saved & recent when empty.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useStationsSnapshot } from '../../data/hooks'
import { searchStations } from '../../data/stationSearch'
import { normalizeQuery, useGeocodeSearch } from '../../geocode/hooks'
import { GEOCODE } from '../../config'
import { useAppStore } from '../../store/appStore'
import { useI18n } from '../../i18n/useT'
import { useLocationStore } from '../../location/locationStore'
import type { Place } from '../../types'
import type { SheetSnap } from '../../store/types'
import { Icon, type IconName } from '../primitives/Icon'
import { Spinner } from '../primitives/Spinner'

export interface SearchBoxProps {
  label: string
  placeholder?: string
  initialValue?: string
  autoFocus?: boolean
  onSelect: (place: Place) => void
  onCancel?: () => void
}

interface Option {
  key: string
  icon: IconName
  title: string
  detail?: string
  place: Place
}

export function SearchBox({ label, placeholder, initialValue = '', autoFocus, onSelect, onCancel }: SearchBoxProps) {
  const [q, setQ] = useState(initialValue)
  // Place search (a request to the public geocoder) runs only for text the rider typed — not for a prefilled
  // name or the result they just picked.
  const [typed, setTyped] = useState(false)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
  const { systemId, recent, saved } = useAppStore(useShallow((s) => ({ systemId: s.systemId, recent: s.recentPlaces, saved: s.savedPlaces })))
  const fix = useLocationStore((s) => s.fix)
  const { snapshot } = useStationsSnapshot(systemId)
  const { places, loading, error } = useGeocodeSearch(typed ? q : '', systemId, fix?.coord ?? null)
  const { t } = useI18n()

  const options = useMemo<Option[]>(() => {
    const out: Option[] = []
    const query = q.trim()
    if (!query) {
      for (const s of saved.filter((p) => p.systemId === systemId)) out.push({ key: `saved:${s.id}`, icon: s.icon, title: s.icon === 'home' ? t.home : s.icon === 'work' ? t.work : s.place.name, detail: s.icon === 'star' ? s.place.detail : s.place.name, place: s.place })
      for (const [i, r] of recent.entries()) out.push({ key: `recent:${i}`, icon: 'clock', title: r.kind === 'myLocation' ? t.myLocation : r.name, detail: r.detail, place: r })
      return out
    }
    if (snapshot) {
      for (const m of searchStations(snapshot.stations, query, 4)) {
        const st = m.station
        out.push({ key: `st:${st.id}`, icon: 'bike', title: st.name, detail: st.status ? t.stationCounts(st.status.bikes, st.status.docks) : t.station, place: { kind: 'station', name: st.name, coord: st.coord, stationId: st.id } })
      }
    }
    for (const [i, p] of places.entries()) out.push({ key: `pl:${i}`, icon: 'pin', title: p.name, detail: p.detail, place: p })
    return out
  }, [q, saved, recent, systemId, snapshot, places, t])

  // On a phone the sheet grows while searching, so the results aren't under its edge (or the keyboard), and goes back
  // after. A place chosen may open another panel, which then has its own size.
  const sheetBefore = useRef<SheetSnap | null>(null)
  const grow = () => {
    const { sheet, setSheet } = useAppStore.getState()
    if (sheet === 'full') return
    sheetBefore.current = sheet
    setSheet('full')
  }
  const shrink = () => {
    const before = sheetBefore.current
    sheetBefore.current = null
    if (before && useAppStore.getState().sheet === 'full') useAppStore.getState().setSheet(before)
  }
  useEffect(() => () => void (sheetBefore.current = null), [])

  const input = useRef<HTMLInputElement>(null)
  const choose = (o: Option | undefined) => {
    if (!o) return
    shrink()
    input.current?.blur()
    setOpen(false)
    setTyped(false)
    setQ(o.place.name)
    useAppStore.getState().pushRecent(o.place)
    onSelect(o.place)
  }

  return (
    <div className="relative">
      <label className="flex items-center gap-2 rounded-xl bg-field px-3 ring-brand-600 focus-within:ring-2">
        <Icon name="search" size={20} className="shrink-0 text-muted" />
        <span className="sr-only">{label}</span>
        <input
          ref={input}
          role="combobox"
          aria-expanded={open && options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
          className="min-h-11 w-full bg-transparent text-base outline-none"
          placeholder={placeholder ?? t.searchStationsOrPlaces}
          value={q}
          // Longer text is never searched (normalizeQuery cuts it); a huge paste would only slow the station match.
          maxLength={GEOCODE.maxQueryLength}
          autoFocus={autoFocus}
          enterKeyHint="search"
          onFocus={() => {
            grow()
            setOpen(true)
          }}
          onBlur={() =>
            setTimeout(() => {
              setOpen(false)
              shrink()
            }, 150)
          }
          onChange={(e) => {
            setQ(e.target.value)
            setTyped(true)
            setActive(0)
            setOpen(true)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setActive((a) => Math.max(0, Math.min(options.length - 1, a + 1)))
            else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1))
            else if (e.key === 'Enter') choose(options[active])
            else if (e.key === 'Escape') {
              setOpen(false)
              onCancel?.()
            }
          }}
        />
        {loading && <Spinner size={18} className="text-muted" label={t.searching} />}
        {q && (
          <button
            type="button"
            aria-label={t.clearSearch}
            className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted"
            onClick={() => {
              setQ('')
              setActive(0)
            }}
          >
            <Icon name="close" size={18} />
          </button>
        )}
      </label>
      {open && systemId && typed && options.length === 0 && normalizeQuery(q).length >= GEOCODE.minChars && (
        <p role="status" className="absolute z-30 mt-1 w-full rounded-2xl bg-raised px-4 py-3 text-sm text-muted shadow-xl ring-1 ring-line">
          {loading ? t.searchingDots : error ? t.searchUnavailable : t.noPlacesFound}
        </p>
      )}
      {open && options.length > 0 && (
        <ul id={listId} role="listbox" className="absolute z-30 mt-1 max-h-[60svh] w-full overflow-auto overscroll-contain rounded-2xl bg-raised py-1 shadow-xl ring-1 ring-line">
          {options.map((o, i) => (
            <li
              key={o.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 ${i === active ? 'bg-field' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(o)}
            >
              <Icon name={o.icon} size={20} className="shrink-0 text-muted" />
              <span className="min-w-0">
                <span className="block truncate font-medium">{o.title}</span>
                {o.detail && <span className="block truncate text-sm text-muted">{o.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

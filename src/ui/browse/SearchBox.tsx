// Place/station search. Where there is room (a computer) a field with its results under it; on a phone, whose keyboard
// covers half the screen, a button that opens the search on a screen of its own (SearchScreen.tsx).
import { useId, useRef, useState } from 'react'
import { GEOCODE } from '../../config'
import { useI18n } from '../../i18n/useT'
import { useAppStore } from '../../store/appStore'
import { INLINE_SEARCH } from '../layout/layoutQueries'
import { Icon } from '../primitives/Icon'
import { Spinner } from '../primitives/Spinner'
import { useMediaQuery } from '../useMediaQuery'
import { OptionList, type SearchBoxProps } from './searchParts'
import { SearchField } from './SearchScreen'
import { optionId, usePlaceOptions, type PlaceOption } from './usePlaceOptions'

export function SearchBox(props: SearchBoxProps) {
  return useMediaQuery(INLINE_SEARCH) ? <InlineSearch {...props} /> : <SearchField {...props} />
}

function InlineSearch({ label, placeholder, initialValue = '', autoFocus, onSelect, onCancel }: SearchBoxProps) {
  const [q, setQ] = useState(initialValue)
  const [typed, setTyped] = useState(false)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const { options, loading, message } = usePlaceOptions(q, typed)
  const { t } = useI18n()
  const choose = (o: PlaceOption | undefined) => {
    if (!o) return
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
          aria-activedescendant={open && options[active] ? optionId(listId, active) : undefined}
          className="min-h-11 w-full bg-transparent text-base outline-none"
          placeholder={placeholder ?? t.searchStationsOrPlaces}
          value={q}
          // Longer text is never searched (normalizeQuery cuts it); a huge paste would only slow the station match.
          maxLength={GEOCODE.maxQueryLength}
          autoFocus={autoFocus}
          enterKeyHint="search"
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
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
            // The field keeps the focus.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQ('')
              setActive(0)
              input.current?.focus()
            }}
          >
            <Icon name="close" size={18} />
          </button>
        )}
      </label>
      {open && message && (
        <p role="status" className="absolute z-30 mt-1 w-full rounded-2xl bg-raised px-4 py-3 text-sm text-muted shadow-xl ring-1 ring-line">
          {message}
        </p>
      )}
      {open && options.length > 0 && (
        <OptionList
          id={listId}
          label={label}
          options={options}
          active={active}
          onChoose={choose}
          className="absolute z-30 mt-1 max-h-[60svh] w-full overflow-auto overscroll-contain rounded-2xl bg-raised py-1 shadow-xl ring-1 ring-line"
          rowClassName="min-h-12"
        />
      )}
    </div>
  )
}

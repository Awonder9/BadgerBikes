// Search on a phone: a button that looks like the field, and the screen it opens — the field at the top, the results in
// what the keyboard leaves of the screen. Searching inside the sheet can't work there: iPhones scroll the page to where the
// field was when it was tapped, so a sheet that grew for the results had its field scrolled off the screen.
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { GEOCODE } from '../../config'
import { useI18n } from '../../i18n/useT'
import { useAppStore } from '../../store/appStore'
import type { Place } from '../../types'
import { openOverlay } from '../layout/backButton'
import { IconButton } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { Spinner } from '../primitives/Spinner'
import { useVisibleArea } from '../useVisibleArea'
import { OptionList, type SearchBoxProps } from './searchParts'
import { optionId, usePlaceOptions, type PlaceOption } from './usePlaceOptions'

/** A finger that moved this far over the results is scrolling them: the keyboard makes room. */
const SCROLL_PX = 10

export function SearchField({ label, placeholder, initialValue = '', autoFocus = false, onSelect, onCancel }: SearchBoxProps) {
  const [open, setOpen] = useState(autoFocus)
  const { t } = useI18n()
  const hint = placeholder ?? t.searchStationsOrPlaces
  const text = initialValue || hint
  const close = () => {
    setOpen(false)
    onCancel?.()
  }
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        // Rendered within the tap: phones show the keyboard only for a field focused during one.
        onClick={() => flushSync(() => setOpen(true))}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-field px-3 text-left transition-colors active:bg-field-press"
      >
        <Icon name="search" size={20} className="shrink-0 text-muted" />
        <span className={`min-w-0 flex-1 truncate ${initialValue ? '' : 'text-muted'}`}>
          <span className="sr-only">{label}: </span>
          {text}
        </span>
      </button>
      {open && (
        <SearchScreen
          label={label}
          placeholder={hint}
          onClose={close}
          onSelect={(place) => {
            setOpen(false)
            onSelect(place)
          }}
        />
      )}
    </>
  )
}

function SearchScreen({ label, placeholder, onSelect, onClose }: { label: string; placeholder: string; onSelect: (place: Place) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const listId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const touchY = useRef(0)
  const visible = useVisibleArea()
  const { options, loading, message } = usePlaceOptions(q, true)
  const { t } = useI18n()
  const typed = q.trim() !== ''

  // The page must not scroll to the field: it is already in sight, at the top.
  useLayoutEffect(() => {
    const d = dialog.current
    if (d && !d.open) d.showModal?.()
    input.current?.focus({ preventScroll: true })
    return () => d?.close?.()
  }, [])
  // Android's back button closes the search, not the panel under it.
  const back = useEffectEvent(onClose)
  useEffect(() => openOverlay(() => back()), [])

  const choose = (o: PlaceOption | undefined) => {
    if (!o) return
    useAppStore.getState().pushRecent(o.place)
    onSelect(o.place)
  }
  // On the page itself: inside the sheet, a finger on the results would drag it too.
  return createPortal(
    <dialog
      ref={dialog}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden bg-surface p-0 text-ink"
    >
      <div className="flex h-full flex-col pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]" style={visible ? { height: visible.height, transform: `translateY(${visible.top}px)` } : undefined}>
        <div className="flex shrink-0 touch-none items-center gap-1 px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
          <IconButton icon="back" label={t.back} onClick={onClose} />
          <label className="mr-2 flex min-w-0 flex-1 items-center gap-2 rounded-xl bg-field px-3 ring-brand-600 focus-within:ring-2 dark:ring-brand-400">
            <span className="sr-only">{label}</span>
            <input
              ref={input}
              role="combobox"
              aria-expanded={options.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={typed && options[active] ? optionId(listId, active) : undefined}
              className="min-h-11 w-full min-w-0 bg-transparent text-base outline-none"
              placeholder={placeholder}
              value={q}
              maxLength={GEOCODE.maxQueryLength}
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => {
                setQ(e.target.value)
                setActive(0)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') setActive((a) => Math.max(0, Math.min(options.length - 1, a + 1)))
                else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1))
                // The keyboard's search key takes the first result; with nothing typed yet (or found) it only closes the keyboard.
                else if (e.key === 'Enter') {
                  if (typed && options[active]) choose(options[active])
                  else e.currentTarget.blur()
                }
              }}
            />
            {loading && <Spinner size={18} className="text-muted" label={t.searching} />}
            {q && (
              <button
                type="button"
                aria-label={t.clearSearch}
                className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted"
                // The field keeps the focus, and the keyboard stays.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQ('')
                  setActive(0)
                  input.current?.focus({ preventScroll: true })
                }}
              >
                <Icon name="close" size={18} />
              </button>
            )}
          </label>
        </div>
        <div
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          onTouchStart={(e) => (touchY.current = e.touches[0]?.clientY ?? 0)}
          onTouchMove={(e) => {
            if (Math.abs((e.touches[0]?.clientY ?? 0) - touchY.current) > SCROLL_PX) input.current?.blur()
          }}
        >
          {/* A pixel taller than its box, so it always scrolls itself: a page behind the keyboard would be panned instead. */}
          <div className="min-h-[calc(100%+1px)] px-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {options.length === 0 && (message || (!typed && placeholder !== t.searchToSave)) && (
              <p role="status" className="px-3 py-3 text-muted">
                {message ?? t.searchToSave}
              </p>
            )}
            <OptionList id={listId} label={label} options={options} active={typed ? active : -1} onChoose={choose} rowClassName="min-h-14 rounded-xl transition-colors active:bg-field" />
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}

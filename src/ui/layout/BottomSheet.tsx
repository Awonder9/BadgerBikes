// The phone's bottom sheet: dragged by its handle and header (and, when small, by its content), flicked between sizes,
// animated, and — for a dock's card or the ride — as tall as what it holds. Swiping a dock's card down closes it.
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MAP, UI } from '../../config'
import { useT } from '../../i18n/useT'
import { useAppStore } from '../../store/appStore'
import { dragSpeed, nextSnap, sheetSizes, snapAfterDrag, type DragSample, type SheetFit } from './sheetSnap'

const C = UI.sheet
/** The sheet animates as long as the map shifts with it. */
const MAP_MS = MAP.paddingMs
/** The notch's height: `--sat` is env(safe-area-inset-top), resolved (index.css). */
const topInset = () => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0
const isField = (el: Element | null) => el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement

export interface BottomSheetProps {
  children: ReactNode
  /** What is shown: a new panel starts scrolled to its top. */
  panel: string
  /** The size this panel's content sets, if it does. */
  fit: SheetFit['snap'] | null
  /** The sheet's resting height, before it animates there. */
  onHeight: (px: number, full: boolean) => void
  /** Swiped away (panels that close). */
  onDismiss?: () => void
}

export function BottomSheet({ children, panel, fit, onHeight, onDismiss }: BottomSheetProps) {
  const sheet = useAppStore((s) => s.sheet)
  const { panelSize } = useT()
  const ref = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [area, setArea] = useState(() => window.innerHeight)
  const [contentPx, setContentPx] = useState(0)
  const [dragH, setDragH] = useState<number | null>(null)
  const sizes = useMemo(() => sheetSizes({ area, topInset: topInset(), fit: fit && contentPx ? { snap: fit, px: contentPx + C.handlePx } : null }), [area, fit, contentPx])
  const rest = sizes[sheet]

  // The app area's height (h-dvh), not window.innerHeight: on phones the window shrinks while the keyboard is open.
  // And the content's, for the panels it sizes.
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement
    const inner = content.current
    if (!parent || !inner) return
    const measure = () => {
      setArea(parent.clientHeight || window.innerHeight)
      setContentPx(inner.offsetHeight)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(parent)
    ro.observe(inner)
    return () => ro.disconnect()
  }, [])

  // The map gets the sheet's final height once, as the sheet starts towards it. (Sent on every frame, each update would
  // redraw the map and cancel a camera move that started with the sheet: a route to frame, a dock to show.)
  const report = useEffectEvent((px: number, full: boolean) => onHeight(px, full))
  useLayoutEffect(() => report(rest, sheet === 'full'), [rest, sheet])

  // At its smallest the sheet is dragged by its content, which then doesn't scroll — unless it is cut off there.
  const cutOff = fit === 'peek' && contentPx + C.handlePx > sizes.peek + 1
  const locked = sheet === 'peek' && !cutOff
  useLayoutEffect(() => {
    if (scroller.current && (panel || locked)) scroller.current.scrollTop = 0
  }, [panel, locked])

  const release = (samples: readonly DragSample[], now: number) => {
    const h = samples.at(-1)?.h
    setDragH(null)
    if (h === undefined) return
    const speed = dragSpeed(samples, now)
    if (onDismiss && sheet === 'peek' && (h < sizes.peek * C.closeBelow || (speed <= -C.flickPxPerMs && h < sizes.peek))) return onDismiss()
    useAppStore.getState().setSheet(snapAfterDrag(h, speed, sizes))
  }
  const releaseTouch = useEffectEvent(release)
  const clampHeight = (h: number) => Math.min(area * 0.96, Math.max(onDismiss ? 40 : C.minPx, h))
  const dragTo = useEffectEvent((h: number) => setDragH(clampHeight(h)))
  /** Whether a finger going this way drags the sheet (from here), instead of scrolling its content. */
  const takesTouch = useEffectEvent((inHeader: boolean, up: boolean) => inHeader || locked || (!up && (scroller.current?.scrollTop ?? 0) <= 0))

  // Fingers: handled here rather than with pointer events, which a scrolling container takes away mid-gesture.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let start: { x: number; y: number; h: number; header: boolean } | null = null
    let mode: 'undecided' | 'drag' | 'leave' = 'leave'
    let samples: DragSample[] = []
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0]
      // In a field being typed in, a finger moves the caret.
      if (!t || e.touches.length !== 1 || (isField(e.target as Element) && e.target === document.activeElement)) {
        mode = 'leave'
        return
      }
      start = { x: t.clientX, y: t.clientY, h: el.offsetHeight, header: t.clientY - el.getBoundingClientRect().top < C.handlePx + 56 }
      mode = 'undecided'
      samples = []
    }
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0]
      if (!t || !start || mode === 'leave') return
      const dy = t.clientY - start.y
      const dx = t.clientX - start.x
      if (mode === 'undecided') {
        if (Math.hypot(dx, dy) < C.dragSlopPx) return
        // Sideways (a row of chips), or scrolling the content: not the sheet's.
        mode = Math.abs(dx) > Math.abs(dy) || !takesTouch(start.header, dy < 0) ? 'leave' : 'drag'
        if (mode === 'leave') return
        // The keyboard would cover a field the sheet moves.
        if (isField(document.activeElement)) (document.activeElement as HTMLElement).blur()
      }
      if (e.cancelable) e.preventDefault()
      const h = start.h - dy
      samples.push({ t: e.timeStamp, h })
      if (samples.length > 40) samples.shift()
      dragTo(h)
    }
    const onEnd = (e: TouchEvent) => {
      if (mode === 'drag') releaseTouch(samples, e.timeStamp)
      start = null
      mode = 'leave'
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
    }
  }, [])

  // A mouse (a narrow window): the handle only.
  const mouse = useRef<{ y: number; h: number; samples: DragSample[] } | null>(null)
  // A drag already chose the size: the click a mouse sends after it must not step it again.
  const dragged = useRef(false)

  return (
    <div
      ref={ref}
      className="absolute inset-x-0 bottom-0 z-20 flex flex-col rounded-t-3xl bg-surface shadow-[0_-8px_30px_rgba(0,0,0,0.15)]"
      style={{ height: dragH ?? rest, transition: dragH === null ? `height ${MAP_MS}ms var(--ease-sheet)` : 'none' }}
    >
      <button
        type="button"
        aria-label={panelSize(sheet)}
        className="flex h-6 w-full shrink-0 touch-none items-center justify-center"
        onClick={() => {
          if (dragged.current) {
            dragged.current = false
            return
          }
          useAppStore.getState().setSheet(nextSnap(sheet, sizes))
        }}
        onPointerDown={(e) => {
          dragged.current = false
          if (e.pointerType === 'touch') return
          mouse.current = { y: e.clientY, h: ref.current?.offsetHeight ?? rest, samples: [] }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const m = mouse.current
          if (!m || (!dragged.current && Math.abs(e.clientY - m.y) < C.dragSlopPx)) return
          dragged.current = true
          const h = m.h + m.y - e.clientY
          m.samples.push({ t: e.timeStamp, h })
          setDragH(clampHeight(h))
        }}
        onPointerUp={(e) => {
          if (dragged.current && mouse.current) release(mouse.current.samples, e.timeStamp)
          mouse.current = null
        }}
        onPointerCancel={() => {
          mouse.current = null
          setDragH(null)
        }}
      >
        <span className="h-1.5 w-10 rounded-full bg-edge" />
      </button>
      {/* Vertical scrolling only: the panel never moves sideways (overflow-x hidden + no horizontal bounce).
          No bottom padding on the scroller itself: a sticky footer (ride planner) must reach the screen's bottom edge.
          The home-bar (or keyboard) space is a spacer after the content instead (a sticky footer pads itself). */}
      <div
        ref={scroller}
        className={`min-h-0 w-full flex-1 overflow-x-hidden overscroll-contain [overscroll-behavior-x:none] ${locked ? 'touch-none overflow-y-hidden' : 'overflow-y-auto'}`}
        onWheel={(e) => {
          // (React hands on what happens in dialogs opened from here too.)
          if (locked && e.deltaY > 0 && e.currentTarget.contains(e.target as Node)) useAppStore.getState().setSheet(nextSnap(sheet, sizes))
        }}
      >
        {/* Room at the top for the highlight around a focused control. */}
        <div ref={content} className="pt-1">
          {children}
          <div aria-hidden className="h-[max(env(safe-area-inset-bottom),var(--kb,0px))]" />
        </div>
      </div>
    </div>
  )
}

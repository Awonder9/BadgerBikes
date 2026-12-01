// The part of the page an on-screen keyboard leaves visible. Phones don't resize the page for their keyboard (iPhone,
// Chrome): what is fixed to the bottom, or scrolled to the end, is under it.
import { useEffect, useState } from 'react'

export interface VisibleArea {
  /** Where it starts on the page (px): the phone may have shifted the page to show a field. */
  top: number
  height: number
}

/** Null where the browser can't tell. */
export function useVisibleArea(): VisibleArea | null {
  const [area, setArea] = useState<VisibleArea | null>(null)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => {
      const next = { top: Math.round(vv.offsetTop), height: Math.round(vv.height) }
      setArea((a) => (a?.top === next.top && a.height === next.height ? a : next))
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])
  return area
}

/** A browser bar sliding away changes the height too, by less than this; a keyboard takes more. */
const KEYBOARD_MIN_PX = 120

/** Keeps `--kb` (on the page's root) at the height of the on-screen keyboard, so panels can scroll their end above it. */
export function useKeyboardInset(): void {
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    const update = () => {
      // (Zoomed in, less is visible for another reason.)
      const covered = vv.scale > 1.01 ? 0 : root.clientHeight - vv.height - vv.offsetTop
      root.style.setProperty('--kb', covered >= KEYBOARD_MIN_PX ? `${Math.round(covered)}px` : '0px')
    }
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      root.style.removeProperty('--kb')
    }
  }, [])
}

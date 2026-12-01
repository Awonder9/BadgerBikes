// Ride lines drawn: a list row's thumbnail, and the review's pictures.
import { useMemo } from 'react'
import { linePaths } from '../../history/routeArt'
import { decodeLine } from '../../history/rides'
import type { LngLat } from '../../types'
import { Icon } from '../primitives/Icon'

const THUMB = { w: 44, h: 44, pad: 8 }

/** The route as a small drawing, or an icon for rides whose line is no longer kept. */
export function RouteThumb({ line, loop }: { line: string | null; loop: boolean }) {
  const path = useMemo(() => {
    const coords = decodeLine(line)
    return coords ? linePaths([coords], THUMB)[0] : null
  }, [line])
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-tint text-accent" aria-hidden>
      {path ? (
        <svg viewBox={`0 0 ${THUMB.w} ${THUMB.h}`} className="h-11 w-11">
          <path d={path} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <Icon name={loop ? 'loop' : 'bike'} size={20} />
      )}
    </span>
  )
}

/** One or many rides in a picture; drawn in, unless motion is reduced. */
export function RouteArt({ lines, w = 320, h = 320, width = 4, opacity = 1, className = '' }: { lines: readonly LngLat[][]; w?: number; h?: number; width?: number; opacity?: number; className?: string }) {
  const paths = useMemo(() => linePaths(lines, { w, h, pad: 14 }), [lines, w, h])
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={className} aria-hidden>
      {paths.map((d, i) => (
        <path key={i} d={d} pathLength={1} className="draw-line" fill="none" stroke="currentColor" strokeOpacity={opacity} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  )
}

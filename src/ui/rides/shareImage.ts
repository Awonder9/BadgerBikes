// A ride review as one picture to share: the totals, the persona and every route, drawn on a canvas on the device.
import { APP } from '../../config'
import { fitLines } from '../../history/routeArt'
import type { LngLat } from '../../types'

export interface ReviewImage {
  /** "2026", "November 2026" */
  period: string
  headline: string
  stats: ReadonlyArray<{ value: string; label: string }>
  persona: string
  lines: readonly LngLat[][]
}

const W = 1080
const H = 1350
const FONT = "-apple-system, system-ui, 'Segoe UI', Roboto, sans-serif"

/** The picture as PNG, or null where there is no canvas. */
export async function drawReviewImage(o: ReviewImage): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')
  if (!c) return null
  const bg = c.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#0f766e')
  bg.addColorStop(1, '#0a1f2b')
  c.fillStyle = bg
  c.fillRect(0, 0, W, H)
  // The routes, behind the words.
  c.lineJoin = 'round'
  c.lineCap = 'round'
  c.lineWidth = 7
  c.strokeStyle = o.lines.length > 8 ? 'rgba(153, 246, 228, 0.5)' : 'rgba(153, 246, 228, 0.9)'
  for (const line of fitLines(o.lines, { w: W, h: 640, pad: 90 })) {
    c.beginPath()
    line.forEach(([x, y], i) => (i ? c.lineTo(x, y + 250) : c.moveTo(x, y + 250)))
    c.stroke()
  }
  const text = (s: string, x: number, y: number, size: number, weight: number, color = '#ffffff', maxWidth = W - 160) => {
    let px = size
    do c.font = `${weight} ${px}px ${FONT}`
    while (c.measureText(s).width > maxWidth && (px -= 2) > 20)
    c.fillStyle = color
    c.fillText(s, x, y)
  }
  text(o.period, 80, 130, 44, 600, 'rgba(255, 255, 255, 0.85)')
  text(o.headline, 80, 210, 72, 800)
  text(o.persona, 80, 980, 60, 800)
  const col = (W - 160) / Math.max(1, o.stats.length)
  o.stats.forEach((s, i) => {
    text(s.value, 80 + i * col, 1110, 68, 800, '#ffffff', col - 24)
    text(s.label, 80 + i * col, 1165, 34, 500, 'rgba(255, 255, 255, 0.8)', col - 24)
  })
  text(APP.name, 80, 1270, 38, 700, 'rgba(255, 255, 255, 0.85)')
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

/** A blob's bytes as base64 (the native share sheet takes files that way). */
export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

// The media queries that decide the layout.
import { UI } from '../../config'

/** Wide and tall screens, and a mouse with room. */
const ROOM = [
  `((min-width: ${UI.desktopMinWidthPx}px) and (min-height: ${UI.desktopMinHeightPx}px))`,
  `((hover: hover) and (pointer: fine) and (min-width: ${UI.desktopMinWidthPx}px))`,
]

/** The side panel instead of the sheet: where there is room, and on a phone held sideways. */
export const SIDE_LAYOUT = [...ROOM, `((orientation: landscape) and (max-height: ${UI.landscapeMaxHeightPx}px) and (min-width: ${UI.landscapeMinWidthPx}px))`].join(', ')

/** A search field shows its results under itself. Elsewhere (phones) the keyboard would cover them: SearchScreen.tsx. */
export const INLINE_SEARCH = ROOM.join(', ')

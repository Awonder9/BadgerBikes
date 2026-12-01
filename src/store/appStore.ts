// App store: ids, UI state and settings. A small validated subset is
// persisted (system, settings, saved/starred/recent). Never holds station objects (React Query does).
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { SYSTEM_IDS } from '../data/systems'
import { safeStorage } from '../lib/storage'
import type { LngLat, Place } from '../types'
import type { AppActions, AppState, Panel, SavedPlace, SheetSnap } from './types'
import { DEFAULT_SETTINGS, MAX_SAVED_PLACES, validatePlaces, validateSavedPlaces, validateSettings, validateStringIds } from './validate'

const MAX_RECENT = 8
const MAX_STARRED = 200

function samePlace(a: Place, b: Place): boolean {
  return a.name === b.name && Math.abs(a.coord[0] - b.coord[0]) < 1e-5 && Math.abs(a.coord[1] - b.coord[1]) < 1e-5
}

/** The saved place of this kind (any kind without `icon`) at (about) this spot in this city, if any. */
export function findSavedPlace(saved: readonly SavedPlace[], systemId: string | null, icon: SavedPlace['icon'] | null, coord: LngLat): SavedPlace | undefined {
  return saved.find((p) => p.systemId === systemId && (icon === null || p.icon === icon) && Math.abs(p.place.coord[0] - coord[0]) < 1e-5 && Math.abs(p.place.coord[1] - coord[1]) < 1e-5)
}

/**
 * The sheet size each panel opens at (phones): small for what goes with the map (a dock's card is as tall as its
 * content), half for planning, tall for what is read.
 */
const OPENS_AT: Record<Panel, SheetSnap> = { browse: 'peek', station: 'peek', pin: 'peek', ride: 'half', list: 'full', rides: 'full', settings: 'full', about: 'full' }
/** A panel opening over another; the one already open keeps the size the rider gave it. */
const opening = (s: Pick<AppState, 'panel' | 'sheet'>, panel: Panel): Pick<AppState, 'panel' | 'sheet'> => ({ panel, sheet: panel === s.panel ? s.sheet : OPENS_AT[panel] })

let idCounter = 0
const newId = () => `${Date.now().toString(36)}${(idCounter++).toString(36)}`

export const initialAppState: AppState = {
  // null until chosen: the stored city, a ?system= link, or the city nearest the rider (see useDefaultCity).
  systemId: null,
  mapMode: 'bikes',
  selectedStationId: null,
  pin: null,
  panel: 'browse',
  sheet: 'peek',
  settings: DEFAULT_SETTINGS,
  savedPlaces: [],
  starredStations: [],
  recentPlaces: [],
  watchedStation: null,
}

type PersistedSlice = Pick<AppState, 'systemId' | 'settings' | 'savedPlaces' | 'starredStations' | 'recentPlaces'>

/** Validates a persisted slice piece by piece (unknown/corrupt values fall back to defaults). */
export function sanitizePersisted(persisted: unknown): PersistedSlice {
  const p = typeof persisted === 'object' && persisted !== null ? (persisted as Record<string, unknown>) : {}
  return {
    systemId: typeof p.systemId === 'string' && SYSTEM_IDS.has(p.systemId) ? p.systemId : null,
    settings: validateSettings(p.settings),
    savedPlaces: validateSavedPlaces(p.savedPlaces),
    starredStations: validateStringIds(p.starredStations, MAX_STARRED),
    recentPlaces: validatePlaces(p.recentPlaces, MAX_RECENT),
  }
}

export const useAppStore = create<AppState & AppActions>()(
  persist(
    (set, get) => ({
      ...initialAppState,

      setSystem: (id) => {
        if (!SYSTEM_IDS.has(id)) return false
        const prev = get()
        if (prev.systemId === id) return true
        // First choice at launch: keep whatever a link already opened (e.g. a shared ride).
        if (prev.systemId === null) {
          set({ systemId: id })
          return true
        }
        // Switching cities: station-specific panels close; others (e.g. Settings) stay open.
        const cityPanel = prev.panel === 'station' || prev.panel === 'pin' || prev.panel === 'ride'
        set({ systemId: id, selectedStationId: null, pin: null, watchedStation: null, ...(cityPanel ? opening(prev, 'browse') : {}) })
        return true
      },
      setMapMode: (mapMode) => set({ mapMode }),
      selectStation: (selectedStationId) => set((s) => (selectedStationId ? { selectedStationId, pin: null, ...opening(s, 'station') } : { selectedStationId: null })),
      dropPin: (pin) => set((s) => (pin ? { pin, selectedStationId: null, ...opening(s, 'pin') } : { pin: null })),
      setPanel: (panel) => set((s) => opening(s, panel)),
      setSheet: (sheet) => set({ sheet }),
      updateSettings: (patch) => set((s) => ({ settings: validateSettings({ ...s.settings, ...patch }) })),
      setPassChoice: (systemId, choice) =>
        set((s) => ({ settings: validateSettings({ ...s.settings, passBySystem: { ...s.settings.passBySystem, [systemId]: choice } }) })),
      savePlace: (place) =>
        set((s) => {
          const others = place.icon === 'star' ? s.savedPlaces : s.savedPlaces.filter((p) => !(p.systemId === place.systemId && p.icon === place.icon))
          // Full: the oldest favorite makes room (else the oldest place), never the one being saved — the cap
          // used to cut the newest, so "Save" silently did nothing.
          const kept = [...others]
          while (kept.length >= MAX_SAVED_PLACES) {
            const oldestFavorite = kept.findIndex((p) => p.icon === 'star')
            kept.splice(oldestFavorite >= 0 ? oldestFavorite : 0, 1)
          }
          return { savedPlaces: validateSavedPlaces([...kept, { ...place, id: newId() }]) }
        }),
      removeSavedPlace: (id) => set((s) => ({ savedPlaces: s.savedPlaces.filter((p) => p.id !== id) })),
      toggleStar: (systemId, stationId) =>
        set((s) => {
          const key = `${systemId}:${stationId}`
          // Full: the oldest star makes room (capping the end would drop the new one, so the tap did nothing).
          return {
            starredStations: s.starredStations.includes(key) ? s.starredStations.filter((k) => k !== key) : validateStringIds([...s.starredStations, key].slice(-MAX_STARRED), MAX_STARRED),
          }
        }),
      pushRecent: (place) =>
        set((s) => {
          if (place.kind === 'myLocation') return {}
          return { recentPlaces: [place, ...s.recentPlaces.filter((p) => !samePlace(p, place))].slice(0, MAX_RECENT) }
        }),
      clearRecent: () => set({ recentPlaces: [] }),
      watchStation: (watchedStation) => set({ watchedStation }),
    }),
    {
      name: 'bcycle.app',
      version: 1,
      storage: createJSONStorage(() => safeStorage('local')),
      partialize: (s): PersistedSlice => ({
        systemId: s.systemId,
        settings: s.settings,
        savedPlaces: s.savedPlaces,
        starredStations: s.starredStations,
        recentPlaces: s.recentPlaces,
      }),
      migrate: (persisted) => sanitizePersisted(persisted),
      merge: (persisted, current) => ({ ...current, ...sanitizePersisted(persisted) }),
    },
  ),
)

// The base map under the docks: quieter than its style ships, with water, parks and — what riders look for — bike paths.
// Applied after every style load; needs no extra request (the paths are in the style's own tiles).
import type { Map as MlMap } from 'maplibre-gl'
import { MAP } from '../config'
import { BASE_MAP } from './colors'
import { LAYER_IDS as L } from './types'

/** The vector source of OpenFreeMap's styles. */
const TILES = 'openmaptiles'
/** The styles' own park and wood fills, recolored like ours. */
const GREEN_LAYERS = ['park', 'landuse_park', 'landcover_wood']

export function tuneBaseMap(map: MlMap, dark: boolean): void {
  const c = dark ? BASE_MAP.dark : BASE_MAP.light
  const paint = (id: string, property: 'background-color' | 'fill-color' | 'line-color', value: string) => {
    if (map.getLayer(id)) map.setPaintProperty(id, property, value)
  }
  paint('background', 'background-color', c.land)
  paint('water', 'fill-color', c.water)
  paint('waterway', 'line-color', c.water)
  for (const id of GREEN_LAYERS) paint(id, 'fill-color', c.green)
  if (!map.getSource(TILES)) return
  const layers = map.getStyle().layers
  // Under the water and roads: green space (shorelines and parks are how riders recognize where they are).
  const below = map.getLayer('water') ? 'water' : undefined
  if (!map.getLayer(L.green)) map.addLayer({ id: L.green, type: 'fill', source: TILES, 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['grass', 'wood', 'wetland']]], paint: { 'fill-color': c.green, 'fill-opacity': 0.8 } }, below)
  if (!map.getLayer(L.park)) map.addLayer({ id: L.park, type: 'fill', source: TILES, 'source-layer': 'park', paint: { 'fill-color': c.green, 'fill-opacity': 0.7 } }, below)
  // Over the roads, under every label.
  const firstLabel = layers.find((l) => l.type === 'symbol')?.id
  if (!map.getLayer(L.bikePaths))
    map.addLayer(
      {
        id: L.bikePaths,
        type: 'line',
        source: TILES,
        'source-layer': 'transportation',
        minzoom: MAP.bikePathsMinZoom,
        filter: ['all', ['==', ['get', 'class'], 'path'], ['==', ['get', 'subclass'], 'cycleway']],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': c.bikePath, 'line-opacity': c.bikePathOpacity, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 15, 2.4, 18, 5] },
      },
      firstLabel,
    )
}

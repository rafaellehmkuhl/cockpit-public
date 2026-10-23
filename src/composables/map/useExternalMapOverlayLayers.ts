import type { FeatureCollection } from 'geojson'
import type { ExpressionSpecification, FilterSpecification, Map as MapLibreMap } from 'maplibre-gl'
import { type ComputedRef, computed, ref, watch } from 'vue'

import { useExternalMapOverlays } from '@/composables/map/useExternalMapOverlays'
import type { MapLayerSelectorEntry } from '@/composables/map/useMapTileLayerSelection'
import { beforeIdForSlot, removeLayersAndSource, slottedLayerId, upsertGeoJsonSource } from '@/libs/map/maplibre'

// Live senders can update many times a second; redrawing more often than this only costs frames.
const syncIntervalMs = 250

const selectorEntryPrefix = 'external-overlay:'

// The simplestyle-spec properties are whatever the sender wrote, so each one falls back to the spec's default when it
// is missing or of the wrong type, instead of failing the whole layer.
const colorProperty = (name: string, fallback: string): ExpressionSpecification => [
  'to-color',
  ['coalesce', ['get', name], fallback],
  fallback,
]

const numberProperty = (name: string, fallback: number): ExpressionSpecification => [
  'case',
  ['==', ['typeof', ['get', name]], 'number'],
  ['get', name],
  fallback,
]

const geometryIn = (types: string[]): FilterSpecification => ['in', ['geometry-type'], ['literal', types]]

const polygonTypes = ['Polygon', 'MultiPolygon']

/**
 * A received overlay drawn on this map
 */
interface OverlayEntry {
  /**
   * Id of the overlay's GeoJSON source
   */
  sourceId: string
  /**
   * Ids of the fill, line and point layers drawing it
   */
  layerIds: string[]
  /**
   * Revision of the features currently drawn
   */
  revision: number
  /**
   * How many of the overlay's features are drawn, so an append is noticed
   */
  drawnCount: number
}

/**
 * Return type of {@link useExternalMapOverlayLayers}.
 */
export interface UseExternalMapOverlayLayersReturn {
  /**
   * The drawn overlays as layer-selector rows, which hide or show an overlay on this map only.
   */
  selectorEntries: ComputedRef<MapLayerSelectorEntry[]>
  /**
   * Hides or shows an overlay on this map, from its layer-selector row.
   */
  setOverlayShown: (entryId: string, shown: boolean) => void
  /**
   * Draws the received overlays on a map and keeps them in sync.
   */
  init: (map: MapLibreMap) => void
  /**
   * Stops syncing and removes the overlays from the map.
   */
  destroy: () => void
}

/**
 * Draws the map overlays received from external software on a single MapLibre map, styled by the simplestyle-spec
 * properties of each feature. Shared by the dashboard Map widget, the MiniMap and the Mission Planning view.
 * @returns {UseExternalMapOverlayLayersReturn} Selector rows and methods to bind and tear down the overlays on a map.
 */
export const useExternalMapOverlayLayers = (): UseExternalMapOverlayLayersReturn => {
  const { overlays } = useExternalMapOverlays()

  const entries = new Map<string, OverlayEntry>()
  // Overlays drawn on this map, and the ones unchecked in this map's layer selector, which is not persisted.
  const drawnIds = ref<string[]>([])
  const hiddenOnMap = ref<string[]>([])
  let mapRef: MapLibreMap | undefined
  let stopWatch: (() => void) | undefined
  let syncTimer: ReturnType<typeof setTimeout> | undefined

  const applyVisibility = (id: string): void => {
    const entry = entries.get(id)
    if (!entry || !mapRef) return
    const visibility = hiddenOnMap.value.includes(id) ? 'none' : 'visible'
    for (const layerId of entry.layerIds) {
      if (mapRef.getLayer(layerId)) mapRef.setLayoutProperty(layerId, 'visibility', visibility)
    }
  }

  const removeEntry = (id: string): void => {
    const entry = entries.get(id)
    if (!entry) return
    removeLayersAndSource(mapRef, entry.layerIds, entry.sourceId)
    entries.delete(id)
    drawnIds.value = drawnIds.value.filter((drawnId) => drawnId !== id)
  }

  // No layer here takes pointer events, so clicks reach the map underneath, where Mission Planning places waypoints.
  const addEntry = (map: MapLibreMap, id: string): OverlayEntry => {
    const sourceId = slottedLayerId('external-overlay', id)
    upsertGeoJsonSource(map, sourceId, { type: 'FeatureCollection', features: [] })
    const before = beforeIdForSlot(map, 'external-overlay')
    const fillId = `${sourceId}:fill`
    const lineId = `${sourceId}:line`
    const pointId = `${sourceId}:point`
    map.addLayer(
      {
        id: fillId,
        type: 'fill',
        source: sourceId,
        filter: geometryIn(polygonTypes),
        paint: {
          'fill-color': colorProperty('fill', '#555555'),
          'fill-opacity': numberProperty('fill-opacity', 0.6),
        },
      },
      before
    )
    map.addLayer(
      {
        id: lineId,
        type: 'line',
        source: sourceId,
        filter: geometryIn(['LineString', 'MultiLineString', ...polygonTypes]),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colorProperty('stroke', '#555555'),
          'line-width': numberProperty('stroke-width', 2),
          'line-opacity': numberProperty('stroke-opacity', 1),
        },
      },
      before
    )
    map.addLayer(
      {
        id: pointId,
        type: 'circle',
        source: sourceId,
        filter: geometryIn(['Point', 'MultiPoint']),
        paint: {
          'circle-color': colorProperty('marker-color', '#7e7e7e'),
          'circle-radius': ['match', ['to-string', ['get', 'marker-size']], 'small', 3, 'large', 7, 5],
        },
      },
      before
    )
    const entry = { sourceId, layerIds: [fillId, lineId, pointId], revision: -1, drawnCount: 0 }
    entries.set(id, entry)
    drawnIds.value = [...drawnIds.value, id]
    applyVisibility(id)
    return entry
  }

  const sync = (): void => {
    const map = mapRef
    if (!map) return
    const currentIds = new Set(overlays.value.map((overlay) => overlay.id))
    for (const id of [...entries.keys()]) {
      if (!currentIds.has(id)) removeEntry(id)
    }

    // A source takes the whole collection, so an append re-sends every feature; the throttle above keeps that cheap.
    for (const overlay of overlays.value) {
      const entry = entries.get(overlay.id) ?? addEntry(map, overlay.id)
      if (entry.revision === overlay.revision && entry.drawnCount === overlay.features.length) continue
      const collection: FeatureCollection = { type: 'FeatureCollection', features: overlay.features }
      upsertGeoJsonSource(map, entry.sourceId, collection)
      entry.revision = overlay.revision
      entry.drawnCount = overlay.features.length
    }
  }

  const scheduleSync = (): void => {
    if (syncTimer !== undefined) return
    syncTimer = setTimeout(() => {
      syncTimer = undefined
      sync()
    }, syncIntervalMs)
  }

  const selectorEntries = computed<MapLayerSelectorEntry[]>(() =>
    drawnIds.value.map((id) => ({
      id: `${selectorEntryPrefix}${id}`,
      label: overlays.value.find((overlay) => overlay.id === id)?.name ?? id,
      active: !hiddenOnMap.value.includes(id),
    }))
  )

  const setOverlayShown = (entryId: string, shown: boolean): void => {
    if (!entryId.startsWith(selectorEntryPrefix)) return
    const id = entryId.slice(selectorEntryPrefix.length)
    const label = selectorEntries.value.find((entry) => entry.id === entryId)?.label ?? id
    logUserAction(`${shown ? 'Enabled' : 'Disabled'} external map overlay '${label}'`)
    hiddenOnMap.value = shown
      ? hiddenOnMap.value.filter((hiddenId) => hiddenId !== id)
      : [...new Set([...hiddenOnMap.value, id])]
    applyVisibility(id)
  }

  const init = (map: MapLibreMap): void => {
    mapRef = map
    sync()
    stopWatch = watch(overlays, scheduleSync)
  }

  const destroy = (): void => {
    stopWatch?.()
    stopWatch = undefined
    clearTimeout(syncTimer)
    syncTimer = undefined
    for (const id of [...entries.keys()]) removeEntry(id)
    mapRef = undefined
  }

  return { selectorEntries, setOverlayShown, init, destroy }
}

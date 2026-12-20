import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type NativeSyntheticEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map as MapLibreMap,
  type CameraRef,
  type PressEventWithFeatures,
  type StyleSpecification,
  type ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native';
import * as Network from 'expo-network';

import { AppText, Button, Divider, GlassSurface } from '@/components/ui';
import {
  getMetroLineToken,
  resolveMetroLineTokenId,
} from '@/constants/metroLines';
import { useFeedback } from '@/hooks/useFeedback';
import { useTheme } from '@/hooks/useTheme';
import type { GeoCoordinates } from '@/services/location/nearbyStations';
import {
  buildCorridorLinesGeoJson,
  buildOfflineFallbackStyle,
  buildStationsGeoJson,
  buildUserLocationGeoJson,
  DELHI_NCR_CENTER,
  getBasemapStyleUrl,
  MAP_DEFAULT_ZOOM,
  MAP_MAX_ZOOM,
  MAP_MIN_ZOOM,
  MAP_RECENTER_GPS_ZOOM,
} from '@/services/map/metroGeoJson';
import { formatMetroLineShortLabel } from '@/services/stations/textFormatters';
import type { OfflineTransitGraph } from '@/services/storage/types';
import { impactLight, selectionTick } from '@/utils/haptics';

const YOU_ARE_HERE_BLUE = '#3B82F6';
const ZOOM_BUTTON_STEP = 1.2;

const ORDERED_LEGEND_IDS = [
  'red',
  'yellow',
  'blue',
  'green',
  'violet',
  'pink',
  'magenta',
  'grey',
  'orange',
  'aqua',
  'rapid',
] as const;

interface SelectedStationInfo {
  readonly stationId: string;
  readonly stationName: string;
  readonly lineIds: readonly string[];
  readonly longitude: number;
  readonly latitude: number;
}

export interface NetworkMapCanvasProps {
  readonly graph: OfflineTransitGraph;
  readonly highlightLineId: string | null;
  readonly userCoords?: GeoCoordinates | null;
  readonly primaryFormerByStation?: ReadonlyMap<string, string>;
  readonly topControlsOffset: number;
  readonly bottomDockOffset: number;
  readonly onSelectStation: (stationId: string) => void;
  readonly onSetOrigin?: (stationId: string) => void;
  readonly onSetDestination?: (stationId: string) => void;
}

/**
 * Full-bleed MapLibre Native geographic transit map with OpenFreeMap Dark/Light
 * basemap, automatic offline Yamuna fallback style, GPU-rendered corridors,
 * concentric double-ring interchanges, zoom-tiered SymbolLayer labels, and
 * GL-safe frosted glass overlays.
 */
export function NetworkMapCanvas({
  graph,
  highlightLineId,
  userCoords = null,
  primaryFormerByStation,
  topControlsOffset,
  bottomDockOffset,
  onSelectStation,
  onSetOrigin,
  onSetDestination,
}: NetworkMapCanvasProps) {
  const { theme } = useTheme();
  const { openFeedback } = useFeedback();
  const isDark = theme.mode === 'dark';
  const cameraRef = useRef<CameraRef>(null);

  const [legendOpen, setLegendOpen] = useState(false);
  const [selectedStation, setSelectedStation] =
    useState<SelectedStationInfo | null>(null);
  const [currentZoom, setCurrentZoom] = useState(MAP_DEFAULT_ZOOM);
  const [useOfflineFallback, setUseOfflineFallback] = useState(false);

  // Detect connectivity on mount; fall back seamlessly when offline
  useEffect(() => {
    let cancelled = false;
    Network.getNetworkStateAsync()
      .then((state) => {
        if (cancelled) return;
        const online =
          Boolean(state.isConnected) && state.isInternetReachable !== false;
        setUseOfflineFallback(!online);
      })
      .catch(() => {
        if (!cancelled) setUseOfflineFallback(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Also reset fallback flag when theme changes only if device is online
  const mapStyle = useMemo<string | StyleSpecification>(() => {
    if (useOfflineFallback) {
      return buildOfflineFallbackStyle(
        theme.mode,
      ) as unknown as StyleSpecification;
    }
    return getBasemapStyleUrl(theme.mode);
  }, [theme.mode, useOfflineFallback]);

  const lineCodeById = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of graph.nodes.values()) {
      if (!map.has(node.lineId)) {
        map.set(node.lineId, node.lineCode);
      }
    }
    return map;
  }, [graph]);

  const corridorsGeoJson = useMemo(
    () => buildCorridorLinesGeoJson(graph, theme.mode, highlightLineId),
    [graph, highlightLineId, theme.mode],
  );

  const stationsGeoJson = useMemo(
    () =>
      buildStationsGeoJson(
        graph,
        theme.mode,
        selectedStation?.stationId ?? null,
        highlightLineId,
      ),
    [graph, highlightLineId, selectedStation?.stationId, theme.mode],
  );

  const userLocationGeoJson = useMemo(
    () => buildUserLocationGeoJson(userCoords),
    [userCoords],
  );

  const handleRegionDidChange = useCallback(
    (event: NativeSyntheticEvent<ViewStateChangeEvent>) => {
      const z = event.nativeEvent?.zoom;
      if (typeof z === 'number' && Number.isFinite(z)) {
        setCurrentZoom(z);
      }
    },
    [],
  );

  const handleZoomBy = useCallback(
    (delta: number) => {
      selectionTick();
      const targetZoom = Math.max(
        MAP_MIN_ZOOM,
        Math.min(MAP_MAX_ZOOM, currentZoom + delta),
      );
      setCurrentZoom(targetZoom);
      cameraRef.current?.zoomTo(targetZoom, { duration: 240 });
    },
    [currentZoom],
  );

  const handleRecenter = useCallback(() => {
    selectionTick();
    if (userCoords) {
      cameraRef.current?.easeTo({
        center: [userCoords.longitude, userCoords.latitude],
        zoom: MAP_RECENTER_GPS_ZOOM,
        duration: 420,
      });
      setCurrentZoom(MAP_RECENTER_GPS_ZOOM);
      return;
    }
    cameraRef.current?.easeTo({
      center: [DELHI_NCR_CENTER[0], DELHI_NCR_CENTER[1]],
      zoom: MAP_DEFAULT_ZOOM,
      duration: 420,
    });
    setCurrentZoom(MAP_DEFAULT_ZOOM);
  }, [userCoords]);

  const handleStationPress = useCallback(
    (event: NativeSyntheticEvent<PressEventWithFeatures>) => {
      const features = event.nativeEvent?.features;
      if (!features || features.length === 0) return;

      event.stopPropagation();

      // Prefer selected/interchange if multiple dots overlap the 44px hitbox
      let chosen = features[0]!;
      for (const f of features) {
        const props = f.properties as Record<string, unknown> | null;
        if (props?.isInterchange === true) {
          chosen = f;
          break;
        }
      }

      const props = chosen.properties as Record<string, unknown> | null;
      const stationId =
        typeof props?.stationId === 'string' ? props.stationId : null;
      if (!stationId) return;

      const stationRec = graph.stations.get(stationId);
      const geom = chosen.geometry;
      const coords =
        geom && geom.type === 'Point' ? geom.coordinates : undefined;
      const lng =
        stationRec?.longitude ?? (typeof coords?.[0] === 'number' ? coords[0] : null);
      const lat =
        stationRec?.latitude ?? (typeof coords?.[1] === 'number' ? coords[1] : null);
      if (lng === null || lat === null) return;

      const lineIdsSet = new Set<string>();
      for (const nid of graph.stationNodes.get(stationId) ?? []) {
        const node = graph.nodes.get(nid);
        if (node) lineIdsSet.add(node.lineId);
      }

      impactLight();
      setLegendOpen(false);
      setSelectedStation({
        stationId,
        stationName:
          stationRec?.stationName ??
          (typeof props?.name === 'string' ? props.name : stationId),
        lineIds: [...lineIdsSet].sort(),
        longitude: lng,
        latitude: lat,
      });

      // Gently nudge camera slightly south so the station stays visible above the sheet
      const targetZoom = Math.max(currentZoom, 12.2);
      cameraRef.current?.easeTo({
        center: [lng, lat - 0.008 / Math.max(1, targetZoom - 10)],
        zoom: targetZoom,
        duration: 320,
      });
    },
    [currentZoom, graph],
  );

  const handleEmptyMapPress = useCallback(() => {
    setSelectedStation(null);
    setLegendOpen(false);
  }, []);

  const handleMapLoadFailed = useCallback(() => {
    setUseOfflineFallback(true);
  }, []);

  const selectedFormerName = selectedStation
    ? primaryFormerByStation?.get(selectedStation.stationId) ?? null
    : null;

  const haloColor = isDark ? '#0E0E11' : '#FFFFFF';
  const labelTextColor = isDark ? '#F4F4F5' : '#111114';
  const labelMutedColor = isDark ? '#E4E4E7' : '#27272A';
  const rapidCasingColor = isDark ? '#0E0E11' : '#FFFFFF';
  const ringContrastColor = isDark ? '#F4F4F5' : '#111114';
  const dotInnerFill = isDark ? '#18181D' : '#FFFFFF';
  const accentColor = theme.colors.brandAccent;

  const controlsBottom = selectedStation
    ? bottomDockOffset + 196
    : bottomDockOffset + 8;

  return (
    <View style={styles.container}>
      <MapLibreMap
        style={styles.map}
        mapStyle={mapStyle}
        androidView="surface"
        dragPan
        touchZoom
        doubleTapZoom
        doubleTapHoldZoom
        touchRotate={false}
        touchPitch={false}
        attribution={false}
        logo={false}
        compass={false}
        scaleBar={false}
        onPress={handleEmptyMapPress}
        onRegionDidChange={handleRegionDidChange}
        onDidFailLoadingMap={handleMapLoadFailed}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{
            center: [DELHI_NCR_CENTER[0], DELHI_NCR_CENTER[1]],
            zoom: MAP_DEFAULT_ZOOM,
            pitch: 0,
            bearing: 0,
          }}
          minZoom={MAP_MIN_ZOOM}
          maxZoom={MAP_MAX_ZOOM}
        />

        {/* Corridors + Walk Connectors */}
        <GeoJSONSource id="metro-corridors" data={corridorsGeoJson}>
          {/* 1. Walk Connectors (dashed grey) */}
          <Layer
            id="metro-walk-connectors"
            type="line"
            filter={['==', ['get', 'isWalkConnector'], true]}
            layout={{
              'line-cap': 'round',
              'line-join': 'round',
            }}
            paint={{
              'line-color': '#94A3B8',
              'line-width': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                1.8,
                15,
                3.2,
              ],
              'line-dasharray': [2, 2],
              'line-opacity': ['case', ['get', 'isDimmed'], 0.25, 0.9],
            }}
          />

          {/* 2. Rapid Metro outer casing for unmistakable separation from Blue/Aqua */}
          <Layer
            id="metro-rapid-casing"
            type="line"
            filter={['==', ['get', 'isRapidMetro'], true]}
            layout={{
              'line-cap': 'round',
              'line-join': 'round',
            }}
            paint={{
              'line-color': rapidCasingColor,
              'line-width': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                5.0,
                15,
                9.0,
              ],
              'line-opacity': ['case', ['get', 'isDimmed'], 0.16, 0.95],
            }}
          />

          {/* 3. Solid Metro Tracks */}
          <Layer
            id="metro-tracks"
            type="line"
            filter={['!=', ['get', 'isWalkConnector'], true]}
            layout={{
              'line-cap': 'round',
              'line-join': 'round',
            }}
            paint={{
              'line-color': ['get', 'color'],
              'line-width': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                2.5,
                15,
                5.5,
              ],
              'line-opacity': ['case', ['get', 'isDimmed'], 0.22, 1.0],
            }}
          />
        </GeoJSONSource>

        {/* Stations + Labels */}
        <GeoJSONSource
          id="metro-stations"
          data={stationsGeoJson}
          onPress={handleStationPress}
        >
          {/* 4. Regular Station Dots */}
          <Layer
            id="metro-stations-regular"
            type="circle"
            filter={['!', ['get', 'isInterchange']]}
            paint={{
              'circle-radius': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                2.6,
                13,
                4.2,
                15,
                5.5,
              ],
              'circle-color': dotInnerFill,
              'circle-stroke-color': ['get', 'primaryColor'],
              'circle-stroke-width': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                1.5,
                15,
                2.4,
              ],
              'circle-opacity': ['case', ['get', 'isDimmed'], 0.22, 1.0],
              'circle-stroke-opacity': ['case', ['get', 'isDimmed'], 0.22, 1.0],
            }}
          />

          {/* 5a. Concentric Double-Ring Interchange Outer Halo */}
          <Layer
            id="metro-interchanges-outer"
            type="circle"
            filter={['==', ['get', 'isInterchange'], true]}
            paint={{
              'circle-radius': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                5.5,
                13,
                7.5,
                15,
                9.5,
              ],
              'circle-color': ringContrastColor,
              'circle-stroke-color': haloColor,
              'circle-stroke-width': 1.6,
              'circle-opacity': ['case', ['get', 'isDimmed'], 0.25, 1.0],
              'circle-stroke-opacity': ['case', ['get', 'isDimmed'], 0.25, 1.0],
            }}
          />

          {/* 5b. Concentric Double-Ring Interchange Inner Core */}
          <Layer
            id="metro-interchanges-inner"
            type="circle"
            filter={['==', ['get', 'isInterchange'], true]}
            paint={{
              'circle-radius': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                2.6,
                13,
                3.8,
                15,
                4.8,
              ],
              'circle-color': dotInnerFill,
              'circle-stroke-color': ringContrastColor,
              'circle-stroke-width': 1.0,
              'circle-opacity': ['case', ['get', 'isDimmed'], 0.25, 1.0],
            }}
          />

          {/* 6. Selected Station Highlight Glow */}
          <Layer
            id="metro-station-selected-ring"
            type="circle"
            filter={['==', ['get', 'isSelected'], true]}
            paint={{
              'circle-radius': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                12,
                14,
                16,
              ],
              'circle-color': accentColor,
              'circle-opacity': 0.28,
              'circle-stroke-color': accentColor,
              'circle-stroke-width': 2.2,
            }}
          />

          {/* 7a. Native Labels — Major Interchanges & Termini (all zoom levels) */}
          <Layer
            id="metro-labels-major"
            type="symbol"
            filter={['==', ['get', 'priorityRank'], 1]}
            layout={{
              'text-field': ['get', 'name'],
              'text-size': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                10.5,
                13,
                12,
                15,
                13.5,
              ],
              'text-max-width': 10,
              'text-offset': [0, 0.95],
              'text-anchor': 'top',
              'text-allow-overlap': false,
              'symbol-sort-key': [
                'case',
                ['get', 'isSelected'],
                0,
                ['get', 'isInterchange'],
                1,
                2,
              ],
            }}
            paint={{
              'text-color': labelTextColor,
              'text-halo-color': haloColor,
              'text-halo-width': 1.8,
              'text-opacity': ['case', ['get', 'isDimmed'], 0.25, 1.0],
            }}
          />

          {/* 7b. Native Labels — Regular Stations (z >= 11.4, GPU collision free) */}
          <Layer
            id="metro-labels-regular"
            type="symbol"
            minzoom={11.4}
            filter={['==', ['get', 'priorityRank'], 2]}
            layout={{
              'text-field': ['get', 'name'],
              'text-size': [
                'interpolate',
                ['linear'],
                ['zoom'],
                11.4,
                10,
                13.8,
                11.5,
                15.5,
                12.5,
              ],
              'text-max-width': 10,
              'text-offset': [0, 0.85],
              'text-anchor': 'top',
              'text-allow-overlap': false,
              'symbol-sort-key': ['case', ['get', 'isSelected'], 0, 10],
            }}
            paint={{
              'text-color': labelMutedColor,
              'text-halo-color': haloColor,
              'text-halo-width': 1.8,
              'text-opacity': ['case', ['get', 'isDimmed'], 0.2, 1.0],
            }}
          />
        </GeoJSONSource>

        {/* 8. "You Are Here" Passive GPS Marker */}
        <GeoJSONSource id="user-location-source" data={userLocationGeoJson}>
          <Layer
            id="user-location-halo"
            type="circle"
            paint={{
              'circle-radius': 16,
              'circle-color': YOU_ARE_HERE_BLUE,
              'circle-opacity': 0.24,
            }}
          />
          <Layer
            id="user-location-core"
            type="circle"
            paint={{
              'circle-radius': 6.5,
              'circle-color': YOU_ARE_HERE_BLUE,
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': 2.2,
            }}
          />
        </GeoJSONSource>
      </MapLibreMap>

      {/* Top-left floating Legend Pill */}
      <View
        style={[styles.topLeftAnchor, { top: topControlsOffset }]}
        pointerEvents="box-none"
      >
        <GlassSurface
          disableAndroidBlur
          borderRadius={999}
          intensity={38}
          contentStyle={styles.legendToggleContent}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={legendOpen ? 'Hide map legend' : 'Show map legend'}
            onPress={() => {
              selectionTick();
              setLegendOpen((prev) => !prev);
            }}
            style={styles.legendToggleBtn}
          >
            <Ionicons
              name={legendOpen ? 'close' : 'layers-outline'}
              size={16}
              color={theme.colors.textPrimary}
            />
            <AppText variant="label" tone="primary" style={{ fontWeight: '600' }}>
              Legend
            </AppText>
          </Pressable>
        </GlassSurface>

        {useOfflineFallback ? (
          <GlassSurface
            disableAndroidBlur
            borderRadius={999}
            intensity={32}
            pointerEvents="none"
            contentStyle={styles.offlineChipContent}
          >
            <AppText variant="label" tone="secondary">
              Offline base
            </AppText>
          </GlassSurface>
        ) : null}
      </View>

      {/* Expandable Legend Card */}
      {legendOpen ? (
        <GlassSurface
          disableAndroidBlur
          borderRadius={16}
          intensity={46}
          style={[styles.legendPanel, { top: topControlsOffset + 52 }]}
          contentStyle={styles.legendPanelContent}
        >
          <ScrollView
            style={{ maxHeight: 230 }}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.legendList}
          >
            {ORDERED_LEGEND_IDS.map((id) => {
              const token = getMetroLineToken(id, theme.mode);
              return (
                <View key={id} style={styles.legendItem}>
                  {id === 'rapid' ? (
                    <View
                      style={[
                        styles.legendRapidSwatch,
                        {
                          borderColor: token.color,
                          backgroundColor: theme.colors.surface,
                        },
                      ]}
                    />
                  ) : (
                    <View
                      style={[
                        styles.legendSwatch,
                        { backgroundColor: token.color },
                      ]}
                    />
                  )}
                  <AppText variant="caption" tone="primary" numberOfLines={1}>
                    {token.label}
                  </AppText>
                </View>
              );
            })}
            <View style={styles.legendItem}>
              <View style={styles.legendWalkRow}>
                <View
                  style={[
                    styles.legendDash,
                    { backgroundColor: theme.colors.textTertiary },
                  ]}
                />
                <View
                  style={[
                    styles.legendDash,
                    { backgroundColor: theme.colors.textTertiary },
                  ]}
                />
              </View>
              <AppText variant="caption" tone="secondary">
                Walking transfer
              </AppText>
            </View>
            <View style={styles.legendItem}>
              <View
                style={[
                  styles.legendInterchangeRing,
                  {
                    borderColor: theme.colors.textPrimary,
                    backgroundColor: theme.colors.surface,
                  },
                ]}
              >
                <View
                  style={[
                    styles.legendInterchangeDot,
                    { backgroundColor: theme.colors.textPrimary },
                  ]}
                />
              </View>
              <AppText variant="caption" tone="secondary">
                Interchange station
              </AppText>
            </View>
          </ScrollView>

          <Divider style={{ marginTop: 8, marginBottom: 4 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Report a map issue"
            onPress={() => {
              selectionTick();
              setLegendOpen(false);
              openFeedback({
                defaultCategory: 'Map Issue',
                contextLabel: 'Screen: Map',
              });
            }}
            style={({ pressed }) => [
              styles.reportMapBtn,
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Ionicons
              name="flag-outline"
              size={14}
              color={theme.colors.textSecondary}
            />
            <AppText
              variant="label"
              tone="secondary"
              style={{ fontWeight: '600' }}
            >
              Report a map issue
            </AppText>
          </Pressable>
          <AppText
            variant="label"
            tone="secondary"
            style={styles.attributionFooter}
          >
            Map data © OpenFreeMap · OpenMapTiles · OpenStreetMap
          </AppText>
        </GlassSurface>
      ) : null}

      {/* Right-edge stacked 44x44 Zoom & Recenter controls */}
      <View
        style={[styles.zoomControls, { bottom: controlsBottom }]}
        pointerEvents="box-none"
      >
        <GlassSurface disableAndroidBlur borderRadius={22} intensity={40}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zoom in"
            disabled={currentZoom >= MAP_MAX_ZOOM - 0.1}
            onPress={() => handleZoomBy(ZOOM_BUTTON_STEP)}
            style={({ pressed }) => [
              styles.zoomBtn,
              {
                opacity:
                  currentZoom >= MAP_MAX_ZOOM - 0.1 ? 0.4 : pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="add" size={20} color={theme.colors.textPrimary} />
          </Pressable>
        </GlassSurface>

        <GlassSurface disableAndroidBlur borderRadius={22} intensity={40}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zoom out"
            disabled={currentZoom <= MAP_MIN_ZOOM + 0.1}
            onPress={() => handleZoomBy(-ZOOM_BUTTON_STEP)}
            style={({ pressed }) => [
              styles.zoomBtn,
              {
                opacity:
                  currentZoom <= MAP_MIN_ZOOM + 0.1 ? 0.4 : pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="remove" size={20} color={theme.colors.textPrimary} />
          </Pressable>
        </GlassSurface>

        <GlassSurface disableAndroidBlur borderRadius={22} intensity={40}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              userCoords
                ? 'Recenter map on your location'
                : 'Reset map to Delhi NCR'
            }
            onPress={handleRecenter}
            style={({ pressed }) => [
              styles.zoomBtn,
              { opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons
              name={userCoords ? 'locate' : 'scan-outline'}
              size={19}
              color={userCoords ? YOU_ARE_HERE_BLUE : theme.colors.textPrimary}
            />
          </Pressable>
        </GlassSurface>
      </View>

      {/* In-Tree Floating Glass Station Bottom Sheet */}
      {selectedStation ? (
        <GlassSurface
          disableAndroidBlur
          borderRadius={20}
          intensity={50}
          style={[styles.stationSheet, { bottom: bottomDockOffset }]}
          contentStyle={styles.stationSheetContent}
        >
          <View style={styles.stationCardHeader}>
            <View style={{ flex: 1, gap: 4 }}>
              <AppText variant="section" tone="primary" numberOfLines={1}>
                {selectedStation.stationName}
              </AppText>
              {selectedFormerName ? (
                <AppText variant="caption" tone="secondary" numberOfLines={1}>
                  {`Formerly ${selectedFormerName}`}
                </AppText>
              ) : null}
              <View style={styles.stationLineBadges}>
                {selectedStation.lineIds.map((lid) => {
                  const code = lineCodeById.get(lid);
                  const token = getMetroLineToken(
                    resolveMetroLineTokenId(code, lid),
                    theme.mode,
                  );
                  return (
                    <View
                      key={lid}
                      style={[
                        styles.miniLineChip,
                        { backgroundColor: token.color },
                      ]}
                    >
                      <AppText
                        variant="label"
                        style={{
                          fontWeight: '700',
                          color: token.textOnColor,
                        }}
                      >
                        {formatMetroLineShortLabel(code, lid)}
                      </AppText>
                    </View>
                  );
                })}
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss station preview"
              onPress={() => setSelectedStation(null)}
              style={styles.sheetCloseBtn}
            >
              <Ionicons
                name="close"
                size={18}
                color={theme.colors.textSecondary}
              />
            </Pressable>
          </View>

          <View style={styles.sheetActionsRow}>
            {onSetOrigin ? (
              <Button
                label="Set as From"
                variant="secondary"
                style={styles.sheetActionBtn}
                onPress={() => {
                  selectionTick();
                  onSetOrigin(selectedStation.stationId);
                }}
              />
            ) : null}
            {onSetDestination ? (
              <Button
                label="Set as To"
                variant="primary"
                style={styles.sheetActionBtn}
                onPress={() => {
                  selectionTick();
                  onSetDestination(selectedStation.stationId);
                }}
              />
            ) : null}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open Station Details for ${selectedStation.stationName}`}
            onPress={() => onSelectStation(selectedStation.stationId)}
            style={({ pressed }) => [
              styles.detailsLinkRow,
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <AppText
              variant="caption"
              tone="primary"
              style={{ fontWeight: '600' }}
            >
              Station Details
            </AppText>
            <Ionicons
              name="chevron-forward"
              size={15}
              color={theme.colors.textSecondary}
            />
          </Pressable>
        </GlassSurface>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  map: {
    flex: 1,
  },
  topLeftAnchor: {
    position: 'absolute',
    left: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendToggleContent: {
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  legendToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 14,
  },
  offlineChipContent: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  legendPanel: {
    position: 'absolute',
    left: 14,
    width: 220,
  },
  legendPanelContent: {
    padding: 12,
  },
  legendList: {
    gap: 7,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendSwatch: {
    width: 14,
    height: 4,
    borderRadius: 2,
  },
  legendRapidSwatch: {
    width: 14,
    height: 6,
    borderRadius: 3,
    borderWidth: 1.5,
  },
  legendWalkRow: {
    width: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  legendDash: {
    width: 5,
    height: 2,
    borderRadius: 1,
  },
  legendInterchangeRing: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 1,
  },
  legendInterchangeDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  reportMapBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
  },
  attributionFooter: {
    marginTop: 4,
    fontSize: 10,
    lineHeight: 13,
    textAlign: 'center',
    opacity: 0.8,
  },
  zoomControls: {
    position: 'absolute',
    right: 14,
    gap: 8,
  },
  zoomBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stationSheet: {
    position: 'absolute',
    left: 14,
    right: 14,
  },
  stationSheetContent: {
    padding: 14,
    gap: 10,
  },
  stationCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  sheetCloseBtn: {
    width: 44,
    height: 44,
    marginTop: -8,
    marginRight: -8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stationLineBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  miniLineChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  sheetActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sheetActionBtn: {
    flex: 1,
    minHeight: 44,
  },
  detailsLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 32,
  },
});

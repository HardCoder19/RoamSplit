import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  LayoutChangeEvent,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Path } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { ItineraryStop, TransportMode } from '../types';
import { COLORS } from '../theme/colors';
import { LocationPhotoBackdrop } from './LocationPhotoBackdrop';
import { prefetchLocationPhotos } from '../utils/locationPhoto';
import { formatMoney } from '../utils/settlements';

interface Props {
  stops: ItineraryStop[];
  currency: string;
  activeIndex: number;
  onSelectIndex: (idx: number) => void;
  autoPlayTrigger: number;
  onAskAiPlan: () => void;
}

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

const TRANSPORT_ICON: Record<TransportMode, keyof typeof Ionicons.glyphMap> = {
  flight: 'airplane',
  train: 'train',
  car: 'car',
  ferry: 'boat',
  walk: 'walk',
};

interface MapPoint {
  x: number;
  y: number;
}

function buildRoutePoints(stops: ItineraryStop[], width: number, height: number): MapPoint[] {
  const padX = 36;
  const usableW = Math.max(120, width - padX * 2);

  if (stops.length === 0) return [];
  if (stops.length === 1) {
    return [{ x: width / 2, y: height * 0.42 }];
  }

  return stops.map((_, idx) => {
    const t = idx / (stops.length - 1);
    const x = padX + t * usableW;
    const wave = Math.sin(idx * 1.4 + 0.4) * (height * 0.16);
    const y = Math.min(height - 30, Math.max(18, height * 0.38 + wave));
    return { x, y };
  });
}

function buildSmoothSvgPath(points: MapPoint[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

export const AnimatedJourneyTheater: React.FC<Props> = ({
  stops,
  currency,
  activeIndex,
  onSelectIndex,
  autoPlayTrigger,
  onAskAiPlan,
}) => {
  const safeIndex = Math.min(Math.max(activeIndex, 0), Math.max(0, stops.length - 1));
  const activeStop = stops[safeIndex];

  const [isPlaying, setIsPlaying] = useState(false);
  const [mapWidth, setMapWidth] = useState(320);
  const mapHeight = 76;
  const railWidth = Math.max(mapWidth, stops.length * 72);

  const travelerX = useRef(new Animated.Value(28)).current;
  const travelerY = useRef(new Animated.Value(28)).current;
  const infoFade = useRef(new Animated.Value(1)).current;

  const points = useMemo(
    () => buildRoutePoints(stops, railWidth, mapHeight),
    [stops, railWidth]
  );

  const fullPathD = useMemo(() => buildSmoothSvgPath(points), [points]);
  const visitedPathD = useMemo(
    () => buildSmoothSvgPath(points.slice(0, safeIndex + 1)),
    [points, safeIndex]
  );

  useEffect(() => {
    prefetchLocationPhotos(stops);
  }, [stops]);

  useEffect(() => {
    if (autoPlayTrigger > 0 && stops.length > 1) {
      setIsPlaying(true);
    }
  }, [autoPlayTrigger, stops.length]);

  useEffect(() => {
    const target = points[safeIndex];
    if (!target) return;

    Animated.parallel([
      Animated.timing(travelerX, {
        toValue: target.x,
        duration: 620,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(travelerY, {
        toValue: target.y,
        duration: 620,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.sequence([
        Animated.timing(infoFade, {
          toValue: 0.72,
          duration: 110,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(infoFade, {
          toValue: 1,
          duration: 240,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
    ]).start();
  }, [safeIndex, points, travelerX, travelerY, infoFade]);

  useEffect(() => {
    if (!isPlaying || stops.length <= 1) return;
    const timer = setInterval(() => {
      onSelectIndex((safeIndex + 1) % stops.length);
    }, 3200);
    return () => clearInterval(timer);
  }, [isPlaying, safeIndex, stops.length, onSelectIndex]);

  const handleMapLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 40) setMapWidth(w);
  };

  if (!activeStop) {
    return (
      <View style={styles.emptyCard}>
        <Ionicons name="map-outline" size={28} color={COLORS.inkMuted} />
        <Text style={styles.emptyTitle}>No itinerary yet</Text>
        <Text style={styles.emptySubtitle}>
          Add stops manually or import a trip plan in the Assistant tab.
        </Text>
        <TouchableOpacity style={styles.emptyBtn} onPress={onAskAiPlan}>
          <Text style={styles.emptyBtnText}>Open Assistant</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const transportIcon = TRANSPORT_ICON[activeStop.transportFromPrev] ?? 'airplane';
  const cleanStopTime = (activeStop.timeLabel ?? '')
    .replace(/^day\s*\d+\s*([•·:-]\s*)?/i, '')
    .trim();

  return (
    <View style={styles.card}>
      {/* Live Location Photography Stage */}
      <View style={styles.sceneWrapper}>
        <LocationPhotoBackdrop
          placeName={activeStop.placeName}
          title={activeStop.title}
          mapLocation={activeStop.mapLocation}
          country={activeStop.country}
          theme={activeStop.theme}
          imageUrl={activeStop.imageUrl}
          lat={activeStop.lat}
          lng={activeStop.lng}
          height={232}
          blurBottomHeight={132}
        />

        {/* Subtle top + bottom scrims paired with the progressive bottom blur */}
        <LinearGradient
          colors={[
            'rgba(15,23,42,0.28)',
            'rgba(15,23,42,0)',
            'rgba(15,23,42,0.34)',
            'rgba(15,23,42,0.68)',
          ]}
          locations={[0, 0.35, 0.65, 1]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />

        <View style={styles.sceneOverlay}>
          {/* Top quiet utility row */}
          <View style={styles.sceneTopRow}>
            <View style={styles.stepPill}>
              <Text style={styles.stepMeta}>
                Day {activeStop.day}
                {cleanStopTime ? ` · ${cleanStopTime}` : ''} · {safeIndex + 1} of {stops.length}
              </Text>
            </View>

            <View style={styles.sceneControls}>
              <TouchableOpacity
                style={styles.iconGlassBtn}
                onPress={() => {
                  setIsPlaying(false);
                  onSelectIndex((safeIndex - 1 + stops.length) % stops.length);
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="chevron-back" size={14} color="#FFFFFF" />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.iconGlassBtn, isPlaying && styles.iconGlassBtnActive]}
                onPress={() => setIsPlaying((p) => !p)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons
                  name={isPlaying ? 'pause' : 'play'}
                  size={13}
                  color={isPlaying ? COLORS.onPrimary : '#FFFFFF'}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.iconGlassBtn}
                onPress={() => {
                  setIsPlaying(false);
                  onSelectIndex((safeIndex + 1) % stops.length);
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="chevron-forward" size={14} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </View>

          {/* Bottom editorial caption */}
          <Animated.View style={[styles.sceneInfoBlock, { opacity: infoFade }]}>
            <Text style={styles.placeLine} numberOfLines={1}>
              {activeStop.placeName}
              {activeStop.country ? `, ${activeStop.country}` : ''}
              {activeStop.estimatedCost
                ? ` · est. ${formatMoney(activeStop.estimatedCost, currency)}`
                : ''}
            </Text>
            <Text style={styles.stopTitle} numberOfLines={2}>
              {activeStop.title}
            </Text>
            {activeStop.notes ? (
              <Text style={styles.stopNotes} numberOfLines={2}>
                {activeStop.notes}
              </Text>
            ) : null}
          </Animated.View>
        </View>
      </View>

      {/* Compact Interactive Route Rail (horizontally scrollable for long trips) */}
      <View style={styles.mapSection} onLayout={handleMapLayout}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ width: railWidth }}
        >
          <View style={[styles.mapCanvas, { width: railWidth }]}>
            <Svg width={railWidth} height={mapHeight}>
            {fullPathD ? (
              <Path
                d={fullPathD}
                stroke={COLORS.border}
                strokeWidth="2"
                strokeDasharray="4,4"
                fill="none"
              />
            ) : null}

            {visitedPathD ? (
              <Path
                d={visitedPathD}
                stroke={COLORS.ink}
                strokeWidth="2.2"
                fill="none"
              />
            ) : null}

            {points.map((pt, idx) => {
              const isVisited = idx <= safeIndex;
              const isCurrent = idx === safeIndex;
              return (
                <Circle
                  key={stops[idx].id}
                  cx={pt.x}
                  cy={pt.y}
                  r={isCurrent ? 6.5 : 4.5}
                  fill={isCurrent ? COLORS.primary : isVisited ? COLORS.ink : COLORS.surface}
                  stroke={isCurrent ? COLORS.surface : isVisited ? COLORS.ink : COLORS.inkMuted}
                  strokeWidth={isCurrent ? 2 : 1.5}
                />
              );
            })}
          </Svg>

          {/* Tappable waypoints */}
          {points.map((pt, idx) => {
            const stop = stops[idx];
            const isCurrent = idx === safeIndex;
            const shortPlace = stop.placeName.split(',')[0];
            return (
              <TouchableOpacity
                key={`tap-${stop.id}`}
                activeOpacity={0.7}
                onPress={() => {
                  setIsPlaying(false);
                  onSelectIndex(idx);
                }}
                style={[
                  styles.waypointTouch,
                  { left: pt.x - 32, top: 0, height: mapHeight },
                ]}
              >
                <Text
                  style={[
                    styles.waypointLabel,
                    isCurrent && styles.waypointLabelActive,
                  ]}
                  numberOfLines={1}
                >
                  {shortPlace}
                </Text>
              </TouchableOpacity>
            );
          })}

          {/* Gliding Minimal Transport Indicator */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.travelerMarker,
              {
                transform: [
                  { translateX: Animated.subtract(travelerX, 12) },
                  { translateY: Animated.subtract(travelerY, 12) },
                ],
              },
            ]}
          >
            <Ionicons name={transportIcon} size={11} color={COLORS.onPrimary} />
          </Animated.View>
        </View>
        </ScrollView>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    backgroundColor: COLORS.surface,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  sceneWrapper: {
    position: 'relative',
    height: 232,
  },
  sceneOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    padding: 16,
    justifyContent: 'space-between',
  },
  sceneTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  stepPill: {
    backgroundColor: 'rgba(15,23,42,0.48)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  stepMeta: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  sceneControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconGlassBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(15,23,42,0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconGlassBtnActive: {
    backgroundColor: COLORS.primary,
  },
  sceneInfoBlock: {
    gap: 4,
  },
  placeLine: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 12,
    fontWeight: '500',
  },
  stopTitle: {
    color: '#FFFFFF',
    fontSize: 21,
    fontWeight: '700',
    lineHeight: 25,
    letterSpacing: -0.3,
  },
  stopNotes: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 12.5,
    lineHeight: 17,
    marginTop: 2,
  },
  mapSection: {
    backgroundColor: COLORS.surface,
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 10,
  },
  mapCanvas: {
    height: 76,
    width: '100%',
    position: 'relative',
  },
  waypointTouch: {
    position: 'absolute',
    width: 64,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 2,
  },
  waypointLabel: {
    fontSize: 10.5,
    fontWeight: '500',
    color: COLORS.inkMuted,
  },
  waypointLabelActive: {
    color: COLORS.ink,
    fontWeight: '600',
  },
  travelerMarker: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    padding: 28,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.ink,
    marginTop: 4,
  },
  emptySubtitle: {
    fontSize: 13,
    color: COLORS.inkSecondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  emptyBtn: {
    marginTop: 10,
    backgroundColor: COLORS.primary,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  emptyBtnText: {
    color: COLORS.onPrimary,
    fontWeight: '600',
    fontSize: 13,
  },
});

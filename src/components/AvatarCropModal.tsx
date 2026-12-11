import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedSheetModal } from './AnimatedSheetModal';
import { COLORS } from '../theme/colors';

const STAGE_SIZE = 260;
const CIRCLE_INSET = 8;
const CIRCLE_DIAMETER = STAGE_SIZE - CIRCLE_INSET * 2; // 244px
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const OUTPUT_SIZE = 512;

export interface CroppedAvatarResult {
  uri: string;
  base64: string;
  mimeType: string;
}

interface AvatarCropModalProps {
  visible: boolean;
  imageUri: string | null;
  onCancel: () => void;
  onConfirm: (result: CroppedAvatarResult) => void;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function loadHtmlImage(uri: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image for cropping.'));
    img.src = uri;
  });
}

/**
 * Interactive circular profile-photo cropper (drag to pan + smooth zoom)
 * that matches the exact circular avatar display frame and exports a crisp 512x512 JPEG.
 */
export const AvatarCropModal: React.FC<AvatarCropModalProps> = ({
  visible,
  imageUri,
  onCancel,
  onConfirm,
}) => {
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [sliderWidth, setSliderWidth] = useState(200);

  const panStartRef = useRef({ x: 0, y: 0 });
  const panRef = useRef({ x: 0, y: 0 });
  panRef.current = pan;

  const boundsRef = useRef({ maxX: 0, maxY: 0 });

  useEffect(() => {
    if (!visible || !imageUri) return;
    let active = true;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setErrorText(null);
    setImgSize(null);

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      loadHtmlImage(imageUri)
        .then((img) => {
          if (!active) return;
          setImgSize({
            w: img.naturalWidth || img.width || 1000,
            h: img.naturalHeight || img.height || 1000,
          });
        })
        .catch(() => {
          if (active) setErrorText('Could not load that image. Try another photo.');
        });
    } else {
      Image.getSize(
        imageUri,
        (w, h) => {
          if (active) setImgSize({ w: w || 1000, h: h || 1000 });
        },
        () => {
          if (active) setImgSize({ w: 1000, h: 1000 });
        }
      );
    }

    return () => {
      active = false;
    };
  }, [visible, imageUri]);

  const layout = useMemo(() => {
    if (!imgSize) {
      return {
        baseScale: 1,
        dispW: STAGE_SIZE,
        dispH: STAGE_SIZE,
        maxX: 0,
        maxY: 0,
        left: 0,
        top: 0,
      };
    }
    const baseScale = Math.max(CIRCLE_DIAMETER / imgSize.w, CIRCLE_DIAMETER / imgSize.h);
    const totalScale = baseScale * zoom;
    const dispW = imgSize.w * totalScale;
    const dispH = imgSize.h * totalScale;
    const maxX = Math.max(0, (dispW - CIRCLE_DIAMETER) / 2);
    const maxY = Math.max(0, (dispH - CIRCLE_DIAMETER) / 2);
    const clampedX = clamp(pan.x, -maxX, maxX);
    const clampedY = clamp(pan.y, -maxY, maxY);
    const left = (STAGE_SIZE - dispW) / 2 + clampedX;
    const top = (STAGE_SIZE - dispH) / 2 + clampedY;

    return { baseScale, dispW, dispH, maxX, maxY, left, top, clampedX, clampedY };
  }, [imgSize, zoom, pan.x, pan.y]);

  boundsRef.current = { maxX: layout.maxX, maxY: layout.maxY };

  // Keep pan state clamped whenever zoom decreases
  useEffect(() => {
    setPan((prev) => {
      const nextX = clamp(prev.x, -layout.maxX, layout.maxX);
      const nextY = clamp(prev.y, -layout.maxY, layout.maxY);
      if (nextX === prev.x && nextY === prev.y) return prev;
      return { x: nextX, y: nextY };
    });
  }, [layout.maxX, layout.maxY]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          panStartRef.current = { ...panRef.current };
        },
        onPanResponderMove: (_evt, gesture) => {
          const { maxX, maxY } = boundsRef.current;
          setPan({
            x: clamp(panStartRef.current.x + gesture.dx, -maxX, maxX),
            y: clamp(panStartRef.current.y + gesture.dy, -maxY, maxY),
          });
        },
      }),
    []
  );

  const sliderResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          const x = evt.nativeEvent.locationX;
          const pct = clamp(x / Math.max(1, sliderWidth), 0, 1);
          setZoom(Number((MIN_ZOOM + pct * (MAX_ZOOM - MIN_ZOOM)).toFixed(2)));
        },
        onPanResponderMove: (evt) => {
          const x = evt.nativeEvent.locationX;
          const pct = clamp(x / Math.max(1, sliderWidth), 0, 1);
          setZoom(Number((MIN_ZOOM + pct * (MAX_ZOOM - MIN_ZOOM)).toFixed(2)));
        },
      }),
    [sliderWidth]
  );

  const adjustZoom = (delta: number) => {
    setZoom((z) => Number(clamp(z + delta, MIN_ZOOM, MAX_ZOOM).toFixed(2)));
  };

  const handleConfirm = async () => {
    if (!imageUri || !imgSize || saving) return;
    setSaving(true);
    setErrorText(null);

    try {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const htmlImg = await loadHtmlImage(imageUri);
        const naturalW = htmlImg.naturalWidth || imgSize.w;
        const naturalH = htmlImg.naturalHeight || imgSize.h;

        const baseScale = Math.max(CIRCLE_DIAMETER / naturalW, CIRCLE_DIAMETER / naturalH);
        const totalScale = baseScale * zoom;
        const dispW = naturalW * totalScale;
        const dispH = naturalH * totalScale;
        const maxX = Math.max(0, (dispW - CIRCLE_DIAMETER) / 2);
        const maxY = Math.max(0, (dispH - CIRCLE_DIAMETER) / 2);
        const clampedX = clamp(pan.x, -maxX, maxX);
        const clampedY = clamp(pan.y, -maxY, maxY);
        const left = (STAGE_SIZE - dispW) / 2 + clampedX;
        const top = (STAGE_SIZE - dispH) / 2 + clampedY;

        const sx = clamp((CIRCLE_INSET - left) / totalScale, 0, naturalW - 1);
        const sy = clamp((CIRCLE_INSET - top) / totalScale, 0, naturalH - 1);
        const rawSide = CIRCLE_DIAMETER / totalScale;
        const side = Math.max(1, Math.min(rawSide, naturalW - sx, naturalH - sy));

        const canvas = document.createElement('canvas');
        canvas.width = OUTPUT_SIZE;
        canvas.height = OUTPUT_SIZE;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable.');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(htmlImg, sx, sy, side, side, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        const commaIdx = dataUrl.indexOf(',');
        const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
        setSaving(false);
        onConfirm({ uri: dataUrl, base64, mimeType: 'image/jpeg' });
        return;
      }

      // Native fallback (native picker already uses built-in 1:1 editor)
      setSaving(false);
      onConfirm({ uri: imageUri, base64: '', mimeType: 'image/jpeg' });
    } catch (err) {
      setSaving(false);
      setErrorText(err instanceof Error ? err.message : 'Could not crop photo.');
    }
  };

  const zoomPct = (zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM);
  const circleRadius = CIRCLE_DIAMETER / 2;
  const center = STAGE_SIZE / 2;
  // Even-odd SVG path: outer square minus inner display circle
  const maskPath = `M 0 0 H ${STAGE_SIZE} V ${STAGE_SIZE} H 0 Z M ${center} ${
    center - circleRadius
  } A ${circleRadius} ${circleRadius} 0 1 0 ${center} ${
    center + circleRadius
  } A ${circleRadius} ${circleRadius} 0 1 0 ${center} ${center - circleRadius} Z`;

  return (
    <AnimatedSheetModal visible={visible} onClose={onCancel}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Crop profile photo</Text>
        <TouchableOpacity
          onPress={onCancel}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="close" size={20} color={COLORS.inkSecondary} />
        </TouchableOpacity>
      </View>

      <Text style={styles.hint}>
        Drag to center your photo inside the circle, and zoom to frame.
      </Text>

      {/* Interactive Circular Crop Stage */}
      <View style={styles.stageOuter}>
        <View
          style={[
            styles.stageBox,
            Platform.OS === 'web' ? ({ touchAction: 'none', userSelect: 'none' } as never) : null,
          ]}
          {...panResponder.panHandlers}
        >
          {imageUri && imgSize ? (
            <Image
              source={{ uri: imageUri }}
              style={{
                position: 'absolute',
                width: layout.dispW,
                height: layout.dispH,
                left: layout.left,
                top: layout.top,
              }}
              resizeMode="cover"
            />
          ) : (
            <View style={styles.loadingStage}>
              <ActivityIndicator size="small" color="#FFFFFF" />
            </View>
          )}

          {/* Circular display cutout overlay */}
          <Svg
            width={STAGE_SIZE}
            height={STAGE_SIZE}
            viewBox={`0 0 ${STAGE_SIZE} ${STAGE_SIZE}`}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          >
            <Path d={maskPath} fill="rgba(15,23,42,0.58)" fillRule="evenodd" />
            <Circle
              cx={center}
              cy={center}
              r={circleRadius}
              stroke="rgba(255,255,255,0.92)"
              strokeWidth={1.75}
              fill="none"
            />
          </Svg>
        </View>
      </View>

      {/* Zoom Controls */}
      <View style={styles.zoomRow}>
        <TouchableOpacity
          style={styles.zoomIconBtn}
          onPress={() => adjustZoom(-0.25)}
          activeOpacity={0.7}
        >
          <Ionicons name="remove" size={16} color={COLORS.ink} />
        </TouchableOpacity>

        <View
          style={[
            styles.sliderTrackWrap,
            Platform.OS === 'web' ? ({ touchAction: 'none' } as never) : null,
          ]}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (w > 20) setSliderWidth(w);
          }}
          {...sliderResponder.panHandlers}
        >
          <View style={styles.sliderTrackBg}>
            <View
              style={[
                styles.sliderTrackFill,
                { width: `${Math.round(zoomPct * 100)}%` },
              ]}
            />
          </View>
          <View
            pointerEvents="none"
            style={[
              styles.sliderThumb,
              { left: clamp(zoomPct * sliderWidth - 9, 0, Math.max(0, sliderWidth - 18)) },
            ]}
          />
        </View>

        <TouchableOpacity
          style={styles.zoomIconBtn}
          onPress={() => adjustZoom(0.25)}
          activeOpacity={0.7}
        >
          <Ionicons name="add" size={16} color={COLORS.ink} />
        </TouchableOpacity>
      </View>

      {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}

      <View style={styles.actions}>
        <TouchableOpacity style={styles.cancelBtn} onPress={onCancel}>
          <Text style={styles.cancelBtnText}>Cancel</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.saveBtn, (!imgSize || saving) && styles.saveBtnDisabled]}
          onPress={() => void handleConfirm()}
          disabled={!imgSize || saving}
        >
          <Text style={styles.saveBtnText}>
            {saving ? 'Saving...' : 'Use photo'}
          </Text>
        </TouchableOpacity>
      </View>
    </AnimatedSheetModal>
  );
};

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.ink,
  },
  hint: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    marginTop: -4,
  },
  stageOuter: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  stageBox: {
    width: STAGE_SIZE,
    height: STAGE_SIZE,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#1B1917',
    position: 'relative',
  },
  loadingStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 4,
  },
  zoomIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sliderTrackWrap: {
    flex: 1,
    height: 28,
    justifyContent: 'center',
    position: 'relative',
  },
  sliderTrackBg: {
    height: 4,
    borderRadius: 999,
    backgroundColor: COLORS.border,
    overflow: 'hidden',
  },
  sliderTrackFill: {
    height: 4,
    backgroundColor: COLORS.primary,
    borderRadius: 999,
  },
  sliderThumb: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.primary,
    top: 5,
    shadowColor: '#1B1917',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.16,
    shadowRadius: 3,
    elevation: 2,
  },
  errorText: {
    fontSize: 12.5,
    color: COLORS.danger,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  saveBtn: {
    flex: 1.3,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
  },
  saveBtnDisabled: {
    backgroundColor: COLORS.border,
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.onPrimary,
  },
});

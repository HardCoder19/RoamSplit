import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Image,
  ImageSourcePropType,
  Platform,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { DestinationTheme } from '../types';
import { DESTINATION_THEMES } from '../theme/colors';
import {
  fetchLocationPhoto,
  getCachedLocationPhoto,
  NATIVE_PHOTO_HEADERS,
} from '../utils/locationPhoto';

interface Props {
  placeName: string;
  title?: string;
  mapLocation?: string;
  country?: string;
  theme: DestinationTheme;
  imageUrl?: string;
  lat?: number;
  lng?: number;
  height?: number;
  blurBottomHeight?: number;
}

const NATIVE_BLUR_STEPS = [
  { heightRatio: 1.08, blurRadius: 3, opacity: 0.18 },
  { heightRatio: 0.94, blurRadius: 6, opacity: 0.28 },
  { heightRatio: 0.8, blurRadius: 9, opacity: 0.38 },
  { heightRatio: 0.66, blurRadius: 12, opacity: 0.52 },
  { heightRatio: 0.52, blurRadius: 16, opacity: 0.68 },
  { heightRatio: 0.38, blurRadius: 20, opacity: 0.86 },
];

const webProgressiveBlurStyle = {
  backdropFilter: 'blur(14px)',
  WebkitBackdropFilter: 'blur(14px)',
  maskImage:
    'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.6) 28%, rgba(0,0,0,0.95) 58%, black 100%)',
  WebkitMaskImage:
    'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.6) 28%, rgba(0,0,0,0.95) 58%, black 100%)',
} as unknown as ViewStyle;

function buildImageSource(uri: string): ImageSourcePropType {
  return Platform.OS === 'web'
    ? { uri }
    : { uri, headers: NATIVE_PHOTO_HEADERS };
}

export const LocationPhotoBackdrop: React.FC<Props> = ({
  placeName,
  title,
  mapLocation,
  country,
  theme,
  imageUrl,
  lat,
  lng,
  height = 224,
  blurBottomHeight = 126,
}) => {
  const photoQuery = { placeName, title, mapLocation, country, theme, lat, lng };
  const initialUrl = imageUrl ?? getCachedLocationPhoto(photoQuery) ?? null;
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(initialUrl);
  const [loadFailed, setLoadFailed] = useState(false);
  const activeUrlRef = useRef<string | null>(initialUrl);
  const loadedUrlRef = useRef<string | null>(null);
  const retriedRefreshRef = useRef(false);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let active = true;
    setLoadFailed(false);
    retriedRefreshRef.current = false;

    const applyUrl = (url: string | null) => {
      if (!active) return;
      const changed = url !== activeUrlRef.current;
      activeUrlRef.current = url;
      setResolvedUrl(url);
      if (url && url === loadedUrlRef.current) {
        fadeAnim.setValue(1);
      } else if (changed) {
        fadeAnim.setValue(0);
      }
    };

    if (imageUrl) {
      applyUrl(imageUrl);
      return;
    }

    const hit = getCachedLocationPhoto(photoQuery);
    if (hit !== undefined) {
      applyUrl(hit);
      return;
    }

    applyUrl(null);
    fetchLocationPhoto(photoQuery).then((url) => {
      applyUrl(url);
    });

    return () => {
      active = false;
    };
  }, [placeName, title, mapLocation, country, theme, imageUrl, lat, lng, fadeAnim]);

  const handleImageLoad = () => {
    loadedUrlRef.current = resolvedUrl;
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 240,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  };

  const handleImageError = () => {
    if (!retriedRefreshRef.current) {
      retriedRefreshRef.current = true;
      fetchLocationPhoto(photoQuery, undefined, undefined, { forceRefresh: true }).then(
        (fallbackUrl) => {
          if (fallbackUrl && fallbackUrl !== resolvedUrl) {
            activeUrlRef.current = fallbackUrl;
            fadeAnim.setValue(0);
            setResolvedUrl(fallbackUrl);
          } else {
            setLoadFailed(true);
          }
        }
      );
      return;
    }
    setLoadFailed(true);
  };

  const config = DESTINATION_THEMES[theme] ?? DESTINATION_THEMES.city;
  const photoSource = resolvedUrl ? buildImageSource(resolvedUrl) : null;

  return (
    <View style={[styles.container, { height }]} pointerEvents="none">
      {/* Subtle atmospheric base while loading or offline */}
      <LinearGradient
        colors={config.skyColors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {photoSource && !loadFailed ? (
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: fadeAnim }]}>
          {/* Sharp full-bleed photo */}
          <Image
            key={resolvedUrl}
            source={photoSource}
            style={styles.photo}
            resizeMode="cover"
            onLoad={handleImageLoad}
            onError={handleImageError}
          />

          {/* Soft progressive blur behind the bottom text section */}
          {Platform.OS === 'web' ? (
            <View
              style={[
                styles.bottomBlurLayer,
                { height: blurBottomHeight },
                webProgressiveBlurStyle,
              ]}
            />
          ) : (
            <>
              {NATIVE_BLUR_STEPS.map((step, idx) => (
                <View
                  key={idx}
                  style={[
                    styles.bottomBlurLayer,
                    {
                      height: Math.min(height, Math.round(blurBottomHeight * step.heightRatio)),
                      overflow: 'hidden',
                      opacity: step.opacity,
                    },
                  ]}
                >
                  <Image
                    source={photoSource}
                    style={[styles.nativeBlurredPhoto, { height }]}
                    resizeMode="cover"
                    blurRadius={step.blurRadius}
                  />
                </View>
              ))}
            </>
          )}
        </Animated.View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#15181F',
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  bottomBlurLayer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  nativeBlurredPhoto: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
  },
});

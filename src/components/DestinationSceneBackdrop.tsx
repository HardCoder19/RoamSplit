import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Ellipse, Line, Path, Rect, Polygon } from 'react-native-svg';
import { DestinationTheme } from '../types';
import { DESTINATION_THEMES } from '../theme/colors';

interface Props {
  theme: DestinationTheme;
  height?: number;
}

export const DestinationSceneBackdrop: React.FC<Props> = ({ theme, height = 250 }) => {
  const driftA = useRef(new Animated.Value(0)).current;
  const driftB = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const floatUp = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loopA = Animated.loop(
      Animated.sequence([
        Animated.timing(driftA, {
          toValue: 1,
          duration: 4200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(driftA, {
          toValue: 0,
          duration: 4200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );

    const loopB = Animated.loop(
      Animated.sequence([
        Animated.timing(driftB, {
          toValue: 1,
          duration: 3100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(driftB, {
          toValue: 0,
          duration: 3100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );

    const loopPulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 2400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 2400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );

    const loopFloat = Animated.loop(
      Animated.timing(floatUp, {
        toValue: 1,
        duration: 5000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );

    loopA.start();
    loopB.start();
    loopPulse.start();
    loopFloat.start();

    return () => {
      loopA.stop();
      loopB.stop();
      loopPulse.stop();
      loopFloat.stop();
    };
  }, [driftA, driftB, pulse, floatUp]);

  const config = DESTINATION_THEMES[theme] ?? DESTINATION_THEMES.city;

  const cloudShiftX = driftA.interpolate({
    inputRange: [0, 1],
    outputRange: [-18, 22],
  });
  const waveShiftX = driftB.interpolate({
    inputRange: [0, 1],
    outputRange: [-14, 14],
  });
  const waveShiftRevX = driftB.interpolate({
    inputRange: [0, 1],
    outputRange: [12, -12],
  });
  const sunScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.94, 1.08],
  });
  const twinkleOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.35, 1],
  });
  const lanternRiseY = floatUp.interpolate({
    inputRange: [0, 1],
    outputRange: [18, -32],
  });
  const lanternOpacity = floatUp.interpolate({
    inputRange: [0, 0.2, 0.8, 1],
    outputRange: [0, 0.95, 0.9, 0],
  });
  const snowFallY = floatUp.interpolate({
    inputRange: [0, 1],
    outputRange: [-22, 42],
  });
  const swayRotate = driftA.interpolate({
    inputRange: [0, 1],
    outputRange: ['-3deg', '3deg'],
  });

  return (
    <View style={[styles.container, { height }]} pointerEvents="none">
      <LinearGradient
        colors={config.skyColors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Ambient Celestial Orb (Sun / Moon / Neon Glow) */}
      <Animated.View
        style={[
          styles.orbWrapper,
          {
            transform: [{ scale: sunScale }],
          },
        ]}
      >
        <Svg width={120} height={120} viewBox="0 0 120 120">
          <Circle
            cx="60"
            cy="60"
            r="48"
            fill={theme === 'city' || theme === 'nightlife' ? '#E5A97C' : '#F6DCAC'}
            opacity={0.14}
          />
          <Circle
            cx="60"
            cy="60"
            r="30"
            fill={theme === 'snow' || theme === 'mountain' ? '#DCE9F5' : '#F8E6C1'}
            opacity={0.26}
          />
          <Circle
            cx="60"
            cy="60"
            r="18"
            fill={theme === 'snow' ? '#FFFFFF' : '#FFF7E6'}
            opacity={0.65}
          />
        </Svg>
      </Animated.View>

      {/* Drifting Clouds (Beach, Mountain, Flight, Roadtrip, Nature) */}
      {(theme === 'beach' ||
        theme === 'mountain' ||
        theme === 'flight' ||
        theme === 'roadtrip' ||
        theme === 'nature') && (
        <Animated.View
          style={[
            styles.cloudsLayer,
            { transform: [{ translateX: cloudShiftX }] },
          ]}
        >
          <Svg width="100%" height={110} viewBox="0 0 360 110">
            <Ellipse cx="75" cy="40" rx="34" ry="12" fill="#FFFFFF" opacity={0.28} />
            <Ellipse cx="96" cy="36" rx="22" ry="10" fill="#FFFFFF" opacity={0.32} />
            <Ellipse cx="265" cy="58" rx="40" ry="13" fill="#FFFFFF" opacity={0.22} />
            <Ellipse cx="290" cy="52" rx="24" ry="11" fill="#FFFFFF" opacity={0.26} />
          </Svg>
        </Animated.View>
      )}

      {/* Twinkling Stars (City, Mountain, Nightlife, Snow, Culture) */}
      {(theme === 'city' ||
        theme === 'mountain' ||
        theme === 'nightlife' ||
        theme === 'snow' ||
        theme === 'culture') && (
        <Animated.View style={[styles.starsLayer, { opacity: twinkleOpacity }]}>
          <Svg width="100%" height={120} viewBox="0 0 360 120">
            <Circle cx="36" cy="24" r="1.8" fill="#FFFFFF" />
            <Circle cx="92" cy="46" r="1.4" fill="#E0E7FF" />
            <Circle cx="152" cy="20" r="2.1" fill="#FEF08A" />
            <Circle cx="215" cy="36" r="1.5" fill="#FFFFFF" />
            <Circle cx="288" cy="22" r="1.9" fill="#E0E7FF" />
            <Circle cx="328" cy="48" r="1.4" fill="#FFFFFF" />
          </Svg>
        </Animated.View>
      )}

      {/* THEME-SPECIFIC FOREGROUND ARTWORK */}
      {theme === 'beach' && (
        <>
          <Animated.View
            style={[
              styles.bottomScene,
              { transform: [{ translateX: waveShiftX }] },
            ]}
          >
            <Svg width="115%" height={95} viewBox="0 0 400 95" preserveAspectRatio="none">
              <Path
                d="M0,45 Q50,25 100,45 T200,45 T300,45 T400,45 L400,95 L0,95 Z"
                fill="#0284C7"
                opacity={0.55}
              />
            </Svg>
          </Animated.View>
          <Animated.View
            style={[
              styles.bottomScene,
              { transform: [{ translateX: waveShiftRevX }] },
            ]}
          >
            <Svg width="115%" height={80} viewBox="0 0 400 80" preserveAspectRatio="none">
              <Path
                d="M0,38 Q50,54 100,38 T200,38 T300,38 T400,38 L400,80 L0,80 Z"
                fill="#0369A1"
                opacity={0.78}
              />
            </Svg>
          </Animated.View>
          <Animated.View
            style={[
              styles.palmRight,
              { transform: [{ rotate: swayRotate }] },
            ]}
          >
            <Svg width={90} height={110} viewBox="0 0 90 110">
              <Path d="M68,110 Q56,65 44,34" stroke="#0F172A" strokeWidth="6" fill="none" opacity={0.45} />
              <Path d="M44,34 Q20,22 8,36 Q28,32 44,34 Z" fill="#0F172A" opacity={0.45} />
              <Path d="M44,34 Q26,10 18,12 Q34,20 44,34 Z" fill="#0F172A" opacity={0.45} />
              <Path d="M44,34 Q64,14 82,24 Q62,28 44,34 Z" fill="#0F172A" opacity={0.45} />
              <Path d="M44,34 Q68,36 82,52 Q62,44 44,34 Z" fill="#0F172A" opacity={0.45} />
            </Svg>
          </Animated.View>
        </>
      )}

      {(theme === 'mountain' || theme === 'snow') && (
        <>
          <View style={styles.bottomScene}>
            <Svg width="100%" height={125} viewBox="0 0 360 125" preserveAspectRatio="none">
              <Polygon points="0,125 75,40 165,125" fill="#1E293B" opacity={0.55} />
              <Polygon points="95,125 190,22 290,125" fill="#0F172A" opacity={0.72} />
              <Polygon points="190,22 162,53 182,48 194,58 214,48" fill="#F8FAFC" opacity={0.85} />
              <Polygon points="215,125 305,46 375,125" fill="#1E293B" opacity={0.62} />
              <Polygon points="305,46 284,68 302,63 319,70" fill="#E2E8F0" opacity={0.75} />
            </Svg>
          </View>
          {theme === 'snow' && (
            <Animated.View
              style={[
                styles.particlesLayer,
                { transform: [{ translateY: snowFallY }], opacity: lanternOpacity },
              ]}
            >
              <Svg width="100%" height={140} viewBox="0 0 360 140">
                {[30, 80, 128, 175, 224, 270, 320].map((x, idx) => (
                  <Circle
                    key={x}
                    cx={x}
                    cy={20 + (idx % 3) * 28}
                    r={idx % 2 === 0 ? 3 : 2}
                    fill="#FFFFFF"
                    opacity={0.85}
                  />
                ))}
              </Svg>
            </Animated.View>
          )}
        </>
      )}

      {theme === 'city' && (
        <View style={styles.bottomScene}>
          <Svg width="100%" height={120} viewBox="0 0 360 120" preserveAspectRatio="none">
            <Rect x="10" y="55" width="32" height="65" fill="#0F172A" opacity={0.75} />
            <Rect x="48" y="34" width="38" height="86" fill="#0F172A" opacity={0.85} />
            <Rect x="92" y="60" width="28" height="60" fill="#1E1B4B" opacity={0.7} />
            <Rect x="128" y="22" width="44" height="98" fill="#0F172A" opacity={0.88} />
            <Rect x="178" y="48" width="36" height="72" fill="#1E1B4B" opacity={0.76} />
            <Rect x="220" y="30" width="42" height="90" fill="#0F172A" opacity={0.85} />
            <Rect x="268" y="52" width="34" height="68" fill="#1E1B4B" opacity={0.75} />
            <Rect x="308" y="40" width="42" height="80" fill="#0F172A" opacity={0.82} />
            {/* Warm architectural city windows */}
            <Rect x="56" y="44" width="5" height="5" fill="#F6D59B" opacity={0.55} />
            <Rect x="68" y="56" width="5" height="5" fill="#F6D59B" opacity={0.38} />
            <Rect x="138" y="36" width="5" height="6" fill="#F9E3B8" opacity={0.6} />
            <Rect x="152" y="50" width="5" height="6" fill="#E8B978" opacity={0.45} />
            <Rect x="138" y="66" width="5" height="6" fill="#F6D59B" opacity={0.4} />
            <Rect x="232" y="44" width="5" height="6" fill="#F9E3B8" opacity={0.5} />
            <Rect x="246" y="62" width="5" height="6" fill="#E8B978" opacity={0.42} />
            <Rect x="320" y="54" width="5" height="6" fill="#F6D59B" opacity={0.48} />
          </Svg>
        </View>
      )}

      {theme === 'culture' && (
        <>
          <View style={styles.bottomScene}>
            <Svg width="100%" height={115} viewBox="0 0 360 115" preserveAspectRatio="none">
              <Path d="M0,115 Q90,72 180,96 T360,88 L360,115 Z" fill="#431407" opacity={0.62} />
              {/* Stylized Torii Gate / Pagoda */}
              <Rect x="255" y="42" width="66" height="7" rx="3" fill="#7C2D12" opacity={0.9} />
              <Rect x="262" y="53" width="52" height="5" fill="#9A3412" opacity={0.9} />
              <Rect x="268" y="46" width="6" height="60" fill="#7C2D12" opacity={0.9} />
              <Rect x="302" y="46" width="6" height="60" fill="#7C2D12" opacity={0.9} />
            </Svg>
          </View>
          <Animated.View
            style={[
              styles.particlesLayer,
              { transform: [{ translateY: lanternRiseY }], opacity: lanternOpacity },
            ]}
          >
            <Svg width="100%" height={130} viewBox="0 0 360 130">
              {[52, 130, 210, 315].map((x, idx) => (
                <Rect
                  key={x}
                  x={x}
                  y={52 + (idx % 2) * 24}
                  width="11"
                  height="15"
                  rx="5"
                  fill="#FDE047"
                  opacity={0.9}
                />
              ))}
            </Svg>
          </Animated.View>
        </>
      )}

      {theme === 'food' && (
        <Animated.View
          style={[
            styles.particlesLayer,
            { transform: [{ translateY: lanternRiseY }], opacity: lanternOpacity },
          ]}
        >
          <Svg width="100%" height={130} viewBox="0 0 360 130">
            <Path d="M80,105 Q70,82 84,60 T80,25" stroke="#FEF3C7" strokeWidth="3" fill="none" opacity={0.55} />
            <Path d="M180,110 Q192,86 176,64 T182,30" stroke="#FEF3C7" strokeWidth="3" fill="none" opacity={0.55} />
            <Path d="M280,102 Q270,80 284,58 T278,24" stroke="#FEF3C7" strokeWidth="3" fill="none" opacity={0.55} />
            <Circle cx="120" cy="48" r="7" fill="#FDE68A" opacity={0.35} />
            <Circle cx="245" cy="40" r="10" fill="#FDBA74" opacity={0.3} />
          </Svg>
        </Animated.View>
      )}

      {theme === 'nature' && (
        <>
          <View style={styles.bottomScene}>
            <Svg width="100%" height={115} viewBox="0 0 360 115" preserveAspectRatio="none">
              <Path d="M0,115 Q85,55 170,88 T360,74 L360,115 Z" fill="#064E3B" opacity={0.7} />
              <Polygon points="35,115 55,58 75,115" fill="#022C22" opacity={0.72} />
              <Polygon points="65,115 90,46 115,115" fill="#022C22" opacity={0.8} />
              <Polygon points="265,115 292,48 319,115" fill="#022C22" opacity={0.78} />
              <Polygon points="305,115 330,62 355,115" fill="#022C22" opacity={0.7} />
            </Svg>
          </View>
          <Animated.View
            style={[
              styles.particlesLayer,
              { transform: [{ translateY: lanternRiseY }], opacity: twinkleOpacity },
            ]}
          >
            <Svg width="100%" height={130} viewBox="0 0 360 130">
              <Circle cx="64" cy="70" r="3" fill="#A7F3D0" />
              <Circle cx="148" cy="54" r="2.5" fill="#FDE047" />
              <Circle cx="230" cy="78" r="3" fill="#6EE7B7" />
              <Circle cx="304" cy="60" r="2.5" fill="#FDE047" />
            </Svg>
          </Animated.View>
        </>
      )}

      {theme === 'nightlife' && (
        <Animated.View style={[styles.bottomScene, { opacity: twinkleOpacity }]}>
          <Svg width="100%" height={125} viewBox="0 0 360 125" preserveAspectRatio="none">
            <Polygon points="40,125 110,0 155,0" fill="#F472B6" opacity={0.14} />
            <Polygon points="310,125 215,0 255,0" fill="#38BDF8" opacity={0.14} />
            {[28, 56, 84, 112, 140, 168, 196, 224, 252, 280, 308].map((x, idx) => {
              const barH = 20 + ((idx * 17) % 44);
              return (
                <Rect
                  key={x}
                  x={x}
                  y={125 - barH}
                  width="14"
                  height={barH}
                  rx="4"
                  fill={idx % 2 === 0 ? '#F472B6' : '#A78BFA'}
                  opacity={0.35}
                />
              );
            })}
          </Svg>
        </Animated.View>
      )}

      {theme === 'roadtrip' && (
        <View style={styles.bottomScene}>
          <Svg width="100%" height={115} viewBox="0 0 360 115" preserveAspectRatio="none">
            <Path d="M0,115 L0,76 L46,56 L92,56 L112,78 L168,78 L360,72 L360,115 Z" fill="#7C2D12" opacity={0.62} />
            <Polygon points="135,115 174,74 188,74 228,115" fill="#1E293B" opacity={0.72} />
            <Line
              x1="181"
              y1="78"
              x2="181"
              y2="115"
              stroke="#FDE047"
              strokeWidth="3"
              strokeDasharray="6,6"
            />
          </Svg>
        </View>
      )}

      {theme === 'flight' && (
        <Animated.View
          style={[
            styles.bottomScene,
            { transform: [{ translateX: waveShiftX }] },
          ]}
        >
          <Svg width="115%" height={85} viewBox="0 0 400 85" preserveAspectRatio="none">
            <Ellipse cx="60" cy="65" rx="70" ry="26" fill="#FFFFFF" opacity={0.38} />
            <Ellipse cx="180" cy="70" rx="85" ry="28" fill="#FFFFFF" opacity={0.44} />
            <Ellipse cx="315" cy="64" rx="80" ry="26" fill="#FFFFFF" opacity={0.38} />
          </Svg>
        </Animated.View>
      )}

      {/* Subtle bottom scrim for text contrast */}
      <LinearGradient
        colors={['rgba(15,23,42,0.02)', 'rgba(15,23,42,0.58)']}
        style={styles.bottomScrim}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    overflow: 'hidden',
    position: 'relative',
  },
  orbWrapper: {
    position: 'absolute',
    top: -12,
    right: 12,
  },
  cloudsLayer: {
    position: 'absolute',
    top: 6,
    left: -16,
    right: -16,
  },
  starsLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  particlesLayer: {
    position: 'absolute',
    top: 10,
    left: 0,
    right: 0,
  },
  bottomScene: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  palmRight: {
    position: 'absolute',
    bottom: -4,
    right: 4,
  },
  bottomScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 110,
  },
});

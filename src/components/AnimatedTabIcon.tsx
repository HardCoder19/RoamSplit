import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { COLORS } from '../theme/colors';
import { ActiveTab } from '../types';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

interface AnimatedTabIconProps {
  tab: ActiveTab;
  active: boolean;
  triggerCount: number;
  size?: number;
}

/**
 * Trip tab icon: Clean rounded compass bezel with a smooth, rounded needle
 * that swings magnetically and settles back to North on tap.
 */
const CompassTabIcon: React.FC<{ active: boolean; triggerCount: number; size: number }> = ({
  active,
  triggerCount,
  size,
}) => {
  const spinAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (triggerCount === 0) return;
    spinAnim.stopAnimation();
    spinAnim.setValue(0);

    Animated.parallel([
      Animated.sequence([
        Animated.timing(spinAnim, {
          toValue: 58,
          duration: 140,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(spinAnim, {
          toValue: -22,
          duration: 145,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(spinAnim, {
          toValue: 9,
          duration: 115,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(spinAnim, {
          toValue: 0,
          duration: 105,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
      Animated.sequence([
        Animated.timing(scaleAnim, {
          toValue: 1.07,
          duration: 115,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(scaleAnim, {
          toValue: 1,
          duration: 220,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
    ]).start();
  }, [triggerCount, spinAnim, scaleAnim]);

  const stroke = active ? COLORS.ink : COLORS.inkMuted;
  const northFill = active ? COLORS.accent : COLORS.inkMuted;
  const southFill = active ? '#D7CEC2' : '#D5CDC2';

  const rotate = spinAnim.interpolate({
    inputRange: [-40, 0, 80],
    outputRange: ['-40deg', '0deg', '80deg'],
  });

  return (
    <Animated.View
      style={[styles.box, { width: size, height: size, transform: [{ scale: scaleAnim }] }]}
    >
      {/* Clean circular compass bezel */}
      <Svg width={size} height={size} viewBox="0 0 24 24" style={StyleSheet.absoluteFill}>
        <Circle
          cx="12"
          cy="12"
          r="9"
          stroke={stroke}
          strokeWidth={active ? 1.85 : 1.65}
          fill={active ? 'rgba(217,83,30,0.08)' : 'none'}
        />
      </Svg>

      {/* Smooth rounded magnetic needle (zero sharp miter spikes) */}
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate }] }]}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          {/* North half (mathematically symmetric rounded tip pointing NE) */}
          <Path
            d="M 10.45 10.45 L 15.0 8.1 Q 16.2 7.8 15.9 9.0 L 13.55 13.55 Z"
            fill={northFill}
          />
          {/* South half (mathematically symmetric rounded tip pointing SW) */}
          <Path
            d="M 13.55 13.55 L 9.0 15.9 Q 7.8 16.2 8.1 15.0 L 10.45 10.45 Z"
            fill={southFill}
          />
          <Circle cx="12" cy="12" r="1.25" fill={COLORS.surface} />
        </Svg>
      </Animated.View>
    </Animated.View>
  );
};

/**
 * Expenses tab icon: Clean rounded receipt scroll that unfurls downward
 * with ink lines appearing in a soft cascade.
 */
const ReceiptScrollTabIcon: React.FC<{ active: boolean; triggerCount: number; size: number }> = ({
  active,
  triggerCount,
  size,
}) => {
  const unrollAnim = useRef(new Animated.Value(1)).current;
  const line1Anim = useRef(new Animated.Value(1)).current;
  const line2Anim = useRef(new Animated.Value(1)).current;
  const line3Anim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (triggerCount === 0) return;
    unrollAnim.stopAnimation();
    line1Anim.stopAnimation();
    line2Anim.stopAnimation();
    line3Anim.stopAnimation();

    unrollAnim.setValue(0);
    line1Anim.setValue(0);
    line2Anim.setValue(0);
    line3Anim.setValue(0);

    Animated.parallel([
      Animated.timing(unrollAnim, {
        toValue: 1,
        duration: 310,
        easing: Easing.out(Easing.back(1.2)),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.stagger(65, [
        Animated.timing(line1Anim, {
          toValue: 1,
          duration: 155,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(line2Anim, {
          toValue: 1,
          duration: 155,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(line3Anim, {
          toValue: 1,
          duration: 155,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
    ]).start();
  }, [triggerCount, unrollAnim, line1Anim, line2Anim, line3Anim]);

  const stroke = active ? COLORS.ink : COLORS.inkMuted;
  const paperFill = active ? 'rgba(217,83,30,0.08)' : 'none';
  const totalAccent = active ? COLORS.accent : COLORS.inkMuted;

  const scaleY = unrollAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.4, 1],
  });
  const paperTranslateY = unrollAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-4.4, 0],
  });

  const l1Y = line1Anim.interpolate({ inputRange: [0, 1], outputRange: [-2.2, 0] });
  const l2Y = line2Anim.interpolate({ inputRange: [0, 1], outputRange: [-2.2, 0] });
  const l3Y = line3Anim.interpolate({ inputRange: [0, 1], outputRange: [-2.2, 0] });

  return (
    <View style={[styles.box, { width: size, height: size }]}>
      {/* Unfurling rounded receipt body */}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { transform: [{ translateY: paperTranslateY }, { scaleY }] },
        ]}
      >
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path
            d="M 6.2 4.2 H 17.8 C 18.6 4.2 19.2 4.8 19.2 5.6 V 19.1 C 19.2 19.6 18.6 19.9 18.2 19.6 L 16.4 18.4 L 14.6 19.6 C 14.3 19.8 13.9 19.8 13.6 19.6 L 12 18.5 L 10.4 19.6 C 10.1 19.8 9.7 19.8 9.4 19.6 L 7.6 18.4 L 5.8 19.6 C 5.4 19.9 4.8 19.6 4.8 19.1 V 5.6 C 4.8 4.8 5.4 4.2 6.2 4.2 Z"
            fill={paperFill}
            stroke={stroke}
            strokeWidth={active ? 1.75 : 1.6}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      </Animated.View>

      {/* Cascading receipt lines */}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { opacity: line1Anim, transform: [{ translateY: l1Y }] },
        ]}
      >
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Line x1="8.4" y1="8.7" x2="15.6" y2="8.7" stroke={stroke} strokeWidth={1.6} strokeLinecap="round" />
        </Svg>
      </Animated.View>

      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { opacity: line2Anim, transform: [{ translateY: l2Y }] },
        ]}
      >
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Line x1="8.4" y1="12" x2="15.6" y2="12" stroke={stroke} strokeWidth={1.6} strokeLinecap="round" />
        </Svg>
      </Animated.View>

      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { opacity: line3Anim, transform: [{ translateY: l3Y }] },
        ]}
      >
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Line x1="8.4" y1="15.3" x2="13.2" y2="15.3" stroke={totalAccent} strokeWidth={1.7} strokeLinecap="round" />
        </Svg>
      </Animated.View>
    </View>
  );
};

/**
 * Assistant tab icon: Smooth rounded speech bubble with 3 dots that ripple in a wave on tap.
 */
const AssistantWaveTabIcon: React.FC<{ active: boolean; triggerCount: number; size: number }> = ({
  active,
  triggerCount,
  size,
}) => {
  const dot0 = useRef(new Animated.Value(0)).current;
  const dot1 = useRef(new Animated.Value(0)).current;
  const dot2 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (triggerCount === 0) return;
    [dot0, dot1, dot2].forEach((d) => {
      d.stopAnimation();
      d.setValue(0);
    });

    const makeWave = (val: Animated.Value) =>
      Animated.sequence([
        Animated.timing(val, {
          toValue: 1,
          duration: 140,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(val, {
          toValue: 0,
          duration: 170,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]);

    Animated.stagger(80, [makeWave(dot0), makeWave(dot1), makeWave(dot2)]).start();
  }, [triggerCount, dot0, dot1, dot2]);

  const stroke = active ? COLORS.ink : COLORS.inkMuted;
  const bubbleFill = active ? 'rgba(217,83,30,0.08)' : 'none';
  const dotColor = active ? COLORS.ink : COLORS.inkMuted;
  const midDotColor = active ? COLORS.accent : COLORS.inkMuted;

  const dots = [
    { anim: dot0, cx: 8.6, fill: dotColor },
    { anim: dot1, cx: 12, fill: midDotColor },
    { anim: dot2, cx: 15.4, fill: dotColor },
  ];

  return (
    <View style={[styles.box, { width: size, height: size }]}>
      {/* Seamless rounded oval speech bubble with clean curved tail */}
      <Svg width={size} height={size} viewBox="0 0 24 24" style={StyleSheet.absoluteFill}>
        <Path
          d="M 12 4.1 C 7.2 4.1 3.6 7.3 3.6 11.4 C 3.6 13.3 4.4 15.0 5.7 16.3 L 4.7 19.3 C 4.55 19.75 4.95 20.1 5.4 19.95 L 8.9 18.6 C 9.9 18.85 10.95 18.95 12 18.95 C 16.8 18.95 20.4 15.65 20.4 11.55 C 20.4 7.45 16.8 4.1 12 4.1 Z"
          fill={bubbleFill}
          stroke={stroke}
          strokeWidth={active ? 1.7 : 1.65}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </Svg>

      {dots.map((d, idx) => {
        const translateY = d.anim.interpolate({
          inputRange: [0, 1],
          outputRange: [0, -3.2],
        });
        return (
          <Animated.View
            key={idx}
            style={[
              StyleSheet.absoluteFill,
              { transform: [{ translateY }] },
            ]}
          >
            <Svg width={size} height={size} viewBox="0 0 24 24">
              <Circle cx={d.cx} cy="11.5" r="1.2" fill={d.fill} />
            </Svg>
          </Animated.View>
        );
      })}
    </View>
  );
};

/**
 * Crew tab icon: Two cleanly separated, smoothly rounded person silhouettes
 * that glide across and swap positions on tap without overlapping or rough corners.
 */
const CrewSwapTabIcon: React.FC<{ active: boolean; triggerCount: number; size: number }> = ({
  active,
  triggerCount,
  size,
}) => {
  const swapProgress = useRef(new Animated.Value(0)).current;
  const swappedTargetRef = useRef(0);

  useEffect(() => {
    if (triggerCount === 0) return;
    swappedTargetRef.current = swappedTargetRef.current === 0 ? 1 : 0;
    swapProgress.stopAnimation();

    Animated.timing(swapProgress, {
      toValue: swappedTargetRef.current,
      duration: 340,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [triggerCount, swapProgress]);

  const primaryColor = active ? COLORS.ink : COLORS.inkMuted;
  const secondaryColor = active ? COLORS.accent : COLORS.inkMuted;

  // Left silhouette centered at x = 7.1, Right silhouette centered at x = 16.9 (distance = 9.8)
  const personAX = swapProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 9.8],
  });
  const personAY = swapProgress.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, -1.2, 0],
  });

  const personBX = swapProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -9.8],
  });
  const personBY = swapProgress.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, 1.2, 0],
  });

  return (
    <View style={[styles.box, { width: size, height: size }]}>
      {/* Person B (starts right, centered at x = 16.9) */}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { transform: [{ translateX: personBX }, { translateY: personBY }] },
        ]}
      >
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Circle
            cx="16.9"
            cy="8.3"
            r="2.35"
            fill={active ? secondaryColor : 'none'}
            stroke={secondaryColor}
            strokeWidth={active ? 0 : 1.55}
          />
          <Path
            d="M 13.3 17.8 C 13.3 15.3 14.85 13.6 16.9 13.6 C 18.95 13.6 20.5 15.3 20.5 17.8 C 20.5 18.65 19.9 19.2 19.1 19.2 H 14.7 C 13.9 19.2 13.3 18.65 13.3 17.8 Z"
            fill={active ? secondaryColor : 'none'}
            stroke={secondaryColor}
            strokeWidth={active ? 0 : 1.55}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      </Animated.View>

      {/* Person A (starts left, centered at x = 7.1) */}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { transform: [{ translateX: personAX }, { translateY: personAY }] },
        ]}
      >
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Circle
            cx="7.1"
            cy="8.3"
            r="2.35"
            fill={active ? primaryColor : 'none'}
            stroke={primaryColor}
            strokeWidth={active ? 0 : 1.55}
          />
          <Path
            d="M 3.5 17.8 C 3.5 15.3 5.05 13.6 7.1 13.6 C 9.15 13.6 10.7 15.3 10.7 17.8 C 10.7 18.65 10.1 19.2 9.3 19.2 H 4.9 C 4.1 19.2 3.5 18.65 3.5 17.8 Z"
            fill={active ? primaryColor : 'none'}
            stroke={primaryColor}
            strokeWidth={active ? 0 : 1.55}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      </Animated.View>
    </View>
  );
};

export const AnimatedTabIcon: React.FC<AnimatedTabIconProps> = ({
  tab,
  active,
  triggerCount,
  size = 22,
}) => {
  switch (tab) {
    case 'journey':
      return <CompassTabIcon active={active} triggerCount={triggerCount} size={size} />;
    case 'splits':
      return <ReceiptScrollTabIcon active={active} triggerCount={triggerCount} size={size} />;
    case 'ai':
      return <AssistantWaveTabIcon active={active} triggerCount={triggerCount} size={size} />;
    case 'crew':
      return <CrewSwapTabIcon active={active} triggerCount={triggerCount} size={size} />;
  }
};

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});

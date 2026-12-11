import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { COLORS } from '../theme/colors';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

interface AnimatedSheetModalProps {
  visible: boolean;
  onClose?: () => void;
  variant?: 'sheet' | 'lightbox';
  showHandle?: boolean;
  sheetStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Reusable modal with decoupled backdrop fade + critically damped spring
 * sheet lift (variant="sheet") or zoom-pop reveal (variant="lightbox").
 */
export const AnimatedSheetModal: React.FC<AnimatedSheetModalProps> = ({
  visible,
  onClose,
  variant = 'sheet',
  showHandle = true,
  sheetStyle,
  children,
}) => {
  const [rendered, setRendered] = useState(visible);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const contentOpacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(48)).current;
  const scaleAnim = useRef(new Animated.Value(0.92)).current;

  useEffect(() => {
    backdropOpacity.stopAnimation();
    contentOpacity.stopAnimation();
    translateY.stopAnimation();
    scaleAnim.stopAnimation();

    if (visible) {
      setRendered(true);
      backdropOpacity.setValue(0);
      contentOpacity.setValue(0);

      if (variant === 'lightbox') {
        scaleAnim.setValue(0.92);
        Animated.parallel([
          Animated.timing(backdropOpacity, {
            toValue: 1,
            duration: 165,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(contentOpacity, {
            toValue: 1,
            duration: 170,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.spring(scaleAnim, {
            toValue: 1,
            stiffness: 300,
            damping: 26,
            mass: 0.85,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]).start();
      } else {
        translateY.setValue(46);
        Animated.parallel([
          Animated.timing(backdropOpacity, {
            toValue: 1,
            duration: 160,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(contentOpacity, {
            toValue: 1,
            duration: 150,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.spring(translateY, {
            toValue: 0,
            stiffness: 290,
            damping: 27,
            mass: 0.9,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]).start();
      }
    } else if (rendered) {
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 0,
          duration: 140,
          easing: Easing.in(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(contentOpacity, {
          toValue: 0,
          duration: 125,
          easing: Easing.in(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        variant === 'lightbox'
          ? Animated.timing(scaleAnim, {
              toValue: 0.94,
              duration: 140,
              easing: Easing.in(Easing.quad),
              useNativeDriver: USE_NATIVE_DRIVER,
            })
          : Animated.timing(translateY, {
              toValue: 28,
              duration: 140,
              easing: Easing.in(Easing.quad),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
      ]).start(() => {
        if (!visibleRef.current) {
          setRendered(false);
        }
      });
    }
  }, [visible, rendered, variant, backdropOpacity, contentOpacity, translateY, scaleAnim]);

  if (!rendered) return null;

  return (
    <Modal
      visible={rendered}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.root,
          variant === 'lightbox' ? styles.rootLightbox : styles.rootSheet,
        ]}
      >
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            variant === 'lightbox' ? styles.backdropDark : styles.backdropSoft,
            { opacity: backdropOpacity },
          ]}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        </Animated.View>

        {variant === 'lightbox' ? (
          <Animated.View
            style={[
              styles.lightboxCard,
              sheetStyle,
              {
                opacity: contentOpacity,
                transform: [{ scale: scaleAnim }],
              },
            ]}
          >
            {children}
          </Animated.View>
        ) : (
          <Animated.View
            style={[
              styles.sheet,
              sheetStyle,
              {
                opacity: contentOpacity,
                transform: [{ translateY }],
              },
            ]}
          >
            {showHandle ? <View style={styles.handleBar} /> : null}
            {children}
          </Animated.View>
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  rootSheet: {
    justifyContent: 'flex-end',
  },
  rootLightbox: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  backdropSoft: {
    backgroundColor: 'rgba(27,25,23,0.44)',
  },
  backdropDark: {
    backgroundColor: 'rgba(20,18,16,0.88)',
  },
  sheet: {
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: COLORS.border,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 22,
    gap: 12,
    width: '100%',
    maxWidth: 430,
    alignSelf: 'center',
    shadowColor: '#1B1917',
    shadowOffset: { width: 0, height: -8 },
    shadowOpacity: 0.12,
    shadowRadius: 22,
    elevation: 14,
  },
  handleBar: {
    width: 36,
    height: 4,
    borderRadius: 999,
    backgroundColor: '#DDD5C9',
    alignSelf: 'center',
    marginBottom: 4,
  },
  lightboxCard: {
    width: '100%',
    maxWidth: 430,
    height: '78%',
    gap: 12,
  },
});

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Keyboard,
  LayoutChangeEvent,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AppProvider, useApp } from './src/context/AppContext';
import { JourneyScreen } from './src/screens/JourneyScreen';
import { SplitsScreen } from './src/screens/SplitsScreen';
import { AIChatScreen } from './src/screens/AIChatScreen';
import { CrewSettingsScreen } from './src/screens/CrewSettingsScreen';
import { AuthGateScreen } from './src/screens/AuthGateScreen';
import { SpendPromptModal } from './src/components/SpendPromptModal';
import { BrandLogo } from './src/components/BrandLogo';
import { AnimatedTabIcon } from './src/components/AnimatedTabIcon';
import { TopoBackdrop } from './src/components/TopoBackdrop';
import { COLORS } from './src/theme/colors';
import { ActiveTab } from './src/types';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const TAB_INDICATOR_WIDTH = 26;

const TABS: {
  key: ActiveTab;
  label: string;
}[] = [
  { key: 'journey', label: 'Trip' },
  { key: 'splits', label: 'Expenses' },
  { key: 'ai', label: 'Assistant' },
  { key: 'crew', label: 'Crew' },
];

const TAB_INDEX: Record<ActiveTab, number> = {
  journey: 0,
  splits: 1,
  ai: 2,
  crew: 3,
};

function renderTabScreen(tab: ActiveTab) {
  switch (tab) {
    case 'journey':
      return <JourneyScreen />;
    case 'splits':
      return <SplitsScreen />;
    case 'ai':
      return <AIChatScreen />;
    case 'crew':
      return <CrewSettingsScreen />;
  }
}

const RoamSplitShell: React.FC = () => {
  const { isHydrated, activeTab, setActiveTab, cloudStatus } = useApp();
  const [tabTriggers, setTabTriggers] = useState<Record<ActiveTab, number>>({
    journey: 0,
    splits: 0,
    ai: 0,
    crew: 0,
  });
  const [visitedTabs, setVisitedTabs] = useState<Record<ActiveTab, boolean>>({
    journey: true,
    splits: false,
    ai: false,
    crew: false,
  });
  const [tabBarWidth, setTabBarWidth] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [webViewport, setWebViewport] = useState<{
    height: number | null;
    isMobile: boolean;
    keyboardOpen: boolean;
  }>(() => ({
    height: null,
    isMobile:
      Platform.OS === 'web' && typeof window !== 'undefined'
        ? window.innerWidth <= 500
        : false,
    keyboardOpen: false,
  }));

  const prevTabRef = useRef<ActiveTab>(activeTab);
  const indicatorX = useRef(new Animated.Value(0)).current;
  const indicatorInitializedRef = useRef(false);

  const paneOpacity = useRef<Record<ActiveTab, Animated.Value>>({
    journey: new Animated.Value(1),
    splits: new Animated.Value(0),
    ai: new Animated.Value(0),
    crew: new Animated.Value(0),
  }).current;

  const paneTranslateX = useRef<Record<ActiveTab, Animated.Value>>({
    journey: new Animated.Value(0),
    splits: new Animated.Value(0),
    ai: new Animated.Value(0),
    crew: new Animated.Value(0),
  }).current;

  const handleTabPress = (tab: ActiveTab) => {
    if (tab === activeTab) {
      setTabTriggers((prev) => ({ ...prev, [tab]: prev[tab] + 1 }));
      return;
    }
    setActiveTab(tab);
  };

  const requireSignIn = cloudStatus.configured && !cloudStatus.authenticated;

  // Directional soft cross-slide + fade when switching tabs (preserves visited tab state)
  useEffect(() => {
    if (requireSignIn) return;
    setVisitedTabs((prev) => (prev[activeTab] ? prev : { ...prev, [activeTab]: true }));

    const prevTab = prevTabRef.current;
    if (prevTab === activeTab) {
      // Ensure current active pane is always visible & centered (never stuck at opacity 0)
      paneOpacity[activeTab].stopAnimation();
      paneTranslateX[activeTab].stopAnimation();
      paneOpacity[activeTab].setValue(1);
      paneTranslateX[activeTab].setValue(0);
      return;
    }
    prevTabRef.current = activeTab;

    const direction = TAB_INDEX[activeTab] > TAB_INDEX[prevTab] ? 1 : -1;

    // Trigger icon animation when navigated programmatically too
    setTabTriggers((prev) => ({ ...prev, [activeTab]: prev[activeTab] + 1 }));

    paneOpacity[prevTab].stopAnimation();
    paneTranslateX[prevTab].stopAnimation();
    paneOpacity[activeTab].stopAnimation();
    paneTranslateX[activeTab].stopAnimation();

    paneOpacity[activeTab].setValue(0);
    paneTranslateX[activeTab].setValue(16 * direction);

    Animated.parallel([
      Animated.timing(paneOpacity[prevTab], {
        toValue: 0,
        duration: 145,
        easing: Easing.out(Easing.quad),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(paneTranslateX[prevTab], {
        toValue: -10 * direction,
        duration: 145,
        easing: Easing.out(Easing.quad),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(paneOpacity[activeTab], {
        toValue: 1,
        duration: 185,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(paneTranslateX[activeTab], {
        toValue: 0,
        duration: 185,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]).start();
  }, [activeTab, requireSignIn, paneOpacity, paneTranslateX]);

  // Sliding top hairline indicator across the bottom tab bar
  useEffect(() => {
    if (tabBarWidth <= 0) return;
    const innerWidth = Math.max(0, tabBarWidth - 16);
    const slotWidth = innerWidth / TABS.length;
    const idx = TAB_INDEX[activeTab];
    const targetX = 8 + slotWidth * idx + (slotWidth - TAB_INDICATOR_WIDTH) / 2;

    if (!indicatorInitializedRef.current) {
      indicatorInitializedRef.current = true;
      indicatorX.setValue(targetX);
      return;
    }

    Animated.spring(indicatorX, {
      toValue: targetX,
      stiffness: 280,
      damping: 26,
      mass: 0.9,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [activeTab, tabBarWidth, indicatorX]);

  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined') return;
      const vv = window.visualViewport;
      const updateViewport = () => {
        const isMobile = window.innerWidth <= 500;
        const vvHeight = vv ? Math.round(vv.height) : window.innerHeight;
        const heightDrop = window.innerHeight - vvHeight;
        const keyboardOpen = isMobile && heightDrop > 110;
        setWebViewport({
          height: isMobile ? vvHeight : null,
          isMobile,
          keyboardOpen,
        });
        if (keyboardOpen && window.scrollY !== 0) {
          window.scrollTo(0, 0);
        }
      };
      updateViewport();
      vv?.addEventListener('resize', updateViewport);
      vv?.addEventListener('scroll', updateViewport);
      window.addEventListener('resize', updateViewport);
      return () => {
        vv?.removeEventListener('resize', updateViewport);
        vv?.removeEventListener('scroll', updateViewport);
        window.removeEventListener('resize', updateViewport);
      };
    }

    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (requireSignIn) {
      indicatorInitializedRef.current = false;
      setTabBarWidth(0);
      setVisitedTabs({ journey: true, splits: false, ai: false, crew: false });
      TABS.forEach((t) => {
        paneOpacity[t.key].stopAnimation();
        paneTranslateX[t.key].stopAnimation();
        paneOpacity[t.key].setValue(t.key === 'journey' ? 1 : 0);
        paneTranslateX[t.key].setValue(0);
      });
      prevTabRef.current = 'journey';
    } else {
      TABS.forEach((t) => {
        paneOpacity[t.key].stopAnimation();
        paneTranslateX[t.key].stopAnimation();
        paneOpacity[t.key].setValue(t.key === activeTab ? 1 : 0);
        paneTranslateX[t.key].setValue(0);
      });
      prevTabRef.current = activeTab;
      setVisitedTabs((prev) => (prev[activeTab] ? prev : { ...prev, [activeTab]: true }));
    }
  }, [requireSignIn, paneOpacity, paneTranslateX]);

  if (!isHydrated) {
    return (
      <View style={styles.splash}>
        <TopoBackdrop />
        <BrandLogo size={52} />
        <ActivityIndicator size="small" color={COLORS.ink} />
        <Text style={styles.splashText}>RoamSplit</Text>
      </View>
    );
  }

  const hideTabBar =
    activeTab === 'ai' &&
    (Platform.OS === 'web' ? webViewport.keyboardOpen : keyboardVisible);
  const isMobileWeb = Platform.OS === 'web' && webViewport.isMobile;

  const handleTabBarLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && w !== tabBarWidth) {
      setTabBarWidth(w);
    }
  };

  return (
    <SafeAreaView
      style={[
        styles.outerBg,
        isMobileWeb && styles.outerBgMobileWeb,
        isMobileWeb && webViewport.height
          ? {
              flexGrow: 0,
              flexShrink: 0,
              flexBasis: 'auto',
              height: webViewport.height,
              maxHeight: webViewport.height,
            }
          : { flex: 1 },
      ]}
      edges={['top', 'left', 'right']}
    >
      <StatusBar style="dark" />
      <View style={[styles.phoneFrame, isMobileWeb && styles.phoneFrameMobileWeb]}>
        {requireSignIn ? (
          <View style={styles.screenArea}>
            <TopoBackdrop />
            <AuthGateScreen />
          </View>
        ) : (
          <>
            <View style={styles.screenArea}>
              <TopoBackdrop />
              {TABS.map((tab) => {
                if (!visitedTabs[tab.key]) return null;
                const isCurrent = activeTab === tab.key;
                return (
                  <Animated.View
                    key={tab.key}
                    pointerEvents={isCurrent ? 'auto' : 'none'}
                    style={[
                      StyleSheet.absoluteFill,
                      styles.tabPane,
                      {
                        opacity: paneOpacity[tab.key],
                        transform: [{ translateX: paneTranslateX[tab.key] }],
                        zIndex: isCurrent ? 2 : 1,
                      },
                    ]}
                  >
                    {renderTabScreen(tab.key)}
                  </Animated.View>
                );
              })}
            </View>

            {!hideTabBar ? (
              <SafeAreaView edges={['bottom']} style={styles.tabBarSafe}>
                <View style={styles.tabBar} onLayout={handleTabBarLayout}>
                  {tabBarWidth > 0 ? (
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        styles.tabIndicator,
                        { transform: [{ translateX: indicatorX }] },
                      ]}
                    />
                  ) : null}

                  {TABS.map((tab) => {
                    const active = activeTab === tab.key;
                    return (
                      <TouchableOpacity
                        key={tab.key}
                        style={styles.tabItem}
                        onPress={() => handleTabPress(tab.key)}
                        activeOpacity={0.7}
                      >
                        <AnimatedTabIcon
                          tab={tab.key}
                          active={active}
                          triggerCount={tabTriggers[tab.key]}
                          size={22}
                        />
                        <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                          {tab.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </SafeAreaView>
            ) : null}
          </>
        )}
      </View>

      {!requireSignIn ? <SpendPromptModal /> : null}
    </SafeAreaView>
  );
};

interface ErrorBoundaryState {
  errorMessage: string | null;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      errorMessage:
        error instanceof Error ? error.message : 'Something unexpected went wrong.',
    };
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <View style={styles.errorBoundary}>
          <BrandLogo size={54} />
          <Text style={styles.errorTitle}>RoamSplit hit a snag</Text>
          <Text style={styles.errorSub}>{this.state.errorMessage}</Text>
          <TouchableOpacity
            style={styles.errorRetryBtn}
            onPress={() => this.setState({ errorMessage: null })}
            activeOpacity={0.8}
          >
            <Text style={styles.errorRetryText}>Try again</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppErrorBoundary>
        <AppProvider>
          <RoamSplitShell />
        </AppProvider>
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  outerBg: {
    backgroundColor: Platform.OS === 'web' ? '#EDE7DD' : COLORS.bg,
    alignItems: Platform.OS === 'web' ? 'center' : 'stretch',
    paddingVertical: Platform.OS === 'web' ? 16 : 0,
  },
  outerBgMobileWeb: {
    backgroundColor: COLORS.bg,
    alignItems: 'stretch',
    paddingVertical: 0,
    width: '100%',
  },
  phoneFrame: {
    flex: 1,
    width: '100%',
    maxWidth: Platform.OS === 'web' ? 430 : undefined,
    backgroundColor: COLORS.bg,
    ...(Platform.OS === 'web'
      ? {
          borderRadius: 24,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: COLORS.border,
          shadowColor: '#1B1917',
          shadowOffset: { width: 0, height: 14 },
          shadowOpacity: 0.08,
          shadowRadius: 34,
        }
      : {}),
  },
  phoneFrameMobileWeb: {
    maxWidth: undefined,
    borderRadius: 0,
    borderWidth: 0,
    shadowOpacity: 0,
  },
  screenArea: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: COLORS.bg,
  },
  tabPane: {
    backgroundColor: 'transparent',
  },
  tabBarSafe: {
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
  },
  tabBar: {
    flexDirection: 'row',
    position: 'relative',
    paddingHorizontal: 8,
    paddingTop: 10,
    paddingBottom: 8,
  },
  tabIndicator: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: TAB_INDICATOR_WIDTH,
    height: 3,
    borderRadius: 999,
    backgroundColor: COLORS.accent,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '500',
    color: COLORS.inkMuted,
    letterSpacing: 0.1,
  },
  tabLabelActive: {
    color: COLORS.ink,
    fontWeight: '600',
  },
  splash: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.bg,
    gap: 10,
  },
  splashText: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  errorBoundary: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.bg,
    paddingHorizontal: 28,
    gap: 10,
  },
  errorTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: COLORS.ink,
    marginTop: 6,
  },
  errorSub: {
    fontSize: 13,
    color: COLORS.inkSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  errorRetryBtn: {
    marginTop: 8,
    backgroundColor: COLORS.primary,
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 11,
  },
  errorRetryText: {
    color: COLORS.onPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
});

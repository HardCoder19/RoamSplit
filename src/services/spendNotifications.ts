import { AppState, NativeEventEmitter, NativeModules, Platform } from 'react-native';
import * as Linking from 'expo-linking';
import { PendingSpendAlert } from '../types';
import { parseSpendDeepLink, parseSpendNotificationText } from '../utils/spendParser';

export type SpendCaptureCapability =
  | 'android-native'
  | 'android-dev-build-required'
  | 'ios-apple-pay-shortcut'
  | 'web-preview';

interface RawNativeSpendPayload {
  title?: string;
  text?: string;
  appName?: string;
}

interface NativeSpendModule {
  isPermissionGranted?: () => Promise<boolean>;
  openNotificationAccessSettings?: () => Promise<void>;
  drainPendingNotifications?: () => Promise<RawNativeSpendPayload[]>;
}

function getNativeAndroidListener(): NativeSpendModule | null {
  if (Platform.OS !== 'android') return null;
  const mod = NativeModules?.RoamSplitNotificationListener as
    | NativeSpendModule
    | undefined;
  return mod ?? null;
}

export function getSpendCaptureCapability(): SpendCaptureCapability {
  if (Platform.OS === 'android') {
    return getNativeAndroidListener()
      ? 'android-native'
      : 'android-dev-build-required';
  }
  if (Platform.OS === 'ios') {
    return 'ios-apple-pay-shortcut';
  }
  return 'web-preview';
}

export async function isAndroidNotificationAccessGranted(): Promise<boolean> {
  const mod = getNativeAndroidListener();
  if (!mod?.isPermissionGranted) return false;
  try {
    return await mod.isPermissionGranted();
  } catch {
    return false;
  }
}

export async function openAndroidNotificationSettings(): Promise<boolean> {
  const mod = getNativeAndroidListener();
  if (mod?.openNotificationAccessSettings) {
    await mod.openNotificationAccessSettings();
    return true;
  }
  if (Platform.OS === 'android') {
    await Linking.openSettings();
    return true;
  }
  return false;
}

export function getApplePayShortcutUrlTemplate(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/?spend=1&amount=AMOUNT&merchant=MERCHANT&source=Apple%20Pay`;
  }
  return 'roamsplit://spend?amount=AMOUNT&merchant=MERCHANT&source=Apple%20Pay';
}

/**
 * Subscribes to:
 * 1) Web URL query params (`/?spend=1&amount=...&merchant=...` from iOS Apple Pay Shortcuts)
 * 2) Native deep links (`roamsplit://spend?...`)
 * 3) Native Android `RoamSplitNotificationListener` live events + background queue drain
 */
export function subscribeToSpendAlerts(
  fallbackCurrency: string,
  onDetected: (alert: PendingSpendAlert) => void
): () => void {
  const cleanups: Array<() => void> = [];

  const handleUrl = (url: string | null | undefined) => {
    if (!url) return;
    const alert = parseSpendDeepLink(url, fallbackCurrency);
    if (alert) {
      onDetected(alert);
      // Clean spend query params on web so refreshing does not re-trigger the same alert
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        try {
          const parsed = new URL(window.location.href);
          ['spend', 'amount', 'merchant', 'name', 'currency', 'source', 'text', 'body'].forEach(
            (k) => parsed.searchParams.delete(k)
          );
          const cleanUrl = `${parsed.pathname}${parsed.search}${parsed.hash}`;
          window.history.replaceState({}, '', cleanUrl);
        } catch {
          // ignore
        }
      }
    }
  };

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    handleUrl(window.location.href);
  } else {
    Linking.getInitialURL()
      .then((initialUrl) => handleUrl(initialUrl))
      .catch(() => {});
  }

  const linkingSub = Linking.addEventListener('url', ({ url }) => handleUrl(url));
  cleanups.push(() => linkingSub.remove());

  const nativeMod = getNativeAndroidListener();
  if (nativeMod) {
    const emitPayload = (payload: RawNativeSpendPayload) => {
      const parsed = parseSpendNotificationText({
        title: payload?.title,
        body: payload?.text ?? '',
        sourceApp: payload?.appName || 'Payment Alert',
        fallbackCurrency,
      });
      if (parsed) {
        onDetected(parsed);
      }
    };

    const drainBackgroundQueue = () => {
      nativeMod
        .drainPendingNotifications?.()
        .then((items) => {
          if (Array.isArray(items)) {
            items.forEach(emitPayload);
          }
        })
        .catch(() => {});
    };

    // Drain any notifications received while the app was closed or backgrounded
    drainBackgroundQueue();

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        drainBackgroundQueue();
      }
    });
    cleanups.push(() => appStateSub.remove());

    const emitter = new NativeEventEmitter(NativeModules.RoamSplitNotificationListener);
    const nativeSub = emitter.addListener('onSpendNotification', emitPayload);
    cleanups.push(() => nativeSub.remove());
  }

  return () => {
    cleanups.forEach((fn) => fn());
  };
}

import { Alert, Linking, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

export interface PickedReceiptImage {
  uri: string;
  name: string;
  mimeType: string;
  base64?: string | null;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read selected image.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Triggers the native mobile camera on iOS Safari / Android Chrome via
 * `<input type="file" accept="image/*" capture="environment">`, or standard
 * gallery file picker when source === 'library'.
 * MUST be invoked directly inside a user tap handler on web so Safari permits it.
 */
function pickWebImage(source: 'camera' | 'library'): Promise<PickedReceiptImage | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (source === 'camera') {
      input.setAttribute('capture', 'environment');
    }
    input.style.position = 'fixed';
    input.style.top = '-1000px';
    input.style.opacity = '0';
    document.body.appendChild(input);

    let settled = false;
    const cleanup = () => {
      window.removeEventListener('focus', handleWindowFocus);
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
    };

    const finish = (value: PickedReceiptImage | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const handleWindowFocus = () => {
      // If user dismisses the native camera/file sheet without picking a file
      setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          finish(null);
        }
      }, 600);
    };

    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const commaIdx = dataUrl.indexOf(',');
        const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : null;
        finish({
          uri: dataUrl,
          name: file.name || (source === 'camera' ? 'camera-receipt.jpg' : 'receipt.jpg'),
          mimeType: file.type || 'image/jpeg',
          base64,
        });
      } catch {
        finish(null);
      }
    };

    input.oncancel = () => finish(null);
    window.addEventListener('focus', handleWindowFocus);
    input.click();
  });
}

/**
 * Unified receipt photo picker for Web, Android, and iOS.
 * Prompts for camera permission and launches the real device camera when source === 'camera'.
 */
export async function pickOrCaptureReceiptImage(
  source: 'camera' | 'library',
  options?: {
    delayNativeMs?: number;
    allowsEditing?: boolean;
    aspect?: [number, number];
  }
): Promise<PickedReceiptImage | null> {
  if (Platform.OS === 'web') {
    return pickWebImage(source);
  }

  // Give any dismissing React Native <Modal> a brief beat to close on iOS/Android
  // so the system permission dialog / camera sheet never fails to present.
  if (options?.delayNativeMs && options.delayNativeMs > 0) {
    await new Promise((r) => setTimeout(r, options.delayNativeMs));
  }

  try {
    if (source === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        if (!perm.canAskAgain) {
          Alert.alert(
            'Camera Permission Needed',
            'Camera access is currently disabled for RoamSplit. Open device settings to allow camera access.',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Open Settings', onPress: () => void Linking.openSettings() },
            ]
          );
        } else {
          Alert.alert(
            'Camera Permission Needed',
            'Allow camera access so RoamSplit can photograph receipts directly.'
          );
        }
        return null;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: options?.allowsEditing ?? false,
        aspect: options?.aspect,
        quality: 0.78,
        base64: true,
      });
      if (result.canceled || !result.assets?.[0]) return null;
      const asset = result.assets[0];
      return {
        uri: asset.uri,
        name: asset.fileName || 'camera-receipt.jpg',
        mimeType: asset.mimeType || 'image/jpeg',
        base64: asset.base64,
      };
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: options?.allowsEditing ?? false,
      aspect: options?.aspect,
      quality: 0.78,
      base64: true,
    });
    if (result.canceled || !result.assets?.[0]) return null;
    const asset = result.assets[0];
    return {
      uri: asset.uri,
      name: asset.fileName || 'receipt.jpg',
      mimeType: asset.mimeType || 'image/jpeg',
      base64: asset.base64,
    };
  } catch (err) {
    Alert.alert(
      source === 'camera' ? 'Camera Error' : 'Photo Error',
      err instanceof Error
        ? err.message
        : source === 'camera'
          ? 'Could not open camera.'
          : 'Could not open photo library.'
    );
    return null;
  }
}

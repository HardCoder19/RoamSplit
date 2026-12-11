import { Platform } from 'react-native';
import { File } from 'expo-file-system';

export interface LoadedAttachmentData {
  base64?: string;
  textContent?: string;
  mimeType: string;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read file data'));
    reader.readAsDataURL(blob);
  });
}

export function isPlainTextMime(mimeType: string, fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    mimeType.startsWith('text/') ||
    mimeType === 'application/json' ||
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.json')
  );
}

export async function readAttachmentPayload(params: {
  uri: string;
  name: string;
  mimeType: string;
  existingBase64?: string | null;
}): Promise<LoadedAttachmentData> {
  const { uri, name, mimeType, existingBase64 } = params;

  if (existingBase64) {
    return { base64: existingBase64, mimeType };
  }

  const plainText = isPlainTextMime(mimeType, name);

  if (Platform.OS === 'web') {
    const response = await fetch(uri);
    if (plainText) {
      const textContent = await response.text();
      return { textContent, mimeType };
    }
    const blob = await response.blob();
    const base64 = await blobToBase64(blob);
    return { base64, mimeType };
  }

  // Native iOS / Android using Expo SDK 58 File API
  const fsFile = new File(uri);
  if (plainText) {
    const textContent = await fsFile.text();
    return { textContent, mimeType };
  }
  const base64 = await fsFile.base64();
  return { base64, mimeType };
}

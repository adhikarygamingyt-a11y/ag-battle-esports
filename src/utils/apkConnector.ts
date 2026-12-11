import { isCapacitorNative } from './capacitorBridge';

export type ApkRuntimeMode = 'twa' | 'capacitor' | 'webview' | 'pwa' | 'browser';

export interface ApkNavigateDetail {
  destination?: string;
  url?: string;
  category?: string;
}

export interface AGBattleApkBridge {
  getMode: () => ApkRuntimeMode;
  openDestination: (destination: string) => void;
  getAppInfo: () => {
    appName: string;
    origin: string;
    manifestUrl: string;
    assetLinksUrl: string;
    packageName: string;
  };
}

declare global {
  interface Window {
    AGBattleApkBridge?: AGBattleApkBridge;
    ApkConnector?: { openExternalUrl?: (url: string) => void };
  }
}

export function detectAndroidWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const hasWv = /; wv\)/i.test(ua);
  const hasNativeObj =
    typeof window !== 'undefined' &&
    Boolean(window.Android || window.ApkConnector);
  return hasWv || hasNativeObj;
}

export function detectApkRuntimeMode(): ApkRuntimeMode {
  if (typeof window === 'undefined') return 'browser';
  const referrer = typeof document !== 'undefined' ? document.referrer || '' : '';
  const params = new URLSearchParams(window.location.search);
  if (isCapacitorNative()) {
    return 'capacitor';
  }
  if (
    referrer.startsWith('android-app://') ||
    params.get('utm_source') === 'twa' ||
    params.get('source') === 'twa'
  ) {
    return 'twa';
  }
  if (detectAndroidWebView() || params.get('apk') === '1') {
    return 'webview';
  }
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as { standalone?: boolean }).standalone === true;
  if (standalone) {
    return 'pwa';
  }
  return 'browser';
}

export function initApkConnectorBridge(packageName = 'com.agbattle.app'): void {
  if (typeof window === 'undefined') return;
  const origin = window.location.origin;
  window.AGBattleApkBridge = {
    getMode: detectApkRuntimeMode,
    openDestination: (destination: string) => {
      const clean = (destination || '').trim().toLowerCase();
      window.dispatchEvent(
        new CustomEvent<ApkNavigateDetail>('agbattle:navigate', {
          detail: { destination: clean, url: `/?dest=${encodeURIComponent(clean)}` },
        })
      );
    },
    getAppInfo: () => ({
      appName: 'AG BATTLE',
      origin,
      manifestUrl: `${origin}/manifest.webmanifest`,
      assetLinksUrl: `${origin}/.well-known/assetlinks.json`,
      packageName,
    }),
  };
}

import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

const DEFAULT_LIVE_ORIGIN =
  'https://ais-pre-os3hfgdxxchsreh2m6aozm-600000227825.asia-southeast1.run.app';

export function isCapacitorNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function resolveApiUrl(path: string): string {
  if (!path.startsWith('/')) return path;
  const envBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)
    ?.trim()
    .replace(/\/+$/, '');
  if (envBase) return `${envBase}${path}`;
  if (typeof window !== 'undefined' && isCapacitorNative()) {
    const origin = window.location.origin || '';
    if (
      !origin ||
      origin === 'https://localhost' ||
      origin === 'http://localhost' ||
      origin.startsWith('capacitor://')
    ) {
      return `${DEFAULT_LIVE_ORIGIN}${path}`;
    }
  }
  return path;
}

export async function openCapacitorExternalUrl(url: string): Promise<boolean> {
  if (!url) return false;
  if (!isCapacitorNative()) return false;
  try {
    await Browser.open({ url });
    return true;
  } catch {
    return false;
  }
}

export interface CapacitorBridgeOptions {
  getIdToken: () => Promise<string | null>;
  onNavigate: (dest: { url?: string; destination?: string; category?: string }) => void;
  onSilentPushReceived?: (payload: {
    id: string;
    title: string;
    body: string;
    url?: string;
    category?: string;
  }) => void;
  onBackAtRoot?: () => boolean;
}

export function initCapacitorNativeBridge(options: CapacitorBridgeOptions): () => void {
  if (!isCapacitorNative()) {
    return () => {};
  }

  let disposed = false;
  const handles: PluginListenerHandle[] = [];

  const setup = async () => {
    try {
      await StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
      await StatusBar.setBackgroundColor({ color: '#04060b' }).catch(() => {});
      await StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
      await SplashScreen.hide({ fadeOutDuration: 300 }).catch(() => {});

      handles.push(
        await App.addListener('appUrlOpen', (event) => {
          try {
            const parsed = new URL(event.url);
            const dest = parsed.searchParams.get('dest') || undefined;
            options.onNavigate({
              url: `${parsed.pathname}${parsed.search}`,
              destination: dest,
            });
          } catch {
            // Ignore malformed deep links
          }
        })
      );

      handles.push(
        await App.addListener('backButton', ({ canGoBack }) => {
          if (options.onBackAtRoot && options.onBackAtRoot()) {
            return;
          }
          if (canGoBack && typeof window !== 'undefined') {
            window.history.back();
            return;
          }
          void App.exitApp().catch(() => {});
        })
      );

      const perm = await PushNotifications.checkPermissions();
      let receiveState = perm.receive;
      if (receiveState === 'prompt') {
        const req = await PushNotifications.requestPermissions();
        receiveState = req.receive;
      }

      handles.push(
        await PushNotifications.addListener('registration', async (token) => {
          if (disposed || !token?.value) return;
          try {
            const idToken = await options.getIdToken();
            if (!idToken) return;
            await fetch(resolveApiUrl('/api/push/fcm-register'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                token: token.value,
                platform: Capacitor.getPlatform(),
              }),
            }).catch(() => {});
          } catch {
            // Non-blocking registration sync
          }
        })
      );

      handles.push(
        await PushNotifications.addListener('pushNotificationReceived', (notification) => {
          const data = (notification.data || {}) as Record<string, string | undefined>;
          options.onSilentPushReceived?.({
            id: notification.id || data.notificationId || `cap_${Date.now()}`,
            title: notification.title || data.title || 'AG BATTLE',
            body: notification.body || data.body || data.message || '',
            url: data.url,
            category: data.category,
          });
        })
      );

      handles.push(
        await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
          const data = (action.notification?.data || {}) as Record<string, string | undefined>;
          options.onNavigate({
            url: data.url,
            destination: data.destination,
            category: data.category,
          });
        })
      );

      let currentBuildId: string | null = null;
      const checkForPublishedUpdate = async (reloadOnChange: boolean) => {
        try {
          const resp = await fetch(resolveApiUrl(`/api/app/version?t=${Date.now()}`), {
            cache: 'no-store',
          });
          if (!resp.ok) return;
          const data = (await resp.json()) as { buildId?: string };
          const latestBuildId = typeof data?.buildId === 'string' ? data.buildId : '';
          if (!latestBuildId) return;
          if (!currentBuildId) {
            currentBuildId = latestBuildId;
            return;
          }
          if (reloadOnChange && latestBuildId !== currentBuildId) {
            currentBuildId = latestBuildId;
            if (typeof window !== 'undefined') {
              if ('caches' in window) {
                const keys = await window.caches.keys().catch(() => []);
                await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => false)));
              }
              window.location.reload();
            }
          }
        } catch {
          // Ignore offline update checks
        }
      };

      void checkForPublishedUpdate(false);

      handles.push(
        await App.addListener('appStateChange', ({ isActive }) => {
          if (isActive && !disposed) {
            void checkForPublishedUpdate(true);
          }
        })
      );

      if (receiveState === 'granted') {
        await PushNotifications.register();
      }
    } catch {
      // Ignore native bridge startup failure on unsupported runtimes
    }
  };

  void setup();

  return () => {
    disposed = true;
    handles.forEach((h) => {
      void h.remove().catch(() => {});
    });
  };
}

import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

const DEFAULT_LIVE_ORIGIN = 'https://ag-battle.vercel.app';

export async function safeParseJsonResponse<T = unknown>(res: Response): Promise<T | null> {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const raw = await res.text().catch(() => '');
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('<')) {
    return null;
  }
  if (!ct.includes('application/json') && !trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return null;
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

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

export type NativeAuthProvider = 'google' | 'facebook' | 'discord';

export interface NativeAuthCallbackPayload {
  provider: NativeAuthProvider;
  state?: string;
  idToken?: string;
  accessToken?: string;
  error?: string;
}

const CAP_OAUTH_PENDING_KEY = 'ag_cap_oauth_pending_v1';
const CAP_OAUTH_TTL_MS = 10 * 60 * 1000;

export function generateCapOAuthState(): string {
  try {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function readPendingCapacitorAuth(): {
  state: string;
  provider: NativeAuthProvider;
  createdAtMs: number;
} | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CAP_OAUTH_PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      state?: string;
      provider?: NativeAuthProvider;
      createdAtMs?: number;
    };
    if (!parsed?.state || !parsed?.createdAtMs) return null;
    if (Date.now() - parsed.createdAtMs > CAP_OAUTH_TTL_MS) {
      localStorage.removeItem(CAP_OAUTH_PENDING_KEY);
      return null;
    }
    return {
      state: parsed.state,
      provider: parsed.provider || 'google',
      createdAtMs: parsed.createdAtMs,
    };
  } catch {
    return null;
  }
}

export function clearPendingCapacitorAuth(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(CAP_OAUTH_PENDING_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function openCapacitorAuthBridge(
  provider: NativeAuthProvider,
  originOverride?: string
): Promise<boolean> {
  if (!isCapacitorNative()) return false;
  try {
    const state = generateCapOAuthState();
    try {
      localStorage.setItem(
        CAP_OAUTH_PENDING_KEY,
        JSON.stringify({ state, provider, createdAtMs: Date.now() })
      );
    } catch {
      // Non-fatal if storage unavailable
    }
    const baseOrigin =
      originOverride ||
      (typeof window !== 'undefined' && window.location.origin.startsWith('http')
        ? window.location.origin
        : DEFAULT_LIVE_ORIGIN);
    const targetUrl = `${baseOrigin}/?capAuth=${encodeURIComponent(provider)}&capState=${encodeURIComponent(state)}`;
    await Browser.open({ url: targetUrl, presentationStyle: 'popover' });
    return true;
  } catch {
    return false;
  }
}

function parseNativeAuthDeepLink(rawUrl: string): NativeAuthCallbackPayload | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'agbattle:') return null;
    const host = (parsed.hostname || '').toLowerCase();
    const path = (parsed.pathname || '').replace(/^\/+/, '').toLowerCase();
    if (host !== 'auth' && path !== 'auth') return null;

    const params = new URLSearchParams(parsed.search);
    if (parsed.hash && parsed.hash.length > 1) {
      const hashParams = new URLSearchParams(parsed.hash.slice(1));
      hashParams.forEach((v, k) => {
        if (!params.has(k)) params.set(k, v);
      });
    }

    const rawProvider = (params.get('provider') || 'google').toLowerCase();
    const provider: NativeAuthProvider =
      rawProvider === 'facebook' || rawProvider === 'discord' ? rawProvider : 'google';

    return {
      provider,
      state: params.get('state') || undefined,
      idToken: params.get('idToken') || undefined,
      accessToken: params.get('accessToken') || undefined,
      error: params.get('error') || undefined,
    };
  } catch {
    return null;
  }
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

let lastCapacitorFcmToken = '';

export async function syncCapacitorFcmToken(
  getIdToken: () => Promise<string | null>
): Promise<boolean> {
  if (!isCapacitorNative() || !lastCapacitorFcmToken) return false;
  try {
    const idToken = await getIdToken();
    if (!idToken) return false;
    const resp = await fetch(resolveApiUrl('/api/push/fcm-register'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        token: lastCapacitorFcmToken,
        platform: Capacitor.getPlatform(),
      }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export interface CapacitorBridgeOptions {
  getIdToken: () => Promise<string | null>;
  onNavigate: (dest: { url?: string; destination?: string; category?: string }) => void;
  onNativeAuthCallback?: (payload: NativeAuthCallbackPayload) => void;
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
  let lastHandledAuthKey = '';

  const dispatchIncomingUrl = (rawUrl: string) => {
    const authPayload = parseNativeAuthDeepLink(rawUrl);
    if (authPayload) {
      const dedupeKey = `${authPayload.state || ''}:${authPayload.idToken || authPayload.accessToken || authPayload.error || ''}`;
      if (dedupeKey && dedupeKey === lastHandledAuthKey) return;
      lastHandledAuthKey = dedupeKey;
      void Browser.close().catch(() => {});
      options.onNativeAuthCallback?.(authPayload);
      return;
    }

    try {
      const parsed = new URL(rawUrl);
      const dest = parsed.searchParams.get('dest') || undefined;
      options.onNavigate({
        url: `${parsed.pathname}${parsed.search}`,
        destination: dest,
      });
    } catch {
      // Ignore malformed deep links
    }
  };

  const setup = async () => {
    try {
      await StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
      await StatusBar.setBackgroundColor({ color: '#04060b' }).catch(() => {});
      await StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
      await SplashScreen.hide({ fadeOutDuration: 300 }).catch(() => {});

      const launch = await App.getLaunchUrl().catch(() => null);
      if (!disposed && launch?.url) {
        dispatchIncomingUrl(launch.url);
      }

      handles.push(
        await App.addListener('appUrlOpen', (event) => {
          if (!disposed && event?.url) {
            dispatchIncomingUrl(event.url);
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
          lastCapacitorFcmToken = token.value;
          await syncCapacitorFcmToken(options.getIdToken);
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
          if (reloadOnChange && readPendingCapacitorAuth()) {
            return;
          }
          const resp = await fetch(resolveApiUrl(`/api/app/version?t=${Date.now()}`), {
            cache: 'no-store',
          });
          if (!resp.ok) return;
          const data = await safeParseJsonResponse<{ buildId?: string }>(resp);
          const latestBuildId = typeof data?.buildId === 'string' ? data.buildId : '';
          if (!latestBuildId) return;
          if (!currentBuildId) {
            currentBuildId = latestBuildId;
            return;
          }
          if (reloadOnChange && latestBuildId !== currentBuildId) {
            if (readPendingCapacitorAuth()) return;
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

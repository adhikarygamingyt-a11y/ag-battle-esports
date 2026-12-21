import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { getStoredThemeMode, resolveThemeMode, syncNativeStatusBar } from './themeManager';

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

export interface NativePushPermissionStatus {
  receive: 'granted' | 'denied' | 'prompt';
  enabled: boolean;
  permanentlyDenied: boolean;
}

export interface NativePushEligibility {
  active: boolean;
  verified: boolean;
  participant: boolean;
  importanceNotice: boolean;
}

interface AGPushPluginInterface {
  checkPermissionStatus(): Promise<NativePushPermissionStatus>;
  requestNotificationPermission(): Promise<NativePushPermissionStatus>;
  openNotificationSettings(): Promise<{ opened: boolean }>;
  registerFcm(): Promise<{ ok: boolean; token?: string; error?: string }>;
  getPushDiagnostics?(): Promise<{
    packageName?: string;
    gcmDefaultSenderId?: string;
    googleAppId?: string;
    projectId?: string;
    cachedTokenPresent?: boolean;
    sdkInt?: number;
    permission?: string;
  }>;
  getPendingTap(): Promise<{
    notificationId?: string;
    category?: string;
    destination?: string;
    url?: string;
    ticketId?: string;
    tournamentId?: string;
  }>;
  addListener(
    eventName: 'agFcmToken',
    listenerFunc: (event: { value?: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'agForegroundPush',
    listenerFunc: (event: {
      id?: string;
      title?: string;
      body?: string;
      category?: string;
      destination?: string;
      url?: string;
      ticketId?: string;
      tournamentId?: string;
    }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'agNotificationTapped',
    listenerFunc: (event: {
      notificationId?: string;
      category?: string;
      destination?: string;
      url?: string;
      ticketId?: string;
      tournamentId?: string;
    }) => void
  ): Promise<PluginListenerHandle>;
}

const AGPush = registerPlugin<AGPushPluginInterface>('AGPush');

const NATIVE_PERM_CACHE_KEY = 'ag_native_notif_perm_v1';
let lastCapacitorFcmToken = '';
let cachedNativePermission: NotificationPermission = 'default';

try {
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem(NATIVE_PERM_CACHE_KEY);
    if (saved === 'granted' || saved === 'denied' || saved === 'default') {
      cachedNativePermission = saved;
    }
  }
} catch {
  // Ignore storage read error
}

function setCachedNativePermission(perm: NotificationPermission): void {
  cachedNativePermission = perm;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(NATIVE_PERM_CACHE_KEY, perm);
    }
  } catch {
    // Ignore storage write error
  }
}

const NATIVE_DEVICE_ID_KEY = 'ag_device_id_v1';

export function getOrCreatePushDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(NATIVE_DEVICE_ID_KEY);
      if (existing && existing.length >= 8) return existing.slice(0, 128);
      const created =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `agdev_${crypto.randomUUID()}`
          : `agdev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(NATIVE_DEVICE_ID_KEY, created);
      return created;
    }
  } catch {
    // ignore
  }
  return `agdev_mem_${Date.now().toString(36)}`;
}

export async function getNativePushDiagnostics() {
  if (!isCapacitorNative() || !Capacitor.isPluginAvailable('AGPush')) {
    return null;
  }
  try {
    if (typeof AGPush.getPushDiagnostics === 'function') {
      return await AGPush.getPushDiagnostics();
    }
    return null;
  } catch {
    return null;
  }
}

export function getCachedNativePushPermission(): NotificationPermission {
  return cachedNativePermission;
}

export function getLastCapacitorFcmToken(): string {
  return lastCapacitorFcmToken;
}

async function computeFcmTokenHash(token: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(token);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback hash below
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < token.length; i += 1) {
    const ch = token.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export async function getNativePushPermissionStatus(): Promise<NativePushPermissionStatus> {
  if (!isCapacitorNative() || !Capacitor.isPluginAvailable('AGPush')) {
    return { receive: 'prompt', enabled: false, permanentlyDenied: false };
  }
  try {
    const res = await AGPush.checkPermissionStatus();
    const receive =
      res?.receive === 'granted' || res?.receive === 'denied' ? res.receive : 'prompt';
    setCachedNativePermission(
      receive === 'granted' ? 'granted' : receive === 'denied' ? 'denied' : 'default'
    );
    return {
      receive,
      enabled: Boolean(res?.enabled),
      permanentlyDenied: Boolean(res?.permanentlyDenied),
    };
  } catch {
    return { receive: 'prompt', enabled: false, permanentlyDenied: false };
  }
}

export async function requestNativePushPermission(): Promise<NativePushPermissionStatus> {
  if (!isCapacitorNative() || !Capacitor.isPluginAvailable('AGPush')) {
    return { receive: 'prompt', enabled: false, permanentlyDenied: false };
  }
  try {
    const res = await AGPush.requestNotificationPermission();
    const receive =
      res?.receive === 'granted' || res?.receive === 'denied' ? res.receive : 'prompt';
    setCachedNativePermission(
      receive === 'granted' ? 'granted' : receive === 'denied' ? 'denied' : 'default'
    );
    if (receive === 'granted') {
      const fcmRes = await AGPush.registerFcm().catch(() => null);
      if (fcmRes?.ok && fcmRes.token) {
        lastCapacitorFcmToken = fcmRes.token;
      }
    }
    return {
      receive,
      enabled: Boolean(res?.enabled),
      permanentlyDenied: Boolean(res?.permanentlyDenied),
    };
  } catch {
    return { receive: 'prompt', enabled: false, permanentlyDenied: false };
  }
}

export async function openNativeNotificationSettings(): Promise<boolean> {
  if (!isCapacitorNative() || !Capacitor.isPluginAvailable('AGPush')) return false;
  try {
    const res = await AGPush.openNotificationSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function syncCapacitorFcmToken(
  getIdToken: () => Promise<string | null>,
  eligibility?: Partial<NativePushEligibility>
): Promise<boolean> {
  if (!isCapacitorNative()) return false;
  try {
    if (!lastCapacitorFcmToken && Capacitor.isPluginAvailable('AGPush')) {
      const perm = await getNativePushPermissionStatus();
      if (perm.receive === 'granted') {
        const reg = await AGPush.registerFcm().catch(() => null);
        if (reg?.ok && reg.token) {
          lastCapacitorFcmToken = reg.token;
        }
      }
    }
    if (!lastCapacitorFcmToken) return false;

    const uid = auth.currentUser?.uid || '';
    const tokenHash = await computeFcmTokenHash(lastCapacitorFcmToken);
    const deviceId = getOrCreatePushDeviceId();
    const diag = await getNativePushDiagnostics().catch(() => null);
    const senderId = (diag?.gcmDefaultSenderId || '').slice(0, 40);
    const resolvedElig: NativePushEligibility = {
      active: eligibility?.active !== false,
      verified: Boolean(eligibility?.verified),
      participant: Boolean(eligibility?.participant),
      importanceNotice: eligibility?.importanceNotice !== false,
    };

    let fsOk = false;
    if (uid) {
      try {
        await setDoc(doc(db, 'fcmTokens', tokenHash), {
          tokenHash,
          uid,
          token: lastCapacitorFcmToken.slice(0, 512),
          platform: Capacitor.getPlatform() || 'android',
          active: resolvedElig.active,
          verified: resolvedElig.verified,
          participant: resolvedElig.participant,
          importanceNotice: resolvedElig.importanceNotice,
          deviceId,
          ...(senderId ? { senderId } : {}),
          updatedAtMs: Date.now(),
          updatedAt: serverTimestamp(),
        });
        fsOk = true;
      } catch {
        fsOk = false;
      }
    }

    const idToken = await getIdToken();
    let apiOk = false;
    if (idToken) {
      const resp = await fetch(resolveApiUrl('/api/push/fcm-register'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          token: lastCapacitorFcmToken,
          tokenHash,
          platform: Capacitor.getPlatform(),
          deviceId,
          ...(senderId ? { senderId } : {}),
          eligibility: resolvedElig,
        }),
      }).catch(() => null);
      apiOk = Boolean(resp && resp.ok);
    }
    return fsOk || apiOk;
  } catch {
    return false;
  }
}

export interface CapacitorBridgeOptions {
  getIdToken: () => Promise<string | null>;
  onNavigate: (dest: {
    url?: string;
    destination?: string;
    category?: string;
    ticketId?: string;
    tournamentId?: string;
  }) => void;
  onNativeAuthCallback?: (payload: NativeAuthCallbackPayload) => void;
  onPermissionStatusChanged?: (perm: NotificationPermission) => void;
  onSilentPushReceived?: (payload: {
    id: string;
    title: string;
    body: string;
    url?: string;
    category?: string;
    destination?: string;
    ticketId?: string;
    tournamentId?: string;
  }) => void;
  onBackAtRoot?: () => boolean;
  onAppResume?: () => void;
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

  const syncNativePushState = async () => {
    if (disposed || !Capacitor.isPluginAvailable('AGPush')) return;
    try {
      const perm = await getNativePushPermissionStatus();
      const mapped: NotificationPermission =
        perm.receive === 'granted' ? 'granted' : perm.receive === 'denied' ? 'denied' : 'default';
      options.onPermissionStatusChanged?.(mapped);
      if (perm.receive === 'granted') {
        const reg = await AGPush.registerFcm().catch(() => null);
        if (reg?.ok && reg.token && !disposed) {
          lastCapacitorFcmToken = reg.token;
          await syncCapacitorFcmToken(options.getIdToken);
        }
      }
    } catch {
      // Never crash on resume or permission re-check
    }
  };

  const setup = async () => {
    try {
      await StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
      await syncNativeStatusBar(resolveThemeMode(getStoredThemeMode()));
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

      if (Capacitor.isPluginAvailable('AGPush')) {
        handles.push(
          await AGPush.addListener('agFcmToken', async (token) => {
            if (disposed || !token?.value) return;
            lastCapacitorFcmToken = token.value;
            await syncCapacitorFcmToken(options.getIdToken);
          })
        );

        handles.push(
          await AGPush.addListener('agForegroundPush', (notification) => {
            if (disposed) return;
            options.onSilentPushReceived?.({
              id: notification.id || `agpush_${Date.now()}`,
              title: notification.title || 'AG BATTLE',
              body: notification.body || '',
              url: notification.url,
              category: notification.category,
              destination: notification.destination,
              ticketId: notification.ticketId,
              tournamentId: notification.tournamentId,
            });
          })
        );

        handles.push(
          await AGPush.addListener('agNotificationTapped', (action) => {
            if (disposed) return;
            options.onNavigate({
              url: action.url,
              destination: action.destination,
              category: action.category,
              ticketId: action.ticketId,
              tournamentId: action.tournamentId,
            });
          })
        );

        // Check pending notification tap (for killed-app launch from tray)
        const pendingTap = await AGPush.getPendingTap().catch(() => null);
        if (!disposed && pendingTap && (pendingTap.url || pendingTap.destination || pendingTap.category || pendingTap.ticketId || pendingTap.tournamentId)) {
          options.onNavigate({
            url: pendingTap.url,
            destination: pendingTap.destination,
            category: pendingTap.category,
            ticketId: pendingTap.ticketId,
            tournamentId: pendingTap.tournamentId,
          });
        }

        // Non-blocking startup permission check: never force-prompt on launch
        await syncNativePushState();
      }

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
            void syncNativePushState();
            options.onAppResume?.();
          }
        })
      );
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

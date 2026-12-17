import { FirebaseApp } from 'firebase/app';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { getMessaging, getToken, isSupported as isMessagingSupported, onMessage } from 'firebase/messaging';
import { auth, db } from '../firebase';
import { AppNotification, NotificationCategory, UserProfile } from '../types/ag';
import {
  getCachedNativePushPermission,
  getNativePushPermissionStatus,
  isCapacitorNative,
  openNativeNotificationSettings,
  requestNativePushPermission,
  resolveApiUrl,
  syncCapacitorFcmToken,
} from '../utils/capacitorBridge';

export type OsNotificationResult = 'shown' | 'denied' | 'unsupported' | 'suppressed_foreground';

export interface PushEligibility {
  active: boolean;
  verified: boolean;
  participant: boolean;
  importanceNotice: boolean;
}

const DELIVERED_KEY_PREFIX = 'ag_push_seen_';
const INIT_BASELINE_KEY_PREFIX = 'ag_push_init_';

export function isPushSupported(): boolean {
  if (isCapacitorNative()) return true;
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (isCapacitorNative()) {
    return getCachedNativePushPermission();
  }
  if (!isPushSupported()) return 'unsupported';
  try {
    return Notification.permission;
  } catch {
    return 'unsupported';
  }
}

export async function getNotificationPermissionAsync(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (isCapacitorNative()) {
    try {
      const status = await getNativePushPermissionStatus();
      if (status.receive === 'granted') return 'granted';
      if (status.receive === 'denied') return 'denied';
      return 'default';
    } catch {
      return getCachedNativePushPermission();
    }
  }
  return getNotificationPermission();
}

export async function openAppNotificationSettings(): Promise<boolean> {
  if (!isCapacitorNative()) return false;
  return openNativeNotificationSettings();
}

export async function requestPushPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (isCapacitorNative()) {
    try {
      const res = await requestNativePushPermission();
      if (res.receive === 'granted') return 'granted';
      if (res.receive === 'denied') return 'denied';
      return 'default';
    } catch {
      return getCachedNativePushPermission();
    }
  }
  if (!isPushSupported()) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return getNotificationPermission();
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer | null | undefined): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getReadyServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing && (existing.active || existing.waiting || existing.installing)) {
      const readyReg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<ServiceWorkerRegistration>((resolve) =>
          setTimeout(() => resolve(existing), 3000)
        ),
      ]);
      return readyReg;
    }
    const readyReg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
    ]);
    return readyReg;
  } catch {
    return null;
  }
}

let cachedVapidPublicKey: string | null = null;

async function fetchServerVapidPublicKey(): Promise<string | null> {
  if (cachedVapidPublicKey) return cachedVapidPublicKey;
  try {
    const res = await fetch(resolveApiUrl('/api/push/vapid-public-key'), { cache: 'no-store' });
    if (!res.ok) return null;
    const json = (await res.json()) as { configured?: boolean; publicKey?: string };
    if (json.configured && typeof json.publicKey === 'string' && json.publicKey.length > 20) {
      cachedVapidPublicKey = json.publicKey;
      return json.publicKey;
    }
    return null;
  } catch {
    return null;
  }
}

async function computeEndpointHash(endpoint: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(endpoint);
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
  for (let i = 0; i < endpoint.length; i += 1) {
    const ch = endpoint.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

async function persistPushSubscriptionInFirestore(
  subscription: PushSubscriptionJSON,
  eligibility: PushEligibility
): Promise<boolean> {
  const uid = auth.currentUser?.uid;
  const endpoint = typeof subscription.endpoint === 'string' ? subscription.endpoint.trim() : '';
  const p256dh = typeof subscription.keys?.p256dh === 'string' ? subscription.keys.p256dh.trim() : '';
  const authSecret = typeof subscription.keys?.auth === 'string' ? subscription.keys.auth.trim() : '';
  if (!uid || !endpoint || !p256dh || !authSecret) return false;

  try {
    const endpointHash = await computeEndpointHash(endpoint);
    const ua =
      typeof navigator !== 'undefined' && navigator.userAgent
        ? navigator.userAgent.slice(0, 200)
        : '';
    await setDoc(doc(db, 'pushSubscriptions', endpointHash), {
      endpointHash,
      uid,
      endpoint: endpoint.slice(0, 2048),
      p256dh: p256dh.slice(0, 512),
      auth: authSecret.slice(0, 256),
      active: Boolean(eligibility.active),
      verified: Boolean(eligibility.verified),
      participant: Boolean(eligibility.participant),
      importanceNotice: Boolean(eligibility.importanceNotice),
      userAgent: ua,
      updatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function ensureDevicePushSubscribed(params: {
  idToken: string;
  eligibility: PushEligibility;
}): Promise<boolean> {
  if (!params.idToken) {
    return false;
  }
  if (isCapacitorNative()) {
    return syncCapacitorFcmToken(() => Promise.resolve(params.idToken), params.eligibility);
  }
  if (
    !isPushSupported() ||
    typeof Notification === 'undefined' ||
    Notification.permission !== 'granted'
  ) {
    return false;
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return false;
  }

  try {
    const [reg, vapidPublicKey] = await Promise.all([
      getReadyServiceWorkerRegistration(),
      fetchServerVapidPublicKey(),
    ]);
    if (!reg || !vapidPublicKey || !('pushManager' in reg)) {
      return false;
    }

    let sub = await reg.pushManager.getSubscription();
    if (sub) {
      const currentKey = arrayBufferToBase64Url(sub.options?.applicationServerKey);
      if (currentKey && currentKey !== vapidPublicKey) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
    }

    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    const subJson = sub.toJSON();
    const [fsOk, apiRes] = await Promise.all([
      persistPushSubscriptionInFirestore(subJson, params.eligibility),
      fetch(resolveApiUrl('/api/push/subscribe'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.idToken}`,
        },
        body: JSON.stringify({
          subscription: subJson,
          eligibility: params.eligibility,
        }),
      }).catch(() => null),
    ]);
    return Boolean((apiRes && apiRes.ok) || fsOk);
  } catch {
    return false;
  }
}

export async function syncRawPushSubscription(params: {
  idToken: string;
  subscription: PushSubscriptionJSON;
  eligibility: PushEligibility;
}): Promise<boolean> {
  if (!params.idToken || !params.subscription?.endpoint) return false;
  try {
    const [fsOk, apiRes] = await Promise.all([
      persistPushSubscriptionInFirestore(params.subscription, params.eligibility),
      fetch(resolveApiUrl('/api/push/subscribe'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.idToken}`,
        },
        body: JSON.stringify({
          subscription: params.subscription,
          eligibility: params.eligibility,
        }),
      }).catch(() => null),
    ]);
    return Boolean((apiRes && apiRes.ok) || fsOk);
  } catch {
    return false;
  }
}

export async function unsubscribeDevicePush(idToken: string): Promise<void> {
  if (!idToken || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await getReadyServiceWorkerRegistration();
    const sub = reg ? await reg.pushManager?.getSubscription() : null;
    if (!sub?.endpoint) return;
    const endpointHash = await computeEndpointHash(sub.endpoint);
    await Promise.all([
      deleteDoc(doc(db, 'pushSubscriptions', endpointHash)).catch(() => {}),
      fetch(resolveApiUrl('/api/push/unsubscribe'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => {}),
    ]);
  } catch {
    // Ignore cleanup errors on logout
  }
}

export async function scheduleBackgroundTestPush(params: {
  idToken: string;
  delaySec?: number;
  title?: string;
  message?: string;
}): Promise<{ ok: boolean; scheduled?: boolean; totalTargets?: number; sent?: number; error?: string }> {
  if (!params.idToken) return { ok: false, error: 'Sign in required' };
  try {
    const res = await fetch(resolveApiUrl('/api/push/test-self'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        delaySec: typeof params.delaySec === 'number' ? params.delaySec : 5,
        title: params.title,
        message: params.message,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      scheduled?: boolean;
      totalTargets?: number;
      sent?: number;
      error?: string;
    };
    if (!res.ok) {
      return { ok: false, error: json.error || 'Could not queue background test push' };
    }
    return {
      ok: Boolean(json.ok),
      scheduled: json.scheduled,
      totalTargets: json.totalTargets,
      sent: json.sent,
    };
  } catch {
    return { ok: false, error: 'Push server unreachable right now' };
  }
}

export interface ServerPushDeliveryStat {
  notificationId: string;
  totalTargets: number;
  sent: number;
  failed: number;
  pruned: number;
  scheduled: boolean;
  scheduledForMs?: number;
  updatedAtMs: number;
}

export interface ServerPushStatsResponse {
  activeDeviceCount: number;
  uniqueUsersCount: number;
  statsById: Record<string, ServerPushDeliveryStat>;
}

export async function fetchServerPushStats(idToken: string): Promise<ServerPushStatsResponse | null> {
  if (!idToken) return null;
  try {
    const res = await fetch(resolveApiUrl('/api/push/stats'), {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerPushStatsResponse;
  } catch {
    return null;
  }
}

export async function sendServerPushNotification(
  input: {
    notificationId: string;
    title: string;
    message: string;
    category: NotificationCategory;
    targetType: 'all' | 'group' | 'user' | 'users';
    targetGroup?: 'active' | 'verified' | 'participants';
    targetUserId?: string;
    targetUserIds?: string[];
    scheduledForMs?: number;
    icon?: string;
    url?: string;
  },
  idToken: string
): Promise<{ sent?: number; totalTargets?: number; scheduled?: boolean } | null> {
  if (!idToken) return null;
  try {
    const res = await fetch(resolveApiUrl('/api/push/send'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(input),
    });
    if (!res.ok) return null;
    return (await res.json()) as { sent?: number; totalTargets?: number; scheduled?: boolean };
  } catch {
    return null;
  }
}

export async function deliverLocalOsNotification(params: {
  title: string;
  body: string;
  icon?: string;
  tag?: string;
  data?: Record<string, unknown>;
  onTap?: () => void;
  allowForeground?: boolean;
}): Promise<OsNotificationResult> {
  // Android APK tray notifications are delivered natively by AGMessagingService (never Web Notification inside WebView)
  if (isCapacitorNative()) return 'suppressed_foreground';
  if (!isPushSupported() || typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'granted') return 'denied';

  const isActivelyUsingApp =
    typeof document !== 'undefined' &&
    document.visibilityState === 'visible' &&
    (typeof document.hasFocus !== 'function' || document.hasFocus());
  if (isActivelyUsingApp && !params.allowForeground) {
    return 'suppressed_foreground';
  }

  const iconUrl =
    params.icon && params.icon.startsWith('http')
      ? params.icon
      : params.icon && params.icon.startsWith('/')
      ? params.icon
      : '/pwa-192x192.png';

  const tag = params.tag || `agbattle-${Date.now()}`;
  const notifOptions: NotificationOptions & {
    renotify?: boolean;
    vibrate?: number[];
  } = {
    body: params.body,
    icon: iconUrl,
    badge: '/pwa-192x192.png',
    tag,
    renotify: true,
    silent: false,
    vibrate: [200, 100, 200],
    data: {
      url: '/',
      ...(params.data || {}),
    },
  };

  try {
    const reg = await getReadyServiceWorkerRegistration();
    if (reg && 'showNotification' in reg) {
      if (params.tag && typeof reg.getNotifications === 'function') {
        const alreadyDisplayed = await reg.getNotifications({ tag: params.tag }).catch(() => []);
        if (alreadyDisplayed.length > 0) {
          return 'shown';
        }
      }
      await reg.showNotification(params.title, notifOptions);
      return 'shown';
    }
  } catch {
    // Fall back to Notification constructor below
  }

  try {
    const n = new Notification(params.title, notifOptions);
    n.onclick = () => {
      try {
        window.focus();
        params.onTap?.();
      } catch {
        // Ignore focus error in sandboxed contexts
      }
      n.close();
    };
    return 'shown';
  } catch {
    return 'unsupported';
  }
}

export type PushDestination = 'contests' | 'wallet' | 'support' | 'announcements';

export function getDefaultPushDestinationUrl(category: NotificationCategory): string {
  if (category === 'tournament') return '/?dest=contests';
  if (category === 'reward') return '/?dest=wallet';
  return '/?dest=announcements';
}

export function resolvePushDestination(input?: {
  url?: string;
  destination?: string;
  category?: string;
}): PushDestination {
  const explicit = (input?.destination || '').toLowerCase().trim();
  if (
    explicit === 'contests' ||
    explicit === 'wallet' ||
    explicit === 'support' ||
    explicit === 'announcements'
  ) {
    return explicit;
  }

  if (input?.url) {
    try {
      const parsed = new URL(input.url, 'https://agbattle.local');
      const dest = (parsed.searchParams.get('dest') || '').toLowerCase().trim();
      if (dest === 'contests' || dest === 'wallet' || dest === 'support' || dest === 'announcements') {
        return dest;
      }
    } catch {
      // Ignore malformed url
    }
  }

  if (input?.category === 'tournament') return 'contests';
  if (input?.category === 'reward') return 'wallet';
  return 'announcements';
}

const DISMISSED_PROMPT_PREFIX = 'ag_push_prompt_dismissed_';

export function hasDismissedPushPrompt(uid: string): boolean {
  try {
    return localStorage.getItem(`${DISMISSED_PROMPT_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function markPushPromptDismissed(uid: string): void {
  try {
    localStorage.setItem(`${DISMISSED_PROMPT_PREFIX}${uid}`, '1');
  } catch {
    // Ignore
  }
}

export function isNotificationRelevantToUser(
  notif: AppNotification,
  profile: UserProfile,
  hasAnyRegistration: boolean,
  nowMs = Date.now()
): boolean {
  if (notif.scheduledForMs && notif.scheduledForMs > nowMs) {
    return false;
  }
  if (notif.targetType === 'all') {
    return true;
  }
  if (notif.targetType === 'user') {
    return notif.targetUserId === profile.uid;
  }
  const maybeMulti = notif as AppNotification & { targetUserIds?: string[] };
  if (Array.isArray(maybeMulti.targetUserIds) && maybeMulti.targetUserIds.length > 0) {
    return maybeMulti.targetUserIds.includes(profile.uid);
  }
  if (notif.targetType === 'group') {
    if (notif.targetGroup === 'active') {
      return !profile.banned && (profile.accountStatus || 'active') === 'active';
    }
    if (notif.targetGroup === 'verified') {
      return Boolean(profile.verified);
    }
    if (notif.targetGroup === 'participants') {
      return hasAnyRegistration || (profile.matchesPlayed || 0) > 0;
    }
    return true;
  }
  return false;
}

function readSeenSet(uid: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${DELIVERED_KEY_PREFIX}${uid}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function writeSeenSet(uid: string, set: Set<string>): void {
  try {
    const trimmed = Array.from(set).slice(-120);
    localStorage.setItem(`${DELIVERED_KEY_PREFIX}${uid}`, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota issues
  }
}

export function hasInitializedNotificationBaseline(uid: string): boolean {
  try {
    return localStorage.getItem(`${INIT_BASELINE_KEY_PREFIX}${uid}`) === '1';
  } catch {
    return true;
  }
}

export function markNotificationBaselineInitialized(uid: string, initialIds: string[]): void {
  const seen = readSeenSet(uid);
  initialIds.forEach((id) => seen.add(id));
  writeSeenSet(uid, seen);
  try {
    localStorage.setItem(`${INIT_BASELINE_KEY_PREFIX}${uid}`, '1');
  } catch {
    // Ignore
  }
}

export function hasDeliveredNotification(uid: string, notifId: string): boolean {
  return readSeenSet(uid).has(notifId);
}

export function markNotificationDelivered(uid: string, notifId: string): void {
  const seen = readSeenSet(uid);
  seen.add(notifId);
  writeSeenSet(uid, seen);
}

const READ_IDS_KEY_PREFIX = 'ag_notif_read_';
const ACTIVITY_FEED_KEY_PREFIX = 'ag_activity_feed_';

export interface StoredActivityAlert {
  id: string;
  title: string;
  body: string;
  senderLabel: string;
  timestampMs: number;
  kind: 'room' | 'wallet' | 'reward' | 'support' | 'tournament' | 'announcement' | 'push';
  destination: 'contests' | 'wallet' | 'support' | 'announcements';
  url?: string;
  category?: string;
}

export function loadReadNotificationIds(uid: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${READ_IDS_KEY_PREFIX}${uid}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function saveReadNotificationIds(uid: string, ids: Set<string>): void {
  try {
    const trimmed = Array.from(ids).slice(-200);
    localStorage.setItem(`${READ_IDS_KEY_PREFIX}${uid}`, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadStoredActivityAlerts(uid: string): StoredActivityAlert[] {
  try {
    const raw = localStorage.getItem(`${ACTIVITY_FEED_KEY_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredActivityAlert[]) : [];
  } catch {
    return [];
  }
}

export function saveStoredActivityAlerts(uid: string, items: StoredActivityAlert[]): void {
  try {
    localStorage.setItem(`${ACTIVITY_FEED_KEY_PREFIX}${uid}`, JSON.stringify(items.slice(0, 40)));
  } catch {
    // Ignore storage quota issues
  }
}

export async function initFcmForegroundIfConfigured(
  firebaseApp: FirebaseApp,
  onForegroundMessage: (payload: {
    title: string;
    body: string;
    icon?: string;
    tag?: string;
    url?: string;
    category?: string;
  }) => void
): Promise<() => void> {
  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;
  if (isCapacitorNative() || !vapidKey || typeof window === 'undefined') {
    return () => {};
  }

  try {
    const supported = await isMessagingSupported();
    if (!supported) return () => {};

    const messaging = getMessaging(firebaseApp);
    if (Notification.permission === 'granted' && 'serviceWorker' in navigator) {
      const reg = await getReadyServiceWorkerRegistration();
      await getToken(messaging, {
        vapidKey,
        serviceWorkerRegistration: reg || undefined,
      }).catch(() => null);
    }

    const unsub = onMessage(messaging, (payload) => {
      const title = payload.notification?.title || payload.data?.title || 'AG BATTLE';
      const body = payload.notification?.body || payload.data?.body || '';
      if (body) {
        onForegroundMessage({
          title,
          body,
          icon: payload.notification?.icon || '/pwa-192x192.png',
          tag: payload.data?.notificationId || payload.data?.tag || undefined,
          url: payload.data?.url || undefined,
          category: payload.data?.category || undefined,
        });
      }
    });
    return unsub;
  } catch {
    return () => {};
  }
}

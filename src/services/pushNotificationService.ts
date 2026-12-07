import { FirebaseApp } from 'firebase/app';
import { getMessaging, getToken, isSupported as isMessagingSupported, onMessage } from 'firebase/messaging';
import { AppNotification, NotificationCategory, UserProfile } from '../types/ag';

export type OsNotificationResult = 'shown' | 'denied' | 'unsupported';

export interface PushEligibility {
  active: boolean;
  verified: boolean;
  participant: boolean;
  importanceNotice: boolean;
}

const DELIVERED_KEY_PREFIX = 'ag_push_seen_';
const INIT_BASELINE_KEY_PREFIX = 'ag_push_init_';

export function isPushSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestPushPermission(): Promise<NotificationPermission | 'unsupported'> {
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
    const res = await fetch('/api/push/vapid-public-key', { cache: 'no-store' });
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

export async function ensureDevicePushSubscribed(params: {
  idToken: string;
  eligibility: PushEligibility;
}): Promise<boolean> {
  if (!params.idToken || !isPushSupported() || Notification.permission !== 'granted') {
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

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        eligibility: params.eligibility,
      }),
    });
    return res.ok;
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
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        subscription: params.subscription,
        eligibility: params.eligibility,
      }),
    });
    return res.ok;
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
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => {});
  } catch {
    // Ignore cleanup errors on logout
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
    const res = await fetch('/api/push/stats', {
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
    const res = await fetch('/api/push/send', {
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
}): Promise<OsNotificationResult> {
  if (!isPushSupported()) return 'unsupported';
  if (Notification.permission !== 'granted') return 'denied';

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
  if (!vapidKey || typeof window === 'undefined') {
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

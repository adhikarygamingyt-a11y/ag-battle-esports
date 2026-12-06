import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import {
  generateVAPIDKeys,
  sendNotification as sendWebPushNotification,
  setVapidDetails,
  type PushSubscription,
} from 'web-push';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

interface SubscriptionEligibility {
  active: boolean;
  verified: boolean;
  participant: boolean;
  importanceNotice: boolean;
}

interface StoredPushSubscription {
  endpointHash: string;
  uid: string;
  subscription: PushSubscription;
  eligibility: SubscriptionEligibility;
  userAgent: string;
  updatedAtMs: number;
}

interface PushJob {
  id: string;
  notificationId: string;
  title: string;
  message: string;
  category: string;
  targetType: 'all' | 'group' | 'user' | 'users';
  targetGroup?: 'active' | 'verified' | 'participants';
  targetUserId?: string;
  targetUserIds?: string[];
  icon: string;
  url: string;
  scheduledForMs?: number;
  createdAtMs: number;
}

interface PushDeliveryStat {
  notificationId: string;
  totalTargets: number;
  sent: number;
  failed: number;
  pruned: number;
  scheduled: boolean;
  scheduledForMs?: number;
  updatedAtMs: number;
}

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, '.data');
const VAPID_FILE = path.resolve(DATA_DIR, 'vapid-keys.json');
const SUBS_FILE = path.resolve(DATA_DIR, 'push-subscriptions.json');
const SCHEDULED_FILE = path.resolve(DATA_DIR, 'scheduled-pushes.json');
const STATS_FILE = path.resolve(DATA_DIR, 'push-delivery-stats.json');
const SUPER_ADMIN_EMAIL = 'adhikarygamingyt@gmail.com';
const ALLOWED_ADMIN_ROLES = new Set([
  'super_admin',
  'admin',
  'tournament_manager',
  'support_manager',
  'finance_manager',
]);

function readFirebaseConfig(): FirebaseAppletConfig {
  const cfgPath = path.resolve(ROOT_DIR, 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = readFirebaseConfig();
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function normalizeVapidSubject(rawSubject: string): string {
  const fallback = `mailto:${SUPER_ADMIN_EMAIL}`;
  const trimmed = rawSubject.trim();
  if (!trimmed) return fallback;

  const candidate =
    trimmed.includes('@') && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
      ? `mailto:${trimmed}`
      : trimmed;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'mailto:' || parsed.protocol === 'https:') {
      return candidate;
    }
  } catch {
    // Fallback below
  }
  return fallback;
}

function getOrGenerateStoredVapidKeys(): { publicKey: string; privateKey: string } {
  ensureDataDir();
  if (fs.existsSync(VAPID_FILE)) {
    try {
      const saved = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as {
        publicKey?: string;
        privateKey?: string;
      };
      if (saved.publicKey && saved.privateKey) {
        return { publicKey: saved.publicKey, privateKey: saved.privateKey };
      }
    } catch {
      // Regenerate below if corrupted
    }
  }

  const generated = generateVAPIDKeys();
  fs.writeFileSync(
    VAPID_FILE,
    JSON.stringify({ publicKey: generated.publicKey, privateKey: generated.privateKey }, null, 2),
    { mode: 0o600 }
  );
  return { publicKey: generated.publicKey, privateKey: generated.privateKey };
}

function loadOrCreateVapidKeys(): { publicKey: string; privateKey: string; subject: string } {
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = normalizeVapidSubject(process.env.VAPID_SUBJECT || '');

  if (envPublic && envPrivate) {
    try {
      setVapidDetails(subject, envPublic, envPrivate);
      return { publicKey: envPublic, privateKey: envPrivate, subject };
    } catch (err) {
      console.warn('Invalid VAPID env keys, falling back to local keys:', err);
    }
  }

  const stored = getOrGenerateStoredVapidKeys();
  try {
    setVapidDetails(subject, stored.publicKey, stored.privateKey);
    return { ...stored, subject };
  } catch (err) {
    console.warn('Stored VAPID keys failed validation, regenerating:', err);
    const fresh = generateVAPIDKeys();
    ensureDataDir();
    fs.writeFileSync(
      VAPID_FILE,
      JSON.stringify({ publicKey: fresh.publicKey, privateKey: fresh.privateKey }, null, 2),
      { mode: 0o600 }
    );
    const safeSubject = `mailto:${SUPER_ADMIN_EMAIL}`;
    setVapidDetails(safeSubject, fresh.publicKey, fresh.privateKey);
    return { ...fresh, subject: safeSubject };
  }
}

const vapidConfig = loadOrCreateVapidKeys();

function readJsonArray<T>(filePath: string): T[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeJsonArray<T>(filePath: string, data: T[]): void {
  ensureDataDir();
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

let subscriptions: StoredPushSubscription[] = readJsonArray<StoredPushSubscription>(SUBS_FILE);
let scheduledJobs: PushJob[] = readJsonArray<PushJob>(SCHEDULED_FILE);
let deliveryStats: PushDeliveryStat[] = readJsonArray<PushDeliveryStat>(STATS_FILE);

function recordDeliveryStat(stat: PushDeliveryStat): void {
  const idx = deliveryStats.findIndex((s) => s.notificationId === stat.notificationId);
  if (idx >= 0) {
    deliveryStats[idx] = stat;
  } else {
    deliveryStats.push(stat);
  }
  if (deliveryStats.length > 250) {
    deliveryStats = deliveryStats.slice(-250);
  }
  writeJsonArray(STATS_FILE, deliveryStats);
}

function hashEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex');
}

function isPrivateOrDisallowedHost(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean || clean === 'localhost' || clean.endsWith('.local') || clean.endsWith('.internal')) {
    return true;
  }
  if (net.isIP(clean)) {
    // Disallow raw IP endpoints for push subscriptions to block internal network probing
    return true;
  }
  return !clean.includes('.');
}

function validatePushSubscription(raw: unknown): PushSubscription | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as {
    endpoint?: unknown;
    expirationTime?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  if (typeof candidate.endpoint !== 'string') return null;
  const endpoint = candidate.endpoint.trim();
  if (endpoint.length < 16 || endpoint.length > 2048) return null;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpoint);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'https:' || isPrivateOrDisallowedHost(parsedUrl.hostname)) {
    return null;
  }

  const p256dh = candidate.keys?.p256dh;
  const auth = candidate.keys?.auth;
  if (typeof p256dh !== 'string' || typeof auth !== 'string') return null;
  if (
    p256dh.length < 16 ||
    p256dh.length > 512 ||
    auth.length < 8 ||
    auth.length > 256 ||
    !/^[A-Za-z0-9_-]+=*$/.test(p256dh) ||
    !/^[A-Za-z0-9_-]+=*$/.test(auth)
  ) {
    return null;
  }

  const expirationTime =
    typeof candidate.expirationTime === 'number' && Number.isFinite(candidate.expirationTime)
      ? candidate.expirationTime
      : null;

  return {
    endpoint,
    expirationTime,
    keys: { p256dh, auth },
  };
}

function sanitizeNotificationIcon(rawIcon: unknown): string {
  if (typeof rawIcon !== 'string') return '/pwa-192x192.png';
  const trimmed = rawIcon.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.length > 300) {
    return '/pwa-192x192.png';
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' && !isPrivateOrDisallowedHost(u.hostname)) {
      return u.toString();
    }
  } catch {
    // Fallback below
  }
  return '/pwa-192x192.png';
}

function sanitizeRelativeUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (
    trimmed.startsWith('/') &&
    !trimmed.startsWith('//') &&
    !trimmed.includes('\\') &&
    trimmed.length <= 200
  ) {
    return trimmed;
  }
  return '/';
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 20 ? token : null;
}

async function verifyFirebaseUser(req: Request): Promise<{ token: string; decoded: DecodedIdToken } | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return { token, decoded };
  } catch {
    return null;
  }
}

async function isAuthorizedAdminCaller(
  token: string,
  decoded: DecodedIdToken
): Promise<boolean> {
  if (!decoded.email_verified) return false;
  if (decoded.email && decoded.email.toLowerCase() === SUPER_ADMIN_EMAIL) {
    return true;
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(decoded.uid)) {
    return false;
  }
  const dbId =
    firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId.trim()
      ? firebaseConfig.firestoreDatabaseId.trim()
      : '(default)';
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/admins/${encodeURIComponent(decoded.uid)}`;

  try {
    const res = await fetch(docUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return false;
    const json = (await res.json()) as {
      fields?: {
        active?: { booleanValue?: boolean };
        role?: { stringValue?: string };
      };
    };
    const active = json.fields?.active?.booleanValue;
    if (active === false) return false;
    const role = json.fields?.role?.stringValue || 'admin';
    return ALLOWED_ADMIN_ROLES.has(role);
  } catch {
    return false;
  }
}

function matchesPushTarget(sub: StoredPushSubscription, job: PushJob): boolean {
  if (job.targetType === 'all') return true;
  if (job.targetType === 'user') return Boolean(job.targetUserId && sub.uid === job.targetUserId);
  if (job.targetType === 'users') {
    return Boolean(job.targetUserIds && job.targetUserIds.includes(sub.uid));
  }
  if (job.targetType === 'group') {
    if (job.targetGroup === 'active') return sub.eligibility.active;
    if (job.targetGroup === 'verified') return sub.eligibility.verified;
    if (job.targetGroup === 'participants') return sub.eligibility.participant;
    return true;
  }
  return false;
}

async function dispatchPushJob(
  job: PushJob
): Promise<{ totalTargets: number; sent: number; failed: number; pruned: number }> {
  const targets = subscriptions.filter((sub) => matchesPushTarget(sub, job));
  if (targets.length === 0) {
    const emptyStats = { totalTargets: 0, sent: 0, failed: 0, pruned: 0 };
    recordDeliveryStat({
      notificationId: job.notificationId || job.id,
      ...emptyStats,
      scheduled: false,
      updatedAtMs: Date.now(),
    });
    return emptyStats;
  }

  // Keep payload well under Web Push 4078-byte encrypted limit
  const payloadJson = JSON.stringify({
    notification: {
      title: job.title.slice(0, 120),
      body: job.message.slice(0, 1200),
      icon: job.icon,
      badge: '/pwa-192x192.png',
      tag: job.notificationId || job.id,
    },
    data: {
      notificationId: job.notificationId || job.id,
      category: job.category,
      url: job.url,
      tag: job.notificationId || job.id,
      title: job.title.slice(0, 120),
      body: job.message.slice(0, 1200),
      sentAtMs: String(Date.now()),
    },
  });

  let sent = 0;
  let failed = 0;
  const expiredHashes = new Set<string>();

  const batchSize = 20;
  for (let i = 0; i < targets.length; i += batchSize) {
    const chunk = targets.slice(i, i + batchSize);
    await Promise.all(
      chunk.map(async (item) => {
        try {
          await sendWebPushNotification(item.subscription, payloadJson, {
            urgency: 'high',
            TTL: 86400,
          });
          sent += 1;
        } catch (err) {
          failed += 1;
          const statusCode =
            typeof err === 'object' && err !== null && 'statusCode' in err
              ? Number((err as { statusCode?: number }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            expiredHashes.add(item.endpointHash);
          }
        }
      })
    );
  }

  if (expiredHashes.size > 0) {
    subscriptions = subscriptions.filter((s) => !expiredHashes.has(s.endpointHash));
    writeJsonArray(SUBS_FILE, subscriptions);
  }

  const result = {
    totalTargets: targets.length,
    sent,
    failed,
    pruned: expiredHashes.size,
  };
  recordDeliveryStat({
    notificationId: job.notificationId || job.id,
    ...result,
    scheduled: false,
    updatedAtMs: Date.now(),
  });
  return result;
}

let runningScheduler = false;
async function processDueScheduledJobs(): Promise<void> {
  if (runningScheduler || scheduledJobs.length === 0) return;
  runningScheduler = true;
  try {
    const now = Date.now();
    const due = scheduledJobs.filter((j) => (j.scheduledForMs || 0) <= now);
    if (due.length === 0) return;

    const remaining = scheduledJobs.filter((j) => (j.scheduledForMs || 0) > now);
    scheduledJobs = remaining;
    writeJsonArray(SCHEDULED_FILE, scheduledJobs);

    for (const job of due) {
      await dispatchPushJob(job).catch(() => {});
    }
  } finally {
    runningScheduler = false;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: true,
      publicKey: vapidConfig.publicKey,
    });
  });

  app.get('/api/push/stats', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded);
    if (!isAdmin) {
      res.status(403).json({ error: 'Administrator privileges required' });
      return;
    }
    const statsById: Record<string, PushDeliveryStat> = {};
    for (const st of deliveryStats) {
      statsById[st.notificationId] = st;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      activeDeviceCount: subscriptions.length,
      uniqueUsersCount: new Set(subscriptions.map((s) => s.uid)).size,
      statsById,
    });
  });

  app.post('/api/push/subscribe', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const body = (req.body || {}) as {
      subscription?: unknown;
      eligibility?: Partial<SubscriptionEligibility>;
    };
    const sub = validatePushSubscription(body.subscription);
    if (!sub) {
      res.status(400).json({ error: 'Invalid push subscription payload' });
      return;
    }

    const endpointHash = hashEndpoint(sub.endpoint);
    const elig: SubscriptionEligibility = {
      active: body.eligibility?.active !== false,
      verified: Boolean(body.eligibility?.verified),
      participant: Boolean(body.eligibility?.participant),
      importanceNotice: body.eligibility?.importanceNotice !== false,
    };
    const ua = String(req.headers['user-agent'] || '').slice(0, 120);

    const record: StoredPushSubscription = {
      endpointHash,
      uid: authResult.decoded.uid,
      subscription: sub,
      eligibility: elig,
      userAgent: ua,
      updatedAtMs: Date.now(),
    };

    const existingIdx = subscriptions.findIndex((s) => s.endpointHash === endpointHash);
    if (existingIdx >= 0) {
      subscriptions[existingIdx] = record;
    } else {
      subscriptions.push(record);
    }
    writeJsonArray(SUBS_FILE, subscriptions);

    const userDevices = subscriptions.filter((s) => s.uid === authResult.decoded.uid).length;
    res.json({ ok: true, userDevices });
  });

  app.post('/api/push/unsubscribe', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Endpoint required' });
      return;
    }
    const targetHash = hashEndpoint(endpoint);
    const before = subscriptions.length;
    subscriptions = subscriptions.filter(
      (s) => !(s.endpointHash === targetHash && s.uid === authResult.decoded.uid)
    );
    if (subscriptions.length !== before) {
      writeJsonArray(SUBS_FILE, subscriptions);
    }
    res.json({ ok: true });
  });

  app.post('/api/push/send', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded);
    if (!isAdmin) {
      res.status(403).json({ error: 'Administrator privileges required' });
      return;
    }

    const body = (req.body || {}) as {
      notificationId?: unknown;
      title?: unknown;
      message?: unknown;
      category?: unknown;
      targetType?: unknown;
      targetGroup?: unknown;
      targetUserId?: unknown;
      targetUserIds?: unknown;
      scheduledForMs?: unknown;
      icon?: unknown;
      url?: unknown;
    };

    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
    if (!title || !message) {
      res.status(400).json({ error: 'Notification title and message are required' });
      return;
    }

    const notificationId =
      typeof body.notificationId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.notificationId)
        ? body.notificationId
        : `push_${Date.now()}`;

    const category =
      typeof body.category === 'string' &&
      ['push', 'tournament', 'maintenance', 'reward', 'app_update', 'personal'].includes(
        body.category
      )
        ? body.category
        : 'push';

    const targetType =
      body.targetType === 'group' || body.targetType === 'user' || body.targetType === 'users'
        ? body.targetType
        : 'all';

    const targetGroup =
      body.targetGroup === 'verified' || body.targetGroup === 'participants'
        ? body.targetGroup
        : 'active';

    const targetUserId =
      typeof body.targetUserId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.targetUserId)
        ? body.targetUserId
        : undefined;

    const targetUserIds = Array.isArray(body.targetUserIds)
      ? Array.from(
          new Set(
            body.targetUserIds
              .filter((id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id))
              .slice(0, 500)
          )
        )
      : undefined;

    if (targetType === 'user' && !targetUserId) {
      res.status(400).json({ error: 'Valid targetUserId required for single-user notification' });
      return;
    }

    if (targetType === 'users' && (!targetUserIds || targetUserIds.length === 0)) {
      res.status(400).json({ error: 'Valid targetUserIds required for multi-user notification' });
      return;
    }

    const scheduledForMs =
      typeof body.scheduledForMs === 'number' && Number.isFinite(body.scheduledForMs)
        ? body.scheduledForMs
        : undefined;

    const job: PushJob = {
      id: `job_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      notificationId,
      title,
      message,
      category,
      targetType,
      targetGroup: targetType === 'group' ? targetGroup : undefined,
      targetUserId,
      targetUserIds: targetType === 'users' ? targetUserIds : undefined,
      icon: sanitizeNotificationIcon(body.icon),
      url: sanitizeRelativeUrl(body.url),
      scheduledForMs,
      createdAtMs: Date.now(),
    };

    if (scheduledForMs && scheduledForMs > Date.now() + 5000) {
      scheduledJobs.push(job);
      writeJsonArray(SCHEDULED_FILE, scheduledJobs);
      const plannedTargets = subscriptions.filter((sub) => matchesPushTarget(sub, job)).length;
      recordDeliveryStat({
        notificationId: job.notificationId,
        totalTargets: plannedTargets,
        sent: 0,
        failed: 0,
        pruned: 0,
        scheduled: true,
        scheduledForMs,
        updatedAtMs: Date.now(),
      });
      res.json({ ok: true, scheduled: true, scheduledForMs, totalTargets: plannedTargets });
      return;
    }

    const stats = await dispatchPushJob(job);
    res.json({ ok: true, scheduled: false, ...stats });
  });

  interface ClientGeoResult {
    ipAddress: string;
    geoCountry: string;
    geoState: string;
    geoCity: string;
    isp: string;
  }

  const geoCache = new Map<string, { value: ClientGeoResult; expiresAtMs: number }>();

  function normalizeClientIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    const rawForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const cfIp = typeof req.headers['cf-connecting-ip'] === 'string' ? req.headers['cf-connecting-ip'] : '';
    const candidate = (
      cfIp ||
      (typeof rawForwarded === 'string' ? rawForwarded.split(',')[0] : '') ||
      req.socket.remoteAddress ||
      ''
    )
      .trim()
      .replace(/^::ffff:/i, '');
    return net.isIP(candidate) ? candidate : '';
  }

  function isPrivateOrLocalIp(ip: string): boolean {
    if (!ip || !net.isIP(ip)) return true;
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
      return true;
    }
    const parts = lower.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  function parseUserAgentDetails(uaRaw: string): {
    deviceType: string;
    osName: string;
    browserName: string;
    deviceModel: string;
  } {
    const ua = uaRaw || '';
    const isTablet = /iPad|Tablet/i.test(ua);
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    const deviceType = isTablet ? 'Tablet' : isMobile ? 'Mobile' : 'Desktop';

    let osName = 'Web';
    const androidVer = ua.match(/Android\s+([0-9._]+)/i);
    const iosVer = ua.match(/OS\s+([0-9_]+)\s+like Mac OS X/i);
    if (androidVer) osName = `Android ${androidVer[1]}`;
    else if (/Android/i.test(ua)) osName = 'Android';
    else if (iosVer) osName = `iOS ${iosVer[1].replace(/_/g, '.')}`;
    else if (/iPhone|iPad|iPod/i.test(ua)) osName = 'iOS';
    else if (/Windows NT 10\.0/i.test(ua)) osName = 'Windows 10/11';
    else if (/Windows/i.test(ua)) osName = 'Windows';
    else if (/Mac OS X/i.test(ua)) osName = 'macOS';
    else if (/CrOS/i.test(ua)) osName = 'ChromeOS';
    else if (/Linux/i.test(ua)) osName = 'Linux';

    let browserName = 'Unknown Browser';
    if (/; wv\)/i.test(ua) || /Version\/[0-9.]+\s+Chrome\//i.test(ua)) browserName = 'Android WebView';
    else if (/EdgA?\/([0-9.]+)/i.test(ua)) browserName = `Edge`;
    else if (/OPR\/([0-9.]+)/i.test(ua)) browserName = `Opera`;
    else if (/SamsungBrowser/i.test(ua)) browserName = `Samsung Internet`;
    else if (/Firefox\/([0-9.]+)/i.test(ua)) browserName = `Firefox`;
    else if (/CriOS\//i.test(ua)) browserName = `Chrome iOS`;
    else if (/Chrome\/([0-9.]+)/i.test(ua)) browserName = `Chrome`;
    else if (/Safari\/([0-9.]+)/i.test(ua) && !/Chrome/i.test(ua)) browserName = `Safari`;

    let deviceModel = deviceType === 'Desktop' ? 'Desktop Browser' : deviceType;
    const androidModelMatch = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|;|\))/i);
    if (androidModelMatch?.[1]) {
      const cleaned = androidModelMatch[1].replace(/\bwv\b/gi, '').trim();
      if (cleaned && cleaned.toLowerCase() !== 'k') {
        deviceModel = cleaned.slice(0, 60);
      }
    } else if (/iPhone/i.test(ua)) {
      deviceModel = 'Apple iPhone';
    } else if (/iPad/i.test(ua)) {
      deviceModel = 'Apple iPad';
    } else if (/Macintosh/i.test(ua)) {
      deviceModel = 'Apple Mac';
    } else if (/Windows/i.test(ua)) {
      deviceModel = 'Windows PC';
    }

    return {
      deviceType: deviceType.slice(0, 40),
      osName: osName.slice(0, 40),
      browserName: browserName.slice(0, 40),
      deviceModel: deviceModel.slice(0, 60),
    };
  }

  async function resolveIpGeo(ip: string): Promise<ClientGeoResult> {
    if (!ip || isPrivateOrLocalIp(ip)) {
      return {
        ipAddress: ip || 'Local Network',
        geoCountry: 'Local / Private Network',
        geoState: 'Private',
        geoCity: 'Localhost',
        isp: 'Private Network',
      };
    }

    const cached = geoCache.get(ip);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.value;
    }

    const fallback: ClientGeoResult = {
      ipAddress: ip,
      geoCountry: 'Unknown',
      geoState: 'Unknown',
      geoCity: 'Unknown',
      isp: 'Unknown ISP',
    };

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }).finally(() => clearTimeout(timeout));

      if (!res.ok) return fallback;
      const data = (await res.json()) as {
        success?: boolean;
        country?: string;
        region?: string;
        city?: string;
        connection?: { isp?: string; org?: string };
      };
      if (data && data.success !== false) {
        const result: ClientGeoResult = {
          ipAddress: ip.slice(0, 64),
          geoCountry: String(data.country || 'Unknown').slice(0, 60),
          geoState: String(data.region || 'Unknown').slice(0, 60),
          geoCity: String(data.city || 'Unknown').slice(0, 60),
          isp: String(data.connection?.isp || data.connection?.org || 'Unknown ISP').slice(0, 80),
        };
        if (geoCache.size > 500) {
          geoCache.clear();
        }
        geoCache.set(ip, { value: result, expiresAtMs: Date.now() + 30 * 60_000 });
        return result;
      }
    } catch {
      // Non-blocking fallback
    }
    return fallback;
  }

  app.get('/api/session/client-context', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const clientIp = normalizeClientIp(req);
    const uaInfo = parseUserAgentDetails(String(req.headers['user-agent'] || ''));
    const geo = await resolveIpGeo(clientIp);
    res.json({
      ...geo,
      ...uaInfo,
      resolvedAtMs: Date.now(),
    });
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrConfig = process.env.DISABLE_HMR === 'true' ? false : { server: httpServer };
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: hmrConfig, ws: hmrConfig },
      appType: 'mpa',
    });
    if (process.env.DISABLE_HMR === 'true') {
      app.get('/@vite/client', async (_req: Request, res: Response, next: NextFunction) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result || !result.code) {
            return next();
          }
          const patched = result.code
            .replace('await wsTransport.connect(handlers);', 'return;')
            .replace('await wsTransport.disconnect();', 'return;')
            .replace('wsTransport.send(data);', 'return;')
            .replace('ws.send(JSON.stringify(data));', 'if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(data));');
          res.type('application/javascript').send(patched);
        } catch {
          next();
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('/admin', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'admin.html'));
    });
    app.get('/admin.html', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'admin.html'));
    });
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        return next();
      }
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  setInterval(() => {
    void processDueScheduledJobs();
  }, 15_000);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AG BATTLE server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();

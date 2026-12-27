import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getMessaging } from 'firebase-admin/messaging';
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
import { WebSocket, WebSocketServer } from 'ws';
import type { UnifiedApkReleaseItem } from './src/utils/apkVersionUtils';
import {
  buildVersionedApkFileName,
  compareSemverVersions,
  mergePermanentApkReleases,
  normalizeApkVersionCode,
  normalizeUnifiedApkRelease,
  OFFICIAL_APK_DOWNLOAD_PAGE_URL,
  sanitizeApkFileName as sanitizeApkFileNameShared,
} from './src/utils/apkVersionUtils';
import {
  inspectApkBuffer,
  isValidVercelDeployHookUrl,
  normalizeCertFingerprint,
  safeDownloadApkBuffer,
  safeFetchApkHead,
  triggerVercelDeployHook,
  validatePublicHttpsUrl,
  verifyHmacSha256Signature,
} from './server/apkAutomation';
import {
  applyApiSecurityHeaders,
  buildOwnerSecurityStatus,
  getConfiguredOwnerEmail,
  getEphemeralHmacKey,
  isAllowedCorsOrigin,
  isVerifiedOwnerIdentity,
  redactSensitiveText,
  safeLogWarn,
  SlidingWindowRateLimiter,
} from './server/apiSecurity';
import {
  fetchAdMobReportingSummary,
  formatAdMobOAuthError,
  getAdMobOAuthStatusSnapshot,
  normalizeAdMobEnvValue,
  normalizeAdMobPublisherId,
  verifyAdMobAccessTokenReport,
} from './server/admobReporting';
import {
  ADMOB_OAUTH_CALLBACK_PATH,
  ADMOB_OAUTH_STATE_COOKIE_NAME,
  buildAdMobOAuthStateCookie,
  buildClearAdMobOAuthStateCookie,
  clearAuthorizedAdMobRefreshToken,
  consumeAdMobOAuthState,
  createAdMobOAuthAuthorizationUrl,
  getAdMobOAuthRedirectUri,
  parseCookieValue,
  renderAdMobOAuthCallbackHtml,
  saveAuthorizedAdMobRefreshToken,
} from './server/admobOAuth';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
  messagingSenderId?: string;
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

interface StoredFcmToken {
  tokenHash: string;
  uid: string;
  token: string;
  platform: string;
  deviceId?: string;
  appVersion?: string;
  senderId?: string;
  eligibility: SubscriptionEligibility;
  updatedAtMs: number;
}

interface PushJob {
  id: string;
  notificationId: string;
  title: string;
  message: string;
  category: string;
  priority?: 'normal' | 'urgent';
  targetType: 'all' | 'group' | 'user' | 'users' | 'tournament';
  targetGroup?: 'active' | 'verified' | 'participants';
  targetUserId?: string;
  targetUserIds?: string[];
  targetTournamentId?: string;
  imageUrl?: string;
  tournamentId?: string;
  ticketId?: string;
  icon: string;
  url: string;
  scheduledForMs?: number;
  createdAtMs: number;
}

interface PushDeliveryErrorEntry {
  code: string;
  message: string;
  count: number;
  platform: 'fcm' | 'web_push';
}

interface PushDeliveryStat {
  notificationId: string;
  title?: string;
  targetType?: string;
  totalTargets: number;
  sent: number;
  failed: number;
  pruned: number;
  scheduled: boolean;
  scheduledForMs?: number;
  errors?: PushDeliveryErrorEntry[];
  updatedAtMs: number;
}

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, '.data');
const RECORDINGS_DIR = path.resolve(DATA_DIR, 'recordings');
const APK_DIR = path.resolve(DATA_DIR, 'apk');
const APK_RELEASES_DIR = path.resolve(APK_DIR, 'releases');
const APK_CONFIG_FILE = path.resolve(DATA_DIR, 'apk-release.json');
const APK_RELEASES_INDEX_FILE = path.resolve(DATA_DIR, 'apk-releases.json');
const APK_PUBLISH_JOBS_FILE = path.resolve(DATA_DIR, 'apk-publish-jobs.json');
const APK_BINARY_FILE = path.resolve(APK_DIR, 'ag-battle-latest.apk');
const VAPID_FILE = path.resolve(DATA_DIR, 'vapid-keys.json');
const SUBS_FILE = path.resolve(DATA_DIR, 'push-subscriptions.json');
const SCHEDULED_FILE = path.resolve(DATA_DIR, 'scheduled-pushes.json');
const STATS_FILE = path.resolve(DATA_DIR, 'push-delivery-stats.json');
const FCM_TOKENS_FILE = path.resolve(DATA_DIR, 'fcm-tokens.json');
const ADMOB_STATE_FILE = path.resolve(DATA_DIR, 'admob-state.json');
const ADMOB_METRICS_FILE = path.resolve(DATA_DIR, 'admob-metrics.json');
const ADMOB_SECRET_FILE = path.resolve(DATA_DIR, 'admob-secret.key');
const SUPER_ADMIN_EMAIL = getConfiguredOwnerEmail();
const SUPER_ADMIN_UID = 'YQyQTr6i04dKU2UritZ22N9GgM13';
const expressApiRateLimiter = new SlidingWindowRateLimiter(5000);
const ALLOWED_ADMIN_ROLES = new Set([
  'owner',
  'super_admin',
  'admin',
  'tournament_manager',
  'support_manager',
  'finance_manager',
  'junior_moderator',
]);

const SERVER_ROLE_PERMISSIONS: Record<string, string[]> = {
  owner: [
    'dashboard',
    'live_metrics',
    'users_view',
    'users_moderate',
    'logins_view',
    'sessions_view',
    'screen_share_view',
    'recordings_view',
    'recordings_delete',
    'tournaments_view',
    'tournaments',
    'finance',
    'coins',
    'support',
    'notifications',
    'announcements',
    'admob',
    'settings',
    'rbac',
    'logs',
  ],
  super_admin: [
    'dashboard',
    'live_metrics',
    'users_view',
    'users_moderate',
    'logins_view',
    'sessions_view',
    'screen_share_view',
    'recordings_view',
    'recordings_delete',
    'tournaments_view',
    'tournaments',
    'finance',
    'coins',
    'support',
    'notifications',
    'announcements',
    'admob',
    'settings',
    'rbac',
    'logs',
  ],
  admin: [
    'dashboard',
    'live_metrics',
    'users_view',
    'users_moderate',
    'logins_view',
    'sessions_view',
    'screen_share_view',
    'recordings_view',
    'recordings_delete',
    'tournaments_view',
    'tournaments',
    'finance',
    'coins',
    'support',
    'notifications',
    'announcements',
    'admob',
    'settings',
    'logs',
  ],
  tournament_manager: [
    'dashboard',
    'live_metrics',
    'users_view',
    'logins_view',
    'screen_share_view',
    'recordings_view',
    'tournaments_view',
    'tournaments',
    'notifications',
    'announcements',
    'logs',
  ],
  support_manager: [
    'dashboard',
    'live_metrics',
    'users_view',
    'users_moderate',
    'logins_view',
    'sessions_view',
    'screen_share_view',
    'recordings_view',
    'support',
    'notifications',
    'logs',
  ],
  finance_manager: ['dashboard', 'live_metrics', 'users_view', 'logins_view', 'finance', 'coins', 'logs'],
  junior_moderator: ['dashboard', 'live_metrics', 'users_view', 'tournaments_view', 'support', 'logs'],
};

interface ResolvedAdminCaller {
  authorized: boolean;
  uid: string;
  email: string;
  role: string;
  customPermissions: string[];
  restrictedViews: string[];
}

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

const RECORDING_CHUNKS_DIR = path.resolve(RECORDINGS_DIR, '_chunks');
const MAX_RECORDING_BYTES = 512 * 1024 * 1024; // 512 MB max per recording
const MAX_VAULT_QUOTA_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB configured vault quota

function ensureRecordingsDir(): void {
  ensureDataDir();
  if (!fs.existsSync(RECORDINGS_DIR)) {
    fs.mkdirSync(RECORDINGS_DIR, { recursive: true, mode: 0o700 });
  }
  if (!fs.existsSync(RECORDING_CHUNKS_DIR)) {
    fs.mkdirSync(RECORDING_CHUNKS_DIR, { recursive: true, mode: 0o700 });
  }
}

function resolveRecordingPaths(recordingId: string): { binPath: string; metaPath: string } | null {
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(recordingId)) {
    return null;
  }
  const binPath = path.resolve(RECORDINGS_DIR, `${recordingId}.bin`);
  const metaPath = path.resolve(RECORDINGS_DIR, `${recordingId}.meta.json`);
  const prefix = RECORDINGS_DIR + path.sep;
  if (!binPath.startsWith(prefix) || !metaPath.startsWith(prefix)) {
    return null;
  }
  return { binPath, metaPath };
}

function resolveRecordingChunkSessionDir(
  recordingId: string
): { sessionDir: string; sessionMetaPath: string } | null {
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(recordingId)) {
    return null;
  }
  const sessionDir = path.resolve(RECORDING_CHUNKS_DIR, recordingId);
  const prefix = RECORDING_CHUNKS_DIR + path.sep;
  if (!sessionDir.startsWith(prefix)) {
    return null;
  }
  return {
    sessionDir,
    sessionMetaPath: path.resolve(sessionDir, 'session.json'),
  };
}

function resolveChunkPartPath(sessionDir: string, index: number): string | null {
  if (!Number.isInteger(index) || index < 0 || index >= 10000) {
    return null;
  }
  const partPath = path.resolve(sessionDir, `chunk_${String(index).padStart(6, '0')}.part`);
  if (!partPath.startsWith(sessionDir + path.sep)) {
    return null;
  }
  return partPath;
}

function normalizeRecordingType(raw: unknown): 'screen' | 'front_camera' | 'back_camera' {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'front_camera' || s === 'front') return 'front_camera';
  if (s === 'back_camera' || s === 'back') return 'back_camera';
  return 'screen';
}

function listUploadedChunkIndices(sessionDir: string): number[] {
  if (!fs.existsSync(sessionDir)) return [];
  try {
    const entries = fs.readdirSync(sessionDir);
    const indices: number[] = [];
    for (const name of entries) {
      const m = /^chunk_(\d{6})\.part$/.exec(name);
      if (m) {
        const idx = Number.parseInt(m[1], 10);
        if (Number.isInteger(idx) && idx >= 0) {
          indices.push(idx);
        }
      }
    }
    return indices.sort((a, b) => a - b);
  } catch {
    return [];
  }
}

type ApkConnectorType = 'twa' | 'webview' | 'capacitor' | 'cordova' | 'external';

interface StoredApkConfig {
  externalUrl: string;
  githubRepo: string;
  fileName: string;
  version: string;
  notes: string;
  packageName: string;
  sha256Fingerprints: string[];
  connectorType: ApkConnectorType;
  updatedAtMs: number;
}

interface StoredVaultApkRelease {
  releaseId: string;
  versionName: string;
  versionCode: number;
  fileName: string;
  storedFileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha256: string;
  signingCertSha256?: string;
  sourceUrl?: string;
  releaseType?: 'release' | 'bugfix' | 'security';
  releaseNotes: string;
  published: boolean;
  isForceUpdate: boolean;
  minSupportedVersion?: string;
  minSupportedVersionCode?: number;
  releasedAtMs: number;
  publishedByEmail: string;
}

interface StoredApkPublishJobStep {
  step: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  detail: string;
  atMs: number;
}

interface StoredApkPublishJob {
  id: string;
  action: 'auto_publish' | 'rollback' | 'github_actions_publish';
  status:
    | 'queued'
    | 'validating'
    | 'downloading'
    | 'verifying'
    | 'uploading'
    | 'publishing'
    | 'notifying'
    | 'published'
    | 'failed'
    | 'rolled_back';
  releaseType?: 'release' | 'bugfix' | 'security';
  sourceUrl?: string;
  releaseId?: string;
  versionName?: string;
  versionCode?: number;
  packageName?: string;
  sizeBytes?: number;
  sha256?: string;
  signingCertSha256?: string;
  downloadUrl?: string;
  releaseNotes?: string;
  forceUpdate?: boolean;
  notifyUsers?: boolean;
  vercelDeployTriggered?: boolean;
  githubReleaseUrl?: string;
  errorMessage?: string;
  steps: StoredApkPublishJobStep[];
  createdByUid?: string;
  createdByEmail: string;
  createdAtMs: number;
  updatedAtMs: number;
}

interface GithubApkReleaseInfo {
  tagName: string;
  version: string;
  versionCode: number;
  name: string;
  releaseDate: string;
  whatsNew: string;
  htmlUrl: string;
  downloadUrl: string;
  releaseApkUrl: string;
  debugApkUrl: string;
  fileName: string;
  sizeBytes: number;
  checksumUrl: string;
}

interface AdMobRewardSession {
  nonce: string;
  uid: string;
  format: 'rewarded' | 'rewarded_interstitial';
  purpose?: 'watch_and_earn' | 'watch_and_join_free' | 'watch_and_join_paid';
  expectedCoins: number;
  createdAtMs: number;
  expiresAtMs: number;
  ssvVerified: boolean;
  ssvTransactionId?: string;
  ssvVerifiedAtMs?: number;
  consumed: boolean;
  consumedAtMs?: number;
}

interface AdMobUserCooldown {
  lastRewardedAtMs: number;
  dayKey: string;
  claimsToday: number;
  watchJoinDayKey?: string;
  watchJoinCountToday?: number;
  lastWatchJoinAtMs?: number;
}

interface AdMobStoredState {
  sessions: Record<string, AdMobRewardSession>;
  usedTransactionIds: Record<string, number>;
  userCooldowns: Record<string, AdMobUserCooldown>;
}

interface AdMobFormatMetrics {
  loaded: number;
  impressions: number;
  clicks: number;
  failed: number;
  noFill?: number;
  rewarded: number;
}

interface AdMobErrorRecord {
  format: string;
  placement?: string;
  errorCode?: number;
  errorMessage?: string;
  isNoFill?: boolean;
  createdAtMs: number;
}

interface AdMobMetricsStore {
  updatedAtMs: number;
  totalImpressions: number;
  totalClicks: number;
  totalLoaded: number;
  totalFailed: number;
  totalNoFill: number;
  totalRewardedCompletions: number;
  totalCoinsRewarded: number;
  byFormat: Record<string, AdMobFormatMetrics>;
  byPlacement: Record<string, { impressions: number; clicks: number; rewarded?: number; failed?: number }>;
  recentErrors: AdMobErrorRecord[];
}

const githubReleaseCache = new Map<string, { fetchedAtMs: number; releases: GithubApkReleaseInfo[] }>();
let admobVerifierKeysCache: { fetchedAtMs: number; keys: Map<string, string> } | null = null;

function sanitizeGithubRepo(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const cleaned = s
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (/^[a-zA-Z0-9_.-]{1,64}\/[a-zA-Z0-9_.-]{1,100}$/.test(cleaned)) {
    return cleaned;
  }
  return '';
}

function getAdMobHmacSecret(): string {
  const envSecret = (process.env.ADMOB_SSV_HMAC_SECRET || '').trim();
  if (envSecret.length >= 16) return envSecret;
  try {
    ensureDataDir();
    if (fs.existsSync(ADMOB_SECRET_FILE)) {
      const existing = fs.readFileSync(ADMOB_SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(ADMOB_SECRET_FILE, generated, { mode: 0o600 });
    return generated;
  } catch {
    return getEphemeralHmacKey();
  }
}

function signAdMobRewardToken(nonce: string, uid: string, format: string, expectedCoins: number): string {
  return crypto
    .createHmac('sha256', getAdMobHmacSecret())
    .update(`${nonce}|${uid}|${format}|${expectedCoins}`)
    .digest('hex');
}

function readAdMobState(): AdMobStoredState {
  try {
    if (fs.existsSync(ADMOB_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ADMOB_STATE_FILE, 'utf8')) as Partial<AdMobStoredState>;
      return {
        sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
        usedTransactionIds:
          parsed.usedTransactionIds && typeof parsed.usedTransactionIds === 'object'
            ? parsed.usedTransactionIds
            : {},
        userCooldowns:
          parsed.userCooldowns && typeof parsed.userCooldowns === 'object'
            ? parsed.userCooldowns
            : {},
      };
    }
  } catch {
    // Fallback below
  }
  return { sessions: {}, usedTransactionIds: {}, userCooldowns: {} };
}

function writeAdMobState(state: AdMobStoredState): void {
  ensureDataDir();
  const now = Date.now();
  const prunedSessions: Record<string, AdMobRewardSession> = {};
  for (const [k, s] of Object.entries(state.sessions)) {
    if (s && s.expiresAtMs > now - 3600000) {
      prunedSessions[k] = s;
    }
  }
  const prunedTx: Record<string, number> = {};
  for (const [k, ts] of Object.entries(state.usedTransactionIds)) {
    if (typeof ts === 'number' && ts > now - 7 * 86400000) {
      prunedTx[k] = ts;
    }
  }
  const tmpPath = `${ADMOB_STATE_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(
    tmpPath,
    JSON.stringify({ sessions: prunedSessions, usedTransactionIds: prunedTx, userCooldowns: state.userCooldowns }, null, 2),
    { mode: 0o600 }
  );
  fs.renameSync(tmpPath, ADMOB_STATE_FILE);
}

function readAdMobMetrics(): AdMobMetricsStore {
  try {
    if (fs.existsSync(ADMOB_METRICS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ADMOB_METRICS_FILE, 'utf8')) as Partial<AdMobMetricsStore>;
      return {
        updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : Date.now(),
        totalImpressions: Number(parsed.totalImpressions) || 0,
        totalClicks: Number(parsed.totalClicks) || 0,
        totalLoaded: Number(parsed.totalLoaded) || 0,
        totalFailed: Number(parsed.totalFailed) || 0,
        totalNoFill: Number(parsed.totalNoFill) || 0,
        totalRewardedCompletions: Number(parsed.totalRewardedCompletions) || 0,
        totalCoinsRewarded: Number(parsed.totalCoinsRewarded) || 0,
        byFormat: parsed.byFormat && typeof parsed.byFormat === 'object' ? parsed.byFormat : {},
        byPlacement: parsed.byPlacement && typeof parsed.byPlacement === 'object' ? parsed.byPlacement : {},
        recentErrors: Array.isArray(parsed.recentErrors) ? parsed.recentErrors.slice(0, 20) : [],
      };
    }
  } catch {
    // Fallback below
  }
  return {
    updatedAtMs: Date.now(),
    totalImpressions: 0,
    totalClicks: 0,
    totalLoaded: 0,
    totalFailed: 0,
    totalNoFill: 0,
    totalRewardedCompletions: 0,
    totalCoinsRewarded: 0,
    byFormat: {},
    byPlacement: {},
    recentErrors: [],
  };
}

function recordAdMobMetric(params: {
  eventType: 'impression' | 'click' | 'loaded' | 'failed' | 'rewarded';
  format: string;
  placement?: string;
  coins?: number;
  errorCode?: number;
  errorMessage?: string;
  isNoFill?: boolean;
}): void {
  const metrics = readAdMobMetrics();
  const fmtKey = params.format.slice(0, 32) || 'banner';
  const existingFmt: AdMobFormatMetrics = metrics.byFormat[fmtKey] || {
    loaded: 0,
    impressions: 0,
    clicks: 0,
    failed: 0,
    noFill: 0,
    rewarded: 0,
  };
  if (params.eventType === 'loaded') {
    metrics.totalLoaded += 1;
    existingFmt.loaded += 1;
  } else if (params.eventType === 'impression') {
    metrics.totalImpressions += 1;
    existingFmt.impressions += 1;
  } else if (params.eventType === 'click') {
    metrics.totalClicks += 1;
    existingFmt.clicks += 1;
  } else if (params.eventType === 'failed') {
    metrics.totalFailed += 1;
    existingFmt.failed += 1;
    if (params.isNoFill || params.errorCode === 3) {
      metrics.totalNoFill = (metrics.totalNoFill || 0) + 1;
      existingFmt.noFill = (existingFmt.noFill || 0) + 1;
    }
    const errRec: AdMobErrorRecord = {
      format: fmtKey,
      placement: params.placement ? params.placement.slice(0, 48) : undefined,
      errorCode: typeof params.errorCode === 'number' && Number.isFinite(params.errorCode) ? params.errorCode : undefined,
      errorMessage: params.errorMessage ? params.errorMessage.slice(0, 200) : undefined,
      isNoFill: Boolean(params.isNoFill || params.errorCode === 3),
      createdAtMs: Date.now(),
    };
    metrics.recentErrors = [errRec, ...(metrics.recentErrors || [])].slice(0, 20);
  } else if (params.eventType === 'rewarded') {
    metrics.totalRewardedCompletions += 1;
    existingFmt.rewarded += 1;
    metrics.totalCoinsRewarded += Math.max(0, Math.min(2000, Math.floor(Number(params.coins) || 0)));
  }
  metrics.byFormat[fmtKey] = existingFmt;

  if (params.placement) {
    const pKey = params.placement.slice(0, 48);
    const prevP = metrics.byPlacement[pKey] || { impressions: 0, clicks: 0, rewarded: 0, failed: 0 };
    if (params.eventType === 'impression') prevP.impressions = (prevP.impressions || 0) + 1;
    if (params.eventType === 'click') prevP.clicks = (prevP.clicks || 0) + 1;
    if (params.eventType === 'rewarded') prevP.rewarded = (prevP.rewarded || 0) + 1;
    if (params.eventType === 'failed') prevP.failed = (prevP.failed || 0) + 1;
    metrics.byPlacement[pKey] = prevP;
  }
  metrics.updatedAtMs = Date.now();
  ensureDataDir();
  const tmpMetrics = `${ADMOB_METRICS_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpMetrics, JSON.stringify(metrics, null, 2), { mode: 0o600 });
  fs.renameSync(tmpMetrics, ADMOB_METRICS_FILE);
}

async function getAdMobGoogleVerifierKeys(): Promise<Map<string, string>> {
  const now = Date.now();
  if (admobVerifierKeysCache && now - admobVerifierKeysCache.fetchedAtMs < 6 * 3600 * 1000) {
    return admobVerifierKeysCache.keys;
  }
  const resp = await fetch('https://www.gstatic.com/admob/reward/verifier-keys.json');
  if (!resp.ok) {
    throw new Error(`Failed to fetch AdMob verifier keys (${resp.status})`);
  }
  const data = (await resp.json()) as { keys?: Array<{ keyId: number; pem: string }> };
  const map = new Map<string, string>();
  for (const k of data.keys || []) {
    if (k && k.keyId !== undefined && typeof k.pem === 'string') {
      map.set(String(k.keyId), k.pem);
    }
  }
  admobVerifierKeysCache = { fetchedAtMs: now, keys: map };
  return map;
}

async function fetchGithubApkReleases(repo: string, bypassCache = false): Promise<GithubApkReleaseInfo[]> {
  const cleanRepo = sanitizeGithubRepo(repo);
  if (!cleanRepo) return [];
  const now = Date.now();
  const cached = githubReleaseCache.get(cleanRepo);
  if (!bypassCache && cached && now - cached.fetchedAtMs < 90_000) {
    return cached.releases;
  }

  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'AG-BATTLE-App-Server',
    };
    const ghToken = (process.env.GITHUB_TOKEN || '').trim();
    if (ghToken) {
      headers.Authorization = `Bearer ${ghToken}`;
    }
    const resp = await fetch(`https://api.github.com/repos/${cleanRepo}/releases?per_page=100`, {
      headers,
    });
    if (!resp.ok) {
      return cached ? cached.releases : [];
    }
    const rawList = (await resp.json()) as Array<{
      draft?: boolean;
      prerelease?: boolean;
      tag_name?: string;
      name?: string;
      body?: string;
      published_at?: string;
      created_at?: string;
      html_url?: string;
      assets?: Array<{
        name?: string;
        size?: number;
        browser_download_url?: string;
      }>;
    }>;

    const releases: GithubApkReleaseInfo[] = [];
    for (const rel of rawList || []) {
      if (!rel || rel.draft || rel.prerelease) continue;
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      const apkAssets = assets.filter(
        (a) =>
          a &&
          typeof a.name === 'string' &&
          a.name.toLowerCase().endsWith('.apk') &&
          (Number(a.size) || 0) > 0 &&
          typeof a.browser_download_url === 'string' &&
          a.browser_download_url.startsWith('https://')
      );
      if (apkAssets.length === 0) continue;

      const tagName = String(rel.tag_name || '').trim();
      const version = tagName.replace(/^v/i, '').split(/[-+]/)[0] || '2.4.0';
      const exactNamedAsset = apkAssets.find(
        (a) => (a.name || '').toLowerCase() === `ag-battle-v${version.toLowerCase()}.apk`
      );
      const releaseAsset =
        exactNamedAsset ||
        apkAssets.find((a) => /^ag-battle-v/i.test(a.name || '') && !/debug/i.test(a.name || '')) ||
        apkAssets.find((a) => /release/i.test(a.name || '') && !/unsigned/i.test(a.name || '')) ||
        apkAssets.find((a) => /^ag-battle\.apk$/i.test(a.name || '')) ||
        apkAssets.find((a) => /latest/i.test(a.name || '')) ||
        apkAssets[0];
      const debugAsset = apkAssets.find((a) => /debug/i.test(a.name || ''));
      const checksumAsset = assets.find((a) => /sha256/i.test(a.name || ''));

      const whatsNew = typeof rel.body === 'string' ? rel.body.trim().slice(0, 2000) : '';
      const versionCode = parseVersionCodeFromText(`${rel.name || ''}\n${whatsNew}`);

      releases.push({
        tagName: tagName || `v${version}`,
        version,
        versionCode,
        name: String(rel.name || tagName || `AG BATTLE v${version}`),
        releaseDate: String(rel.published_at || rel.created_at || ''),
        whatsNew,
        htmlUrl: String(rel.html_url || ''),
        downloadUrl: String(releaseAsset.browser_download_url || ''),
        releaseApkUrl: String(releaseAsset.browser_download_url || ''),
        debugApkUrl: debugAsset ? String(debugAsset.browser_download_url || '') : '',
        fileName: String(releaseAsset.name || `AG-BATTLE-v${version}.apk`),
        sizeBytes: Number(releaseAsset.size) || 0,
        checksumUrl: checksumAsset ? String(checksumAsset.browser_download_url || '') : '',
      });
    }

    // Sort strictly by semantic version descending so an older patch never overrides a newer stable release
    releases.sort((a, b) => {
      const semDiff = compareSemverVersions(b.version, a.version);
      if (semDiff !== 0) return semDiff;
      if (b.versionCode !== a.versionCode) return b.versionCode - a.versionCode;
      return (Date.parse(b.releaseDate) || 0) - (Date.parse(a.releaseDate) || 0);
    });

    if (releases.length === 0) {
      try {
        const repoFileResp = await fetch(
          `https://api.github.com/repos/${cleanRepo}/contents/releases/AG-BATTLE.apk`,
          { headers }
        );
        if (repoFileResp.ok) {
          const fileMeta = (await repoFileResp.json()) as {
            name?: string;
            size?: number;
            download_url?: string;
            html_url?: string;
          };
          const rawDownloadUrl =
            typeof fileMeta.download_url === 'string' && fileMeta.download_url.startsWith('https://')
              ? fileMeta.download_url
              : `https://github.com/${cleanRepo}/raw/main/releases/AG-BATTLE.apk`;
          if (Number(fileMeta.size) > 0) {
            releases.push({
              tagName: 'main',
              version: '2.4.0',
              versionCode: 240,
              name: 'AG BATTLE (Repository APK)',
              releaseDate: new Date().toISOString(),
              whatsNew: 'Latest AG BATTLE Android APK directly from /releases/AG-BATTLE.apk.',
              htmlUrl: fileMeta.html_url || `https://github.com/${cleanRepo}/blob/main/releases/AG-BATTLE.apk`,
              downloadUrl: rawDownloadUrl,
              releaseApkUrl: rawDownloadUrl,
              debugApkUrl: '',
              fileName: fileMeta.name || 'AG-BATTLE.apk',
              sizeBytes: Number(fileMeta.size) || 0,
              checksumUrl: '',
            });
          }
        }
      } catch {
        // Ignore repo contents fallback errors
      }
    }

    githubReleaseCache.set(cleanRepo, { fetchedAtMs: now, releases });
    return releases;
  } catch {
    return cached ? cached.releases : [];
  }
}

function sanitizeApkFileName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const cleaned = s.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 72);
  if (cleaned && /^[a-zA-Z0-9._-]{3,72}\.apk$/i.test(cleaned)) {
    return cleaned;
  }
  return 'ag-battle.apk';
}

function sanitizeAndroidPackageName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(s) && s.length <= 120) {
    return s;
  }
  return 'com.agbattle.app';
}

function normalizeSha256Fingerprint(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const hex = raw.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
  if (hex.length !== 64) return null;
  const pairs: string[] = [];
  for (let i = 0; i < 64; i += 2) {
    pairs.push(hex.slice(i, i + 2));
  }
  return pairs.join(':');
}

function normalizeSha256FingerprintList(raw: unknown): string[] {
  const tokens = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
    ? raw.split(/[\s,;]+/)
    : [];
  const out = new Set<string>();
  for (const item of tokens) {
    const normalized = normalizeSha256Fingerprint(item);
    if (normalized) out.add(normalized);
    if (out.size >= 10) break;
  }
  return Array.from(out);
}

function sanitizeConnectorType(raw: unknown): ApkConnectorType {
  if (raw === 'twa' || raw === 'webview' || raw === 'capacitor' || raw === 'cordova' || raw === 'external') {
    return raw;
  }
  return 'capacitor';
}

function readStoredApkConfig(): StoredApkConfig {
  const envGithubRepo = sanitizeGithubRepo(process.env.GITHUB_REPO || '');
  try {
    if (fs.existsSync(APK_CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(APK_CONFIG_FILE, 'utf8')) as Partial<StoredApkConfig>;
      return {
        externalUrl: typeof parsed.externalUrl === 'string' ? parsed.externalUrl.trim() : '',
        githubRepo: sanitizeGithubRepo(parsed.githubRepo) || envGithubRepo,
        fileName: sanitizeApkFileName(parsed.fileName),
        version: typeof parsed.version === 'string' && parsed.version.trim() ? parsed.version.trim().slice(0, 32) : '2.4.0',
        notes: typeof parsed.notes === 'string' ? parsed.notes.slice(0, 240) : '',
        packageName: sanitizeAndroidPackageName(parsed.packageName),
        sha256Fingerprints: normalizeSha256FingerprintList(parsed.sha256Fingerprints),
        connectorType: sanitizeConnectorType(parsed.connectorType),
        updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : 0,
      };
    }
  } catch {
    // Fallback below
  }
  return {
    externalUrl: '',
    githubRepo: envGithubRepo,
    fileName: 'ag-battle.apk',
    version: '2.4.0',
    notes: '',
    packageName: 'com.agbattle.app',
    sha256Fingerprints: [],
    connectorType: 'capacitor',
    updatedAtMs: 0,
  };
}

function readStoredApkReleases(): StoredVaultApkRelease[] {
  try {
    if (!fs.existsSync(APK_RELEASES_INDEX_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(APK_RELEASES_INDEX_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && typeof r.releaseId === 'string' && typeof r.storedFileName === 'string')
      .map((r) => ({
        releaseId: String(r.releaseId).trim(),
        versionName: String(r.versionName || '1.0.0').trim(),
        versionCode: normalizeApkVersionCode(r.versionCode, 1),
        fileName: sanitizeApkFileNameShared(r.fileName, String(r.versionName || '1.0.0')),
        storedFileName: path.basename(String(r.storedFileName)),
        downloadUrl: String(r.downloadUrl || `/api/app/releases/${r.releaseId}/download.apk`),
        sizeBytes: Math.max(0, Number(r.sizeBytes) || 0),
        sha256: String(r.sha256 || ''),
        releaseNotes: String(r.releaseNotes || ''),
        published: r.published !== false,
        isForceUpdate: Boolean(r.isForceUpdate),
        minSupportedVersion: typeof r.minSupportedVersion === 'string' ? r.minSupportedVersion : undefined,
        minSupportedVersionCode:
          typeof r.minSupportedVersionCode === 'number' ? r.minSupportedVersionCode : undefined,
        releasedAtMs: Number(r.releasedAtMs) || 0,
        publishedByEmail: String(r.publishedByEmail || SUPER_ADMIN_EMAIL),
      }));
  } catch {
    return [];
  }
}

function writeStoredApkReleases(list: StoredVaultApkRelease[]): void {
  ensureDataDir();
  const tmp = `${APK_RELEASES_INDEX_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, APK_RELEASES_INDEX_FILE);
}

function readStoredApkPublishJobs(): StoredApkPublishJob[] {
  try {
    if (!fs.existsSync(APK_PUBLISH_JOBS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(APK_PUBLISH_JOBS_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((j) => j && typeof j.id === 'string' && typeof j.status === 'string')
      .slice(0, 100) as StoredApkPublishJob[];
  } catch {
    return [];
  }
}

function upsertStoredApkPublishJob(job: StoredApkPublishJob): void {
  ensureDataDir();
  const list = readStoredApkPublishJobs().filter((j) => j.id !== job.id);
  list.unshift(job);
  const tmp = `${APK_PUBLISH_JOBS_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list.slice(0, 100), null, 2), { mode: 0o600 });
  fs.renameSync(tmp, APK_PUBLISH_JOBS_FILE);
}

function getOfficialApkCertFingerprints(): string[] {
  const cfg = readStoredApkConfig();
  const fromEnv = String(process.env.OFFICIAL_APK_CERT_SHA256 || '')
    .split(/[\n,;]+/)
    .map(normalizeCertFingerprint)
    .filter((s) => s.length === 64);
  const fromCfg = (cfg.sha256Fingerprints || [])
    .map(normalizeCertFingerprint)
    .filter((s) => s.length === 64);
  return Array.from(new Set([...fromEnv, ...fromCfg]));
}

function encodeFirestoreValue(val: unknown): Record<string, unknown> | null {
  if (val === undefined || val === null) return null;
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Number.isInteger(val)
      ? { integerValue: String(val) }
      : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    const values = val
      .map((item) => encodeFirestoreValue(item))
      .filter((item): item is Record<string, unknown> => item !== null);
    return { arrayValue: { values } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const encoded = encodeFirestoreValue(v);
      if (encoded) fields[k] = encoded;
    }
    return { mapValue: { fields } };
  }
  return null;
}

async function patchFirestorePublicApkSettings(
  bearerToken: string,
  patch: {
    appVersion: string;
    latestVersionCode: number;
    apkDownloadUrl: string;
    apkFileSizeBytes: number;
    releaseNotes: string;
    releaseDate: string;
    forceUpdate: boolean;
    updateAvailable: boolean;
    minSupportedVersion?: string;
    minSupportedVersionCode?: number;
  }
): Promise<boolean> {
  if (!bearerToken) return false;
  const fields: Record<string, Record<string, unknown>> = {
    appVersion: { stringValue: patch.appVersion.slice(0, 32) },
    latestVersionCode: { integerValue: String(Math.max(1, Math.min(999999, Math.floor(patch.latestVersionCode)))) },
    apkDownloadUrl: { stringValue: patch.apkDownloadUrl.slice(0, 600) },
    apkFileSizeBytes: { integerValue: String(Math.max(0, Math.floor(patch.apkFileSizeBytes || 0))) },
    releaseNotes: { stringValue: patch.releaseNotes.slice(0, 2000) },
    releaseDate: { stringValue: patch.releaseDate.slice(0, 40) },
    forceUpdate: { booleanValue: Boolean(patch.forceUpdate) },
    updateAvailable: { booleanValue: Boolean(patch.updateAvailable) },
  };
  const mask = [
    'appVersion',
    'latestVersionCode',
    'apkDownloadUrl',
    'apkFileSizeBytes',
    'releaseNotes',
    'releaseDate',
    'forceUpdate',
    'updateAvailable',
    'updatedAt',
  ];
  if (patch.minSupportedVersion) {
    fields.minSupportedVersion = { stringValue: patch.minSupportedVersion.slice(0, 32) };
    mask.push('minSupportedVersion');
  }
  if (patch.minSupportedVersionCode && patch.minSupportedVersionCode > 0) {
    fields.minSupportedVersionCode = {
      integerValue: String(Math.max(1, Math.min(999999, Math.floor(patch.minSupportedVersionCode)))),
    };
    mask.push('minSupportedVersionCode');
  }
  const maskQs = mask.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  try {
    const resp = await fetch(`${getFirestoreRestDocsBase()}/settings/public?${maskQs}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields,
        // Use Firestore REST server transform for updatedAt == request.time rule
      }),
    });
    if (resp.ok) {
      firestoreApkReleasesCache = null;
      return true;
    }
  } catch {
    // Fallback to commit API with serverTimestamp transform below
  }
  try {
    const docPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId || '(default)'}/documents/settings/public`;
    const commitResp = await fetch(
      `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId || '(default)'}/documents:commit`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              update: { name: docPath, fields },
              updateMask: { fieldPaths: mask.filter((k) => k !== 'updatedAt') },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
        }),
      }
    );
    if (commitResp.ok) {
      firestoreApkReleasesCache = null;
      return true;
    }
  } catch {
    // Non-fatal
  }
  return false;
}

async function writeFirestoreApkReleaseCommit(
  bearerToken: string,
  rel: {
    id: string;
    versionName: string;
    versionCode: number;
    downloadUrl: string;
    fileName: string;
    storageProvider: 'github_release' | 'server_vault' | 'firebase_storage' | 'external_https';
    sha256?: string;
    signingCertSha256?: string;
    sourceUrl?: string;
    releaseType?: 'release' | 'bugfix' | 'security';
    sizeBytes: number;
    releaseNotes: string;
    published: boolean;
    isForceUpdate?: boolean;
    minSupportedVersion?: string;
    minSupportedVersionCode?: number;
    packageName?: string;
    releasedAtMs: number;
    publishedByEmail: string;
    publishedByUid?: string;
    htmlUrl?: string;
    checksumUrl?: string;
  }
): Promise<boolean> {
  if (!bearerToken) return false;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docName = `projects/${firebaseConfig.projectId}/databases/${dbId}/documents/apkReleases/${rel.id}`;
  const rawObj: Record<string, unknown> = {
    id: rel.id,
    versionName: rel.versionName.slice(0, 32),
    versionCode: Math.floor(rel.versionCode),
    downloadUrl: rel.downloadUrl.slice(0, 600),
    fileName: rel.fileName.slice(0, 140),
    storageProvider: rel.storageProvider,
    sizeBytes: Math.max(0, Math.floor(rel.sizeBytes)),
    releaseNotes: rel.releaseNotes.slice(0, 4000),
    published: Boolean(rel.published),
    isForceUpdate: Boolean(rel.isForceUpdate),
    packageName: (rel.packageName || 'com.agbattle.app').slice(0, 120),
    releasedAtMs: Math.floor(rel.releasedAtMs),
    publishedByEmail: (rel.publishedByEmail || SUPER_ADMIN_EMAIL).slice(0, 120),
  };
  if (rel.sha256) rawObj.sha256 = rel.sha256.slice(0, 128);
  if (rel.signingCertSha256) rawObj.signingCertSha256 = rel.signingCertSha256.slice(0, 128);
  if (rel.sourceUrl && rel.sourceUrl.startsWith('https://')) rawObj.sourceUrl = rel.sourceUrl.slice(0, 600);
  if (rel.releaseType) rawObj.releaseType = rel.releaseType;
  if (rel.minSupportedVersion) rawObj.minSupportedVersion = rel.minSupportedVersion.slice(0, 32);
  if (rel.minSupportedVersionCode && rel.minSupportedVersionCode > 0) {
    rawObj.minSupportedVersionCode = Math.floor(rel.minSupportedVersionCode);
  }
  if (rel.publishedByUid) rawObj.publishedByUid = rel.publishedByUid.slice(0, 128);
  if (rel.htmlUrl) rawObj.htmlUrl = rel.htmlUrl.slice(0, 600);
  if (rel.checksumUrl) rawObj.checksumUrl = rel.checksumUrl.slice(0, 600);

  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    const enc = encodeFirestoreValue(v);
    if (enc) fields[k] = enc;
  }

  try {
    const resp = await fetch(
      `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents:commit`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              update: { name: docName, fields },
              currentDocument: { exists: false },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
          ],
        }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}

async function writeFirestoreApkPublishJobCommit(
  bearerToken: string,
  job: StoredApkPublishJob,
  isCreate: boolean
): Promise<boolean> {
  if (!bearerToken) return false;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docName = `projects/${firebaseConfig.projectId}/databases/${dbId}/documents/apkPublishJobs/${job.id}`;
  const rawObj: Record<string, unknown> = {
    id: job.id,
    action: job.action,
    status: job.status,
    steps: job.steps.slice(0, 25),
    createdByEmail: (job.createdByEmail || SUPER_ADMIN_EMAIL).slice(0, 120),
    createdAtMs: Math.floor(job.createdAtMs),
    updatedAtMs: Math.floor(job.updatedAtMs),
  };
  if (job.releaseType) rawObj.releaseType = job.releaseType;
  if (job.sourceUrl) rawObj.sourceUrl = job.sourceUrl.slice(0, 600);
  if (job.releaseId) rawObj.releaseId = job.releaseId.slice(0, 128);
  if (job.versionName) rawObj.versionName = job.versionName.slice(0, 32);
  if (typeof job.versionCode === 'number') rawObj.versionCode = Math.floor(job.versionCode);
  if (job.packageName) rawObj.packageName = job.packageName.slice(0, 120);
  if (typeof job.sizeBytes === 'number') rawObj.sizeBytes = Math.floor(job.sizeBytes);
  if (job.sha256) rawObj.sha256 = job.sha256.slice(0, 128);
  if (job.signingCertSha256) rawObj.signingCertSha256 = job.signingCertSha256.slice(0, 128);
  if (job.downloadUrl) rawObj.downloadUrl = job.downloadUrl.slice(0, 600);
  if (job.releaseNotes) rawObj.releaseNotes = job.releaseNotes.slice(0, 4000);
  if (typeof job.forceUpdate === 'boolean') rawObj.forceUpdate = job.forceUpdate;
  if (typeof job.notifyUsers === 'boolean') rawObj.notifyUsers = job.notifyUsers;
  if (typeof job.vercelDeployTriggered === 'boolean') rawObj.vercelDeployTriggered = job.vercelDeployTriggered;
  if (job.githubReleaseUrl) rawObj.githubReleaseUrl = job.githubReleaseUrl.slice(0, 600);
  if (job.errorMessage) rawObj.errorMessage = job.errorMessage.slice(0, 1000);
  if (job.createdByUid) rawObj.createdByUid = job.createdByUid.slice(0, 128);

  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    const enc = encodeFirestoreValue(v);
    if (enc) fields[k] = enc;
  }

  const transforms = isCreate
    ? [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ]
    : [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }];

  try {
    const resp = await fetch(
      `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents:commit`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [
            {
              update: { name: docName, fields },
              updateTransforms: transforms,
            },
          ],
        }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}

async function uploadApkToGithubReleaseApi(options: {
  repo: string;
  token: string;
  tag: string;
  fileName: string;
  buffer: Buffer;
  title: string;
  body: string;
  sha256: string;
}): Promise<{
  downloadUrl: string;
  checksumUrl: string;
  htmlUrl: string;
}> {
  const headers = {
    Authorization: `Bearer ${options.token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'AG-BATTLE-Updater/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  // Refuse to overwrite an existing tag
  const existingResp = await fetch(
    `https://api.github.com/repos/${options.repo}/releases/tags/${encodeURIComponent(options.tag)}`,
    { headers }
  );
  if (existingResp.ok) {
    throw new Error(`GitHub Release tag "${options.tag}" already exists. Refusing to overwrite.`);
  }

  const createResp = await fetch(`https://api.github.com/repos/${options.repo}/releases`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tag_name: options.tag,
      name: options.title,
      body: options.body,
      draft: false,
      prerelease: false,
    }),
  });
  if (!createResp.ok) {
    const errText = await createResp.text().catch(() => '');
    throw new Error(`GitHub Release creation failed (HTTP ${createResp.status}): ${errText.slice(0, 180)}`);
  }
  const created = (await createResp.json()) as {
    upload_url?: string;
    html_url?: string;
  };
  const uploadBase = String(created.upload_url || '').replace(/\{.*$/, '');
  if (!uploadBase) throw new Error('GitHub Release response missing upload_url.');

  const apkUploadResp = await fetch(
    `${uploadBase}?name=${encodeURIComponent(options.fileName)}`,
    {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': String(options.buffer.length),
      },
      body: new Uint8Array(options.buffer),
    }
  );
  if (!apkUploadResp.ok) {
    throw new Error(`GitHub APK asset upload failed (HTTP ${apkUploadResp.status}).`);
  }
  const apkAsset = (await apkUploadResp.json()) as { browser_download_url?: string };

  const checksumBody = `${options.sha256}  ${options.fileName}\n`;
  let checksumUrl = '';
  const sumResp = await fetch(`${uploadBase}?name=SHA256SUMS.txt`, {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(checksumBody)),
    },
    body: checksumBody,
  });
  if (sumResp.ok) {
    const sumAsset = (await sumResp.json()) as { browser_download_url?: string };
    checksumUrl = sumAsset.browser_download_url || '';
  }

  return {
    downloadUrl: apkAsset.browser_download_url || '',
    checksumUrl,
    htmlUrl: created.html_url || '',
  };
}

function resolveApkReleaseFilePath(storedFileName: string): string | null {
  const safeBase = path.basename(storedFileName || '');
  if (!safeBase || !/^[a-zA-Z0-9._-]{4,160}\.apk$/i.test(safeBase)) {
    return null;
  }
  const resolved = path.resolve(APK_RELEASES_DIR, safeBase);
  if (!resolved.startsWith(APK_RELEASES_DIR + path.sep)) {
    return null;
  }
  return fs.existsSync(resolved) ? resolved : null;
}

function resolveHostedApkBinaryPath(): string | null {
  if (fs.existsSync(APK_BINARY_FILE)) {
    return APK_BINARY_FILE;
  }
  const repoReleaseApk = path.resolve(ROOT_DIR, 'releases', 'AG-BATTLE.apk');
  if (fs.existsSync(repoReleaseApk)) {
    return repoReleaseApk;
  }
  const publicApk = path.resolve(ROOT_DIR, 'public', 'downloads', 'ag-battle.apk');
  if (fs.existsSync(publicApk)) {
    return publicApk;
  }
  return null;
}

function isValidExternalApkUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 600) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host === 'localhost.localdomain' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.localhost')
    ) {
      return false;
    }
    if (net.isIP(host)) {
      if (
        host === '127.0.0.1' ||
        host === '::1' ||
        host.startsWith('10.') ||
        host.startsWith('127.') ||
        host.startsWith('192.168.') ||
        host.startsWith('169.254.') ||
        host.startsWith('0.') ||
        /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) ||
        host.startsWith('fc') ||
        host.startsWith('fd') ||
        host.startsWith('fe80:')
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

interface FirestorePublicApkSettings {
  appName: string;
  appVersion: string;
  latestVersionCode: number;
  minSupportedVersion: string;
  minSupportedVersionCode: number;
  apkDownloadUrl: string;
  updateTitle: string;
  updateDescription: string;
  releaseNotes: string;
  releaseDate: string;
  forceUpdate: boolean;
  updateAvailable: boolean;
  apkGithubRepo: string;
  apkFileSizeBytes: number;
  updateNoticeText: string;
}

let firestoreApkSettingsCache: { fetchedAtMs: number; data: FirestorePublicApkSettings } | null = null;

async function fetchFirestorePublicApkSettings(
  bypassCache = false
): Promise<FirestorePublicApkSettings | null> {
  const now = Date.now();
  if (!bypassCache && firestoreApkSettingsCache && now - firestoreApkSettingsCache.fetchedAtMs < 25_000) {
    return firestoreApkSettingsCache.data;
  }
  try {
    const resp = await fetch(`${getFirestoreRestDocsBase()}/settings/public`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return firestoreApkSettingsCache?.data || null;
    const json = (await resp.json()) as {
      fields?: Record<
        string,
        { stringValue?: string; booleanValue?: boolean; integerValue?: string; doubleValue?: number }
      >;
    };
    const f = json.fields;
    if (!f) return firestoreApkSettingsCache?.data || null;
    const str = (k: string, fb = '') => (typeof f[k]?.stringValue === 'string' ? f[k].stringValue! : fb);
    const bool = (k: string, fb: boolean) => (typeof f[k]?.booleanValue === 'boolean' ? f[k].booleanValue! : fb);
    const num = (k: string, fb: number, min: number, max: number) => {
      const n = Number(f[k]?.integerValue ?? f[k]?.doubleValue);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fb;
    };
    const data: FirestorePublicApkSettings = {
      appName: str('appName', 'AG BATTLE'),
      appVersion: str('appVersion', '2.4.0'),
      latestVersionCode: num('latestVersionCode', 240, 1, 999999),
      minSupportedVersion: str('minSupportedVersion', '2.0.0'),
      minSupportedVersionCode: num('minSupportedVersionCode', 200, 1, 999999),
      apkDownloadUrl: str('apkDownloadUrl', ''),
      updateTitle: str('updateTitle', 'NEW UPDATE AVAILABLE!'),
      updateDescription: str(
        'updateDescription',
        'Please update your AG BATTLE application to the latest version to continue enjoying the best gaming experience.'
      ),
      releaseNotes: str('releaseNotes', ''),
      releaseDate: str('releaseDate', ''),
      forceUpdate: bool('forceUpdate', false),
      updateAvailable: bool('updateAvailable', true),
      apkGithubRepo: sanitizeGithubRepo(str('apkGithubRepo', '')),
      apkFileSizeBytes: num('apkFileSizeBytes', 0, 0, 500_000_000),
      updateNoticeText: str('updateNoticeText', ''),
    };
    firestoreApkSettingsCache = { fetchedAtMs: now, data };
    return data;
  } catch {
    return firestoreApkSettingsCache?.data || null;
  }
}

function parseVersionCodeFromText(text?: string): number {
  if (!text) return 0;
  const m = text.match(/versionCode\s*[:#]?\s*([0-9]{1,6})/i);
  if (!m) return 0;
  const n = Math.floor(Number(m[1]));
  return Number.isFinite(n) && n > 0 && n <= 999999 ? n : 0;
}

let firestoreApkReleasesCache: { fetchedAtMs: number; items: UnifiedApkReleaseItem[] } | null = null;

async function fetchFirestoreApkReleases(
  bypassCache = false,
  bearerToken = ''
): Promise<UnifiedApkReleaseItem[]> {
  const now = Date.now();
  if (!bypassCache && !bearerToken && firestoreApkReleasesCache && now - firestoreApkReleasesCache.fetchedAtMs < 20_000) {
    return firestoreApkReleasesCache.items;
  }
  try {
    const docsBase = getFirestoreRestDocsBase();
    const runQueryUrl = `${docsBase}:runQuery`;
    const structuredQuery = bearerToken
      ? {
          from: [{ collectionId: 'apkReleases' }],
          limit: 300,
        }
      : {
          from: [{ collectionId: 'apkReleases' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'published' },
              op: 'EQUAL',
              value: { booleanValue: true },
            },
          },
          limit: 300,
        };
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }
    const resp = await fetch(runQueryUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ structuredQuery }),
    });
    if (!resp.ok) {
      return firestoreApkReleasesCache?.items || [];
    }
    const rows = (await resp.json()) as Array<{
      document?: {
        name?: string;
        fields?: Record<
          string,
          { stringValue?: string; booleanValue?: boolean; integerValue?: string; doubleValue?: number }
        >;
      };
    }>;
    const out: UnifiedApkReleaseItem[] = [];
    for (const row of rows || []) {
      const f = row.document?.fields;
      if (!f) continue;
      const str = (k: string, fb = '') => (typeof f[k]?.stringValue === 'string' ? f[k].stringValue! : fb);
      const bool = (k: string, fb: boolean) => (typeof f[k]?.booleanValue === 'boolean' ? f[k].booleanValue! : fb);
      const num = (k: string, fb: number) => {
        const raw = f[k];
        if (!raw) return fb;
        const n = Number(raw.integerValue ?? raw.doubleValue);
        return Number.isFinite(n) ? n : fb;
      };
      const docIdFromPath = (row.document?.name || '').split('/').pop() || '';
      const normalized = normalizeUnifiedApkRelease(
        {
          releaseId: str('id', docIdFromPath) || docIdFromPath,
          versionName: str('versionName', '2.4.0'),
          versionCode: num('versionCode', 0),
          fileName: str('fileName', 'AG-BATTLE.apk'),
          downloadUrl: str('downloadUrl', ''),
          sizeBytes: num('sizeBytes', 0),
          releasedAtMs: num('releasedAtMs', 0),
          whatsNew: str('releaseNotes', ''),
          published: bool('published', true),
          storageProvider: str('storageProvider', 'external_https') as
            | 'github_release'
            | 'server_vault'
            | 'firebase_storage'
            | 'external_https',
          isForceUpdate: bool('isForceUpdate', false),
          minSupportedVersion: str('minSupportedVersion', '') || undefined,
          minSupportedVersionCode: num('minSupportedVersionCode', 0) || undefined,
          sha256: str('sha256', '') || undefined,
          htmlUrl: str('htmlUrl', '') || undefined,
          checksumUrl: str('checksumUrl', '') || undefined,
        },
        'firestore'
      );
      if (normalized) out.push(normalized);
    }
    if (!bearerToken) {
      firestoreApkReleasesCache = { fetchedAtMs: now, items: out };
    }
    return out;
  } catch {
    return firestoreApkReleasesCache?.items || [];
  }
}

async function resolveAllUnifiedApkReleases(options: {
  bypassCache?: boolean;
  adminToken?: string;
  includeUnpublished?: boolean;
}): Promise<{
  allPublished: UnifiedApkReleaseItem[];
  adminAll: UnifiedApkReleaseItem[];
  fsSettings: FirestorePublicApkSettings | null;
  githubReleases: GithubApkReleaseInfo[];
  cfg: StoredApkConfig;
}> {
  const bypass = Boolean(options.bypassCache);
  const cfg = readStoredApkConfig();
  const [fsSettings, fsReleases] = await Promise.all([
    fetchFirestorePublicApkSettings(bypass),
    fetchFirestoreApkReleases(bypass, options.adminToken || ''),
  ]);
  const effectiveRepo = fsSettings?.apkGithubRepo || cfg.githubRepo;
  const githubReleases = effectiveRepo ? await fetchGithubApkReleases(effectiveRepo, bypass) : [];

  const vaultReleases = readStoredApkReleases()
    .filter((v) => Boolean(resolveApkReleaseFilePath(v.storedFileName)))
    .map((v) =>
      normalizeUnifiedApkRelease(
        {
          releaseId: v.releaseId,
          versionName: v.versionName,
          versionCode: v.versionCode,
          fileName: v.fileName,
          downloadUrl: `/api/app/releases/${v.releaseId}/download.apk`,
          sizeBytes: v.sizeBytes,
          releasedAtMs: v.releasedAtMs,
          whatsNew: v.releaseNotes,
          published: v.published,
          storageProvider: 'server_vault',
          isForceUpdate: v.isForceUpdate,
          minSupportedVersion: v.minSupportedVersion,
          minSupportedVersionCode: v.minSupportedVersionCode,
          sha256: v.sha256,
        },
        'server_vault'
      )
    )
    .filter((x): x is UnifiedApkReleaseItem => Boolean(x));

  const githubUnified = githubReleases
    .map((g) =>
      normalizeUnifiedApkRelease(
        {
          releaseId: g.tagName,
          tagName: g.tagName,
          versionName: g.version,
          versionCode: g.versionCode,
          fileName: g.fileName,
          downloadUrl: g.downloadUrl,
          sizeBytes: g.sizeBytes,
          releaseDateIso: g.releaseDate,
          whatsNew: g.whatsNew,
          published: true,
          storageProvider: 'github_release',
          htmlUrl: g.htmlUrl,
          debugApkUrl: g.debugApkUrl,
          checksumUrl: g.checksumUrl,
        },
        'github_release'
      )
    )
    .filter((x): x is UnifiedApkReleaseItem => Boolean(x));

  const adminAll = mergePermanentApkReleases([fsReleases, vaultReleases, githubUnified], true);
  const allPublished = mergePermanentApkReleases([fsReleases, vaultReleases, githubUnified], false);

  return {
    allPublished,
    adminAll,
    fsSettings,
    githubReleases,
    cfg,
  };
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
      safeLogWarn('Invalid VAPID env keys, falling back to local keys', err);
    }
  }

  const stored = getOrGenerateStoredVapidKeys();
  try {
    setVapidDetails(subject, stored.publicKey, stored.privateKey);
    return { ...stored, subject };
  } catch (err) {
    safeLogWarn('Stored VAPID keys failed validation, regenerating', err);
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

function extractFirestoreStringArray(field?: {
  arrayValue?: { values?: Array<{ stringValue?: string }> };
}): string[] {
  const vals = field?.arrayValue?.values;
  if (!Array.isArray(vals)) return [];
  return vals
    .map((v) => (typeof v?.stringValue === 'string' ? v.stringValue.trim() : ''))
    .filter(Boolean);
}

async function resolveAuthorizedAdminCaller(
  token: string,
  decoded: DecodedIdToken
): Promise<ResolvedAdminCaller | null> {
  const uid = decoded.uid;
  const email = (decoded.email || '').toLowerCase();
  if (uid === SUPER_ADMIN_UID) {
    return {
      authorized: true,
      uid,
      email: email || SUPER_ADMIN_EMAIL,
      role: 'owner',
      customPermissions: [],
      restrictedViews: [],
    };
  }
  if (!decoded.email_verified) return null;
  if (email === SUPER_ADMIN_EMAIL) {
    return {
      authorized: true,
      uid,
      email,
      role: 'owner',
      customPermissions: [],
      restrictedViews: [],
    };
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    return null;
  }
  const dbId =
    firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId.trim()
      ? firebaseConfig.firestoreDatabaseId.trim()
      : '(default)';
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/admins/${encodeURIComponent(uid)}`;

  try {
    const res = await fetch(docUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      fields?: {
        active?: { booleanValue?: boolean };
        role?: { stringValue?: string };
        customPermissions?: { arrayValue?: { values?: Array<{ stringValue?: string }> } };
        restrictedViews?: { arrayValue?: { values?: Array<{ stringValue?: string }> } };
      };
    };
    const active = json.fields?.active?.booleanValue;
    if (active === false) return null;
    const role = json.fields?.role?.stringValue || 'admin';
    if (!ALLOWED_ADMIN_ROLES.has(role)) return null;
    return {
      authorized: true,
      uid,
      email,
      role,
      customPermissions: extractFirestoreStringArray(json.fields?.customPermissions),
      restrictedViews: extractFirestoreStringArray(json.fields?.restrictedViews),
    };
  } catch {
    return null;
  }
}

function hasServerAdminPermission(
  caller: ResolvedAdminCaller | null,
  permission: string,
  restrictedTab?: string
): boolean {
  if (!caller || !caller.authorized) return false;
  if (caller.role === 'owner' || caller.email === SUPER_ADMIN_EMAIL || caller.uid === SUPER_ADMIN_UID) {
    return true;
  }
  if (restrictedTab && caller.restrictedViews.includes(restrictedTab)) {
    return false;
  }
  const hasCustom = caller.customPermissions.length > 0;
  const list = hasCustom
    ? caller.customPermissions
    : SERVER_ROLE_PERMISSIONS[caller.role] || [];
  if (list.includes(permission)) return true;
  if (permission === 'live_metrics' && !hasCustom && list.includes('dashboard')) return true;
  if (permission === 'tournaments_view' && list.includes('tournaments')) return true;
  if (permission === 'announcements' && list.includes('notifications')) return true;
  if (permission === 'admob' && list.includes('settings')) return true;
  return false;
}

async function isAuthorizedAdminCaller(
  token: string,
  decoded: DecodedIdToken,
  requiredPermission?: string,
  restrictedTab?: string
): Promise<boolean> {
  const caller = await resolveAuthorizedAdminCaller(token, decoded);
  if (!caller) return false;
  if (!requiredPermission) return true;
  return hasServerAdminPermission(caller, requiredPermission, restrictedTab);
}

function matchesPushTarget(
  target: { uid: string; eligibility: SubscriptionEligibility },
  job: PushJob
): boolean {
  if (job.targetType === 'all') return true;
  if (job.targetType === 'user') return Boolean(job.targetUserId && target.uid === job.targetUserId);
  if (job.targetType === 'users' || job.targetType === 'tournament') {
    return Boolean(job.targetUserIds && job.targetUserIds.includes(target.uid));
  }
  if (job.targetType === 'group') {
    if (job.targetGroup === 'active') return target.eligibility.active;
    if (job.targetGroup === 'verified') return target.eligibility.verified;
    if (job.targetGroup === 'participants') return target.eligibility.participant;
    return true;
  }
  return false;
}

async function fetchTournamentParticipantUids(
  authToken: string,
  tournamentId: string
): Promise<string[]> {
  if (!authToken || !tournamentId || !/^[a-zA-Z0-9_-]{1,128}$/.test(tournamentId)) return [];
  const uids = new Set<string>();
  try {
    const resp = await fetch(
      `${getFirestoreRestDocsBase()}/tournaments/${encodeURIComponent(tournamentId)}/slots?pageSize=200`,
      { headers: { Authorization: `Bearer ${authToken}` } }
    );
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      documents?: Array<{ fields?: { userId?: { stringValue?: string } } }>;
    };
    for (const d of data.documents || []) {
      const uid = d.fields?.userId?.stringValue;
      if (uid) uids.add(uid);
    }
  } catch {
    // Non-blocking fallback
  }
  return Array.from(uids);
}

function readAndroidGoogleServicesMeta(): {
  present: boolean;
  projectId: string;
  projectNumber: string;
  packageNames: string[];
} {
  try {
    const gsPath = path.resolve(ROOT_DIR, 'android', 'app', 'google-services.json');
    if (!fs.existsSync(gsPath)) {
      return { present: false, projectId: '', projectNumber: '', packageNames: [] };
    }
    const raw = JSON.parse(fs.readFileSync(gsPath, 'utf8')) as {
      project_info?: { project_id?: string; project_number?: string };
      client?: Array<{ client_info?: { android_client_info?: { package_name?: string } } }>;
    };
    const packageNames = (raw.client || [])
      .map((c) => c?.client_info?.android_client_info?.package_name || '')
      .filter(Boolean);
    return {
      present: true,
      projectId: String(raw.project_info?.project_id || ''),
      projectNumber: String(raw.project_info?.project_number || ''),
      packageNames,
    };
  } catch {
    return { present: false, projectId: '', projectNumber: '', packageNames: [] };
  }
}

async function persistPushDeliveryLogToFirestore(
  authToken: string | undefined,
  entry: {
    notificationId: string;
    title?: string;
    channel: 'fcm' | 'web_push' | 'mixed';
    targetType: string;
    totalTargets: number;
    sent: number;
    failed: number;
    pruned: number;
    status: 'sent' | 'partial' | 'failed' | 'scheduled' | 'no_tokens';
    errorSummary?: string;
  }
): Promise<void> {
  if (!authToken) return;
  try {
    const logId = `plog_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const fields: Record<string, unknown> = {
      notificationId: { stringValue: entry.notificationId.slice(0, 128) },
      channel: { stringValue: entry.channel },
      targetType: { stringValue: entry.targetType.slice(0, 32) },
      totalTargets: { integerValue: String(Math.max(0, Math.floor(entry.totalTargets))) },
      sent: { integerValue: String(Math.max(0, Math.floor(entry.sent))) },
      failed: { integerValue: String(Math.max(0, Math.floor(entry.failed))) },
      pruned: { integerValue: String(Math.max(0, Math.floor(entry.pruned))) },
      status: { stringValue: entry.status },
      createdAtMs: { integerValue: String(Date.now()) },
      createdAt: { timestampValue: new Date().toISOString() },
    };
    if (entry.title) fields.title = { stringValue: entry.title.slice(0, 120) };
    if (entry.errorSummary) fields.errorSummary = { stringValue: entry.errorSummary.slice(0, 600) };
    await fetch(`${getFirestoreRestDocsBase()}/notificationDeliveryLogs?documentId=${encodeURIComponent(logId)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields }),
    });
  } catch {
    // Non-blocking audit persistence
  }
}

function getFirestoreRestDocsBase(): string {
  const dbId =
    firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId.trim()
      ? firebaseConfig.firestoreDatabaseId.trim()
      : '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents`;
}

async function fetchFirestorePushSubscriptions(
  authToken: string
): Promise<StoredPushSubscription[]> {
  if (!authToken) return [];
  const results: StoredPushSubscription[] = [];
  let pageToken = '';

  try {
    for (let page = 0; page < 4; page += 1) {
      const qs = new URLSearchParams({ pageSize: '250' });
      if (pageToken) qs.set('pageToken', pageToken);
      const res = await fetch(`${getFirestoreRestDocsBase()}/pushSubscriptions?${qs.toString()}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) break;
      const json = (await res.json()) as {
        documents?: Array<{
          fields?: Record<
            string,
            {
              stringValue?: string;
              booleanValue?: boolean;
              integerValue?: string;
              doubleValue?: number;
            }
          >;
        }>;
        nextPageToken?: string;
      };
      for (const docItem of json.documents || []) {
        const f = docItem.fields;
        if (!f) continue;
        const uid = f.uid?.stringValue || '';
        const endpoint = f.endpoint?.stringValue || '';
        const p256dh = f.p256dh?.stringValue || '';
        const authSecret = f.auth?.stringValue || '';
        const validSub = validatePushSubscription({
          endpoint,
          keys: { p256dh, auth: authSecret },
        });
        if (!uid || !validSub) continue;
        const endpointHash = f.endpointHash?.stringValue || hashEndpoint(validSub.endpoint);
        const updatedAtMs = Number(
          f.updatedAtMs?.integerValue || f.updatedAtMs?.doubleValue || 0
        );
        results.push({
          endpointHash,
          uid,
          subscription: validSub,
          eligibility: {
            active: f.active?.booleanValue !== false,
            verified: Boolean(f.verified?.booleanValue),
            participant: Boolean(f.participant?.booleanValue),
            importanceNotice: f.importanceNotice?.booleanValue !== false,
          },
          userAgent: String(f.userAgent?.stringValue || '').slice(0, 120),
          updatedAtMs: Number.isFinite(updatedAtMs) ? updatedAtMs : Date.now(),
        });
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }
  } catch {
    // Non-blocking fallback to in-memory/file subscriptions
  }

  return results;
}

async function fetchFirestoreFcmTokens(authToken: string): Promise<StoredFcmToken[]> {
  if (!authToken) return [];
  const results: StoredFcmToken[] = [];
  let pageToken = '';

  try {
    for (let page = 0; page < 4; page += 1) {
      const qs = new URLSearchParams({ pageSize: '250' });
      if (pageToken) qs.set('pageToken', pageToken);
      const res = await fetch(`${getFirestoreRestDocsBase()}/fcmTokens?${qs.toString()}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) break;
      const json = (await res.json()) as {
        documents?: Array<{
          fields?: Record<
            string,
            {
              stringValue?: string;
              booleanValue?: boolean;
              integerValue?: string;
              doubleValue?: number;
            }
          >;
        }>;
        nextPageToken?: string;
      };
      for (const docItem of json.documents || []) {
        const f = docItem.fields;
        if (!f) continue;
        const uid = f.uid?.stringValue || '';
        const token = (f.token?.stringValue || '').trim();
        if (!uid || token.length < 20 || token.length > 512) continue;
        const tokenHash = f.tokenHash?.stringValue || hashEndpoint(token);
        const updatedAtMs = Number(
          f.updatedAtMs?.integerValue || f.updatedAtMs?.doubleValue || 0
        );
        results.push({
          tokenHash,
          uid,
          token,
          platform: f.platform?.stringValue || 'android',
          eligibility: {
            active: f.active?.booleanValue !== false,
            verified: Boolean(f.verified?.booleanValue),
            participant: Boolean(f.participant?.booleanValue),
            importanceNotice: f.importanceNotice?.booleanValue !== false,
          },
          updatedAtMs: Number.isFinite(updatedAtMs) ? updatedAtMs : Date.now(),
        });
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }
  } catch {
    // Non-blocking fallback to local FCM token cache
  }

  return results;
}

async function deleteFirestorePushSubscription(
  authToken: string,
  endpointHash: string
): Promise<void> {
  if (!authToken || !/^[a-zA-Z0-9_-]{8,128}$/.test(endpointHash)) return;
  try {
    await fetch(
      `${getFirestoreRestDocsBase()}/pushSubscriptions/${encodeURIComponent(endpointHash)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      }
    );
  } catch {
    // Ignore prune failure
  }
}

async function deleteFirestoreFcmToken(authToken: string, tokenHash: string): Promise<void> {
  if (!authToken || !/^[a-zA-Z0-9_-]{8,128}$/.test(tokenHash)) return;
  try {
    await fetch(`${getFirestoreRestDocsBase()}/fcmTokens/${encodeURIComponent(tokenHash)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
  } catch {
    // Ignore prune failure
  }
}

function mergeSubscriptions(
  localList: StoredPushSubscription[],
  remoteList: StoredPushSubscription[]
): StoredPushSubscription[] {
  if (remoteList.length === 0) return localList;
  const byHash = new Map<string, StoredPushSubscription>();
  for (const item of localList) {
    byHash.set(item.endpointHash, item);
  }
  for (const item of remoteList) {
    const existing = byHash.get(item.endpointHash);
    if (!existing || item.updatedAtMs >= existing.updatedAtMs) {
      byHash.set(item.endpointHash, item);
    }
  }
  return Array.from(byHash.values());
}

function loadLocalFcmTokens(): StoredFcmToken[] {
  const raw = readJsonArray<{
    tokenHash?: string;
    uid?: string;
    token?: string;
    platform?: string;
    eligibility?: Partial<SubscriptionEligibility>;
    updatedAtMs?: number;
  }>(FCM_TOKENS_FILE);
  const normalized: StoredFcmToken[] = [];
  for (const item of raw) {
    const uid = typeof item?.uid === 'string' ? item.uid : '';
    const token = typeof item?.token === 'string' ? item.token.trim() : '';
    if (!uid || token.length < 20 || token.length > 512) continue;
    normalized.push({
      tokenHash: item.tokenHash || hashEndpoint(token),
      uid,
      token,
      platform: item.platform || 'android',
      eligibility: {
        active: item.eligibility?.active !== false,
        verified: Boolean(item.eligibility?.verified),
        participant: Boolean(item.eligibility?.participant),
        importanceNotice: item.eligibility?.importanceNotice !== false,
      },
      updatedAtMs: typeof item.updatedAtMs === 'number' ? item.updatedAtMs : Date.now(),
    });
  }
  return normalized;
}

function mergeFcmTokens(
  localList: StoredFcmToken[],
  remoteList: StoredFcmToken[]
): StoredFcmToken[] {
  const byHash = new Map<string, StoredFcmToken>();
  for (const item of localList) {
    byHash.set(item.tokenHash, item);
  }
  for (const item of remoteList) {
    const existing = byHash.get(item.tokenHash);
    if (!existing || item.updatedAtMs >= existing.updatedAtMs) {
      byHash.set(item.tokenHash, item);
    }
  }
  return Array.from(byHash.values()).slice(-2000);
}

function resolveAndroidChannelForCategory(category: string, priority?: 'normal' | 'urgent'): string {
  const c = (category || '').toLowerCase();
  if (priority === 'urgent' || c === 'important' || c === 'maintenance' || c === 'app_update') {
    return 'ag_battle_urgent';
  }
  if (c === 'payment') return 'ag_battle_payments';
  if (c === 'reward' || c === 'wallet' || c === 'coins') return 'ag_battle_rewards';
  if (c === 'tournament' || c === 'match_update') return 'ag_battle_tournaments';
  return 'ag_battle_alerts';
}

function resolveDestinationForCategory(url: string, category: string): string {
  const c = (category || '').toLowerCase();
  if (url.includes('dest=wallet') || c === 'reward' || c === 'payment' || c === 'coins') return 'wallet';
  if (url.includes('dest=contests') || c === 'tournament' || c === 'match_update') return 'contests';
  if (url.includes('dest=support')) return 'support';
  if (url.includes('dest=update') || c === 'app_update') return 'update';
  return 'announcements';
}

function sanitizeHttpsImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, 600);
  if (!trimmed) return undefined;
  if (/^https:\/\/[^\s]+$/i.test(trimmed)) return trimmed;
  return undefined;
}

async function dispatchPushJob(
  job: PushJob,
  authToken?: string
): Promise<{
  totalTargets: number;
  sent: number;
  failed: number;
  pruned: number;
  errors: PushDeliveryErrorEntry[];
}> {
  let pool = subscriptions;
  let fcmPool = loadLocalFcmTokens();
  if (authToken) {
    const [remoteSubs, remoteFcm] = await Promise.all([
      fetchFirestorePushSubscriptions(authToken),
      fetchFirestoreFcmTokens(authToken),
    ]);
    if (remoteSubs.length > 0) {
      pool = mergeSubscriptions(subscriptions, remoteSubs);
      subscriptions = pool;
      writeJsonArray(SUBS_FILE, subscriptions);
    }
    if (remoteFcm.length > 0) {
      fcmPool = mergeFcmTokens(fcmPool, remoteFcm);
      writeJsonArray(FCM_TOKENS_FILE, fcmPool);
    }
  }

  let effectiveJob = job;
  if (job.targetType === 'tournament' && job.targetTournamentId && authToken) {
    const participantUids = await fetchTournamentParticipantUids(authToken, job.targetTournamentId);
    effectiveJob = {
      ...job,
      targetUserIds: Array.from(new Set([...(job.targetUserIds || []), ...participantUids])),
    };
  }

  const webTargets = pool.filter((sub) => matchesPushTarget(sub, effectiveJob));
  const fcmTargets = fcmPool.filter((item) => matchesPushTarget(item, effectiveJob));
  const totalTargets = webTargets.length + fcmTargets.length;
  const notificationId = effectiveJob.notificationId || effectiveJob.id;
  if (totalTargets === 0) {
    const emptyStats = { totalTargets: 0, sent: 0, failed: 0, pruned: 0, errors: [] as PushDeliveryErrorEntry[] };
    recordDeliveryStat({
      notificationId,
      title: effectiveJob.title,
      targetType: effectiveJob.targetType,
      ...emptyStats,
      scheduled: false,
      updatedAtMs: Date.now(),
    });
    void persistPushDeliveryLogToFirestore(authToken, {
      notificationId,
      title: effectiveJob.title,
      channel: 'mixed',
      targetType: effectiveJob.targetType,
      totalTargets: 0,
      sent: 0,
      failed: 0,
      pruned: 0,
      status: 'no_tokens',
      errorSummary: 'No active FCM tokens or Web Push subscriptions matched this audience.',
    });
    return emptyStats;
  }

  // Keep payload well under Web Push 4078-byte encrypted limit
  const title = effectiveJob.title.slice(0, 120);
  const body = effectiveJob.message.slice(0, 1200);
  const destination = resolveDestinationForCategory(effectiveJob.url, effectiveJob.category);
  const channelId = resolveAndroidChannelForCategory(effectiveJob.category, effectiveJob.priority);
  const sentAtMsStr = String(Date.now());
  const imageUrl = sanitizeHttpsImageUrl(effectiveJob.imageUrl);

  const payloadJson = JSON.stringify({
    notification: {
      title,
      body,
      icon: effectiveJob.icon,
      badge: '/pwa-192x192.png',
      image: imageUrl,
      tag: notificationId,
    },
    data: {
      notificationId,
      category: effectiveJob.category,
      priority: effectiveJob.priority || 'normal',
      url: effectiveJob.url,
      destination,
      tournamentId: effectiveJob.tournamentId || effectiveJob.targetTournamentId || '',
      ticketId: effectiveJob.ticketId || '',
      imageUrl: imageUrl || '',
      tag: notificationId,
      title,
      body,
      sentAtMs: sentAtMsStr,
    },
  });

  let sent = 0;
  let failed = 0;
  const expiredHashes = new Set<string>();
  const expiredFcmHashes = new Set<string>();
  const errorMap = new Map<string, PushDeliveryErrorEntry>();
  const trackError = (platform: 'fcm' | 'web_push', code: string, message: string) => {
    const safeCode = (code || 'UNKNOWN').slice(0, 64);
    const key = `${platform}:${safeCode}`;
    const prev = errorMap.get(key);
    if (prev) {
      prev.count += 1;
    } else {
      errorMap.set(key, {
        platform,
        code: safeCode,
        message: (message || safeCode).slice(0, 160),
        count: 1,
      });
    }
  };

  const webBatchSize = 20;
  for (let i = 0; i < webTargets.length; i += webBatchSize) {
    const chunk = webTargets.slice(i, i + webBatchSize);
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
          trackError('web_push', statusCode ? `HTTP_${statusCode}` : 'WEB_PUSH_ERR', err instanceof Error ? err.message : 'Web push error');
          if (statusCode === 404 || statusCode === 410) {
            expiredHashes.add(item.endpointHash);
          }
        }
      })
    );
  }

  if (fcmTargets.length > 0) {
    const messaging = getMessaging(adminApp);
    const fcmBatchSize = 500;
    const isTransientFcmCode = (code: string) =>
      code === 'messaging/internal-error' ||
      code === 'messaging/server-unavailable' ||
      code === 'messaging/quota-exceeded';
    const isDeadFcmCode = (code: string) =>
      code === 'messaging/registration-token-not-registered' ||
      code === 'messaging/invalid-registration-token' ||
      code === 'messaging/mismatched-credential';

    const buildMulticastMessage = (tokens: string[]) => ({
      tokens,
      notification: {
        title,
        body,
        ...(imageUrl ? { imageUrl } : {}),
      },
      android: {
        priority: 'high' as const,
        ttl: 86400_000,
        notification: {
          channelId,
          icon: 'ic_stat_ag_battle',
          color: effectiveJob.priority === 'urgent' ? '#EF4444' : '#38BDF8',
          sound: 'default',
          defaultSound: true,
          priority: effectiveJob.priority === 'urgent' ? ('max' as const) : ('high' as const),
          visibility: 'public' as const,
          tag: notificationId,
          ...(imageUrl ? { imageUrl } : {}),
        },
      },
      data: {
        notificationId,
        tag: notificationId,
        category: effectiveJob.category,
        priority: effectiveJob.priority || 'normal',
        url: effectiveJob.url,
        destination,
        tournamentId: effectiveJob.tournamentId || effectiveJob.targetTournamentId || '',
        ticketId: effectiveJob.ticketId || '',
        imageUrl: imageUrl || '',
        title,
        body,
        sentAtMs: sentAtMsStr,
      },
    });

    for (let i = 0; i < fcmTargets.length; i += fcmBatchSize) {
      const chunk = fcmTargets.slice(i, i + fcmBatchSize);
      try {
        const batchResp = await messaging.sendEachForMulticast(
          buildMulticastMessage(chunk.map((item) => item.token))
        );
        const retryChunk: StoredFcmToken[] = [];
        batchResp.responses.forEach((resp, idx) => {
          if (resp.success) {
            sent += 1;
          } else if (resp.error) {
            const code = resp.error.code || 'messaging/unknown';
            if (isTransientFcmCode(code)) {
              retryChunk.push(chunk[idx]);
            } else {
              failed += 1;
              trackError('fcm', code, resp.error.message || code);
              if (isDeadFcmCode(code)) {
                expiredFcmHashes.add(chunk[idx].tokenHash);
              }
            }
          } else {
            failed += 1;
          }
        });

        if (retryChunk.length > 0) {
          await new Promise((r) => setTimeout(r, 400));
          const retryResp = await messaging.sendEachForMulticast(
            buildMulticastMessage(retryChunk.map((item) => item.token))
          );
          retryResp.responses.forEach((resp, idx) => {
            if (resp.success) {
              sent += 1;
            } else {
              failed += 1;
              const code = resp.error?.code || 'messaging/retry-failed';
              trackError('fcm', code, resp.error?.message || code);
              if (isDeadFcmCode(code)) {
                expiredFcmHashes.add(retryChunk[idx].tokenHash);
              }
            }
          });
        }
      } catch (err) {
        failed += chunk.length;
        trackError('fcm', 'FCM_BATCH_ERROR', err instanceof Error ? err.message : 'FCM batch dispatch failed');
      }
    }
  }

  if (expiredHashes.size > 0) {
    subscriptions = subscriptions.filter((s) => !expiredHashes.has(s.endpointHash));
    writeJsonArray(SUBS_FILE, subscriptions);
    if (authToken) {
      await Promise.allSettled(
        Array.from(expiredHashes).map((h) => deleteFirestorePushSubscription(authToken, h))
      );
    }
  }

  if (expiredFcmHashes.size > 0) {
    const cleanedFcm = fcmPool.filter((t) => !expiredFcmHashes.has(t.tokenHash));
    writeJsonArray(FCM_TOKENS_FILE, cleanedFcm);
    if (authToken) {
      await Promise.allSettled(
        Array.from(expiredFcmHashes).map((h) => deleteFirestoreFcmToken(authToken, h))
      );
    }
  }

  const errors = Array.from(errorMap.values());
  const pruned = expiredHashes.size + expiredFcmHashes.size;
  const result = {
    totalTargets,
    sent,
    failed,
    pruned,
    errors,
  };
  recordDeliveryStat({
    notificationId,
    title,
    targetType: effectiveJob.targetType,
    ...result,
    scheduled: false,
    updatedAtMs: Date.now(),
  });
  const channel: 'fcm' | 'web_push' | 'mixed' =
    fcmTargets.length > 0 && webTargets.length > 0
      ? 'mixed'
      : fcmTargets.length > 0
      ? 'fcm'
      : 'web_push';
  const status: 'sent' | 'partial' | 'failed' =
    sent > 0 && failed === 0 ? 'sent' : sent > 0 ? 'partial' : 'failed';
  const errorSummary = errors.map((e) => `${e.platform}:${e.code}(x${e.count})`).join('; ');
  void persistPushDeliveryLogToFirestore(authToken, {
    notificationId,
    title,
    channel,
    targetType: effectiveJob.targetType,
    totalTargets,
    sent,
    failed,
    pruned,
    status,
    errorSummary: errorSummary || undefined,
  });
  return result;
}

let runningScheduler = false;
async function processDueScheduledJobs(authToken?: string): Promise<number> {
  if (runningScheduler || scheduledJobs.length === 0) return 0;
  runningScheduler = true;
  let processed = 0;
  try {
    const now = Date.now();
    const due = scheduledJobs.filter((j) => (j.scheduledForMs || 0) <= now);
    if (due.length === 0) return 0;

    const remaining = scheduledJobs.filter((j) => (j.scheduledForMs || 0) > now);
    scheduledJobs = remaining;
    writeJsonArray(SCHEDULED_FILE, scheduledJobs);

    for (const job of due) {
      await dispatchPushJob(job, authToken).catch(() => {});
      processed += 1;
    }
  } finally {
    runningScheduler = false;
  }
  return processed;
}

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  app.disable('x-powered-by');
  // Trust reverse proxy (Nginx) so Secure; SameSite=None OAuth cookies work properly over X-Forwarded-Proto: https
  app.set('trust proxy', 1);
  app.use((req: Request, res: Response, next: NextFunction) => {
    applyApiSecurityHeaders(res);
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (req.path.startsWith('/api/')) {
      if (origin && isAllowedCorsOrigin(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Apk-Filename, X-Apk-Version, X-Recording-Id, X-Recording-Mime, X-AG-Publish-Signature'
        );
      }
      if (req.method === 'OPTIONS') {
        if (origin && !isAllowedCorsOrigin(origin)) {
          res.status(403).json({ error: 'Origin not allowed' });
          return;
        }
        res.status(204).end();
        return;
      }
      if (req.path !== '/api/health') {
        const fwd = String(req.headers['x-forwarded-for'] || '');
        const clientIp = (fwd.split(',')[0] || req.socket?.remoteAddress || 'unknown').trim().slice(0, 64);
        const isSensitiveRoute =
          req.path.startsWith('/api/admin/') ||
          req.path.startsWith('/api/webhooks/') ||
          req.path.startsWith('/api/admob/reward/') ||
          req.path === '/api/push/send' ||
          req.path === '/api/push/test-self';
        const limitResult = expressApiRateLimiter.check(
          `${isSensitiveRoute ? 'strict' : 'std'}:${clientIp}:${req.path.split('/').slice(0, 4).join('/')}`,
          isSensitiveRoute ? 45 : 240,
          60_000
        );
        res.setHeader('X-RateLimit-Remaining', String(limitResult.remaining));
        if (!limitResult.allowed) {
          res.setHeader('Retry-After', String(limitResult.retryAfterSec));
          res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
          return;
        }
      }
    }
    next();
  });

  // HMAC-verified webhook callback for GitHub Actions automated APK publishing
  app.post(
    '/api/webhooks/apk-publish',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req: Request, res: Response) => {
      const secret = String(process.env.APK_PUBLISH_WEBHOOK_SECRET || '').trim();
      if (!secret) {
        res.status(503).json({ error: 'APK_PUBLISH_WEBHOOK_SECRET is not configured on this server.' });
        return;
      }
      const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
      const sigHeader = String(req.headers['x-ag-publish-signature'] || '');
      if (!verifyHmacSha256Signature(rawBuf, sigHeader, secret)) {
        res.status(401).json({ error: 'Invalid webhook signature.' });
        return;
      }
      let payload: Partial<StoredApkPublishJob> & { jobId?: string; checksumUrl?: string; htmlUrl?: string } = {};
      try {
        payload = JSON.parse(rawBuf.toString('utf8'));
      } catch {
        res.status(400).json({ error: 'Invalid JSON payload.' });
        return;
      }
      const jobId = String(payload.jobId || payload.id || '').trim();
      const now = Date.now();
      const existing = readStoredApkPublishJobs().find((j) => j.id === jobId);
      const status = payload.status === 'published' ? 'published' : 'failed';
      const nextJob: StoredApkPublishJob = existing
        ? {
            ...existing,
            status,
            versionName: payload.versionName || existing.versionName,
            versionCode: payload.versionCode || existing.versionCode,
            packageName: payload.packageName || existing.packageName,
            sizeBytes: payload.sizeBytes || existing.sizeBytes,
            sha256: payload.sha256 || existing.sha256,
            signingCertSha256: payload.signingCertSha256 || existing.signingCertSha256,
            downloadUrl: payload.downloadUrl || existing.downloadUrl,
            githubReleaseUrl: payload.htmlUrl || payload.githubReleaseUrl || existing.githubReleaseUrl,
            vercelDeployTriggered: Boolean(payload.vercelDeployTriggered ?? existing.vercelDeployTriggered),
            updatedAtMs: now,
            steps: [
              ...(existing.steps || []),
              {
                step: 'github_actions_callback',
                status: (status === 'published' ? 'done' : 'failed') as StoredApkPublishJobStep['status'],
                detail:
                  status === 'published'
                    ? `Verified & published v${payload.versionName || ''} (#${payload.versionCode || ''})`
                    : 'GitHub Actions workflow failed verification or publish.',
                atMs: now,
              },
            ].slice(-25),
          }
        : {
            id: jobId || `job_gh_${now}`,
            action: 'github_actions_publish',
            status,
            versionName: payload.versionName,
            versionCode: payload.versionCode,
            packageName: payload.packageName,
            sizeBytes: payload.sizeBytes,
            sha256: payload.sha256,
            signingCertSha256: payload.signingCertSha256,
            downloadUrl: payload.downloadUrl,
            githubReleaseUrl: payload.htmlUrl || payload.githubReleaseUrl,
            vercelDeployTriggered: Boolean(payload.vercelDeployTriggered),
            steps: [
              {
                step: 'github_actions_callback',
                status: status === 'published' ? 'done' : 'failed',
                detail: `Webhook callback received (${status}).`,
                atMs: now,
              },
            ],
            createdByEmail: SUPER_ADMIN_EMAIL,
            createdAtMs: now,
            updatedAtMs: now,
          };
      upsertStoredApkPublishJob(nextJob);
      firestoreApkReleasesCache = null;
      githubReleaseCache.clear();
      res.json({ ok: true, jobId: nextJob.id, status: nextJob.status });
    }
  );

  app.use(express.json({ limit: '512kb' }));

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
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'notifications', 'push');
    if (!isAdmin) {
      res.status(403).json({ error: 'Administrator permission required for push notifications' });
      return;
    }
    const [remoteSubs, remoteFcm] = await Promise.all([
      fetchFirestorePushSubscriptions(authResult.token),
      fetchFirestoreFcmTokens(authResult.token),
    ]);
    if (remoteSubs.length > 0) {
      subscriptions = mergeSubscriptions(subscriptions, remoteSubs);
      writeJsonArray(SUBS_FILE, subscriptions);
    }
    const mergedFcm = mergeFcmTokens(loadLocalFcmTokens(), remoteFcm);
    if (remoteFcm.length > 0) {
      writeJsonArray(FCM_TOKENS_FILE, mergedFcm);
    }
    const statsById: Record<string, PushDeliveryStat> = {};
    for (const st of deliveryStats) {
      statsById[st.notificationId] = st;
    }
    const uniqueUids = new Set<string>([
      ...subscriptions.map((s) => s.uid),
      ...mergedFcm.map((f) => f.uid),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      activeDeviceCount: subscriptions.length + mergedFcm.length,
      fcmTokenCount: mergedFcm.length,
      webPushCount: subscriptions.length,
      scheduledCount: scheduledJobs.length,
      uniqueUsersCount: uniqueUids.size,
      statsById,
      deliveryLogs: [...deliveryStats].reverse().slice(0, 30),
      firebaseProjectId: firebaseConfig.projectId,
    });
  });

  app.get('/api/push/diagnostics', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'notifications', 'push');
    if (!isAdmin) {
      res.status(403).json({ error: 'Administrator permission required' });
      return;
    }
    const [remoteSubs, remoteFcm] = await Promise.all([
      fetchFirestorePushSubscriptions(authResult.token),
      fetchFirestoreFcmTokens(authResult.token),
    ]);
    const mergedFcm = mergeFcmTokens(loadLocalFcmTokens(), remoteFcm);
    const mergedSubs = remoteSubs.length > 0 ? mergeSubscriptions(subscriptions, remoteSubs) : subscriptions;
    const gs = readAndroidGoogleServicesMeta();
    const webProjectId = firebaseConfig.projectId || '';
    const webSenderId = firebaseConfig.messagingSenderId || '';
    const projectMismatch = gs.present && Boolean(gs.projectId) && gs.projectId !== webProjectId;
    const senderMismatch = gs.present && Boolean(gs.projectNumber) && Boolean(webSenderId) && gs.projectNumber !== webSenderId;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      webFirebaseProjectId: webProjectId,
      webMessagingSenderId: webSenderId,
      androidGoogleServicesPresent: gs.present,
      androidProjectId: gs.projectId,
      androidProjectNumber: gs.projectNumber,
      androidPackageNames: gs.packageNames,
      projectMismatch,
      senderMismatch,
      fcmConfigured: Boolean(adminApp),
      vapidConfigured: Boolean(vapidConfig?.publicKey && vapidConfig?.privateKey),
      activeFcmTokens: mergedFcm.length,
      activeWebPushSubs: mergedSubs.length,
      scheduledCount: scheduledJobs.length,
      recentErrors: deliveryStats
        .filter((s) => s.failed > 0 || (s.errors && s.errors.length > 0))
        .slice(-15)
        .reverse(),
    });
  });

  app.post('/api/push/process-scheduled', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'notifications', 'push');
    if (!isAdmin) {
      res.status(403).json({ error: 'Administrator permission required' });
      return;
    }
    const processed = await processDueScheduledJobs(authResult.token);
    res.json({ ok: true, processed, remainingScheduled: scheduledJobs.length });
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

  app.post('/api/push/fcm-register', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const platform =
      typeof req.body?.platform === 'string' ? req.body.platform.trim().slice(0, 32) : 'android';
    const rawHash =
      typeof req.body?.tokenHash === 'string' ? req.body.tokenHash.trim() : '';
    const tokenHash = /^[a-f0-9]{16,128}$/.test(rawHash) ? rawHash : hashEndpoint(token);
    const rawElig = (req.body?.eligibility || {}) as Partial<SubscriptionEligibility>;
    const elig: SubscriptionEligibility = {
      active: rawElig.active !== false,
      verified: Boolean(rawElig.verified),
      participant: Boolean(rawElig.participant),
      importanceNotice: rawElig.importanceNotice !== false,
    };

    const deviceId =
      typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim().slice(0, 128) : undefined;
    const appVersion =
      typeof req.body?.appVersion === 'string' ? req.body.appVersion.trim().slice(0, 40) : undefined;
    const senderId =
      typeof req.body?.senderId === 'string' ? req.body.senderId.trim().slice(0, 40) : undefined;

    if (!token || token.length < 20 || token.length > 512) {
      res.status(400).json({ error: 'Valid FCM device token is required' });
      return;
    }
    try {
      const existing = loadLocalFcmTokens().filter(
        (item) =>
          item.token !== token &&
          item.tokenHash !== tokenHash &&
          !(deviceId && item.uid === authResult.decoded.uid && item.deviceId === deviceId)
      );
      existing.push({
        tokenHash,
        uid: authResult.decoded.uid,
        token,
        platform,
        deviceId,
        appVersion,
        senderId,
        eligibility: elig,
        updatedAtMs: Date.now(),
      });
      writeJsonArray(FCM_TOKENS_FILE, existing.slice(-2000));
      res.json({ ok: true, tokenHash });
    } catch {
      res.status(500).json({ error: 'Failed to store FCM device token' });
    }
  });

  app.post('/api/push/test-self', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const rawDelay = Number(req.body?.delaySec);
    const delaySec = Number.isFinite(rawDelay) ? Math.max(1, Math.min(30, Math.floor(rawDelay))) : 5;
    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 120)
        : 'AG BATTLE Alert';
    const message =
      typeof req.body?.message === 'string' && req.body.message.trim()
        ? req.body.message.trim().slice(0, 500)
        : 'Notifications are active on this device.';

    const uid = authResult.decoded.uid;
    const [remoteSubs, remoteFcm] = await Promise.all([
      fetchFirestorePushSubscriptions(authResult.token),
      fetchFirestoreFcmTokens(authResult.token),
    ]);
    if (remoteSubs.length > 0) {
      subscriptions = mergeSubscriptions(subscriptions, remoteSubs);
      writeJsonArray(SUBS_FILE, subscriptions);
    }
    const mergedFcm = mergeFcmTokens(loadLocalFcmTokens(), remoteFcm);
    if (remoteFcm.length > 0) {
      writeJsonArray(FCM_TOKENS_FILE, mergedFcm);
    }

    const userTargetsCount =
      subscriptions.filter((s) => s.uid === uid).length +
      mergedFcm.filter((f) => f.uid === uid).length;
    if (userTargetsCount === 0) {
      res.status(400).json({ error: 'No active push subscription on this device yet. Enable Match Alerts first.' });
      return;
    }

    const job: PushJob = {
      id: `self_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      notificationId: `self_${Date.now()}`,
      title,
      message,
      category: 'tournament',
      targetType: 'user',
      targetUserId: uid,
      icon: '/pwa-192x192.png',
      url: '/?dest=contests',
      createdAtMs: Date.now(),
    };

    const authToken = authResult.token;
    setTimeout(() => {
      void dispatchPushJob(job, authToken).catch(() => {});
    }, delaySec * 1000);

    res.json({ ok: true, scheduled: true, totalTargets: userTargetsCount });
  });

  app.post('/api/push/send', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'notifications', 'push');
    if (!isAdmin) {
      res.status(403).json({ error: 'Administrator permission required to send push notifications' });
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
      targetTournamentId?: unknown;
      priority?: unknown;
      imageUrl?: unknown;
      tournamentId?: unknown;
      ticketId?: unknown;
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

    const allowedCategories = [
      'push', 'tournament', 'match_update', 'payment', 'coins',
      'reward', 'announcement', 'important', 'maintenance', 'app_update', 'personal',
    ];
    const category =
      typeof body.category === 'string' && allowedCategories.includes(body.category)
        ? body.category
        : 'push';

    const priority: 'normal' | 'urgent' = body.priority === 'urgent' ? 'urgent' : 'normal';

    const targetType =
      body.targetType === 'group' ||
      body.targetType === 'user' ||
      body.targetType === 'users' ||
      body.targetType === 'tournament'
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

    const targetTournamentId =
      typeof body.targetTournamentId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.targetTournamentId)
        ? body.targetTournamentId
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

    if (targetType === 'tournament' && !targetTournamentId && (!targetUserIds || targetUserIds.length === 0)) {
      res.status(400).json({ error: 'Valid targetTournamentId or targetUserIds required for tournament notification' });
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
      priority,
      targetType,
      targetGroup: targetType === 'group' ? targetGroup : undefined,
      targetUserId,
      targetUserIds: targetType === 'users' || targetType === 'tournament' ? targetUserIds : undefined,
      targetTournamentId,
      imageUrl: sanitizeHttpsImageUrl(body.imageUrl),
      tournamentId:
        typeof body.tournamentId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.tournamentId)
          ? body.tournamentId
          : targetTournamentId,
      ticketId:
        typeof body.ticketId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.ticketId)
          ? body.ticketId
          : undefined,
      icon: sanitizeNotificationIcon(body.icon),
      url: sanitizeRelativeUrl(body.url),
      scheduledForMs,
      createdAtMs: Date.now(),
    };

    if (scheduledForMs && scheduledForMs > Date.now() + 5000) {
      scheduledJobs.push(job);
      writeJsonArray(SCHEDULED_FILE, scheduledJobs);
      const mergedFcm = loadLocalFcmTokens();
      const plannedTargets =
        subscriptions.filter((sub) => matchesPushTarget(sub, job)).length +
        mergedFcm.filter((f) => matchesPushTarget(f, job)).length;
      recordDeliveryStat({
        notificationId: job.notificationId,
        title: job.title,
        targetType: job.targetType,
        totalTargets: plannedTargets,
        sent: 0,
        failed: 0,
        pruned: 0,
        scheduled: true,
        scheduledForMs,
        updatedAtMs: Date.now(),
      });
      void persistPushDeliveryLogToFirestore(authResult.token, {
        notificationId: job.notificationId,
        title: job.title,
        channel: 'mixed',
        targetType: job.targetType,
        totalTargets: plannedTargets,
        sent: 0,
        failed: 0,
        pruned: 0,
        status: 'scheduled',
      });
      res.json({ ok: true, scheduled: true, scheduledForMs, totalTargets: plannedTargets });
      return;
    }

    const stats = await dispatchPushJob(job, authResult.token);
    res.json({ ok: true, scheduled: false, ...stats });
  });

  const SUPPORT_ADMIN_UIDS_FILE = path.resolve(DATA_DIR, 'support_admin_uids.json');
  let cachedOwnerUid = '';
  const loadCachedSupportAdminUids = (): string[] =>
    readJsonArray<string>(SUPPORT_ADMIN_UIDS_FILE).filter((u) => typeof u === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(u));
  const rememberSupportAdminUid = (uid: string) => {
    if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return;
    const prev = loadCachedSupportAdminUids();
    if (!prev.includes(uid)) {
      writeJsonArray(SUPPORT_ADMIN_UIDS_FILE, [...prev, uid].slice(-100));
    }
  };

  app.post('/api/support/notify', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const body = (req.body || {}) as {
      type?: unknown;
      ticketId?: unknown;
      ticketNumber?: unknown;
      title?: unknown;
      message?: unknown;
      assignedAdminUid?: unknown;
    };

    const type =
      body.type === 'user_new_ticket' ||
      body.type === 'user_message' ||
      body.type === 'admin_reply' ||
      body.type === 'status_update' ||
      body.type === 'ticket_assigned'
        ? body.type
        : null;
    const ticketId =
      typeof body.ticketId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.ticketId.trim())
        ? body.ticketId.trim()
        : '';
    if (!type || !ticketId) {
      res.status(400).json({ error: 'Valid support notify type and ticketId are required' });
      return;
    }

    try {
      const ticketResp = await fetch(
        `${getFirestoreRestDocsBase()}/supportTickets/${encodeURIComponent(ticketId)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${authResult.token}` },
        }
      );
      if (!ticketResp.ok) {
        res.status(ticketResp.status === 404 ? 404 : 403).json({ error: 'Support ticket not found or inaccessible' });
        return;
      }
      const ticketJson = (await ticketResp.json()) as {
        fields?: Record<string, { stringValue?: string }>;
      };
      const fields = ticketJson.fields || {};
      const ticketUserId = fields.userId?.stringValue || '';
      const ticketCode =
        (typeof body.ticketNumber === 'string' && body.ticketNumber.trim()) ||
        fields.ticketNumber?.stringValue ||
        ticketId.slice(0, 8).toUpperCase();
      const ticketSubject = fields.subject?.stringValue || 'Support Request';
      const ticketAssignedUid = fields.assignedAdminUid?.stringValue || '';
      const deepLinkUrl = `/?dest=support&ticketId=${encodeURIComponent(ticketId)}`;
      const customMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 400) : '';
      const customTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';

      if (type === 'user_new_ticket' || type === 'user_message') {
        if (!ticketUserId || ticketUserId !== authResult.decoded.uid) {
          res.status(403).json({ error: 'Only ticket owner can trigger user support alerts' });
          return;
        }
        const adminUidSet = new Set<string>([
          SUPER_ADMIN_UID,
          'YQyQTr6i04dKU2UritZ22N9GgM13',
          'c43b705a-c773-4497-b0db-c965bccfb95b',
          ...loadCachedSupportAdminUids(),
        ]);
        if (ticketAssignedUid) adminUidSet.add(ticketAssignedUid);
        if (!cachedOwnerUid) {
          const ownerRec = await adminAuth.getUserByEmail(SUPER_ADMIN_EMAIL).catch(() => null);
          if (ownerRec?.uid) cachedOwnerUid = ownerRec.uid;
        }
        if (cachedOwnerUid) adminUidSet.add(cachedOwnerUid);

        // Include currently online agents listed in support_presence/global
        try {
          const presResp = await fetch(`${getFirestoreRestDocsBase()}/support_presence/global`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${authResult.token}` },
          });
          if (presResp.ok) {
            const presJson = (await presResp.json()) as {
              fields?: {
                activeAgents?: {
                  arrayValue?: {
                    values?: Array<{
                      mapValue?: { fields?: { uid?: { stringValue?: string } } };
                    }>;
                  };
                };
              };
            };
            for (const item of presJson.fields?.activeAgents?.arrayValue?.values || []) {
              const agentUid = item.mapValue?.fields?.uid?.stringValue;
              if (agentUid) adminUidSet.add(agentUid);
            }
          }
        } catch {
          // Optional presence lookup
        }

        const adminUids = Array.from(adminUidSet).filter((u) => u && u !== authResult.decoded.uid);
        const title =
          customTitle ||
          (type === 'user_new_ticket'
            ? `New Ticket ${ticketCode}`
            : `New Message · ${ticketCode}`);
        const message = customMessage || ticketSubject;
        const job: PushJob = {
          id: `sup_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          notificationId: `sup_${ticketId}_${Date.now()}`,
          title,
          message,
          category: 'personal',
          targetType: 'users',
          targetUserIds: adminUids,
          icon: '/pwa-192x192.png',
          url: deepLinkUrl,
          createdAtMs: Date.now(),
        };
        const stats = await dispatchPushJob(job, authResult.token);
        res.json({ ok: true, ...stats });
        return;
      }

      const isSupportAdmin = await isAuthorizedAdminCaller(
        authResult.token,
        authResult.decoded,
        'support',
        'support'
      );
      if (!isSupportAdmin) {
        res.status(403).json({ error: 'Support staff authorization required' });
        return;
      }
      rememberSupportAdminUid(authResult.decoded.uid);

      const targetUid =
        type === 'ticket_assigned' &&
        typeof body.assignedAdminUid === 'string' &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(body.assignedAdminUid.trim())
          ? body.assignedAdminUid.trim()
          : ticketUserId;
      if (!targetUid) {
        res.status(400).json({ error: 'Target recipient UID missing' });
        return;
      }

      const title = customTitle || 'AG BATTLE Support';
      const defaultMsg =
        type === 'ticket_assigned'
          ? `Ticket ${ticketCode} has been assigned to you: ${ticketSubject}`
          : type === 'status_update'
          ? `Update on ticket ${ticketCode}: ${customMessage || 'Status updated.'}`
          : `Our support team has replied to your ticket ${ticketCode}.`;
      const job: PushJob = {
        id: `sup_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        notificationId: `sup_${ticketId}_${Date.now()}`,
        title,
        message: customMessage && type === 'admin_reply' ? `Our support team has replied to your ticket ${ticketCode}: ${customMessage}` : defaultMsg,
        category: 'personal',
        targetType: 'user',
        targetUserId: targetUid,
        icon: '/pwa-192x192.png',
        url: deepLinkUrl,
        createdAtMs: Date.now(),
      };
      const stats = await dispatchPushJob(job, authResult.token);
      res.json({ ok: true, ...stats });
    } catch {
      res.status(500).json({ error: 'Could not dispatch support push alert' });
    }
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

  // ==================== AUTHENTICATED WEBRTC CAMERA SIGNALING RELAY ====================
  type ServerCameraSharingStatus =
    | 'Sharing Active'
    | 'Sharing Stopped'
    | 'Permission Denied'
    | 'Device Offline'
    | 'Stream Disconnected';

  interface CameraSessionSummary {
    uid: string;
    username: string;
    cameraType: 'front' | 'back' | 'screen';
    sharingStatus: ServerCameraSharingStatus;
    connectionStatus: 'Connected' | 'Disconnected';
    active: boolean;
    startedAtMs: number;
    lastConnectedAtMs: number;
  }

  interface CameraPublisherPeer extends CameraSessionSummary {
    transport: 'ws' | 'http';
    sessionId: string;
    ws: WebSocket | null;
    isAlive: boolean;
    lastHttpPollMs: number;
    pendingMessages: unknown[];
    pollWaiter?: () => void;
  }

  interface CameraViewerPeer {
    viewerId: string;
    uid: string;
    transport: 'ws' | 'http';
    ws: WebSocket | null;
    isAlive: boolean;
    lastHttpPollMs: number;
    pendingMessages: unknown[];
    pollWaiter?: () => void;
  }

  const cameraPublishers = new Map<string, CameraPublisherPeer>();
  const cameraSessionHistory = new Map<string, CameraSessionSummary>();
  const cameraViewers = new Map<string, CameraViewerPeer>();

  const serializeCameraSummary = (s: CameraSessionSummary): CameraSessionSummary => ({
    uid: s.uid,
    username: s.username,
    cameraType: s.cameraType,
    sharingStatus: s.sharingStatus,
    connectionStatus: s.connectionStatus,
    active: s.active,
    startedAtMs: s.startedAtMs,
    lastConnectedAtMs: s.lastConnectedAtMs,
  });

  const sendWsJson = (ws: WebSocket | null, payload: unknown) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // Ignore transient send errors on closing sockets
      }
    }
  };

  const enqueueHttpMessage = (
    target: { pendingMessages: unknown[]; pollWaiter?: () => void },
    payload: unknown
  ) => {
    if (target.pendingMessages.length >= 250) {
      target.pendingMessages.shift();
    }
    target.pendingMessages.push(payload);
    if (target.pollWaiter) {
      const wake = target.pollWaiter;
      target.pollWaiter = undefined;
      wake();
    }
  };

  const deliverToPublisher = (pub: CameraPublisherPeer | undefined, payload: unknown) => {
    if (!pub) return;
    if (pub.transport === 'ws' && pub.ws && pub.ws.readyState === WebSocket.OPEN) {
      sendWsJson(pub.ws, payload);
      return;
    }
    if (pub.transport === 'http') {
      enqueueHttpMessage(pub, payload);
    }
  };

  const deliverToViewer = (viewer: CameraViewerPeer | undefined, payload: unknown) => {
    if (!viewer) return;
    if (viewer.transport === 'ws' && viewer.ws && viewer.ws.readyState === WebSocket.OPEN) {
      sendWsJson(viewer.ws, payload);
      return;
    }
    if (viewer.transport === 'http') {
      enqueueHttpMessage(viewer, payload);
    }
  };

  const broadcastToCameraAdmins = (payload: unknown) => {
    cameraViewers.forEach((viewer) => {
      deliverToViewer(viewer, payload);
    });
  };

  const closePreviousPublisher = (uid: string, activeSessionId?: string) => {
    const prevPub = cameraPublishers.get(uid);
    if (!prevPub) return;
    if (activeSessionId && prevPub.sessionId === activeSessionId) return;
    if (prevPub.transport === 'ws' && prevPub.ws) {
      try {
        prevPub.ws.close(4000, 'Replaced by new stream');
      } catch {
        // Ignore
      }
    } else if (prevPub.pollWaiter) {
      const wake = prevPub.pollWaiter;
      prevPub.pollWaiter = undefined;
      wake();
    }
  };

  app.get('/api/camera/sessions', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'screen_share_view', 'camera');
    if (!isAdmin) {
      res.status(403).json({ error: 'Camera & screen monitoring permission required' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      sessions: Array.from(cameraSessionHistory.values()).map(serializeCameraSummary),
      serverTimeMs: Date.now(),
    });
  });

  // HTTPS Signaling Fallback Endpoints (ensures Android WebView / PWA / Cloud Run proxies connect reliably)
  app.post('/api/camera/http/publisher/start', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const uid = authResult.decoded.uid;
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
      res.status(400).json({ error: 'Invalid UID' });
      return;
    }

    const body = (req.body || {}) as { username?: unknown; cameraType?: unknown };
    const username =
      typeof body.username === 'string' && body.username.trim()
        ? body.username.trim().slice(0, 60)
        : 'Player';
    const cameraType: 'front' | 'back' | 'screen' =
      body.cameraType === 'screen' ? 'screen' : body.cameraType === 'back' ? 'back' : 'front';

    closePreviousPublisher(uid);

    const sessionId = `http_pub_${crypto.randomBytes(8).toString('hex')}`;
    const nowMs = Date.now();
    const summary: CameraSessionSummary = {
      uid,
      username,
      cameraType,
      sharingStatus: 'Sharing Active',
      connectionStatus: 'Connected',
      active: true,
      startedAtMs: nowMs,
      lastConnectedAtMs: nowMs,
    };

    cameraPublishers.set(uid, {
      ...summary,
      transport: 'http',
      sessionId,
      ws: null,
      isAlive: true,
      lastHttpPollMs: nowMs,
      pendingMessages: [],
    });
    cameraSessionHistory.set(uid, summary);
    broadcastToCameraAdmins({ type: 'viewer:session_update', session: summary });

    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, uid, sessionId, transport: 'http' });
  });

  app.get('/api/camera/http/publisher/poll', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const uid = authResult.decoded.uid;
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim() : '';
    const pub = cameraPublishers.get(uid);
    if (!pub || pub.transport !== 'http' || !sessionId || pub.sessionId !== sessionId) {
      res.status(409).json({ ok: false, active: false, reason: 'Session closed or replaced' });
      return;
    }

    pub.isAlive = true;
    pub.lastHttpPollMs = Date.now();

    if (pub.pendingMessages.length > 0) {
      const messages = pub.pendingMessages.splice(0, pub.pendingMessages.length);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, active: true, messages });
      return;
    }

    await new Promise<void>((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(waitTimer);
        req.off('close', onReqClose);
        if (pub.pollWaiter === done) {
          pub.pollWaiter = undefined;
        }
        resolve();
      };
      const onReqClose = () => done();
      const waitTimer = setTimeout(done, 10_000);
      if (pub.pollWaiter) {
        const prevWake = pub.pollWaiter;
        pub.pollWaiter = undefined;
        prevWake();
      }
      pub.pollWaiter = done;
      req.on('close', onReqClose);
    });

    const currentPub = cameraPublishers.get(uid);
    if (!currentPub || currentPub.transport !== 'http' || currentPub.sessionId !== sessionId) {
      if (!res.writableEnded) {
        res.status(409).json({ ok: false, active: false, reason: 'Session closed or replaced' });
      }
      return;
    }
    currentPub.isAlive = true;
    currentPub.lastHttpPollMs = Date.now();
    const messages = currentPub.pendingMessages.splice(0, currentPub.pendingMessages.length);
    if (!res.writableEnded) {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, active: true, messages });
    }
  });

  app.post('/api/camera/http/publisher/signal', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const uid = authResult.decoded.uid;
    const body = (req.body || {}) as Record<string, unknown>;
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const msgType = typeof body.type === 'string' ? body.type : '';
    const pub = cameraPublishers.get(uid);

    if (msgType === 'publisher:stop') {
      if (pub && pub.sessionId === sessionId) {
        cameraPublishers.delete(uid);
        if (pub.pollWaiter) {
          const wake = pub.pollWaiter;
          pub.pollWaiter = undefined;
          wake();
        }
      }
      const reason = body.reason;
      const nextStatus: ServerCameraSharingStatus =
        reason === 'permission_denied'
          ? 'Permission Denied'
          : reason === 'offline'
          ? 'Device Offline'
          : 'Sharing Stopped';
      const prevHist = cameraSessionHistory.get(uid);
      const summary: CameraSessionSummary = {
        uid,
        username: pub?.username || prevHist?.username || 'Player',
        cameraType: pub?.cameraType || prevHist?.cameraType || 'front',
        sharingStatus: nextStatus,
        connectionStatus: 'Disconnected',
        active: false,
        startedAtMs: pub?.startedAtMs || prevHist?.startedAtMs || Date.now(),
        lastConnectedAtMs: Date.now(),
      };
      cameraSessionHistory.set(uid, summary);
      broadcastToCameraAdmins({ type: 'viewer:session_update', session: summary });
      res.json({ ok: true });
      return;
    }

    if (!pub || pub.transport !== 'http' || pub.sessionId !== sessionId) {
      res.status(409).json({ error: 'Publisher session inactive' });
      return;
    }
    pub.isAlive = true;
    pub.lastHttpPollMs = Date.now();

    if (msgType === 'publisher:update_type') {
      pub.cameraType =
        body.cameraType === 'screen' ? 'screen' : body.cameraType === 'back' ? 'back' : 'front';
      pub.lastConnectedAtMs = Date.now();
      const summary = serializeCameraSummary(pub);
      cameraSessionHistory.set(uid, summary);
      broadcastToCameraAdmins({ type: 'viewer:session_update', session: summary });
      res.json({ ok: true });
      return;
    }

    if (msgType === 'signal:offer' || msgType === 'signal:ice') {
      const targetViewerId = typeof body.targetViewerId === 'string' ? body.targetViewerId : '';
      const viewer = cameraViewers.get(targetViewerId);
      if (viewer) {
        deliverToViewer(viewer, {
          type: msgType,
          fromUid: uid,
          sdp: msgType === 'signal:offer' ? body.sdp : undefined,
          candidate: msgType === 'signal:ice' ? body.candidate : undefined,
        });
      }
      res.json({ ok: true });
      return;
    }

    res.status(400).json({ error: 'Unsupported publisher signal message' });
  });

  app.post('/api/camera/http/viewer/connect', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'screen_share_view', 'camera');
    if (!isAdmin) {
      res.status(403).json({ error: 'Camera & screen monitoring permission required' });
      return;
    }
    const viewerId = `adm_http_${authResult.decoded.uid}_${crypto.randomBytes(5).toString('hex')}`;
    const nowMs = Date.now();
    cameraViewers.set(viewerId, {
      viewerId,
      uid: authResult.decoded.uid,
      transport: 'http',
      ws: null,
      isAlive: true,
      lastHttpPollMs: nowMs,
      pendingMessages: [],
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      viewerId,
      transport: 'http',
      sessions: Array.from(cameraSessionHistory.values()).map(serializeCameraSummary),
    });
  });

  app.get('/api/camera/http/viewer/poll', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'screen_share_view', 'camera');
    if (!isAdmin) {
      res.status(403).json({ error: 'Camera & screen monitoring permission required' });
      return;
    }
    const viewerId = typeof req.query.viewerId === 'string' ? req.query.viewerId.trim() : '';
    const viewer = cameraViewers.get(viewerId);
    if (!viewer || viewer.transport !== 'http' || viewer.uid !== authResult.decoded.uid) {
      res.status(409).json({ ok: false, active: false, reason: 'Viewer session expired' });
      return;
    }

    viewer.isAlive = true;
    viewer.lastHttpPollMs = Date.now();

    if (viewer.pendingMessages.length > 0) {
      const messages = viewer.pendingMessages.splice(0, viewer.pendingMessages.length);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, active: true, messages });
      return;
    }

    await new Promise<void>((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(waitTimer);
        req.off('close', onReqClose);
        if (viewer.pollWaiter === done) {
          viewer.pollWaiter = undefined;
        }
        resolve();
      };
      const onReqClose = () => done();
      const waitTimer = setTimeout(done, 10_000);
      if (viewer.pollWaiter) {
        const prevWake = viewer.pollWaiter;
        viewer.pollWaiter = undefined;
        prevWake();
      }
      viewer.pollWaiter = done;
      req.on('close', onReqClose);
    });

    const currentViewer = cameraViewers.get(viewerId);
    if (!currentViewer || currentViewer.transport !== 'http') {
      if (!res.writableEnded) {
        res.status(409).json({ ok: false, active: false, reason: 'Viewer session closed' });
      }
      return;
    }
    currentViewer.isAlive = true;
    currentViewer.lastHttpPollMs = Date.now();
    const messages = currentViewer.pendingMessages.splice(0, currentViewer.pendingMessages.length);
    if (!res.writableEnded) {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, active: true, messages });
    }
  });

  app.post('/api/camera/http/viewer/signal', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'screen_share_view', 'camera');
    if (!isAdmin) {
      res.status(403).json({ error: 'Camera & screen monitoring permission required' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const viewerId = typeof body.viewerId === 'string' ? body.viewerId.trim() : '';
    const msgType = typeof body.type === 'string' ? body.type : '';
    const viewer = cameraViewers.get(viewerId);

    if (msgType === 'viewer:disconnect') {
      if (viewer && viewer.uid === authResult.decoded.uid) {
        cameraViewers.delete(viewerId);
        if (viewer.pollWaiter) {
          const wake = viewer.pollWaiter;
          viewer.pollWaiter = undefined;
          wake();
        }
        cameraPublishers.forEach((pub) => {
          deliverToPublisher(pub, { type: 'publisher:viewer_left', viewerId });
        });
      }
      res.json({ ok: true });
      return;
    }

    if (!viewer || viewer.transport !== 'http' || viewer.uid !== authResult.decoded.uid) {
      res.status(409).json({ error: 'Viewer session inactive' });
      return;
    }
    viewer.isAlive = true;
    viewer.lastHttpPollMs = Date.now();

    const targetUid = typeof body.targetUid === 'string' ? body.targetUid : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: 'Invalid targetUid' });
      return;
    }
    const pub = cameraPublishers.get(targetUid);

    if (msgType === 'viewer:watch') {
      if (!pub || !pub.active) {
        deliverToViewer(viewer, {
          type: 'viewer:unavailable',
          targetUid,
          session: cameraSessionHistory.get(targetUid) || null,
        });
        res.json({ ok: true, unavailable: true });
        return;
      }
      deliverToPublisher(pub, { type: 'publisher:viewer_joined', viewerId });
      res.json({ ok: true });
      return;
    }

    if (msgType === 'viewer:unwatch') {
      if (pub) {
        deliverToPublisher(pub, { type: 'publisher:viewer_left', viewerId });
      }
      res.json({ ok: true });
      return;
    }

    if (msgType === 'signal:answer' || msgType === 'signal:ice') {
      if (pub && pub.active) {
        deliverToPublisher(pub, {
          type: msgType,
          viewerId,
          sdp: msgType === 'signal:answer' ? body.sdp : undefined,
          candidate: msgType === 'signal:ice' ? body.candidate : undefined,
        });
      }
      res.json({ ok: true });
      return;
    }

    res.status(400).json({ error: 'Unsupported viewer signal message' });
  });

  const cameraWss = new WebSocketServer({
    noServer: true,
    maxPayload: 256 * 1024,
  });

  httpServer.on('upgrade', (request, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(request.url || '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname === '/api/camera/ws') {
      cameraWss.handleUpgrade(request, socket, head, (ws) => {
        cameraWss.emit('connection', ws, request);
      });
      return;
    }
    if (process.env.DISABLE_HMR === 'true') {
      socket.destroy();
    }
  });

  const cameraHeartbeatTimer = setInterval(() => {
    const now = Date.now();
    cameraPublishers.forEach((pub, uid) => {
      if (pub.transport === 'http') {
        if (now - pub.lastHttpPollMs > 30_000) {
          cameraPublishers.delete(uid);
          if (pub.pollWaiter) {
            const wake = pub.pollWaiter;
            pub.pollWaiter = undefined;
            wake();
          }
          const closedSummary: CameraSessionSummary = {
            uid: pub.uid,
            username: pub.username,
            cameraType: pub.cameraType,
            sharingStatus: 'Device Offline',
            connectionStatus: 'Disconnected',
            active: false,
            startedAtMs: pub.startedAtMs,
            lastConnectedAtMs: now,
          };
          cameraSessionHistory.set(uid, closedSummary);
          broadcastToCameraAdmins({ type: 'viewer:session_update', session: closedSummary });
        }
        return;
      }

      if (!pub.isAlive) {
        pub.ws?.terminate();
        cameraPublishers.delete(uid);
        const closedSummary: CameraSessionSummary = {
          uid: pub.uid,
          username: pub.username,
          cameraType: pub.cameraType,
          sharingStatus: 'Device Offline',
          connectionStatus: 'Disconnected',
          active: false,
          startedAtMs: pub.startedAtMs,
          lastConnectedAtMs: now,
        };
        cameraSessionHistory.set(uid, closedSummary);
        broadcastToCameraAdmins({ type: 'viewer:session_update', session: closedSummary });
        return;
      }
      pub.isAlive = false;
      try {
        pub.ws?.ping();
      } catch {
        // Ignore ping errors
      }
    });

    cameraViewers.forEach((viewer, viewerId) => {
      if (viewer.transport === 'http') {
        if (now - viewer.lastHttpPollMs > 30_000) {
          cameraViewers.delete(viewerId);
          if (viewer.pollWaiter) {
            const wake = viewer.pollWaiter;
            viewer.pollWaiter = undefined;
            wake();
          }
          cameraPublishers.forEach((pub) => {
            deliverToPublisher(pub, { type: 'publisher:viewer_left', viewerId });
          });
        }
        return;
      }

      if (!viewer.isAlive) {
        viewer.ws?.terminate();
        cameraViewers.delete(viewerId);
        return;
      }
      viewer.isAlive = false;
      try {
        viewer.ws?.ping();
      } catch {
        // Ignore ping errors
      }
    });
  }, 15_000);

  cameraWss.on('close', () => {
    clearInterval(cameraHeartbeatTimer);
  });

  cameraWss.on('connection', (ws: WebSocket) => {
    let authedRole: 'publisher' | 'viewer' | null = null;
    let authedUid = '';
    let viewerId = '';
    let isAlive = true;

    const authTimeout = setTimeout(() => {
      if (!authedRole) {
        try {
          ws.close(4001, 'Authentication timeout');
        } catch {
          // Ignore close errors
        }
      }
    }, 8000);

    ws.on('pong', () => {
      isAlive = true;
      if (authedRole === 'publisher') {
        const pub = cameraPublishers.get(authedUid);
        if (pub && pub.ws === ws) pub.isAlive = true;
      } else if (authedRole === 'viewer') {
        const v = cameraViewers.get(viewerId);
        if (v && v.ws === ws) v.isAlive = true;
      }
    });

    ws.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(rawData)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'ping') {
        sendWsJson(ws, { type: 'pong', serverTimeMs: Date.now() });
        return;
      }

      if (msg.type === 'auth') {
        if (authedRole) return;
        const token = typeof msg.token === 'string' ? msg.token.trim() : '';
        const role = msg.role === 'viewer' ? 'viewer' : msg.role === 'publisher' ? 'publisher' : null;
        if (!token || !role) {
          ws.close(4002, 'Invalid auth payload');
          return;
        }
        void (async () => {
          try {
            const decoded = await adminAuth.verifyIdToken(token);
            if (!/^[a-zA-Z0-9_-]{1,128}$/.test(decoded.uid)) {
              ws.close(4003, 'Invalid UID');
              return;
            }
            if (role === 'viewer') {
              const allowedAdmin = await isAuthorizedAdminCaller(token, decoded, 'screen_share_view', 'camera');
              if (!allowedAdmin) {
                ws.close(4003, 'Camera monitoring permission required');
                return;
              }
              clearTimeout(authTimeout);
              authedRole = 'viewer';
              authedUid = decoded.uid;
              viewerId = `adm_${decoded.uid}_${crypto.randomBytes(4).toString('hex')}`;
              cameraViewers.set(viewerId, {
                viewerId,
                uid: decoded.uid,
                transport: 'ws',
                ws,
                isAlive,
                lastHttpPollMs: Date.now(),
                pendingMessages: [],
              });
              sendWsJson(ws, {
                type: 'auth:ok',
                role: 'viewer',
                viewerId,
                sessions: Array.from(cameraSessionHistory.values()).map(serializeCameraSummary),
              });
              return;
            }

            clearTimeout(authTimeout);
            authedRole = 'publisher';
            authedUid = decoded.uid;
            sendWsJson(ws, { type: 'auth:ok', role: 'publisher', uid: decoded.uid });
          } catch {
            try {
              ws.close(4003, 'Authentication failed');
            } catch {
              // Ignore
            }
          }
        })();
        return;
      }

      if (!authedRole || !authedUid) {
        return;
      }

      if (authedRole === 'publisher') {
        if (msg.type === 'publisher:start') {
          const prevPub = cameraPublishers.get(authedUid);
          if (prevPub && prevPub.ws !== ws) {
            closePreviousPublisher(authedUid);
          }
          const username =
            typeof msg.username === 'string' && msg.username.trim()
              ? msg.username.trim().slice(0, 60)
              : 'Player';
          const normalizeCameraType = (v: unknown): 'front' | 'back' | 'screen' =>
            v === 'screen' ? 'screen' : v === 'back' ? 'back' : 'front';
          const cameraType = normalizeCameraType(msg.cameraType);
          const nowMs = Date.now();
          const summary: CameraSessionSummary = {
            uid: authedUid,
            username,
            cameraType,
            sharingStatus: 'Sharing Active',
            connectionStatus: 'Connected',
            active: true,
            startedAtMs: nowMs,
            lastConnectedAtMs: nowMs,
          };
          cameraPublishers.set(authedUid, {
            ...summary,
            transport: 'ws',
            sessionId: `ws_pub_${authedUid}`,
            ws,
            isAlive: true,
            lastHttpPollMs: nowMs,
            pendingMessages: [],
          });
          cameraSessionHistory.set(authedUid, summary);
          broadcastToCameraAdmins({ type: 'viewer:session_update', session: summary });
          return;
        }

        if (msg.type === 'publisher:update_type') {
          const pub = cameraPublishers.get(authedUid);
          if (!pub || pub.ws !== ws) return;
          pub.cameraType =
            msg.cameraType === 'screen' ? 'screen' : msg.cameraType === 'back' ? 'back' : 'front';
          pub.lastConnectedAtMs = Date.now();
          const summary = serializeCameraSummary(pub);
          cameraSessionHistory.set(authedUid, summary);
          broadcastToCameraAdmins({ type: 'viewer:session_update', session: summary });
          return;
        }

        if (msg.type === 'publisher:stop') {
          const pub = cameraPublishers.get(authedUid);
          if (pub && pub.ws === ws) {
            cameraPublishers.delete(authedUid);
          }
          const reason = msg.reason;
          const nextStatus: ServerCameraSharingStatus =
            reason === 'permission_denied'
              ? 'Permission Denied'
              : reason === 'offline'
              ? 'Device Offline'
              : 'Sharing Stopped';
          const prevHist = cameraSessionHistory.get(authedUid);
          const summary: CameraSessionSummary = {
            uid: authedUid,
            username: pub?.username || prevHist?.username || 'Player',
            cameraType: pub?.cameraType || prevHist?.cameraType || 'front',
            sharingStatus: nextStatus,
            connectionStatus: 'Disconnected',
            active: false,
            startedAtMs: pub?.startedAtMs || prevHist?.startedAtMs || Date.now(),
            lastConnectedAtMs: Date.now(),
          };
          cameraSessionHistory.set(authedUid, summary);
          broadcastToCameraAdmins({ type: 'viewer:session_update', session: summary });
          return;
        }

        if (msg.type === 'signal:offer' || msg.type === 'signal:ice') {
          const pub = cameraPublishers.get(authedUid);
          if (!pub || pub.ws !== ws) return;
          const targetViewerId = typeof msg.targetViewerId === 'string' ? msg.targetViewerId : '';
          const viewer = cameraViewers.get(targetViewerId);
          if (!viewer) return;
          deliverToViewer(viewer, {
            type: msg.type,
            fromUid: authedUid,
            sdp: msg.type === 'signal:offer' ? msg.sdp : undefined,
            candidate: msg.type === 'signal:ice' ? msg.candidate : undefined,
          });
          return;
        }
      }

      if (authedRole === 'viewer') {
        const targetUid = typeof msg.targetUid === 'string' ? msg.targetUid : '';
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) return;
        const pub = cameraPublishers.get(targetUid);

        if (msg.type === 'viewer:watch') {
          if (!pub || !pub.active) {
            sendWsJson(ws, {
              type: 'viewer:unavailable',
              targetUid,
              session: cameraSessionHistory.get(targetUid) || null,
            });
            return;
          }
          deliverToPublisher(pub, { type: 'publisher:viewer_joined', viewerId });
          return;
        }

        if (msg.type === 'viewer:unwatch') {
          if (pub) {
            deliverToPublisher(pub, { type: 'publisher:viewer_left', viewerId });
          }
          return;
        }

        if (msg.type === 'signal:answer' || msg.type === 'signal:ice') {
          if (!pub || !pub.active) return;
          deliverToPublisher(pub, {
            type: msg.type,
            viewerId,
            sdp: msg.type === 'signal:answer' ? msg.sdp : undefined,
            candidate: msg.type === 'signal:ice' ? msg.candidate : undefined,
          });
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (authedRole === 'publisher' && authedUid) {
        const pub = cameraPublishers.get(authedUid);
        if (pub && pub.ws === ws) {
          cameraPublishers.delete(authedUid);
          const summary: CameraSessionSummary = {
            uid: authedUid,
            username: pub.username,
            cameraType: pub.cameraType,
            sharingStatus: 'Stream Disconnected',
            connectionStatus: 'Disconnected',
            active: false,
            startedAtMs: pub.startedAtMs,
            lastConnectedAtMs: Date.now(),
          };
          cameraSessionHistory.set(authedUid, summary);
          broadcastToCameraAdmins({ type: 'viewer:session_update', session: summary });
        }
      } else if (authedRole === 'viewer' && viewerId) {
        cameraViewers.delete(viewerId);
        cameraPublishers.forEach((pub) => {
          deliverToPublisher(pub, { type: 'publisher:viewer_left', viewerId });
        });
      }
    });
  });

  app.post('/api/recordings/chunks/init', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const body = (req.body || {}) as {
      recordingId?: unknown;
      mimeType?: unknown;
      recordingType?: unknown;
      totalChunks?: unknown;
      totalBytes?: unknown;
    };

    const rawId = typeof body.recordingId === 'string' ? body.recordingId.trim() : '';
    const recPaths = resolveRecordingPaths(rawId);
    const chunkPaths = resolveRecordingChunkSessionDir(rawId);
    if (!recPaths || !chunkPaths) {
      res.status(400).json({ error: 'Invalid recording ID' });
      return;
    }

    const totalChunks = Number(body.totalChunks);
    const totalBytes = Number(body.totalBytes);
    if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 5000) {
      res.status(400).json({ error: 'Invalid totalChunks count (1-5000 allowed)' });
      return;
    }
    if (!Number.isFinite(totalBytes) || totalBytes <= 0 || totalBytes > MAX_RECORDING_BYTES) {
      res.status(400).json({ error: 'Recording size exceeds the 512 MB secure upload limit' });
      return;
    }

    const rawMime = typeof body.mimeType === 'string' ? body.mimeType.toLowerCase() : 'video/webm';
    const baseMime = rawMime.startsWith('video/mp4') ? 'video/mp4' : 'video/webm';
    const recordingType = normalizeRecordingType(body.recordingType);

    ensureRecordingsDir();

    if (fs.existsSync(recPaths.metaPath)) {
      try {
        const existingRec = JSON.parse(fs.readFileSync(recPaths.metaPath, 'utf8')) as { uid?: string };
        if (existingRec.uid && existingRec.uid !== authResult.decoded.uid) {
          res.status(403).json({ error: 'Forbidden recording overwrite attempt' });
          return;
        }
      } catch {
        // Ignore corrupt meta
      }
    }

    if (fs.existsSync(chunkPaths.sessionMetaPath)) {
      try {
        const existingSession = JSON.parse(fs.readFileSync(chunkPaths.sessionMetaPath, 'utf8')) as {
          uid?: string;
        };
        if (existingSession.uid && existingSession.uid !== authResult.decoded.uid) {
          res.status(403).json({ error: 'Forbidden chunk session access' });
          return;
        }
      } catch {
        // Re-initialize cleanly
      }
    }

    if (!fs.existsSync(chunkPaths.sessionDir)) {
      fs.mkdirSync(chunkPaths.sessionDir, { recursive: true, mode: 0o700 });
    }

    const sessionPayload = {
      recordingId: rawId,
      uid: authResult.decoded.uid,
      recordingType,
      mimeType: baseMime,
      totalChunks,
      totalBytes,
      updatedAtMs: Date.now(),
    };
    const tmpMeta = `${chunkPaths.sessionMetaPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpMeta, JSON.stringify(sessionPayload), { mode: 0o600 });
    fs.renameSync(tmpMeta, chunkPaths.sessionMetaPath);

    const uploadedChunks = listUploadedChunkIndices(chunkPaths.sessionDir);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      recordingId: rawId,
      totalChunks,
      uploadedChunks,
    });
  });

  app.get('/api/recordings/chunks/:id/status', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const rawId = String(req.params.id || '').trim();
    const chunkPaths = resolveRecordingChunkSessionDir(rawId);
    if (!chunkPaths) {
      res.status(400).json({ error: 'Invalid recording ID' });
      return;
    }
    if (!fs.existsSync(chunkPaths.sessionMetaPath)) {
      res.json({ ok: true, recordingId: rawId, exists: false, uploadedChunks: [], totalChunks: 0 });
      return;
    }
    try {
      const session = JSON.parse(fs.readFileSync(chunkPaths.sessionMetaPath, 'utf8')) as {
        uid?: string;
        totalChunks?: number;
      };
      if (session.uid !== authResult.decoded.uid) {
        res.status(403).json({ error: 'Forbidden chunk session access' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        recordingId: rawId,
        exists: true,
        totalChunks: session.totalChunks || 0,
        uploadedChunks: listUploadedChunkIndices(chunkPaths.sessionDir),
      });
    } catch {
      res.status(500).json({ error: 'Failed to inspect chunk session status' });
    }
  });

  app.post(
    '/api/recordings/chunks/:id/:index',
    express.raw({ type: 'application/octet-stream', limit: '10mb' }),
    async (req: Request, res: Response) => {
      const authResult = await verifyFirebaseUser(req);
      if (!authResult) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const rawId = String(req.params.id || '').trim();
      const index = Number.parseInt(String(req.params.index || ''), 10);
      const chunkPaths = resolveRecordingChunkSessionDir(rawId);
      if (!chunkPaths || !fs.existsSync(chunkPaths.sessionMetaPath)) {
        res.status(404).json({ error: 'Upload session not initialized' });
        return;
      }

      let session: { uid?: string; totalChunks?: number };
      try {
        session = JSON.parse(fs.readFileSync(chunkPaths.sessionMetaPath, 'utf8')) as {
          uid?: string;
          totalChunks?: number;
        };
      } catch {
        res.status(500).json({ error: 'Invalid upload session metadata' });
        return;
      }

      if (session.uid !== authResult.decoded.uid) {
        res.status(403).json({ error: 'Forbidden chunk upload attempt' });
        return;
      }

      if (!Number.isInteger(index) || index < 0 || index >= (session.totalChunks || 0)) {
        res.status(400).json({ error: 'Chunk index out of range' });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Chunk payload is empty' });
        return;
      }

      const partPath = resolveChunkPartPath(chunkPaths.sessionDir, index);
      if (!partPath) {
        res.status(400).json({ error: 'Invalid chunk path' });
        return;
      }

      const tmpPart = `${partPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      try {
        fs.writeFileSync(tmpPart, req.body, { mode: 0o600 });
        fs.renameSync(tmpPart, partPath);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, index, chunkSize: req.body.length });
      } catch (err) {
        try {
          if (fs.existsSync(tmpPart)) fs.unlinkSync(tmpPart);
        } catch {
          // Ignore cleanup error
        }
        console.error('Failed to persist recording chunk:', err);
        res.status(500).json({ error: 'Failed to store recording chunk' });
      }
    }
  );

  app.post('/api/recordings/chunks/:id/complete', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const rawId = String(req.params.id || '').trim();
    const recPaths = resolveRecordingPaths(rawId);
    const chunkPaths = resolveRecordingChunkSessionDir(rawId);
    if (!recPaths || !chunkPaths || !fs.existsSync(chunkPaths.sessionMetaPath)) {
      res.status(404).json({ error: 'Upload session not found' });
      return;
    }

    let session: {
      uid?: string;
      recordingType?: string;
      mimeType?: string;
      totalChunks?: number;
    };
    try {
      session = JSON.parse(fs.readFileSync(chunkPaths.sessionMetaPath, 'utf8')) as {
        uid?: string;
        recordingType?: string;
        mimeType?: string;
        totalChunks?: number;
      };
    } catch {
      res.status(500).json({ error: 'Corrupt upload session metadata' });
      return;
    }

    if (session.uid !== authResult.decoded.uid) {
      res.status(403).json({ error: 'Forbidden finalize attempt' });
      return;
    }

    const totalChunks = session.totalChunks || 0;
    if (totalChunks < 1) {
      res.status(400).json({ error: 'No chunks expected for session' });
      return;
    }

    const partPaths: string[] = [];
    const missingChunks: number[] = [];
    for (let i = 0; i < totalChunks; i += 1) {
      const p = resolveChunkPartPath(chunkPaths.sessionDir, i);
      if (!p || !fs.existsSync(p)) {
        missingChunks.push(i);
      } else {
        partPaths.push(p);
      }
    }

    if (missingChunks.length > 0) {
      res.status(409).json({
        error: `Missing ${missingChunks.length} chunk(s) before finalization`,
        missingChunks: missingChunks.slice(0, 50),
      });
      return;
    }

    const suffix = crypto.randomBytes(6).toString('hex');
    const tmpBin = `${recPaths.binPath}.${suffix}.tmp`;
    const tmpMeta = `${recPaths.metaPath}.${suffix}.tmp`;
    let assembledBytes = 0;

    try {
      const outFd = fs.openSync(tmpBin, 'w', 0o600);
      try {
        for (const p of partPaths) {
          const buf = fs.readFileSync(p);
          assembledBytes += buf.length;
          if (assembledBytes > MAX_RECORDING_BYTES) {
            throw new Error('Assembled recording exceeds 512 MB limit');
          }
          fs.writeSync(outFd, buf);
        }
      } finally {
        fs.closeSync(outFd);
      }

      fs.renameSync(tmpBin, recPaths.binPath);
      const baseMime = session.mimeType === 'video/mp4' ? 'video/mp4' : 'video/webm';
      const recordingType = normalizeRecordingType(session.recordingType);
      const metaPayload = {
        recordingId: rawId,
        uid: authResult.decoded.uid,
        recordingType,
        mimeType: baseMime,
        sizeBytes: assembledBytes,
        chunksCount: totalChunks,
        updatedAtMs: Date.now(),
      };
      fs.writeFileSync(tmpMeta, JSON.stringify(metaPayload), { mode: 0o600 });
      fs.renameSync(tmpMeta, recPaths.metaPath);

      try {
        fs.rmSync(chunkPaths.sessionDir, { recursive: true, force: true });
      } catch {
        // Non-fatal chunk dir cleanup
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        storagePath: `vault://${authResult.decoded.uid}/${rawId}`,
        sizeBytes: assembledBytes,
        mimeType: baseMime,
        recordingType,
      });
    } catch (err) {
      for (const tmp of [tmpBin, tmpMeta]) {
        try {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        } catch {
          // Ignore
        }
      }
      console.error('Failed to assemble chunked recording:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to finalize recording upload',
      });
    }
  });

  app.post(
    '/api/recordings/upload',
    express.raw({ type: 'application/octet-stream', limit: '150mb' }),
    async (req: Request, res: Response) => {
      const authResult = await verifyFirebaseUser(req);
      if (!authResult) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const rawId = String(req.headers['x-recording-id'] || '').trim();
      const paths = resolveRecordingPaths(rawId);
      if (!paths) {
        res.status(400).json({ error: 'Invalid recording ID' });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Recording video payload is empty' });
        return;
      }

      const rawMime = String(req.headers['x-recording-mime'] || 'video/webm').toLowerCase();
      const baseMime = rawMime.startsWith('video/mp4') ? 'video/mp4' : 'video/webm';
      const recordingType = normalizeRecordingType(req.headers['x-recording-type']);

      ensureRecordingsDir();

      if (fs.existsSync(paths.metaPath)) {
        try {
          const existingMeta = JSON.parse(fs.readFileSync(paths.metaPath, 'utf8')) as {
            uid?: string;
          };
          if (existingMeta.uid && existingMeta.uid !== authResult.decoded.uid) {
            res.status(403).json({ error: 'Forbidden recording overwrite attempt' });
            return;
          }
        } catch {
          // Allow replacing corrupt metadata only if authored cleanly below
        }
      }

      const suffix = crypto.randomBytes(6).toString('hex');
      const tmpBin = `${paths.binPath}.${suffix}.tmp`;
      const tmpMeta = `${paths.metaPath}.${suffix}.tmp`;
      try {
        fs.writeFileSync(tmpBin, req.body, { mode: 0o600 });
        fs.renameSync(tmpBin, paths.binPath);

        const metaPayload = {
          recordingId: rawId,
          uid: authResult.decoded.uid,
          recordingType,
          mimeType: baseMime,
          sizeBytes: req.body.length,
          chunksCount: 1,
          updatedAtMs: Date.now(),
        };
        fs.writeFileSync(tmpMeta, JSON.stringify(metaPayload), { mode: 0o600 });
        fs.renameSync(tmpMeta, paths.metaPath);

        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: true,
          storagePath: `vault://${authResult.decoded.uid}/${rawId}`,
          sizeBytes: req.body.length,
          mimeType: baseMime,
          recordingType,
        });
      } catch (err) {
        for (const tmp of [tmpBin, tmpMeta]) {
          try {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          } catch {
            // Ignore cleanup failure
          }
        }
        console.error('Failed to store recording in server vault:', err);
        res.status(500).json({ error: 'Failed to store recording in server vault' });
      }
    }
  );

  app.get('/api/recordings/stats', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'recordings_view', 'recordings');
    if (!isAdmin) {
      res.status(403).json({ error: 'Monitoring recordings permission required' });
      return;
    }

    ensureRecordingsDir();
    const byType = {
      screen: { count: 0, bytes: 0 },
      front_camera: { count: 0, bytes: 0 },
      back_camera: { count: 0, bytes: 0 },
    };
    let totalFiles = 0;
    let totalBytes = 0;
    let pendingChunkSessions = 0;

    try {
      const files = fs.readdirSync(RECORDINGS_DIR);
      for (const file of files) {
        if (!file.endsWith('.meta.json')) continue;
        const metaFull = path.resolve(RECORDINGS_DIR, file);
        if (!metaFull.startsWith(RECORDINGS_DIR + path.sep)) continue;
        try {
          const meta = JSON.parse(fs.readFileSync(metaFull, 'utf8')) as {
            recordingId?: string;
            recordingType?: string;
            sizeBytes?: number;
          };
          const recId = meta.recordingId || file.replace(/\.meta\.json$/, '');
          const p = resolveRecordingPaths(recId);
          let bytes = typeof meta.sizeBytes === 'number' ? meta.sizeBytes : 0;
          if (p && fs.existsSync(p.binPath)) {
            bytes = fs.statSync(p.binPath).size;
          }
          const rType = normalizeRecordingType(meta.recordingType);
          byType[rType].count += 1;
          byType[rType].bytes += bytes;
          totalFiles += 1;
          totalBytes += bytes;
        } catch {
          // Skip malformed meta file
        }
      }
      if (fs.existsSync(RECORDING_CHUNKS_DIR)) {
        pendingChunkSessions = fs.readdirSync(RECORDING_CHUNKS_DIR).length;
      }
    } catch {
      // Return empty stats safely
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      totalFiles,
      totalBytes,
      maxQuotaBytes: MAX_VAULT_QUOTA_BYTES,
      pendingChunkSessions,
      byType,
    });
  });

  app.get('/api/recordings/:id/media', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'recordings_view', 'recordings');
    if (!isAdmin) {
      res.status(403).json({ error: 'Monitoring recordings permission required' });
      return;
    }

    const rawId = String(req.params.id || '').trim();
    const paths = resolveRecordingPaths(rawId);
    if (!paths) {
      res.status(400).json({ error: 'Invalid recording ID' });
      return;
    }

    if (!fs.existsSync(paths.binPath) || !fs.existsSync(paths.metaPath)) {
      res.status(404).json({ error: 'Recording media not found' });
      return;
    }

    let meta: { uid?: string; mimeType?: string } = {};
    try {
      meta = JSON.parse(fs.readFileSync(paths.metaPath, 'utf8')) as {
        uid?: string;
        mimeType?: string;
      };
    } catch {
      res.status(404).json({ error: 'Recording metadata unavailable' });
      return;
    }

    const stat = fs.statSync(paths.binPath);
    const fileSize = stat.size;
    const contentType = meta.mimeType === 'video/mp4' ? 'video/mp4' : 'video/webm';
    const rangeHeader = req.headers.range;

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');

    if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const parts = rangeHeader.replace(/bytes=/, '').split('-');
      const start = Number.parseInt(parts[0], 10);
      const end = parts[1] ? Number.parseInt(parts[1], 10) : fileSize - 1;
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        end >= fileSize ||
        start > end
      ) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Content-Length': chunkSize,
        'Content-Type': contentType,
      });
      fs.createReadStream(paths.binPath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', fileSize);
    fs.createReadStream(paths.binPath).pipe(res);
  });

  app.delete('/api/recordings/:id', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'recordings_delete', 'recordings');
    if (!isAdmin) {
      res.status(403).json({ error: 'Recording deletion permission required' });
      return;
    }

    const rawId = String(req.params.id || '').trim();
    const paths = resolveRecordingPaths(rawId);
    const chunkPaths = resolveRecordingChunkSessionDir(rawId);
    if (!paths) {
      res.status(400).json({ error: 'Invalid recording ID' });
      return;
    }

    for (const filePath of [paths.binPath, paths.metaPath]) {
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // Ignore individual cleanup failure
      }
    }
    if (chunkPaths && fs.existsSync(chunkPaths.sessionDir)) {
      try {
        fs.rmSync(chunkPaths.sessionDir, { recursive: true, force: true });
      } catch {
        // Ignore chunk dir cleanup failure
      }
    }
    res.json({ ok: true });
  });

  // ==================== OFFICIAL ANDROID APK RELEASE & CONNECTOR HOSTING ====================
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      req.path === '/manifest.webmanifest' ||
      req.path === '/.well-known/assetlinks.json' ||
      req.path === '/pwa-192x192.png' ||
      req.path === '/pwa-512x512.png' ||
      req.path === '/pwa-maskable-512x512.png'
    ) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.get('/.well-known/assetlinks.json', (_req: Request, res: Response) => {
    const cfg = readStoredApkConfig();
    const fingerprints =
      cfg.sha256Fingerprints.length > 0
        ? cfg.sha256Fingerprints
        : ['REPLACE_WITH_PLAY_CONSOLE_APP_SIGNING_SHA256'];
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: cfg.packageName || 'com.agbattle.app',
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ]);
  });

  const SERVER_BOOT_MS = Date.now();
  const resolveLiveBuildId = (): string => {
    try {
      const distIndex = path.resolve(ROOT_DIR, 'dist', 'index.html');
      if (fs.existsSync(distIndex)) {
        const content = fs.readFileSync(distIndex, 'utf8');
        return crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
      }
    } catch {
      // Fallback to boot timestamp
    }
    return `dev-${SERVER_BOOT_MS}`;
  };

  const DEFAULT_LIVE_ORIGIN =
    'https://ais-pre-os3hfgdxxchsreh2m6aozm-600000227825.asia-southeast1.run.app';

  const resolveSafeLiveOrigin = (req: Request): string => {
    const rawProto = String(req.get('x-forwarded-proto') || req.protocol || 'https')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const safeProto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
    const rawHost = String(req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim();
    if (/^[a-zA-Z0-9.-]{1,253}(:[0-9]{1,5})?$/.test(rawHost) && !rawHost.startsWith('.')) {
      try {
        const parsed = new URL(`${safeProto}://${rawHost}`);
        if (parsed.origin && parsed.host === rawHost) {
          return parsed.origin;
        }
      } catch {
        // Fallback below
      }
    }
    const envAppUrl = (process.env.APP_URL || '').trim();
    if (envAppUrl) {
      try {
        const parsedEnv = new URL(envAppUrl);
        if (parsedEnv.protocol === 'https:' || parsedEnv.protocol === 'http:') {
          return parsedEnv.origin;
        }
      } catch {
        // Fallback below
      }
    }
    return DEFAULT_LIVE_ORIGIN;
  };

  app.get('/api/app/version', async (req: Request, res: Response) => {
    const bypass = req.query.refresh === '1' || req.query.force === '1';
    const { allPublished, fsSettings, cfg } = await resolveAllUnifiedApkReleases({
      bypassCache: bypass,
    });
    const latest = allPublished[0] || null;
    const latestVersion =
      (latest?.versionName && compareSemverVersions(latest.versionName, fsSettings?.appVersion || cfg.version || '2.4.0') >= 0
        ? latest.versionName
        : fsSettings?.appVersion || latest?.versionName || cfg.version) || '2.4.0';
    const latestCode = Math.max(latest?.versionCode || 0, fsSettings?.latestVersionCode || 0, 240);
    const minVersion = latest?.minSupportedVersion || fsSettings?.minSupportedVersion || '2.0.0';
    const minCode = latest?.minSupportedVersionCode || fsSettings?.minSupportedVersionCode || 200;
    const mandatoryUpdate = Boolean(latest?.isForceUpdate ?? fsSettings?.forceUpdate);
    const downloadUrl =
      latest?.downloadUrl ||
      (fsSettings?.apkDownloadUrl && fsSettings.apkDownloadUrl.startsWith('https://')
        ? fsSettings.apkDownloadUrl
        : '') ||
      OFFICIAL_APK_DOWNLOAD_PAGE_URL;
    const releaseNotes = latest?.whatsNew || fsSettings?.releaseNotes || cfg.notes || '';
    const releaseDate = latest?.releaseDateIso || fsSettings?.releaseDate || '';
    const liveOrigin = resolveSafeLiveOrigin(req);

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      latest_version: latestVersion,
      minimum_supported_version: minVersion,
      download_url: downloadUrl,
      official_download_page: OFFICIAL_APK_DOWNLOAD_PAGE_URL,
      release_notes: releaseNotes,
      release_date: releaseDate,
      mandatory_update: mandatoryUpdate,
      buildId: resolveLiveBuildId(),
      version: latestVersion,
      versionName: latestVersion,
      versionCode: latestCode,
      minSupportedVersion: minVersion,
      minSupportedVersionCode: minCode,
      forceUpdate: mandatoryUpdate,
      updateAvailable: fsSettings?.updateAvailable !== false,
      downloadUrl,
      releaseNotes,
      releaseDate,
      liveUrl: liveOrigin,
      autoUpdate: true,
      updatedAt: latest?.releasedAtMs || cfg.updatedAtMs || SERVER_BOOT_MS,
    });
  });

  app.get(['/capacitor.config.json', '/api/app/capacitor-config.json'], (req: Request, res: Response) => {
    const cfg = readStoredApkConfig();
    const liveOrigin = resolveSafeLiveOrigin(req);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      appId: cfg.packageName || 'com.agbattle.app',
      appName: 'AG BATTLE',
      webDir: 'dist',
      backgroundColor: '#04060b',
      server: {
        url: liveOrigin,
        errorPath: 'offline.html',
        androidScheme: 'https',
        cleartext: false,
        allowNavigation: [
          '*.run.app',
          '*.firebaseapp.com',
          '*.google.com',
          '*.googleusercontent.com',
          'ag-battel.com',
          'www.ag-battel.com',
        ],
      },
      plugins: {
        SplashScreen: {
          launchShowDuration: 1800,
          launchAutoHide: true,
          launchFadeOutDuration: 350,
          backgroundColor: '#04060b',
          androidSplashResourceName: 'splash',
          androidScaleType: 'CENTER_CROP',
          showSpinner: false,
          splashFullScreen: true,
          splashImmersive: true,
        },
        StatusBar: {
          overlaysWebView: false,
          style: 'DARK',
          backgroundColor: '#04060b',
        },
        PushNotifications: {
          presentationOptions: ['badge', 'sound', 'alert'],
        },
      },
    });
  });

  app.get(['/config.xml', '/api/app/cordova-config.xml'], (req: Request, res: Response) => {
    const cfg = readStoredApkConfig();
    const liveOrigin = resolveSafeLiveOrigin(req);
    const escXml = (v: string) =>
      v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    const pkgId = escXml(cfg.packageName || 'com.agbattle.app');
    const version = escXml((cfg.version || '2.4.0').replace(/[^0-9.]/g, '') || '2.4.0');
    const safeOrigin = escXml(liveOrigin);

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(`<?xml version='1.0' encoding='utf-8'?>
<widget id="${pkgId}" version="${version}" xmlns="http://www.w3.org/ns/widgets" xmlns:android="http://schemas.android.com/apk/res/android" xmlns:cdv="http://cordova.apache.org/ns/1.0">
  <name>AG BATTLE</name>
  <description>AG BATTLE — Official Free Fire Esports Tournament Platform</description>
  <author email="adhikarygamingyt@gmail.com" href="${safeOrigin}">AG BATTLE Esports</author>
  <content src="${safeOrigin}" />
  <access origin="*" />
  <allow-navigation href="https://*.run.app/*" />
  <allow-navigation href="https://*.firebaseapp.com/*" />
  <allow-navigation href="https://*.google.com/*" />
  <allow-navigation href="https://*.googleusercontent.com/*" />
  <allow-navigation href="https://ag-battel.com/*" />
  <allow-navigation href="https://www.ag-battel.com/*" />
  <allow-intent href="http://*/*" />
  <allow-intent href="https://*/*" />
  <allow-intent href="agbattle:*" />
  <preference name="Fullscreen" value="false" />
  <preference name="StatusBarOverlaysWebView" value="false" />
  <preference name="StatusBarBackgroundColor" value="#04060b" />
  <preference name="AndroidWindowSplashScreenBackground" value="#04060b" />
  <preference name="AndroidWindowSplashScreenAnimatedIcon" value="${safeOrigin}/pwa-512x512.png" />
  <preference name="SplashScreenDelay" value="1800" />
  <preference name="AndroidXEnabled" value="true" />
  <preference name="android-minSdkVersion" value="23" />
  <preference name="android-targetSdkVersion" value="35" />
  <platform name="android">
    <icon src="${safeOrigin}/pwa-192x192.png" density="xhdpi" />
    <icon src="${safeOrigin}/pwa-512x512.png" density="xxxhdpi" />
  </platform>
</widget>`);
  });

  app.get('/api/app/releases', async (req: Request, res: Response) => {
    const bypassCache = req.query.refresh === '1' || req.query.force === '1';
    const wantUnpublished = req.query.includeUnpublished === '1';
    let adminToken = '';
    if (wantUnpublished) {
      const authResult = await verifyFirebaseUser(req);
      if (authResult && (await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'settings', 'get'))) {
        adminToken = authResult.token;
      }
    }
    const { allPublished, adminAll } = await resolveAllUnifiedApkReleases({
      bypassCache,
      adminToken,
      includeUnpublished: Boolean(adminToken),
    });
    const list = adminToken ? adminAll : allPublished;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      latestRelease: allPublished[0] || null,
      previousReleases: allPublished.slice(1),
      allReleases: list,
      publishedCount: allPublished.length,
      totalCount: list.length,
    });
  });

  app.get('/api/app/releases/:releaseId/download.apk', async (req: Request, res: Response) => {
    const releaseId = String(req.params.releaseId || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(releaseId)) {
      res.status(400).json({ error: 'Invalid release identifier.' });
      return;
    }

    const vaultEntry = readStoredApkReleases().find((r) => r.releaseId === releaseId);
    if (vaultEntry) {
      const filePath = resolveApkReleaseFilePath(vaultEntry.storedFileName);
      if (filePath) {
        const safeName = sanitizeApkFileNameShared(vaultEntry.fileName, vaultEntry.versionName);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.sendFile(filePath);
        return;
      }
    }

    try {
      const docResp = await fetch(`${getFirestoreRestDocsBase()}/apkReleases/${encodeURIComponent(releaseId)}`, {
        headers: { Accept: 'application/json' },
      });
      if (docResp.ok) {
        const json = (await docResp.json()) as {
          fields?: Record<string, { stringValue?: string; booleanValue?: boolean }>;
        };
        const url = json.fields?.downloadUrl?.stringValue || '';
        const isPub = json.fields?.published?.booleanValue !== false;
        if (isPub && isValidExternalApkUrl(url)) {
          res.redirect(302, url);
          return;
        }
      }
    } catch {
      // Fallback below
    }

    const { allPublished } = await resolveAllUnifiedApkReleases({ bypassCache: false });
    const matched = allPublished.find((r) => r.releaseId === releaseId);
    if (matched && isValidExternalApkUrl(matched.downloadUrl)) {
      res.redirect(302, matched.downloadUrl);
      return;
    }

    res.status(404).json({ error: 'Requested APK release binary was not found.' });
  });

  app.get('/api/app/apk-info', async (req: Request, res: Response) => {
    const bypassCache = req.query.refresh === '1' || req.query.force === '1';
    const wantUnpublished = req.query.includeUnpublished === '1';
    let adminToken = '';
    if (wantUnpublished) {
      const authResult = await verifyFirebaseUser(req);
      if (authResult && (await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'settings', 'get'))) {
        adminToken = authResult.token;
      }
    }

    const { allPublished, adminAll, fsSettings, githubReleases, cfg } = await resolveAllUnifiedApkReleases({
      bypassCache,
      adminToken,
      includeUnpublished: Boolean(adminToken),
    });

    const latestArchive = allPublished[0] || null;
    const latestGithub = githubReleases[0] || null;
    const hostedPath = resolveHostedApkBinaryPath();
    const assetLinksReady = cfg.sha256Fingerprints.length > 0;
    const effectiveRepo = fsSettings?.apkGithubRepo || cfg.githubRepo;
    res.setHeader('Cache-Control', 'no-store');

    let hostedSizeBytes = 0;
    let hostedMtimeMs = cfg.updatedAtMs;
    if (hostedPath) {
      try {
        const stat = fs.statSync(hostedPath);
        hostedSizeBytes = stat.size;
        hostedMtimeMs = stat.mtimeMs || cfg.updatedAtMs;
      } catch {
        // Ignore stat errors
      }
    }

    const fsApkUrl =
      fsSettings?.apkDownloadUrl &&
      (isValidExternalApkUrl(fsSettings.apkDownloadUrl) ||
        /^\/api\/app\/releases\/[a-zA-Z0-9_-]{3,128}\/download\.apk$/.test(fsSettings.apkDownloadUrl.trim()))
        ? fsSettings.apkDownloadUrl.trim()
        : '';
    const adminExternalUrl =
      fsApkUrl || (cfg.externalUrl && isValidExternalApkUrl(cfg.externalUrl) ? cfg.externalUrl : '');

    const archiveCode = latestArchive?.versionCode || 0;
    const fsVersionCode = fsSettings?.latestVersionCode || 240;

    const legacyPreviousGithub = githubReleases.slice(1);
    const previousReleases =
      allPublished.length > 1
        ? allPublished.slice(1)
        : legacyPreviousGithub;

    const commonMeta = {
      appName: fsSettings?.appName || 'AG BATTLE',
      minSupportedVersion: latestArchive?.minSupportedVersion || fsSettings?.minSupportedVersion || '2.0.0',
      minSupportedVersionCode:
        latestArchive?.minSupportedVersionCode || fsSettings?.minSupportedVersionCode || 200,
      forceUpdate: Boolean(latestArchive?.isForceUpdate ?? fsSettings?.forceUpdate),
      updateAvailable: fsSettings?.updateAvailable !== false,
      updateTitle: fsSettings?.updateTitle || 'NEW UPDATE AVAILABLE!',
      updateDescription:
        fsSettings?.updateDescription ||
        'Please update your AG BATTLE application to the latest version to continue enjoying the best gaming experience.',
      packageName: cfg.packageName || 'com.agbattle.app',
      sha256Fingerprints: cfg.sha256Fingerprints,
      connectorType: cfg.connectorType,
      assetLinksReady,
      githubRepo: effectiveRepo,
      allReleases: allPublished,
      previousReleases,
      totalReleases: allPublished.length,
      ...(adminToken ? { adminAllReleases: adminAll } : {}),
    };

    if (latestArchive && (!adminExternalUrl || archiveCode >= fsVersionCode)) {
      const mappedSource =
        latestArchive.storageProvider === 'github_release'
          ? 'github_release'
          : latestArchive.storageProvider === 'server_vault'
          ? 'server_file'
          : 'external_url';
      const resolvedDate =
        latestArchive.releaseDateIso || fsSettings?.releaseDate || '';
      const resolvedNotes =
        latestArchive.whatsNew || fsSettings?.releaseNotes || cfg.notes || fsSettings?.updateNoticeText || '';
      res.json({
        ...commonMeta,
        configured: true,
        available: commonMeta.updateAvailable,
        source: mappedSource,
        releaseId: latestArchive.releaseId,
        downloadUrl: latestArchive.downloadUrl,
        hostedFallbackUrl: hostedPath ? '/api/app/download.apk' : '',
        fileName: latestArchive.fileName || 'AG-BATTLE.apk',
        version: latestArchive.versionName,
        versionName: latestArchive.versionName,
        versionCode: Math.max(latestArchive.versionCode, fsVersionCode, 1),
        sizeBytes: latestArchive.sizeBytes || fsSettings?.apkFileSizeBytes || hostedSizeBytes,
        releaseDate: resolvedDate,
        whatsNew: resolvedNotes,
        releaseNotes: resolvedNotes,
        notes: resolvedNotes,
        sha256: latestArchive.sha256 || '',
        releaseHtmlUrl: latestArchive.htmlUrl || latestGithub?.htmlUrl || '',
        debugApkUrl: latestArchive.debugApkUrl || latestGithub?.debugApkUrl || '',
        checksumUrl: latestArchive.checksumUrl || latestGithub?.checksumUrl || '',
        updatedAtMs: latestArchive.releasedAtMs || cfg.updatedAtMs || Date.now(),
      });
      return;
    }

    if (adminExternalUrl) {
      const resolvedVersion = fsSettings?.appVersion || cfg.version || '2.4.0';
      const resolvedNotes =
        fsSettings?.releaseNotes || cfg.notes || fsSettings?.updateNoticeText || latestGithub?.whatsNew || '';
      const resolvedDate =
        fsSettings?.releaseDate || (cfg.updatedAtMs ? new Date(cfg.updatedAtMs).toISOString() : '');
      res.json({
        ...commonMeta,
        configured: true,
        available: commonMeta.updateAvailable,
        source: adminExternalUrl.startsWith('/api/app/releases/') ? 'server_file' : 'external_url',
        downloadUrl: adminExternalUrl,
        externalUrl: adminExternalUrl,
        fileName: cfg.fileName || 'AG-BATTLE.apk',
        version: resolvedVersion,
        versionName: resolvedVersion,
        versionCode: Math.max(fsVersionCode, archiveCode, 240),
        sizeBytes: fsSettings?.apkFileSizeBytes || latestGithub?.sizeBytes || 0,
        releaseDate: resolvedDate,
        whatsNew: resolvedNotes,
        releaseNotes: resolvedNotes,
        notes: resolvedNotes,
        releaseHtmlUrl: latestGithub?.htmlUrl || '',
        debugApkUrl: latestGithub?.debugApkUrl || '',
        checksumUrl: latestGithub?.checksumUrl || '',
        updatedAtMs: cfg.updatedAtMs || Date.now(),
      });
      return;
    }

    if (hostedPath) {
      const resolvedVersion = fsSettings?.appVersion || cfg.version || '2.4.0';
      const resolvedNotes = fsSettings?.releaseNotes || cfg.notes || fsSettings?.updateNoticeText || '';
      const resolvedDate = fsSettings?.releaseDate || (hostedMtimeMs ? new Date(hostedMtimeMs).toISOString() : '');
      res.json({
        ...commonMeta,
        configured: true,
        available: commonMeta.updateAvailable,
        source: 'server_file',
        downloadUrl: '/api/app/download.apk',
        fileName: cfg.fileName || 'AG-BATTLE.apk',
        version: resolvedVersion,
        versionName: resolvedVersion,
        versionCode: Math.max(fsVersionCode, 240),
        sizeBytes: hostedSizeBytes || fsSettings?.apkFileSizeBytes || 0,
        releaseDate: resolvedDate,
        whatsNew: resolvedNotes,
        releaseNotes: resolvedNotes,
        notes: resolvedNotes,
        updatedAtMs: hostedMtimeMs,
      });
      return;
    }

    const fallbackVersion = fsSettings?.appVersion || cfg.version || '2.4.0';
    const fallbackNotes = fsSettings?.releaseNotes || cfg.notes || fsSettings?.updateNoticeText || '';
    res.json({
      ...commonMeta,
      configured: false,
      available: false,
      source: 'pwa_only',
      downloadUrl: '',
      fileName: cfg.fileName || 'AG-BATTLE.apk',
      version: fallbackVersion,
      versionName: fallbackVersion,
      versionCode: fsVersionCode,
      sizeBytes: fsSettings?.apkFileSizeBytes || 0,
      releaseDate: fsSettings?.releaseDate || '',
      whatsNew: fallbackNotes,
      releaseNotes: fallbackNotes,
      notes: fallbackNotes,
      updatedAtMs: cfg.updatedAtMs,
    });
  });

  app.get('/api/app/download.apk', async (_req: Request, res: Response) => {
    const { allPublished, fsSettings, cfg } = await resolveAllUnifiedApkReleases({ bypassCache: false });
    const latestPublished = allPublished[0];
    if (latestPublished) {
      if (latestPublished.downloadUrl.startsWith('/api/app/releases/')) {
        const vaultEntry = readStoredApkReleases().find((r) => r.releaseId === latestPublished.releaseId);
        const filePath = vaultEntry ? resolveApkReleaseFilePath(vaultEntry.storedFileName) : null;
        if (filePath && vaultEntry) {
          const safeName = sanitizeApkFileNameShared(vaultEntry.fileName, vaultEntry.versionName);
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Type', 'application/vnd.android.package-archive');
          res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.sendFile(filePath);
          return;
        }
      }
      if (isValidExternalApkUrl(latestPublished.downloadUrl)) {
        res.redirect(302, latestPublished.downloadUrl);
        return;
      }
    }

    const fsApkUrl =
      fsSettings?.apkDownloadUrl && isValidExternalApkUrl(fsSettings.apkDownloadUrl)
        ? fsSettings.apkDownloadUrl.trim()
        : '';
    if (fsApkUrl) {
      res.redirect(302, fsApkUrl);
      return;
    }

    const hostedPath = resolveHostedApkBinaryPath();
    if (!hostedPath) {
      if (cfg.externalUrl && isValidExternalApkUrl(cfg.externalUrl)) {
        res.redirect(302, cfg.externalUrl);
        return;
      }
      res.status(404).json({ error: 'APK package has not been published yet.' });
      return;
    }

    const safeName = sanitizeApkFileName(cfg.fileName);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(hostedPath);
  });

  app.post('/api/admin/apk-verify-url', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'settings', 'get');
    if (!isAdmin) {
      res.status(403).json({ error: 'Settings permission required' });
      return;
    }
    const body = (req.body || {}) as { url?: unknown };
    const candidate = typeof body.url === 'string' ? body.url.trim() : '';
    try {
      const head = await safeFetchApkHead(candidate, 8000);
      res.json({
        ok: head.ok,
        status: head.status,
        finalUrl: head.finalUrl,
        sizeBytes: head.sizeBytes,
        contentType: head.contentType,
        redirects: head.redirects,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Could not validate or reach APK URL',
      });
    }
  });

  app.get('/api/admin/apk-automation-status', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'settings', 'get');
    if (!isAdmin) {
      res.status(403).json({ error: 'Settings permission required' });
      return;
    }
    const cfg = readStoredApkConfig();
    const certs = getOfficialApkCertFingerprints();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      directVaultAvailable: true,
      githubRepoConfigured: Boolean(cfg.githubRepo || process.env.GITHUB_REPO),
      githubRepo: cfg.githubRepo || String(process.env.GITHUB_REPO || '').trim(),
      githubTokenConfigured: Boolean(String(process.env.GITHUB_TOKEN || '').trim()),
      vercelHookConfigured: isValidVercelDeployHookUrl(String(process.env.VERCEL_DEPLOY_HOOK_URL || '')),
      webhookSecretConfigured: Boolean(String(process.env.APK_PUBLISH_WEBHOOK_SECRET || '').trim()),
      certPinningConfigured: certs.length > 0,
      officialCertCount: certs.length,
    });
  });

  app.get('/api/admin/apk-jobs', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'settings', 'get');
    if (!isAdmin) {
      res.status(403).json({ error: 'Settings permission required' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ jobs: readStoredApkPublishJobs() });
  });

  app.post('/api/admin/apk-auto-publish', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'settings', 'set');
    if (!isAdmin) {
      res.status(403).json({ error: 'Settings permission required to publish APK updates' });
      return;
    }

    const body = (req.body || {}) as {
      apkUrl?: unknown;
      releaseNotes?: unknown;
      releaseType?: unknown;
      forceUpdate?: unknown;
      notifyUsers?: unknown;
      minSupportedVersion?: unknown;
      minSupportedVersionCode?: unknown;
      mode?: unknown;
    };

    const rawUrl = typeof body.apkUrl === 'string' ? body.apkUrl.trim() : '';
    const releaseNotes =
      typeof body.releaseNotes === 'string' ? body.releaseNotes.trim().slice(0, 4000) : '';
    const releaseType: 'release' | 'bugfix' | 'security' =
      body.releaseType === 'bugfix' || body.releaseType === 'security' ? body.releaseType : 'release';
    const forceUpdate = Boolean(body.forceUpdate);
    const notifyUsers = body.notifyUsers !== false;
    const minSupportedVersion =
      typeof body.minSupportedVersion === 'string' && body.minSupportedVersion.trim()
        ? body.minSupportedVersion.trim().slice(0, 32)
        : undefined;
    const minSupportedVersionCode = normalizeApkVersionCode(body.minSupportedVersionCode, 0);
    const requestedMode = body.mode === 'github_actions' ? 'github_actions' : 'direct';

    const nowStart = Date.now();
    const jobId = `job_${nowStart}_${crypto.randomBytes(3).toString('hex')}`;
    const actorEmail = (authResult.decoded.email || SUPER_ADMIN_EMAIL).trim().toLowerCase();
    const job: StoredApkPublishJob = {
      id: jobId,
      action: requestedMode === 'github_actions' ? 'github_actions_publish' : 'auto_publish',
      status: 'validating',
      releaseType,
      sourceUrl: rawUrl.slice(0, 600),
      releaseNotes,
      forceUpdate,
      notifyUsers,
      steps: [],
      createdByUid: authResult.decoded.uid,
      createdByEmail: actorEmail,
      createdAtMs: nowStart,
      updatedAtMs: nowStart,
    };

    const pushStep = (
      step: string,
      status: StoredApkPublishJobStep['status'],
      detail: string,
      jobStatus?: StoredApkPublishJob['status']
    ) => {
      job.steps.push({ step, status, detail: detail.slice(0, 260), atMs: Date.now() });
      job.updatedAtMs = Date.now();
      if (jobStatus) job.status = jobStatus;
      upsertStoredApkPublishJob(job);
    };

    try {
      // Step 1: SSRF-safe URL validation
      pushStep('validating', 'running', 'Validating HTTPS URL and blocking private network addresses', 'validating');
      const validated = await validatePublicHttpsUrl(rawUrl);
      pushStep('validating', 'done', `Validated public HTTPS host ${validated.hostname}`);

      const cfg = readStoredApkConfig();
      const effectiveRepo = sanitizeGithubRepo(cfg.githubRepo || process.env.GITHUB_REPO || '');
      const ghToken = String(process.env.GITHUB_TOKEN || '').trim();

      // Optional GitHub Actions Runner mode
      if (requestedMode === 'github_actions') {
        if (!effectiveRepo || !ghToken) {
          throw new Error(
            'GitHub Actions mode requires both GITHUB_REPO and GITHUB_TOKEN environment secrets on the server.'
          );
        }
        const appUrl = String(process.env.APP_URL || '').trim().replace(/\/$/, '');
        const callbackUrl = appUrl.startsWith('https://') ? `${appUrl}/api/webhooks/apk-publish` : '';
        pushStep('uploading', 'running', `Dispatching auto-publish-apk.yml on ${effectiveRepo}`, 'queued');
        const dispatchResp = await fetch(
          `https://api.github.com/repos/${effectiveRepo}/actions/workflows/auto-publish-apk.yml/dispatches`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${ghToken}`,
              Accept: 'application/vnd.github+json',
              'User-Agent': 'AG-BATTLE-Updater/1.0',
              'X-GitHub-Api-Version': '2022-11-28',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              ref: 'main',
              inputs: {
                apk_url: validated.url.toString(),
                release_type: releaseType,
                release_notes: releaseNotes.slice(0, 1000),
                force_update: String(forceUpdate),
                min_version_code: String(minSupportedVersionCode || 0),
                notify_users: String(notifyUsers),
                job_id: jobId,
                publish_callback_url: callbackUrl,
              },
            }),
          }
        );
        if (!dispatchResp.ok) {
          const errText = await dispatchResp.text().catch(() => '');
          throw new Error(`GitHub Actions dispatch failed (HTTP ${dispatchResp.status}): ${errText.slice(0, 180)}`);
        }
        pushStep('uploading', 'done', `Workflow queued on ${effectiveRepo}. Waiting for verification callback.`, 'queued');
        void writeFirestoreApkPublishJobCommit(authResult.token, job, true);
        res.status(202).json({ ok: true, mode: 'github_actions', job });
        return;
      }

      // Step 2: Secure APK Download
      pushStep('downloading', 'running', 'Downloading APK securely (max 150 MB, redirect checks enabled)', 'downloading');
      const downloaded = await safeDownloadApkBuffer(validated.url.toString(), {
        maxBytes: 150 * 1024 * 1024,
        timeoutMs: 90000,
      });
      job.sizeBytes = downloaded.sizeBytes;
      job.sha256 = downloaded.sha256;
      pushStep(
        'downloading',
        'done',
        `Downloaded ${(downloaded.sizeBytes / (1024 * 1024)).toFixed(2)} MB (SHA-256 ${downloaded.sha256.slice(0, 12)}...)`
      );

      // Step 3: Integrity, Manifest & Signing Certificate Verification
      pushStep('verifying', 'running', 'Verifying ZIP/APK integrity, packageName, version & signing certificate', 'verifying');
      const officialCerts = getOfficialApkCertFingerprints();
      const expectedPkg = cfg.packageName || 'com.agbattle.app';
      const inspected = inspectApkBuffer(downloaded.buffer, {
        expectedPackageName: expectedPkg,
        allowedCertSha256: officialCerts,
      });
      job.packageName = inspected.packageName || expectedPkg;
      job.versionName = inspected.versionName;
      job.versionCode = inspected.versionCode;
      job.signingCertSha256 = inspected.signingCertSha256;

      if (!inspected.valid) {
        throw new Error(inspected.errors.join(' '));
      }
      if (!inspected.versionName || inspected.versionCode < 1) {
        throw new Error('Could not extract versionName and versionCode from APK AndroidManifest.xml.');
      }

      // Check duplicate versionCode so existing releases are never overwritten
      const existingVault = readStoredApkReleases();
      const existingFs = await fetchFirestoreApkReleases(true, authResult.token);
      const dupVault = existingVault.find((r) => r.versionCode === inspected.versionCode);
      const dupFs = existingFs.find((r) => r.versionCode === inspected.versionCode);
      if (dupVault || dupFs) {
        throw new Error(
          `Version Code #${inspected.versionCode} already exists (v${(dupVault || dupFs)?.versionName}). Release history is immutable — upload a build with a higher versionCode.`
        );
      }

      const certNote = inspected.signingCertSha256
        ? officialCerts.length > 0
          ? 'official signing key verified'
          : `signer ${inspected.signingCertSha256.slice(0, 14)}...`
        : 'no signature detected';
      pushStep(
        'verifying',
        'done',
        `Verified ${inspected.packageName} v${inspected.versionName} (#${inspected.versionCode}), ${certNote}`
      );

      // Step 4: Upload to Permanent Storage (Local Vault + optional GitHub Releases)
      pushStep('uploading', 'running', 'Archiving APK into permanent version vault', 'uploading');
      ensureDataDir();
      if (!fs.existsSync(APK_DIR)) fs.mkdirSync(APK_DIR, { recursive: true, mode: 0o700 });
      if (!fs.existsSync(APK_RELEASES_DIR)) fs.mkdirSync(APK_RELEASES_DIR, { recursive: true, mode: 0o700 });

      const safeVerSlug = inspected.versionName.replace(/^v/i, '').replace(/[^a-zA-Z0-9._-]/g, '_') || '1_0_0';
      const uniqueSuffix = crypto.randomBytes(3).toString('hex');
      const releaseId = `rel_v${safeVerSlug}_c${inspected.versionCode}_${uniqueSuffix}`.slice(0, 96);
      const storedFileName = buildVersionedApkFileName(inspected.versionName, inspected.versionCode, uniqueSuffix);
      const displayFileName = buildVersionedApkFileName(inspected.versionName, inspected.versionCode);
      const finalPath = path.resolve(APK_RELEASES_DIR, storedFileName);
      if (!finalPath.startsWith(APK_RELEASES_DIR + path.sep)) {
        throw new Error('Invalid target APK storage path.');
      }
      if (fs.existsSync(finalPath)) {
        throw new Error('Target release file already exists. Refusing to overwrite.');
      }

      const tmpPath = path.resolve(APK_RELEASES_DIR, `.${storedFileName}.${crypto.randomBytes(4).toString('hex')}.tmp`);
      try {
        fs.writeFileSync(tmpPath, downloaded.buffer, { mode: 0o600 });
        fs.renameSync(tmpPath, finalPath);
      } catch (writeErr) {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        throw writeErr;
      }

      let publicDownloadUrl = `/api/app/releases/${releaseId}/download.apk`;
      let storageProvider: 'github_release' | 'server_vault' = 'server_vault';
      let githubHtmlUrl = '';
      let githubChecksumUrl = '';

      if (effectiveRepo && ghToken) {
        try {
          const tag = `v${inspected.versionName}-c${inspected.versionCode}`;
          const ghRes = await uploadApkToGithubReleaseApi({
            repo: effectiveRepo,
            token: ghToken,
            tag,
            fileName: displayFileName,
            buffer: downloaded.buffer,
            title: `AG BATTLE v${inspected.versionName} (Code #${inspected.versionCode})`,
            body: `${releaseNotes || `AG BATTLE ${releaseType} update`}\n\nSHA-256: ${downloaded.sha256}\nSigner: ${inspected.signingCertSha256 || 'n/a'}`,
            sha256: downloaded.sha256,
          });
          if (ghRes.downloadUrl) {
            publicDownloadUrl = ghRes.downloadUrl;
            storageProvider = 'github_release';
            githubHtmlUrl = ghRes.htmlUrl;
            githubChecksumUrl = ghRes.checksumUrl;
            job.githubReleaseUrl = ghRes.htmlUrl;
          }
        } catch (ghErr) {
          pushStep(
            'uploading',
            'done',
            `Vault saved; GitHub Release upload skipped (${ghErr instanceof Error ? ghErr.message.slice(0, 90) : 'error'})`
          );
        }
      }

      const releasedAtMs = Date.now();
      const effectiveNotes =
        releaseNotes ||
        (releaseType === 'bugfix'
          ? `Bug fixes and stability improvements in AG BATTLE v${inspected.versionName}.`
          : releaseType === 'security'
          ? `Security update for AG BATTLE v${inspected.versionName}.`
          : `New AG BATTLE v${inspected.versionName} update is now available.`);

      const newVaultEntry: StoredVaultApkRelease = {
        releaseId,
        versionName: inspected.versionName,
        versionCode: inspected.versionCode,
        fileName: displayFileName,
        storedFileName,
        downloadUrl: publicDownloadUrl,
        sizeBytes: downloaded.sizeBytes,
        sha256: downloaded.sha256,
        signingCertSha256: inspected.signingCertSha256,
        sourceUrl: validated.url.toString(),
        releaseType,
        releaseNotes: effectiveNotes,
        published: true,
        isForceUpdate: forceUpdate,
        ...(minSupportedVersion ? { minSupportedVersion } : {}),
        ...(minSupportedVersionCode > 0 ? { minSupportedVersionCode } : {}),
        releasedAtMs,
        publishedByEmail: actorEmail,
      };
      writeStoredApkReleases([newVaultEntry, ...existingVault]);

      job.releaseId = releaseId;
      job.downloadUrl = publicDownloadUrl;
      pushStep(
        'uploading',
        'done',
        storageProvider === 'github_release'
          ? `Archived permanently to GitHub Releases & local vault (${displayFileName})`
          : `Archived permanently to server release vault (${displayFileName})`
      );

      // Step 5: Publish to Website + Firestore + optional Vercel Deploy Hook
      pushStep('publishing', 'running', 'Updating live download page metadata & Firestore pointer', 'publishing');
      const nextCfg: StoredApkConfig = {
        externalUrl: publicDownloadUrl,
        githubRepo: cfg.githubRepo,
        fileName: displayFileName,
        version: inspected.versionName,
        notes: effectiveNotes.slice(0, 240),
        packageName: inspected.packageName || cfg.packageName,
        sha256Fingerprints: cfg.sha256Fingerprints,
        connectorType: cfg.connectorType,
        updatedAtMs: releasedAtMs,
      };
      fs.writeFileSync(APK_CONFIG_FILE, JSON.stringify(nextCfg, null, 2), { mode: 0o600 });
      firestoreApkReleasesCache = null;
      githubReleaseCache.clear();

      await writeFirestoreApkReleaseCommit(authResult.token, {
        id: releaseId,
        versionName: inspected.versionName,
        versionCode: inspected.versionCode,
        downloadUrl: publicDownloadUrl,
        fileName: displayFileName,
        storageProvider,
        sha256: downloaded.sha256,
        signingCertSha256: inspected.signingCertSha256,
        sourceUrl: validated.url.toString(),
        releaseType,
        sizeBytes: downloaded.sizeBytes,
        releaseNotes: effectiveNotes,
        published: true,
        isForceUpdate: forceUpdate,
        minSupportedVersion,
        minSupportedVersionCode: minSupportedVersionCode > 0 ? minSupportedVersionCode : undefined,
        packageName: inspected.packageName || 'com.agbattle.app',
        releasedAtMs,
        publishedByEmail: actorEmail,
        publishedByUid: authResult.decoded.uid,
        htmlUrl: githubHtmlUrl || undefined,
        checksumUrl: githubChecksumUrl || undefined,
      });

      const fsSettingsUpdated = await patchFirestorePublicApkSettings(authResult.token, {
        appVersion: inspected.versionName,
        latestVersionCode: inspected.versionCode,
        apkDownloadUrl: publicDownloadUrl,
        apkFileSizeBytes: downloaded.sizeBytes,
        releaseNotes: effectiveNotes,
        releaseDate: new Date(releasedAtMs).toISOString().slice(0, 10),
        forceUpdate,
        updateAvailable: true,
        minSupportedVersion,
        minSupportedVersionCode: minSupportedVersionCode > 0 ? minSupportedVersionCode : undefined,
      });

      const hookRes = await triggerVercelDeployHook(String(process.env.VERCEL_DEPLOY_HOOK_URL || ''));
      job.vercelDeployTriggered = hookRes.triggered;
      pushStep(
        'publishing',
        'done',
        `Live site updated${fsSettingsUpdated ? ' (Firestore synced)' : ''}${hookRes.triggered ? ' + Vercel redeploy triggered' : ''}`
      );

      // Step 6: Notify Existing Users
      if (notifyUsers) {
        pushStep('notifying', 'running', 'Sending update alert to existing AG BATTLE devices', 'notifying');
        try {
          const pushResult = await dispatchPushJob(
            {
              id: `push_apk_${inspected.versionCode}_${Date.now()}`,
              notificationId: `apk_${inspected.versionCode}`,
              title: forceUpdate
                ? `Required Update: AG BATTLE v${inspected.versionName}`
                : releaseType === 'bugfix'
                ? `Bug Fix Update: AG BATTLE v${inspected.versionName}`
                : `New Update Available: AG BATTLE v${inspected.versionName}`,
              message: effectiveNotes.slice(0, 260),
              category: 'app_update',
              priority: forceUpdate ? 'urgent' : 'normal',
              targetType: 'all',
              icon: '/assets/aistudio/pwa-maskable-512x512_0957547c.png',
              url: '/ag-battle-apk-download',
              createdAtMs: Date.now(),
            },
            authResult.token
          );
          pushStep('notifying', 'done', `Notified ${pushResult.sent}/${pushResult.totalTargets} registered devices`);
        } catch {
          pushStep('notifying', 'skipped', 'Push dispatch unavailable; in-app update check remains active.');
        }
      } else {
        pushStep('notifying', 'skipped', 'User notification disabled for this publish.');
      }

      job.status = 'published';
      job.updatedAtMs = Date.now();
      upsertStoredApkPublishJob(job);
      void writeFirestoreApkPublishJobCommit(authResult.token, job, true);

      res.status(201).json({
        ok: true,
        mode: 'direct',
        job,
        release: {
          ...newVaultEntry,
          releaseDateIso: new Date(releasedAtMs).toISOString(),
          storageProvider,
          htmlUrl: githubHtmlUrl || undefined,
          checksumUrl: githubChecksumUrl || undefined,
        },
        warnings: inspected.warnings,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Automated APK publish failed.';
      job.status = 'failed';
      job.errorMessage = msg.slice(0, 1000);
      pushStep('error', 'failed', msg, 'failed');
      void writeFirestoreApkPublishJobCommit(authResult.token, job, true);
      res.status(400).json({ ok: false, error: msg, job });
    }
  });

  app.post('/api/admin/apk-rollback', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'settings', 'set');
    if (!isAdmin) {
      res.status(403).json({ error: 'Settings permission required to rollback APK version' });
      return;
    }

    const body = (req.body || {}) as { releaseId?: unknown; versionCode?: unknown; notifyUsers?: unknown };
    const releaseId = typeof body.releaseId === 'string' ? body.releaseId.trim() : '';
    const versionCode = normalizeApkVersionCode(body.versionCode, 0);
    const notifyUsers = Boolean(body.notifyUsers);

    const { adminAll } = await resolveAllUnifiedApkReleases({
      bypassCache: true,
      adminToken: authResult.token,
      includeUnpublished: true,
    });
    const target = adminAll.find(
      (r) => (releaseId && r.releaseId === releaseId) || (versionCode > 0 && r.versionCode === versionCode)
    );
    if (!target) {
      res.status(404).json({ error: 'Target archived APK release was not found.' });
      return;
    }

    const now = Date.now();
    const actorEmail = (authResult.decoded.email || SUPER_ADMIN_EMAIL).trim().toLowerCase();
    const prevCfg = readStoredApkConfig();
    const nextCfg: StoredApkConfig = {
      ...prevCfg,
      externalUrl: target.downloadUrl,
      fileName: target.fileName,
      version: target.versionName,
      notes: (target.whatsNew || '').slice(0, 240),
      updatedAtMs: now,
    };
    fs.writeFileSync(APK_CONFIG_FILE, JSON.stringify(nextCfg, null, 2), { mode: 0o600 });
    firestoreApkReleasesCache = null;
    githubReleaseCache.clear();

    await patchFirestorePublicApkSettings(authResult.token, {
      appVersion: target.versionName,
      latestVersionCode: target.versionCode,
      apkDownloadUrl: target.downloadUrl,
      apkFileSizeBytes: target.sizeBytes || 0,
      releaseNotes: target.whatsNew || `Rolled back to AG BATTLE v${target.versionName}.`,
      releaseDate: (target.releaseDateIso || new Date(target.releasedAtMs || now).toISOString()).slice(0, 10),
      forceUpdate: Boolean(target.isForceUpdate),
      updateAvailable: true,
      minSupportedVersion: target.minSupportedVersion,
      minSupportedVersionCode: target.minSupportedVersionCode,
    });

    const hookRes = await triggerVercelDeployHook(String(process.env.VERCEL_DEPLOY_HOOK_URL || ''));

    const job: StoredApkPublishJob = {
      id: `job_rb_${now}_${crypto.randomBytes(3).toString('hex')}`,
      action: 'rollback',
      status: 'rolled_back',
      releaseId: target.releaseId,
      versionName: target.versionName,
      versionCode: target.versionCode,
      sizeBytes: target.sizeBytes,
      sha256: target.sha256,
      downloadUrl: target.downloadUrl,
      releaseNotes: target.whatsNew,
      notifyUsers,
      vercelDeployTriggered: hookRes.triggered,
      steps: [
        {
          step: 'rollback',
          status: 'done',
          detail: `Promoted archived release v${target.versionName} (#${target.versionCode}) to live download pointer. All releases preserved.`,
          atMs: now,
        },
      ],
      createdByUid: authResult.decoded.uid,
      createdByEmail: actorEmail,
      createdAtMs: now,
      updatedAtMs: now,
    };
    upsertStoredApkPublishJob(job);
    void writeFirestoreApkPublishJobCommit(authResult.token, job, true);

    if (notifyUsers) {
      void dispatchPushJob(
        {
          id: `push_rb_${target.versionCode}_${now}`,
          notificationId: `apk_rb_${target.versionCode}_${now}`,
          title: `AG BATTLE Version Updated: v${target.versionName}`,
          message: `Download the active AG BATTLE v${target.versionName} release now.`,
          category: 'app_update',
          priority: 'normal',
          targetType: 'all',
          icon: '/assets/aistudio/pwa-maskable-512x512_0957547c.png',
          url: '/ag-battle-apk-download',
          createdAtMs: now,
        },
        authResult.token
      ).catch(() => {});
    }

    res.json({ ok: true, target, job, vercelDeployTriggered: hookRes.triggered });
  });

  app.post('/api/admin/apk-config', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'settings', 'set');
    if (!isAdmin) {
      res.status(403).json({ error: 'Settings permission required to update APK config' });
      return;
    }

    const body = (req.body || {}) as {
      externalUrl?: unknown;
      githubRepo?: unknown;
      fileName?: unknown;
      version?: unknown;
      notes?: unknown;
      packageName?: unknown;
      sha256Fingerprints?: unknown;
      connectorType?: unknown;
    };
    const prevCfg = readStoredApkConfig();
    const rawUrl =
      body.externalUrl !== undefined
        ? typeof body.externalUrl === 'string'
          ? body.externalUrl.trim().slice(0, 500)
          : ''
        : prevCfg.externalUrl;
    if (
      rawUrl &&
      !isValidExternalApkUrl(rawUrl) &&
      !/^\/api\/app\/releases\/[a-zA-Z0-9_-]{3,128}\/download\.apk$/.test(rawUrl)
    ) {
      res.status(400).json({ error: 'APK download URL must be a valid public HTTPS URL.' });
      return;
    }

    const nextGithubRepo =
      body.githubRepo !== undefined ? sanitizeGithubRepo(body.githubRepo) : prevCfg.githubRepo;
    if (typeof body.githubRepo === 'string' && body.githubRepo.trim() && !nextGithubRepo) {
      res.status(400).json({ error: 'GitHub Repository must look like owner/repo (e.g. adhikary/ag-battle).' });
      return;
    }

    const nextPkg =
      body.packageName !== undefined
        ? sanitizeAndroidPackageName(body.packageName)
        : prevCfg.packageName;
    if (
      typeof body.packageName === 'string' &&
      body.packageName.trim() &&
      !/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(body.packageName.trim())
    ) {
      res.status(400).json({ error: 'Package Name must look like com.agbattle.app' });
      return;
    }

    const nextFingerprints =
      body.sha256Fingerprints !== undefined
        ? normalizeSha256FingerprintList(body.sha256Fingerprints)
        : prevCfg.sha256Fingerprints;

    ensureDataDir();
    const nextCfg: StoredApkConfig = {
      externalUrl: rawUrl,
      githubRepo: nextGithubRepo,
      fileName:
        body.fileName !== undefined ? sanitizeApkFileName(body.fileName) : prevCfg.fileName,
      version:
        typeof body.version === 'string' && body.version.trim()
          ? body.version.trim().slice(0, 32)
          : prevCfg.version,
      notes:
        body.notes !== undefined
          ? typeof body.notes === 'string'
            ? body.notes.trim().slice(0, 240)
            : ''
          : prevCfg.notes,
      packageName: nextPkg,
      sha256Fingerprints: nextFingerprints,
      connectorType:
        body.connectorType !== undefined
          ? sanitizeConnectorType(body.connectorType)
          : prevCfg.connectorType,
      updatedAtMs: Date.now(),
    };
    githubReleaseCache.delete(nextGithubRepo);
    fs.writeFileSync(APK_CONFIG_FILE, JSON.stringify(nextCfg, null, 2), { mode: 0o600 });
    res.json({ ok: true, config: nextCfg });
  });

  app.post(
    '/api/admin/apk-upload',
    express.raw({ type: 'application/octet-stream', limit: '150mb' }),
    async (req: Request, res: Response) => {
      const authResult = await verifyFirebaseUser(req);
      if (!authResult) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'settings', 'set');
      if (!isAdmin) {
        res.status(403).json({ error: 'Settings permission required to upload APK' });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length < 1024) {
        res.status(400).json({ error: 'Invalid or empty APK file payload.' });
        return;
      }
      if (
        req.body[0] !== 0x50 ||
        req.body[1] !== 0x4b ||
        req.body[2] !== 0x03 ||
        req.body[3] !== 0x04
      ) {
        res.status(400).json({ error: 'Uploaded file is not a valid Android APK archive.' });
        return;
      }

      const rawVersion = String(req.headers['x-apk-version'] || '').trim().slice(0, 32);
      const rawVersionCodeHeader = String(req.headers['x-apk-version-code'] || '').trim();
      const rawName = String(req.headers['x-apk-filename'] || '').trim();
      const rawNotesEncoded = String(req.headers['x-apk-notes'] || '').trim();
      const rawForceUpdate = String(req.headers['x-apk-force-update'] || '').trim().toLowerCase() === 'true';
      const rawPublish = String(req.headers['x-apk-publish'] || 'true').trim().toLowerCase() !== 'false';
      const rawMinVer = String(req.headers['x-apk-min-version'] || '').trim().slice(0, 32);
      const rawMinCode = normalizeApkVersionCode(req.headers['x-apk-min-version-code'], 0);

      let releaseNotes = '';
      if (rawNotesEncoded) {
        try {
          releaseNotes = decodeURIComponent(rawNotesEncoded).slice(0, 4000);
        } catch {
          releaseNotes = rawNotesEncoded.slice(0, 4000);
        }
      }

      if (!rawVersion) {
        res.status(400).json({ error: 'Version Name (X-Apk-Version) is required.' });
        return;
      }
      const versionCode = normalizeApkVersionCode(rawVersionCodeHeader, 0);
      if (versionCode < 1 || versionCode > 999999) {
        res.status(400).json({ error: 'A unique integer Version Code (1–999999) is required.' });
        return;
      }

      // Check existing vault + Firestore releases to prevent any duplicate versionCode or overwrite
      const existingVault = readStoredApkReleases();
      const existingFs = await fetchFirestoreApkReleases(true, authResult.token);
      const duplicateVault = existingVault.find((r) => r.versionCode === versionCode);
      const duplicateFs = existingFs.find((r) => r.versionCode === versionCode);
      if (duplicateVault || duplicateFs) {
        res.status(409).json({
          error: `Version Code #${versionCode} already exists (v${(duplicateVault || duplicateFs)?.versionName}). Increment Version Code so previous releases are never overwritten.`,
        });
        return;
      }

      ensureDataDir();
      if (!fs.existsSync(APK_DIR)) {
        fs.mkdirSync(APK_DIR, { recursive: true, mode: 0o700 });
      }
      if (!fs.existsSync(APK_RELEASES_DIR)) {
        fs.mkdirSync(APK_RELEASES_DIR, { recursive: true, mode: 0o700 });
      }

      const safeVerSlug = rawVersion.replace(/^v/i, '').replace(/[^a-zA-Z0-9._-]/g, '_') || '1_0_0';
      const uniqueSuffix = crypto.randomBytes(3).toString('hex');
      const releaseId = `rel_v${safeVerSlug}_c${versionCode}_${uniqueSuffix}`.slice(0, 96);
      const storedFileName = buildVersionedApkFileName(rawVersion, versionCode, uniqueSuffix);
      const displayFileName = rawName
        ? sanitizeApkFileNameShared(rawName, rawVersion)
        : buildVersionedApkFileName(rawVersion, versionCode);

      const finalPath = path.resolve(APK_RELEASES_DIR, storedFileName);
      if (!finalPath.startsWith(APK_RELEASES_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid target APK filename.' });
        return;
      }
      if (fs.existsSync(finalPath)) {
        res.status(409).json({ error: 'Target release file already exists. Refusing to overwrite.' });
        return;
      }

      const tmpPath = path.resolve(APK_RELEASES_DIR, `.${storedFileName}.${crypto.randomBytes(4).toString('hex')}.tmp`);
      const sha256 = crypto.createHash('sha256').update(req.body).digest('hex');

      try {
        fs.writeFileSync(tmpPath, req.body, { mode: 0o600 });
        fs.renameSync(tmpPath, finalPath);

        const releasedAtMs = Date.now();
        const downloadUrl = `/api/app/releases/${releaseId}/download.apk`;
        const newVaultEntry: StoredVaultApkRelease = {
          releaseId,
          versionName: rawVersion,
          versionCode,
          fileName: displayFileName,
          storedFileName,
          downloadUrl,
          sizeBytes: req.body.length,
          sha256,
          releaseNotes,
          published: rawPublish,
          isForceUpdate: rawForceUpdate,
          ...(rawMinVer ? { minSupportedVersion: rawMinVer } : {}),
          ...(rawMinCode > 0 ? { minSupportedVersionCode: rawMinCode } : {}),
          releasedAtMs,
          publishedByEmail: authResult.decoded.email || SUPER_ADMIN_EMAIL,
        };

        writeStoredApkReleases([newVaultEntry, ...existingVault]);

        const prevCfg = readStoredApkConfig();
        if (rawPublish) {
          const nextCfg: StoredApkConfig = {
            externalUrl: downloadUrl,
            githubRepo: prevCfg.githubRepo,
            fileName: displayFileName,
            version: rawVersion,
            notes: releaseNotes.slice(0, 240) || prevCfg.notes,
            packageName: prevCfg.packageName,
            sha256Fingerprints: prevCfg.sha256Fingerprints,
            connectorType: prevCfg.connectorType,
            updatedAtMs: releasedAtMs,
          };
          fs.writeFileSync(APK_CONFIG_FILE, JSON.stringify(nextCfg, null, 2), { mode: 0o600 });
        }

        firestoreApkReleasesCache = null;

        res.status(201).json({
          ok: true,
          release: {
            ...newVaultEntry,
            releaseDateIso: new Date(releasedAtMs).toISOString(),
            storageProvider: 'server_vault',
          },
          fileName: displayFileName,
          sizeBytes: req.body.length,
          sha256,
          downloadUrl,
        });
      } catch (err) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // Ignore temp cleanup failure
        }
        console.error('APK upload failure:', err);
        res.status(500).json({ error: 'Failed to store permanent APK release binary.' });
      }
    }
  );

  app.delete('/api/admin/apk-binary', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'settings', 'set');
    if (!isAdmin) {
      res.status(403).json({ error: 'Settings permission required' });
      return;
    }

    res.status(405).json({
      error:
        'Permanent release archive protection is active: uploaded APK binaries cannot be deleted or overwritten. Use Publish / Unpublish instead.',
    });
  });

  // Google AdMob Server-Side Verification (SSV), Anti-Replay Reward Validation & Reporting
  interface PublicAdMobRewardCaps {
    rewardedCoins: number;
    rewardedInterstitialCoins: number;
    dailyLimit: number;
  }

  let publicAdMobCapsCache: { fetchedAtMs: number; caps: PublicAdMobRewardCaps } | null = null;

  const readFirestoreNumberField = (
    fields: Record<string, Record<string, unknown>> | undefined,
    key: string,
    fallback: number,
    min: number,
    max: number
  ): number => {
    const raw = fields?.[key];
    if (!raw || typeof raw !== 'object') return fallback;
    const n = Number(
      (raw as { integerValue?: string; doubleValue?: number }).integerValue ??
        (raw as { doubleValue?: number }).doubleValue
    );
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(n)));
  };

  const getPublicAdMobRewardCaps = async (): Promise<PublicAdMobRewardCaps> => {
    const now = Date.now();
    if (publicAdMobCapsCache && now - publicAdMobCapsCache.fetchedAtMs < 60_000) {
      return publicAdMobCapsCache.caps;
    }
    const defaults: PublicAdMobRewardCaps = {
      rewardedCoins: 10,
      rewardedInterstitialCoins: 15,
      dailyLimit: 6,
    };
    try {
      const resp = await fetch(`${getFirestoreRestDocsBase()}/settings/public`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) return publicAdMobCapsCache?.caps || defaults;
      const docJson = (await resp.json()) as {
        fields?: Record<string, Record<string, unknown>>;
      };
      const f = docJson.fields;
      const watchAdFallback = readFirestoreNumberField(f, 'watchAdCoins', 10, 0, 500);
      const caps: PublicAdMobRewardCaps = {
        rewardedCoins: readFirestoreNumberField(f, 'admobRewardedCoins', watchAdFallback, 0, 500),
        rewardedInterstitialCoins: readFirestoreNumberField(
          f,
          'admobRewardedInterstitialCoins',
          15,
          0,
          500
        ),
        dailyLimit: readFirestoreNumberField(f, 'watchAdsDailyLimit', 6, 1, 50),
      };
      publicAdMobCapsCache = { fetchedAtMs: now, caps };
      return caps;
    } catch {
      return publicAdMobCapsCache?.caps || defaults;
    }
  };

  const MIN_AD_WATCH_MS = 3_000;

  app.post('/api/admob/reward/session', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const body = (req.body || {}) as { format?: unknown; expectedCoins?: unknown; purpose?: unknown };
    const format =
      body.format === 'rewarded_interstitial' ? 'rewarded_interstitial' : 'rewarded';
    const purpose: 'watch_and_earn' | 'watch_and_join_free' | 'watch_and_join_paid' =
      body.purpose === 'watch_and_join_free' || body.purpose === 'watch_and_join_paid'
        ? body.purpose
        : 'watch_and_earn';
    const isWatchJoin = purpose !== 'watch_and_earn';
    const uid = authResult.decoded.uid;

    const caps = await getPublicAdMobRewardCaps();
    const serverAllowedCoins =
      format === 'rewarded_interstitial' ? caps.rewardedInterstitialCoins : caps.rewardedCoins;
    const requestedCoins =
      typeof body.expectedCoins === 'number' && Number.isFinite(body.expectedCoins)
        ? Math.max(0, Math.min(500, Math.floor(body.expectedCoins)))
        : serverAllowedCoins;
    const expectedCoins = isWatchJoin ? 0 : Math.min(requestedCoins, serverAllowedCoins);

    const state = readAdMobState();
    const now = Date.now();
    const dayKey = new Date().toISOString().slice(0, 10);
    const cooldown = state.userCooldowns[uid];
    if (isWatchJoin) {
      if (cooldown?.lastWatchJoinAtMs && now - cooldown.lastWatchJoinAtMs < 4_000) {
        res.status(429).json({ error: 'Please wait a few seconds before loading another match ad.' });
        return;
      }
      if (cooldown && cooldown.watchJoinDayKey === dayKey && (cooldown.watchJoinCountToday || 0) >= 30) {
        res.status(429).json({
          error: 'Daily Watch & Join ad cap reached for today. You can still continue without an ad.',
        });
        return;
      }
    } else {
      if (cooldown && cooldown.lastRewardedAtMs > 0 && now - cooldown.lastRewardedAtMs < 8_000) {
        res.status(429).json({ error: 'Please wait a few seconds before watching another rewarded ad.' });
        return;
      }
      if (cooldown && cooldown.dayKey === dayKey && cooldown.claimsToday >= caps.dailyLimit) {
        res.status(429).json({
          error: `Daily limit of ${caps.dailyLimit} rewarded ads reached. Come back tomorrow!`,
        });
        return;
      }
    }

    const nonce = crypto.randomBytes(16).toString('hex');
    const signature = signAdMobRewardToken(nonce, uid, format, expectedCoins);
    const expiresAtMs = now + 15 * 60_000;

    state.sessions[nonce] = {
      nonce,
      uid,
      format,
      purpose,
      expectedCoins,
      createdAtMs: now,
      expiresAtMs,
      ssvVerified: false,
      consumed: false,
    };
    writeAdMobState(state);

    res.json({
      nonce,
      signature,
      customData: `${nonce}:${signature}`,
      format,
      purpose,
      expectedCoins,
      expiresAtMs,
    });
  });

  app.get('/api/admob/ssv', async (req: Request, res: Response) => {
    try {
      const fullUrl = req.originalUrl || '';
      const qIdx = fullUrl.indexOf('?');
      const rawQuery = qIdx >= 0 ? fullUrl.slice(qIdx + 1) : '';
      const sigMarker = '&signature=';
      const sigIdx = rawQuery.indexOf(sigMarker);
      if (sigIdx <= 0) {
        res.status(400).send('Missing SSV signature payload.');
        return;
      }

      const rawContentToVerify = rawQuery.slice(0, sigIdx);
      const decodedContentToVerify = decodeURIComponent(rawContentToVerify);
      const signatureB64 = String(req.query.signature || '').trim();
      const keyId = String(req.query.key_id || '').trim();
      const transactionId = String(req.query.transaction_id || '').trim();
      const customData = String(req.query.custom_data || '').trim();
      const userId = String(req.query.user_id || '').trim();

      if (!signatureB64 || !keyId || !transactionId) {
        res.status(400).send('Incomplete AdMob SSV callback parameters.');
        return;
      }

      const keys = await getAdMobGoogleVerifierKeys();
      const pem = keys.get(keyId);
      if (!pem) {
        res.status(400).send('Unknown AdMob SSV key_id.');
        return;
      }

      const sigNorm = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
      const sigBuf = Buffer.from(sigNorm, 'base64');
      const verifyBytes = (payload: string) => {
        const verifier = crypto.createVerify('SHA256');
        verifier.update(Buffer.from(payload, 'utf8'));
        return verifier.verify(pem, sigBuf);
      };
      const sigValid =
        verifyBytes(rawContentToVerify) ||
        (decodedContentToVerify !== rawContentToVerify && verifyBytes(decodedContentToVerify));
      if (!sigValid) {
        res.status(400).send('Invalid AdMob SSV signature.');
        return;
      }

      if (!customData) {
        // AdMob "Verify URL" test ping with optional custom_data omitted: signature is valid.
        res.status(200).send('OK');
        return;
      }

      const [nonce] = customData.split(':');
      const state = readAdMobState();
      if (state.usedTransactionIds[transactionId]) {
        res.status(200).send('OK');
        return;
      }

      const session = nonce ? state.sessions[nonce] : undefined;
      if (session && !session.consumed && (!userId || session.uid === userId)) {
        session.ssvVerified = true;
        session.ssvTransactionId = transactionId;
        session.ssvVerifiedAtMs = Date.now();
        state.usedTransactionIds[transactionId] = Date.now();
        writeAdMobState(state);
      }

      res.status(200).send('OK');
    } catch (err) {
      console.error('AdMob SSV callback error:', err);
      res.status(400).send('SSV verification failed.');
    }
  });

  app.post('/api/admob/reward/verify', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const body = (req.body || {}) as {
      nonce?: unknown;
      signature?: unknown;
      format?: unknown;
      nativeRewarded?: unknown;
      isNativeAndroid?: unknown;
    };
    const nonce = typeof body.nonce === 'string' ? body.nonce.trim() : '';
    const signature = typeof body.signature === 'string' ? body.signature.trim() : '';
    const nativeRewarded = Boolean(body.nativeRewarded);
    const isNativeAndroid = Boolean(body.isNativeAndroid);
    const uid = authResult.decoded.uid;

    if (!nonce || !signature) {
      res.status(400).json({ error: 'Missing reward verification nonce or signature.' });
      return;
    }

    const state = readAdMobState();
    const session = state.sessions[nonce];
    const now = Date.now();
    if (!session || session.uid !== uid) {
      res.status(403).json({ error: 'Invalid reward verification session.' });
      return;
    }
    if (body.format !== undefined && body.format !== session.format) {
      res.status(400).json({ error: 'Ad format mismatch for reward session.' });
      return;
    }
    if (session.consumed) {
      res.status(409).json({ error: 'Duplicate reward claim blocked (nonce already consumed).' });
      return;
    }
    if (now > session.expiresAtMs) {
      res.status(410).json({ error: 'Ad verification session expired. Please watch again.' });
      return;
    }

    const expectedSig = signAdMobRewardToken(nonce, uid, session.format, session.expectedCoins);
    const a = Buffer.from(signature, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(403).json({ error: 'Invalid reward session signature.' });
      return;
    }

    const sessionPurpose = session.purpose || 'watch_and_earn';
    const isWatchJoin = sessionPurpose !== 'watch_and_earn';
    const caps = await getPublicAdMobRewardCaps();
    const dayKey = new Date().toISOString().slice(0, 10);
    const cooldown = state.userCooldowns[uid];
    const prevClaimsToday = cooldown && cooldown.dayKey === dayKey ? cooldown.claimsToday : 0;
    const prevWatchJoinToday =
      cooldown && cooldown.watchJoinDayKey === dayKey ? cooldown.watchJoinCountToday || 0 : 0;

    if (isWatchJoin) {
      if (cooldown?.lastWatchJoinAtMs && now - cooldown.lastWatchJoinAtMs < 4_000) {
        res.status(429).json({ error: 'Ad verification cooldown active. Please wait a moment.' });
        return;
      }
      if (prevWatchJoinToday >= 30) {
        res.status(429).json({
          error: 'Daily Watch & Join ad cap reached for today. Continue without ad to join.',
        });
        return;
      }
    } else {
      if (cooldown && cooldown.lastRewardedAtMs > 0 && now - cooldown.lastRewardedAtMs < 8_000) {
        res.status(429).json({ error: 'Reward verification cooldown active. Please wait a moment.' });
        return;
      }
      if (prevClaimsToday >= caps.dailyLimit) {
        res.status(429).json({
          error: `Daily limit of ${caps.dailyLimit} rewarded ads reached. Come back tomorrow!`,
        });
        return;
      }
    }

    const requireSsvOnly = process.env.ADMOB_REQUIRE_SSV === 'true';
    if (!session.ssvVerified) {
      if (requireSsvOnly) {
        res.status(403).json({ error: 'Google AdMob SSV verification callback required.' });
        return;
      }
      if (!nativeRewarded || !isNativeAndroid) {
        res.status(400).json({
          error:
            'Ad completion could not be verified. Open AG BATTLE Android app to watch Google AdMob rewarded ads.',
        });
        return;
      }
      if (now - session.createdAtMs < MIN_AD_WATCH_MS) {
        res.status(400).json({
          error: 'Please watch the complete rewarded video before proceeding.',
        });
        return;
      }
    }

    session.consumed = true;
    session.consumedAtMs = now;
    if (isWatchJoin) {
      state.userCooldowns[uid] = {
        lastRewardedAtMs: cooldown?.lastRewardedAtMs || 0,
        dayKey: cooldown?.dayKey || dayKey,
        claimsToday: prevClaimsToday,
        watchJoinDayKey: dayKey,
        watchJoinCountToday: prevWatchJoinToday + 1,
        lastWatchJoinAtMs: now,
      };
    } else {
      state.userCooldowns[uid] = {
        ...(cooldown || {}),
        lastRewardedAtMs: now,
        dayKey,
        claimsToday: prevClaimsToday + 1,
      };
    }
    writeAdMobState(state);

    recordAdMobMetric({
      eventType: 'rewarded',
      format: session.format,
      placement: sessionPurpose,
      coins: session.expectedCoins,
    });
    void persistAdMobEventToFirestore(authResult.token, uid, {
      eventType: 'rewarded',
      format: session.format,
      placement: sessionPurpose,
      coins: session.expectedCoins,
    });

    res.json({
      verified: true,
      verificationMethod: session.ssvVerified ? 'admob_ssv' : 'native_signed_session',
      nonce,
      format: session.format,
      purpose: sessionPurpose,
      coinsApproved: session.expectedCoins,
      transactionId: session.ssvTransactionId || `agadm_${nonce.slice(0, 16)}`,
    });
  });

  const ADMOB_ALLOWED_FORMATS = new Set([
    'banner',
    'interstitial',
    'rewarded',
    'rewarded_interstitial',
    'native',
    'app_promo',
    'app_open',
  ]);

  async function persistAdMobEventToFirestore(
    idToken: string,
    uid: string,
    params: {
      eventType: string;
      format: string;
      placement?: string;
      coins?: number;
      errorCode?: number;
      errorMessage?: string;
      isNoFill?: boolean;
    }
  ): Promise<void> {
    if (!idToken || !uid) return;
    const safeFormat = ADMOB_ALLOWED_FORMATS.has(params.format) ? params.format : 'banner';
    const safeCoins = Math.max(0, Math.min(500, Math.floor(Number(params.coins) || 0)));
    const safePlacement = (params.placement || '').slice(0, 64);
    const eventId = `adm_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const nowIso = new Date().toISOString();
    try {
      const fields: Record<string, unknown> = {
        userId: { stringValue: uid },
        eventType: { stringValue: params.eventType },
        format: { stringValue: safeFormat },
        coins: { integerValue: String(safeCoins) },
        createdAtMs: { integerValue: String(Date.now()) },
        createdAt: { timestampValue: nowIso },
      };
      if (safePlacement) {
        fields.placement = { stringValue: safePlacement };
      }
      if (typeof params.errorCode === 'number' && Number.isFinite(params.errorCode)) {
        fields.errorCode = { integerValue: String(Math.floor(params.errorCode)) };
      }
      if (params.errorMessage) {
        fields.errorMessage = { stringValue: params.errorMessage.slice(0, 200) };
      }
      if (typeof params.isNoFill === 'boolean') {
        fields.isNoFill = { booleanValue: params.isNoFill };
      }
      await fetch(`${getFirestoreRestDocsBase()}/admobEvents?documentId=${encodeURIComponent(eventId)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields }),
      });
    } catch {
      // Non-blocking metrics persistence
    }
  }

  async function fetchAdMobEventsSummaryFromFirestore(adminToken: string) {
    const empty = {
      impressions: 0,
      clicks: 0,
      loaded: 0,
      failed: 0,
      failedRewardRequests: 0,
      noFillCount: 0,
      rewardedCompletions: 0,
      coinsDistributed: 0,
      byFormat: {} as Record<string, { impressions: number; clicks: number; rewarded: number; failed: number; noFill: number }>,
      byPlacement: {} as Record<string, { impressions: number; clicks: number; rewarded: number; failed: number }>,
      dailyStats: [] as Array<{ dayKey: string; rewardedCompletions: number; coinsDistributed: number; failed: number; noFill: number }>,
      recentRewards: [] as Array<{ txId: string; userId: string; format: string; placement: string; coins: number; atMs: number; status: 'SUCCESS' }>,
      recentErrors: [] as Array<AdMobErrorRecord & { atMs: number }>,
      updatedAtMs: 0,
    };
    if (!adminToken) return empty;
    try {
      const resp = await fetch(`${getFirestoreRestDocsBase()}/admobEvents?pageSize=500`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (!resp.ok) return empty;
      const data = (await resp.json()) as {
        documents?: Array<{
          name?: string;
          fields?: {
            userId?: { stringValue?: string };
            eventType?: { stringValue?: string };
            format?: { stringValue?: string };
            placement?: { stringValue?: string };
            coins?: { integerValue?: string; doubleValue?: number };
            errorCode?: { integerValue?: string; doubleValue?: number };
            errorMessage?: { stringValue?: string };
            isNoFill?: { booleanValue?: boolean };
            createdAtMs?: { integerValue?: string; doubleValue?: number };
          };
        }>;
      };
      const errors: Array<AdMobErrorRecord & { atMs: number }> = [];
      const dailyMap = new Map<string, { dayKey: string; rewardedCompletions: number; coinsDistributed: number; failed: number; noFill: number }>();
      for (const d of data.documents || []) {
        const f = d.fields;
        if (!f) continue;
        const docId = (d.name || '').split('/').pop() || '';
        const ev = f.eventType?.stringValue || '';
        const fmt = f.format?.stringValue || 'rewarded';
        const placement = (f.placement?.stringValue || '').trim().slice(0, 48);
        const userId = (f.userId?.stringValue || '').trim();
        const coins = Math.max(0, Math.floor(Number(f.coins?.integerValue ?? f.coins?.doubleValue ?? 0)));
        const ts = Number(f.createdAtMs?.integerValue ?? f.createdAtMs?.doubleValue ?? 0);
        const dayKey = ts > 0 ? new Date(ts).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
        const dayRow = dailyMap.get(dayKey) || { dayKey, rewardedCompletions: 0, coinsDistributed: 0, failed: 0, noFill: 0 };
        if (ts > empty.updatedAtMs) empty.updatedAtMs = ts;
        const curFmt = empty.byFormat[fmt] || { impressions: 0, clicks: 0, rewarded: 0, failed: 0, noFill: 0 };
        const curPlacement = placement
          ? empty.byPlacement[placement] || { impressions: 0, clicks: 0, rewarded: 0, failed: 0 }
          : null;
        if (ev === 'impression') {
          empty.impressions += 1;
          curFmt.impressions += 1;
          if (curPlacement) curPlacement.impressions += 1;
        } else if (ev === 'click') {
          empty.clicks += 1;
          curFmt.clicks += 1;
          if (curPlacement) curPlacement.clicks += 1;
        } else if (ev === 'loaded') {
          empty.loaded += 1;
        } else if (ev === 'failed') {
          empty.failed += 1;
          curFmt.failed += 1;
          dayRow.failed += 1;
          if (fmt === 'rewarded' || fmt === 'rewarded_interstitial') {
            empty.failedRewardRequests += 1;
          }
          const errorCode = f.errorCode?.integerValue !== undefined ? Number(f.errorCode.integerValue) : f.errorCode?.doubleValue;
          const isNoFill = Boolean(f.isNoFill?.booleanValue) || errorCode === 3;
          if (isNoFill) {
            empty.noFillCount += 1;
            curFmt.noFill += 1;
            dayRow.noFill += 1;
          }
          if (curPlacement) curPlacement.failed += 1;
          errors.push({
            format: fmt,
            placement: placement || undefined,
            errorCode: Number.isFinite(errorCode) ? errorCode : undefined,
            errorMessage: f.errorMessage?.stringValue || undefined,
            isNoFill,
            atMs: ts,
            createdAtMs: ts,
          });
        } else if (ev === 'rewarded') {
          empty.rewardedCompletions += 1;
          curFmt.rewarded += 1;
          empty.coinsDistributed += coins;
          dayRow.rewardedCompletions += 1;
          dayRow.coinsDistributed += coins;
          if (curPlacement) curPlacement.rewarded += 1;
          empty.recentRewards.push({
            txId: docId || `rw_${ts}`,
            userId,
            format: fmt,
            placement: placement || 'watch_earn_verified',
            coins,
            atMs: ts,
            status: 'SUCCESS',
          });
        }
        empty.byFormat[fmt] = curFmt;
        if (placement && curPlacement) {
          empty.byPlacement[placement] = curPlacement;
        }
        dailyMap.set(dayKey, dayRow);
      }
      errors.sort((a, b) => b.createdAtMs - a.createdAtMs);
      empty.recentErrors = errors.slice(0, 25);
      empty.recentRewards.sort((a, b) => b.atMs - a.atMs);
      empty.recentRewards = empty.recentRewards.slice(0, 30);
      empty.dailyStats = Array.from(dailyMap.values())
        .sort((a, b) => b.dayKey.localeCompare(a.dayKey))
        .slice(0, 7);
      return empty;
    } catch {
      return empty;
    }
  }

  app.post('/api/admob/events', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const body = (req.body || {}) as {
      eventType?: unknown;
      format?: unknown;
      placement?: unknown;
      coins?: unknown;
      errorCode?: unknown;
      errorMessage?: unknown;
      isNoFill?: unknown;
    };
    const ev = body.eventType;
    if (ev !== 'impression' && ev !== 'click' && ev !== 'loaded' && ev !== 'failed' && ev !== 'rewarded') {
      res.status(400).json({ error: 'Invalid AdMob event type.' });
      return;
    }
    const formatRaw = typeof body.format === 'string' ? body.format.trim().toLowerCase().slice(0, 32) : 'banner';
    const format = ADMOB_ALLOWED_FORMATS.has(formatRaw) ? formatRaw : 'banner';
    const placement = typeof body.placement === 'string' ? body.placement.trim().slice(0, 64) : '';
    const coins = typeof body.coins === 'number' ? body.coins : 0;
    const errorCode =
      typeof body.errorCode === 'number' && Number.isFinite(body.errorCode)
        ? Math.floor(body.errorCode)
        : undefined;
    const errorMessage =
      typeof body.errorMessage === 'string' ? body.errorMessage.trim().slice(0, 200) : undefined;
    const isNoFill =
      typeof body.isNoFill === 'boolean' ? body.isNoFill : errorCode === 3 ? true : undefined;

    recordAdMobMetric({
      eventType: ev,
      format,
      placement,
      coins,
      errorCode,
      errorMessage,
      isNoFill,
    });
    void persistAdMobEventToFirestore(authResult.token, authResult.decoded.uid, {
      eventType: ev,
      format,
      placement,
      coins,
      errorCode,
      errorMessage,
      isNoFill,
    });
    res.json({ ok: true });
  });

  // Admin-only AdMob OAuth 2.0 status (boolean flags only — never exposes secret values)
  app.get('/api/admob/oauth/status', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'admob', 'admob');
    if (!isAdmin) {
      res.status(403).json({ error: 'AdMob management permission required' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ...getAdMobOAuthStatusSnapshot(),
      rewardVerification: {
        ssvRequired: process.env.ADMOB_REQUIRE_SSV === 'true',
        mode:
          process.env.ADMOB_REQUIRE_SSV === 'true'
            ? 'strict_admob_ssv'
            : 'ssv_plus_signed_native_session',
        ssvEndpointPath: '/api/admob/ssv',
      },
    });
  });

  // Admin-only OAuth 2.0 authorization URL generator (returns Google OAuth URL for direct popup)
  app.get('/api/admob/oauth/url', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'admob', 'admob');
    if (!isAdmin) {
      res.status(403).json({ error: 'AdMob management permission required' });
      return;
    }
    const clientId = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_ID);
    const clientSecret = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_SECRET);
    if (!clientId || !clientSecret) {
      res.status(400).json({
        error:
          'ADMOB_CLIENT_ID and ADMOB_CLIENT_SECRET must be set in server environment secrets before reconnecting AdMob.',
      });
      return;
    }
    const redirectUri = getAdMobOAuthRedirectUri();
    const { url, nonce, scope } = createAdMobOAuthAuthorizationUrl({
      clientId,
      adminUid: authResult.decoded.uid,
      redirectUri,
    });
    res.setHeader('Set-Cookie', buildAdMobOAuthStateCookie(nonce));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ url, redirectUri, scope });
  });

  // OAuth 2.0 callback handler (registered both with and without trailing slash)
  const handleAdMobOAuthCallback = async (req: Request, res: Response) => {
    res.setHeader('Set-Cookie', buildClearAdMobOAuthStateCookie());
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    const oauthErr = typeof req.query.error === 'string' ? req.query.error.trim() : '';
    if (oauthErr) {
      const oauthDesc = typeof req.query.error_description === 'string' ? req.query.error_description.trim() : '';
      const safeErr = redactSensitiveText(oauthDesc || oauthErr);
      res.status(400).send(renderAdMobOAuthCallbackHtml(false, `Google OAuth denied: ${safeErr}`));
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const cookieNonce = parseCookieValue(req.headers.cookie, ADMOB_OAUTH_STATE_COOKIE_NAME);

    const consumed = consumeAdMobOAuthState(state, cookieNonce);
    if (!consumed || !code) {
      res
        .status(400)
        .send(
          renderAdMobOAuthCallbackHtml(
            false,
            'Invalid or expired OAuth state. Please click Reconnect AdMob again in a browser that allows cookies.'
          )
        );
      return;
    }

    const clientId = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_ID);
    const clientSecret = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_SECRET);
    if (!clientId || !clientSecret) {
      res
        .status(500)
        .send(
          renderAdMobOAuthCallbackHtml(
            false,
            'Server is missing ADMOB_CLIENT_ID or ADMOB_CLIENT_SECRET in environment secrets.'
          )
        );
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      let tokenResp: globalThis.Response;
      try {
        tokenResp = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: consumed.redirectUri,
            code_verifier: consumed.codeVerifier,
            grant_type: 'authorization_code',
          }).toString(),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      const rawText = await tokenResp.text();
      let tokenData: {
        access_token?: string;
        refresh_token?: string;
        scope?: string;
        error?: string;
        error_description?: string;
      } = {};
      try {
        tokenData = rawText ? JSON.parse(rawText) : {};
      } catch {
        tokenData = {};
      }

      if (!tokenResp.ok || !tokenData.access_token) {
        const msg = formatAdMobOAuthError(
          tokenData.error,
          tokenData.error_description,
          tokenResp.status,
          [clientSecret]
        );
        res.status(400).send(renderAdMobOAuthCallbackHtml(false, msg));
        return;
      }

      if (!tokenData.refresh_token) {
        res
          .status(400)
          .send(
            renderAdMobOAuthCallbackHtml(
              false,
              'Google did not return a refresh token. Remove previous app access at https://myaccount.google.com/permissions and click Reconnect AdMob again.'
            )
          );
        return;
      }

      // Immediately verify real AdMob Reporting API access using the brand-new token
      const pubResult = normalizeAdMobPublisherId(process.env.ADMOB_PUBLISHER_ID);
      let verifyWarning: string | undefined;
      let lastSuccessAtMs: number | undefined;
      if (pubResult.accountName) {
        const check = await verifyAdMobAccessTokenReport({
          accessToken: tokenData.access_token,
          accountName: pubResult.accountName,
          knownSecrets: [clientSecret, tokenData.refresh_token],
        });
        if (check.ok) {
          lastSuccessAtMs = Date.now();
        } else {
          verifyWarning = `Token saved, but live AdMob API check failed: ${check.error || 'Unknown error'}`;
        }
      } else {
        verifyWarning =
          'Token saved. Set ADMOB_PUBLISHER_ID (pub-XXXXXXXXXXXXXXXX) in server secrets to fetch live reports.';
      }

      saveAuthorizedAdMobRefreshToken({
        refreshToken: tokenData.refresh_token,
        clientId,
        clientSecret,
        scope: tokenData.scope,
        authorizedByUid: consumed.adminUid,
        lastSuccessAtMs,
      });

      res.status(200).send(renderAdMobOAuthCallbackHtml(true, undefined, verifyWarning));
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Google OAuth token exchange timed out. Please try again.'
          : redactSensitiveText(
              err instanceof Error ? err.message : 'Unable to exchange OAuth authorization code.'
            );
      res.status(500).send(renderAdMobOAuthCallbackHtml(false, msg));
    }
  };
  app.get(ADMOB_OAUTH_CALLBACK_PATH, handleAdMobOAuthCallback);
  app.get(`${ADMOB_OAUTH_CALLBACK_PATH}/`, handleAdMobOAuthCallback);

  // Admin-only live connection test (bypasses cached access token)
  app.post('/api/admob/oauth/test', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'admob', 'admob');
    if (!isAdmin) {
      res.status(403).json({ error: 'AdMob management permission required' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const summary = await fetchAdMobReportingSummary(fetch, { bypassAccessTokenCache: true });
    res.json({ admobReport: summary });
  });

  // Admin-only disconnect (clears only the stored OAuth reconnect token; keeps env vars & AdMob IDs)
  app.post('/api/admob/oauth/disconnect', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'admob', 'admob');
    if (!isAdmin) {
      res.status(403).json({ error: 'AdMob management permission required' });
      return;
    }
    clearAuthorizedAdMobRefreshToken();
    res.json({ ok: true, status: getAdMobOAuthStatusSnapshot() });
  });

  app.get('/api/admob/reporting', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const isAdmin = await isAuthorizedAdminCaller(authResult.token, authResult.decoded, 'admob', 'admob');
    if (!isAdmin) {
      res.status(403).json({ error: 'AdMob management permission required' });
      return;
    }

    const metrics = readAdMobMetrics();
    const fsAgg = await fetchAdMobEventsSummaryFromFirestore(authResult.token);
    const mergedByFormat: Record<string, { impressions: number; clicks: number; rewarded: number; failed: number; noFill: number }> = {};
    for (const [k, v] of Object.entries(metrics.byFormat || {})) {
      mergedByFormat[k] = {
        impressions: v.impressions || 0,
        clicks: v.clicks || 0,
        rewarded: v.rewarded || 0,
        failed: v.failed || 0,
        noFill: v.noFill || 0,
      };
    }
    for (const [k, v] of Object.entries(fsAgg.byFormat || {})) {
      const prev = mergedByFormat[k] || { impressions: 0, clicks: 0, rewarded: 0, failed: 0, noFill: 0 };
      mergedByFormat[k] = {
        impressions: Math.max(prev.impressions, v.impressions || 0),
        clicks: Math.max(prev.clicks, v.clicks || 0),
        rewarded: Math.max(prev.rewarded, v.rewarded || 0),
        failed: Math.max(prev.failed, v.failed || 0),
        noFill: Math.max(prev.noFill, v.noFill || 0),
      };
    }

    const mergedByPlacement: Record<string, { impressions: number; clicks: number; rewarded: number; failed: number }> = {};
    for (const [k, v] of Object.entries(metrics.byPlacement || {})) {
      mergedByPlacement[k] = {
        impressions: v.impressions || 0,
        clicks: v.clicks || 0,
        rewarded: v.rewarded || 0,
        failed: v.failed || 0,
      };
    }
    for (const [k, v] of Object.entries(fsAgg.byPlacement || {})) {
      const prev = mergedByPlacement[k] || { impressions: 0, clicks: 0, rewarded: 0, failed: 0 };
      mergedByPlacement[k] = {
        impressions: Math.max(prev.impressions, v.impressions || 0),
        clicks: Math.max(prev.clicks, v.clicks || 0),
        rewarded: Math.max(prev.rewarded, v.rewarded || 0),
        failed: Math.max(prev.failed, v.failed || 0),
      };
    }

    const admobReport = await fetchAdMobReportingSummary();

    const admobStateNow = readAdMobState();
    const nowTs = Date.now();
    const pendingVerificationCount = Object.values(admobStateNow.sessions || {}).filter(
      (s) => !s.consumed && s.expiresAtMs > nowTs
    ).length;

    const mergedRecentErrors = [
      ...(fsAgg.recentErrors || []),
      ...(metrics.recentErrors || []).map((e) => ({ ...e, atMs: e.createdAtMs })),
    ]
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 25);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      tracked: {
        impressions: Math.max(metrics.totalImpressions, fsAgg.impressions),
        clicks: Math.max(metrics.totalClicks, fsAgg.clicks),
        loaded: Math.max(metrics.totalLoaded, fsAgg.loaded),
        failed: Math.max(metrics.totalFailed, fsAgg.failed),
        failedRewardRequests: fsAgg.failedRewardRequests || 0,
        noFillCount: Math.max(metrics.totalNoFill || 0, fsAgg.noFillCount || 0),
        pendingVerificationCount,
        rewardedCompletions: Math.max(metrics.totalRewardedCompletions, fsAgg.rewardedCompletions),
        coinsDistributed: Math.max(metrics.totalCoinsRewarded, fsAgg.coinsDistributed),
        byFormat: mergedByFormat,
        byPlacement: mergedByPlacement,
        dailyStats: fsAgg.dailyStats || [],
        recentRewards: fsAgg.recentRewards || [],
        recentErrors: mergedRecentErrors,
        updatedAtMs: Math.max(metrics.updatedAtMs, fsAgg.updatedAtMs || 0),
      },
      admobReport,
      rewardVerification: {
        ssvRequired: process.env.ADMOB_REQUIRE_SSV === 'true',
        mode:
          process.env.ADMOB_REQUIRE_SSV === 'true'
            ? 'strict_admob_ssv'
            : 'ssv_plus_signed_native_session',
        ssvEndpointPath: '/api/admob/ssv',
      },
    });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      status: 'healthy',
      uptimeSec: Math.round(process.uptime()),
      timestampMs: Date.now(),
    });
  });

  // Owner-only API Key & Security Status (boolean flags only — never exposes secret values)
  app.get('/api/admin/security-status', async (req: Request, res: Response) => {
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (
      !isVerifiedOwnerIdentity({
        uid: authResult.decoded.uid,
        email: authResult.decoded.email,
        emailVerified: authResult.decoded.email_verified,
      })
    ) {
      res.status(403).json({ error: 'Owner account verification required' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildOwnerSecurityStatus('express'));
  });

  app.get('/api/admin/system-health', async (req: Request, res: Response) => {
    const startedMs = Date.now();
    const authResult = await verifyFirebaseUser(req);
    if (!authResult) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = await resolveAuthorizedAdminCaller(authResult.token, authResult.decoded);
    if (
      !caller ||
      (!hasServerAdminPermission(caller, 'live_metrics', 'dash') &&
        !hasServerAdminPermission(caller, 'dashboard', 'dash'))
    ) {
      res.status(403).json({ error: 'Live metrics permission required' });
      return;
    }

    const mem = process.memoryUsage();
    const rssMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
    const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
    const heapTotalMb = Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10;

    // Live recording vault storage check
    ensureRecordingsDir();
    let recordingFiles = 0;
    let recordingBytes = 0;
    let pendingChunkSessions = 0;
    try {
      const files = fs.readdirSync(RECORDINGS_DIR);
      for (const file of files) {
        if (!file.endsWith('.meta.json')) continue;
        const metaFull = path.resolve(RECORDINGS_DIR, file);
        if (!metaFull.startsWith(RECORDINGS_DIR + path.sep)) continue;
        try {
          const meta = JSON.parse(fs.readFileSync(metaFull, 'utf8')) as {
            recordingId?: string;
            sizeBytes?: number;
          };
          const recId = meta.recordingId || file.replace(/\.meta\.json$/, '');
          const p = resolveRecordingPaths(recId);
          let bytes = typeof meta.sizeBytes === 'number' ? meta.sizeBytes : 0;
          if (p && fs.existsSync(p.binPath)) {
            bytes = fs.statSync(p.binPath).size;
          }
          recordingFiles += 1;
          recordingBytes += bytes;
        } catch {
          // Skip malformed metadata
        }
      }
      if (fs.existsSync(RECORDING_CHUNKS_DIR)) {
        pendingChunkSessions = fs.readdirSync(RECORDING_CHUNKS_DIR).length;
      }
    } catch {
      // Safe fallback
    }

    // Live Firestore REST probe latency
    let firestoreOk = false;
    let firestoreLatencyMs = 0;
    const fsStart = Date.now();
    try {
      const probeRes = await fetch(`${getFirestoreRestDocsBase()}/settings/public`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${authResult.token}` },
      });
      firestoreOk = probeRes.ok;
      firestoreLatencyMs = Date.now() - fsStart;
    } catch {
      firestoreOk = false;
      firestoreLatencyMs = Date.now() - fsStart;
    }

    const activeCameraPublishers = Array.from(cameraPublishers.values()).filter((p) => p.isAlive).length;
    const activeCameraViewers = Array.from(cameraViewers.values()).filter((v) => v.isAlive).length;
    const wsClientsCount = cameraWss.clients.size;
    const storageUsedPct =
      MAX_VAULT_QUOTA_BYTES > 0
        ? Math.min(100, Math.round((recordingBytes / MAX_VAULT_QUOTA_BYTES) * 1000) / 10)
        : 0;
    const degraded = !firestoreOk || storageUsedPct >= 90;

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      status: degraded ? 'degraded' : 'healthy',
      timestampMs: Date.now(),
      serverProbeMs: Date.now() - startedMs,
      uptimeSec: Math.round(process.uptime()),
      nodeVersion: process.version,
      memory: {
        rssMb,
        heapUsedMb,
        heapTotalMb,
      },
      firestore: {
        ok: firestoreOk,
        latencyMs: firestoreLatencyMs,
      },
      realtime: {
        cameraPublishersCount: activeCameraPublishers,
        cameraViewersCount: activeCameraViewers,
        wsClientsCount,
      },
      push: {
        subscriptionsCount: subscriptions.length,
        uniqueUsersCount: new Set(subscriptions.map((s) => s.uid)).size,
        scheduledJobsCount: scheduledJobs.length,
      },
      storage: {
        recordingFiles,
        recordingBytes,
        maxQuotaBytes: MAX_VAULT_QUOTA_BYTES,
        usedPct: storageUsedPct,
        pendingChunkSessions,
      },
    });
  });

  app.get('/app-ads.txt', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    const candidatePath = path.resolve(ROOT_DIR, 'public', 'app-ads.txt');
    if (fs.existsSync(candidatePath)) {
      res.sendFile(candidatePath);
      return;
    }
    res.send('google.com, pub-1024293863647092, DIRECT, f08c47fec0942fa0\n');
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found' });
  });

  const DOWNLOAD_PAGE_PATHS = new Set([
    '/ag-battle-apk-download',
    '/download',
    '/apk',
    '/download-apk',
    '/get-app',
  ]);

  const normalizePathnameForRoute = (rawUrl: string): string => {
    try {
      const p = new URL(rawUrl || '/', 'http://localhost').pathname;
      return decodeURIComponent(p).toLowerCase().trim().replace(/\/+$/, '').replace(/\s+/g, '-') || '/';
    } catch {
      return '/';
    }
  };

  const injectDownloadPageMeta = (html: string): string =>
    html
      .replace(/<title>.*?<\/title>/i, '<title>AG Battle APK Download</title>')
      .replace(
        /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
        '<meta property="og:title" content="AG Battle APK Download" />'
      )
      .replace(
        /<meta\s+name="apple-mobile-web-app-title"\s+content="[^"]*"\s*\/?>/i,
        '<meta name="apple-mobile-web-app-title" content="AG Battle APK Download" />'
      );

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
    app.get(
      ['/admin', '/admin/', '/admin.html', /^\/admin\/.*$/],
      async (req: Request, res: Response, next: NextFunction) => {
        try {
          const adminHtmlPath = path.resolve(ROOT_DIR, 'admin.html');
          const rawAdminHtml = fs.readFileSync(adminHtmlPath, 'utf8');
          const html = await vite.transformIndexHtml(req.originalUrl, rawAdminHtml);
          res
            .status(200)
            .set({
              'Content-Type': 'text/html',
              'Cache-Control': 'no-store, no-cache, must-revalidate',
            })
            .end(html);
        } catch (err) {
          next(err);
        }
      }
    );
    app.get(
      [
        '/privacy-policy',
        '/privacy',
        '/terms-and-conditions',
        '/terms',
        '/about-us',
        '/about',
        '/faq',
        '/faqs',
        '/ag-battle-apk-download',
        '/AG-Battle-APK-Download',
        '/download',
        '/apk',
        '/download-apk',
        '/get-app',
      ],
      async (req: Request, res: Response, next: NextFunction) => {
        try {
          const indexPath = path.resolve(ROOT_DIR, 'index.html');
          const rawHtml = fs.readFileSync(indexPath, 'utf8');
          let html = await vite.transformIndexHtml(req.originalUrl, rawHtml);
          if (DOWNLOAD_PAGE_PATHS.has(normalizePathnameForRoute(req.originalUrl))) {
            html = injectDownloadPageMeta(html);
          }
          res
            .status(200)
            .set({
              'Content-Type': 'text/html',
              'Cache-Control': 'no-store, no-cache, must-revalidate',
            })
            .end(html);
        } catch (err) {
          next(err);
        }
      }
    );
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get(['/admin', '/admin/', '/admin.html', /^\/admin\/.*$/], (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.resolve(distDir, 'admin.html'));
    });
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        return next();
      }
      const indexFile = path.resolve(distDir, 'index.html');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      if (DOWNLOAD_PAGE_PATHS.has(normalizePathnameForRoute(req.originalUrl))) {
        try {
          const rawHtml = fs.readFileSync(indexFile, 'utf8');
          res.status(200).set({ 'Content-Type': 'text/html' }).end(injectDownloadPageMeta(rawHtml));
          return;
        } catch {
          // Fallback to sendFile below
        }
      }
      res.sendFile(indexFile);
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

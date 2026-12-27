import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { sendNotification as sendWebPushNotification, setVapidDetails } from 'web-push';
import type { UnifiedApkReleaseItem } from '../src/utils/apkVersionUtils.js';
import {
  compareSemverVersions,
  isValidApkDownloadTarget,
  isValidSemverVersion,
  mergePermanentApkReleases,
  normalizeUnifiedApkRelease,
  OFFICIAL_APK_DOWNLOAD_PAGE_URL,
  sanitizeApkFileName,
} from '../src/utils/apkVersionUtils.js';
import {
  isValidVercelDeployHookUrl,
  normalizeCertFingerprint,
  safeFetchApkHead,
  triggerVercelDeployHook,
  validatePublicHttpsUrl,
  verifyHmacSha256Signature,
} from '../server/apkAutomation.js';
import {
  applyApiSecurityHeaders,
  buildOwnerSecurityStatus,
  getConfiguredOwnerEmail,
  getEphemeralHmacKey,
  isAllowedCorsOrigin,
  isVerifiedOwnerIdentity,
  redactSensitiveText,
  SlidingWindowRateLimiter,
} from '../server/apiSecurity.js';
import {
  fetchAdMobReportingSummary,
  formatAdMobOAuthError,
  getAdMobOAuthStatusSnapshot,
  normalizeAdMobEnvValue,
  normalizeAdMobPublisherId,
  verifyAdMobAccessTokenReport,
} from '../server/admobReporting.js';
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
} from '../server/admobOAuth.js';

interface FirebaseAppletConfigFile {
  projectId?: string;
  firestoreDatabaseId?: string;
  apiKey?: string;
}

function loadFirebaseAppletConfig(): FirebaseAppletConfigFile {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfigFile;
    }
  } catch {
    // Env vars take precedence below
  }
  return {};
}

const firebaseAppletConfig = loadFirebaseAppletConfig();

const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || firebaseAppletConfig.projectId || 'gen-lang-client-0372029095';
const FIREBASE_DATABASE_ID =
  process.env.FIREBASE_DATABASE_ID || firebaseAppletConfig.firestoreDatabaseId || 'agbattle-india-mumbai';
const FIREBASE_WEB_API_KEY =
  (process.env.FIREBASE_WEB_API_KEY || '').trim() ||
  (process.env.VITE_FIREBASE_API_KEY || '').trim() ||
  firebaseAppletConfig.apiKey ||
  '';
const OWNER_EMAIL = getConfiguredOwnerEmail();
const apiRateLimiter = new SlidingWindowRateLimiter(5000);
const MIN_AD_WATCH_MS = 3_000;
const usedSsvTransactionIds = new Map<string, number>();
let admobVerifierKeysCache: { fetchedAtMs: number; keys: Map<string, string> } | null = null;

function getAdMobRewardHmacSecret(): string {
  const fromEnv = (
    process.env.ADMOB_REWARD_HMAC_SECRET ||
    process.env.ADMOB_SSV_HMAC_SECRET ||
    process.env.ADMOB_SSV_KEY ||
    ''
  ).trim();
  if (fromEnv.length >= 16) return fromEnv;
  return getEphemeralHmacKey();
}

async function getAdMobGoogleVerifierKeys(): Promise<Map<string, string>> {
  if (admobVerifierKeysCache && Date.now() - admobVerifierKeysCache.fetchedAtMs < 6 * 3600_000) {
    return admobVerifierKeysCache.keys;
  }
  const resp = await fetch('https://www.gstatic.com/admob/reward/verifier-keys.json', {
    cache: 'no-store',
  });
  if (!resp.ok) {
    throw new Error('Could not fetch Google AdMob SSV verifier keys.');
  }
  const data = (await resp.json()) as { keys?: Array<{ keyId?: number | string; pem?: string }> };
  const keys = new Map<string, string>();
  for (const entry of data.keys || []) {
    if (entry.keyId !== undefined && entry.pem) {
      keys.set(String(entry.keyId), entry.pem);
    }
  }
  admobVerifierKeysCache = { fetchedAtMs: Date.now(), keys };
  return keys;
}

async function getServerAdminMessaging() {
  try {
    const [{ cert, getApp, getApps, initializeApp }, { getMessaging }] = await Promise.all([
      import('firebase-admin/app'),
      import('firebase-admin/messaging'),
    ]);
    if (getApps().length > 0) {
      return getMessaging(getApp());
    }
    const rawSa = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
    if (rawSa) {
      const parsed = JSON.parse(rawSa) as Parameters<typeof cert>[0];
      const projectId =
        typeof parsed === 'object' && parsed && 'projectId' in parsed && typeof parsed.projectId === 'string'
          ? parsed.projectId
          : FIREBASE_PROJECT_ID;
      const app = initializeApp({
        credential: cert(parsed),
        projectId,
      });
      return getMessaging(app);
    }
    if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      const app = initializeApp({ projectId: FIREBASE_PROJECT_ID });
      return getMessaging(app);
    }
    return null;
  } catch {
    return null;
  }
}

export interface ApiRequest extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ApiResponse extends ServerResponse {
  status?: (code: number) => ApiResponse;
  json?: (payload: unknown) => void;
}

interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  token: string;
}

type FirestoreFieldValue = {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  arrayValue?: { values?: Array<{ stringValue?: string }> };
};

interface FirestoreDocResponse {
  fields?: Record<string, FirestoreFieldValue>;
}

interface ServerPublicSettings {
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
  admobRewardedCoins: number;
  admobRewardedInterstitialCoins: number;
  watchAdsDailyLimit: number;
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

const rewardedSessions = new Map<
  string,
  {
    uid: string;
    placement: string;
    purpose: 'watch_and_earn' | 'watch_and_join_free' | 'watch_and_join_paid';
    coins: number;
    expiresAtMs: number;
    createdAtMs: number;
    ssvVerified?: boolean;
    ssvTransactionId?: string;
    used: boolean;
  }
>();

let publicSettingsCache: { fetchedAtMs: number; data: ServerPublicSettings } | null = null;
const githubReleaseCache = new Map<string, { fetchedAtMs: number; releases: GithubApkReleaseInfo[] }>();

function sendJson(res: ApiResponse, statusCode: number, payload: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const nextRes = res.status(statusCode);
    if (typeof nextRes?.json === 'function') {
      nextRes.json(payload);
      return;
    }
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: ApiRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function readRawBody(req: ApiRequest): Promise<Buffer> {
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  if (Buffer.isBuffer(req.body)) return req.body;
  if (req.body && typeof req.body === 'object') {
    return Buffer.from(JSON.stringify(req.body), 'utf8');
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function encodeFsVal(val: unknown): Record<string, unknown> | null {
  if (val === undefined || val === null) return null;
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    const values = val.map(encodeFsVal).filter((v): v is Record<string, unknown> => v !== null);
    return { arrayValue: { values } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const enc = encodeFsVal(v);
      if (enc) fields[k] = enc;
    }
    return { mapValue: { fields } };
  }
  return null;
}

async function commitApkPublishJobFirestore(
  bearerToken: string,
  job: Record<string, unknown>,
  isCreate = true
): Promise<boolean> {
  if (!bearerToken || !job.id) return false;
  const docName = `projects/${FIREBASE_PROJECT_ID}/databases/${FIREBASE_DATABASE_ID}/documents/apkPublishJobs/${String(job.id)}`;
  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(job)) {
    const enc = encodeFsVal(v);
    if (enc) fields[k] = enc;
  }
  const updateTransforms = isCreate
    ? [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ]
    : [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }];
  try {
    const resp = await fetch(
      `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIREBASE_DATABASE_ID}/documents:commit`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: [{ update: { name: docName, fields }, updateTransforms }],
        }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}

function getBearerToken(req: ApiRequest): string {
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

function getFirestoreDocsBase(): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents`;
}

export function isValidPublicHttpsApkUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (trimmed.length > 600) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const rawHost = parsed.hostname.toLowerCase();
    const host = rawHost.replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (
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

function sanitizeGithubRepo(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(s)) {
    return s;
  }
  return '';
}

function parseVersionCodeFromText(text?: string): number {
  if (!text) return 0;
  const m = text.match(/versionCode\s*[:#]?\s*([0-9]{1,6})/i);
  if (!m) return 0;
  const n = Math.floor(Number(m[1]));
  return Number.isFinite(n) && n > 0 && n <= 999999 ? n : 0;
}

function readFsStr(fields: Record<string, FirestoreFieldValue> | undefined, key: string, fallback = ''): string {
  const v = fields?.[key]?.stringValue;
  return typeof v === 'string' ? v : fallback;
}

function readFsBool(fields: Record<string, FirestoreFieldValue> | undefined, key: string, fallback: boolean): boolean {
  const v = fields?.[key]?.booleanValue;
  return typeof v === 'boolean' ? v : fallback;
}

function readFsNum(
  fields: Record<string, FirestoreFieldValue> | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number
): number {
  const raw = fields?.[key];
  if (!raw) return fallback;
  const n = Number(raw.integerValue ?? raw.doubleValue);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

async function fetchPublicSettingsForServer(bypassCache = false): Promise<ServerPublicSettings> {
  const now = Date.now();
  if (!bypassCache && publicSettingsCache && now - publicSettingsCache.fetchedAtMs < 25_000) {
    return publicSettingsCache.data;
  }

  const defaults: ServerPublicSettings = {
    appName: 'AG BATTLE',
    appVersion: '2.4.0',
    latestVersionCode: 240,
    minSupportedVersion: '2.0.0',
    minSupportedVersionCode: 200,
    apkDownloadUrl: '',
    updateTitle: 'NEW UPDATE AVAILABLE!',
    updateDescription:
      'Please update your AG BATTLE application to the latest version to continue enjoying the best gaming experience.',
    releaseNotes: '',
    releaseDate: '',
    forceUpdate: false,
    updateAvailable: true,
    apkGithubRepo: sanitizeGithubRepo(process.env.GITHUB_REPO || ''),
    apkFileSizeBytes: 0,
    updateNoticeText: '',
    admobRewardedCoins: 10,
    admobRewardedInterstitialCoins: 15,
    watchAdsDailyLimit: 6,
  };

  try {
    const resp = await fetch(`${getFirestoreDocsBase()}/settings/public`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) {
      return publicSettingsCache?.data || defaults;
    }
    const docJson = (await resp.json()) as FirestoreDocResponse;
    const f = docJson.fields;
    const watchAdFallback = readFsNum(f, 'watchAdCoins', 10, 0, 500);
    const data: ServerPublicSettings = {
      appName: readFsStr(f, 'appName', 'AG BATTLE') || 'AG BATTLE',
      appVersion: readFsStr(f, 'appVersion', '2.4.0') || '2.4.0',
      latestVersionCode: readFsNum(f, 'latestVersionCode', 240, 1, 999999),
      minSupportedVersion: readFsStr(f, 'minSupportedVersion', '2.0.0') || '2.0.0',
      minSupportedVersionCode: readFsNum(f, 'minSupportedVersionCode', 200, 1, 999999),
      apkDownloadUrl: readFsStr(f, 'apkDownloadUrl', ''),
      updateTitle: readFsStr(f, 'updateTitle', defaults.updateTitle) || defaults.updateTitle,
      updateDescription:
        readFsStr(f, 'updateDescription', defaults.updateDescription) || defaults.updateDescription,
      releaseNotes: readFsStr(f, 'releaseNotes', ''),
      releaseDate: readFsStr(f, 'releaseDate', ''),
      forceUpdate: readFsBool(f, 'forceUpdate', false),
      updateAvailable: readFsBool(f, 'updateAvailable', true),
      apkGithubRepo:
        sanitizeGithubRepo(readFsStr(f, 'apkGithubRepo', '')) ||
        sanitizeGithubRepo(process.env.GITHUB_REPO || ''),
      apkFileSizeBytes: readFsNum(f, 'apkFileSizeBytes', 0, 0, 500_000_000),
      updateNoticeText: readFsStr(f, 'updateNoticeText', ''),
      admobRewardedCoins: readFsNum(f, 'admobRewardedCoins', watchAdFallback, 0, 500),
      admobRewardedInterstitialCoins: readFsNum(f, 'admobRewardedInterstitialCoins', 15, 0, 500),
      watchAdsDailyLimit: readFsNum(f, 'watchAdsDailyLimit', 6, 1, 50),
    };
    publicSettingsCache = { fetchedAtMs: now, data };
    return data;
  } catch {
    return publicSettingsCache?.data || defaults;
  }
}

async function fetchGithubApkReleases(
  repo: string,
  bypassCache = false
): Promise<GithubApkReleaseInfo[]> {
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
          isValidPublicHttpsApkUrl(a.browser_download_url)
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

    githubReleaseCache.set(cleanRepo, { fetchedAtMs: now, releases });
    return releases;
  } catch {
    return cached ? cached.releases : [];
  }
}

let firestoreApkCache: { fetchedAtMs: number; releases: UnifiedApkReleaseItem[] } | null = null;

async function fetchFirestoreApkReleasesFromRest(
  bypassCache = false,
  authToken?: string
): Promise<UnifiedApkReleaseItem[]> {
  const now = Date.now();
  if (!bypassCache && !authToken && firestoreApkCache && now - firestoreApkCache.fetchedAtMs < 20_000) {
    return firestoreApkCache.releases;
  }
  try {
    const queryBody = authToken
      ? { structuredQuery: { from: [{ collectionId: 'apkReleases' }], limit: 500 } }
      : {
          structuredQuery: {
            from: [{ collectionId: 'apkReleases' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'published' },
                op: 'EQUAL',
                value: { booleanValue: true },
              },
            },
            limit: 500,
          },
        };
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const resp = await fetch(`${getFirestoreDocsBase()}:runQuery`, {
      method: 'POST',
      headers,
      body: JSON.stringify(queryBody),
    });
    if (!resp.ok) {
      return firestoreApkCache?.releases || [];
    }
    const rows = (await resp.json()) as Array<{
      document?: { name?: string; fields?: Record<string, FirestoreFieldValue> };
    }>;
    const out: UnifiedApkReleaseItem[] = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      const docObj = row?.document;
      if (!docObj?.fields) continue;
      const f = docObj.fields;
      const docId = docObj.name?.split('/').pop() || readFsStr(f, 'id', '');
      const providerRaw = readFsStr(f, 'storageProvider', 'external_https');
      const normalized = normalizeUnifiedApkRelease(
        {
          releaseId: readFsStr(f, 'id', docId) || docId,
          versionName: readFsStr(f, 'versionName', ''),
          versionCode: readFsNum(f, 'versionCode', 0, 0, 999999),
          fileName: readFsStr(f, 'fileName', ''),
          downloadUrl: readFsStr(f, 'downloadUrl', ''),
          sizeBytes: readFsNum(f, 'sizeBytes', 0, 0, 500_000_000),
          releasedAtMs: readFsNum(f, 'releasedAtMs', 0, 0, 9_999_999_999_999),
          releaseNotes: readFsStr(f, 'releaseNotes', ''),
          published: readFsBool(f, 'published', true),
          storageProvider:
            providerRaw === 'github_release' ||
            providerRaw === 'server_vault' ||
            providerRaw === 'firebase_storage' ||
            providerRaw === 'external_https'
              ? providerRaw
              : 'external_https',
          isForceUpdate: readFsBool(f, 'isForceUpdate', false),
          minSupportedVersion: readFsStr(f, 'minSupportedVersion', '') || undefined,
          minSupportedVersionCode: readFsNum(f, 'minSupportedVersionCode', 0, 0, 999999) || undefined,
          sha256: readFsStr(f, 'sha256', '') || undefined,
          htmlUrl: readFsStr(f, 'htmlUrl', '') || undefined,
          checksumUrl: readFsStr(f, 'checksumUrl', '') || undefined,
          sourceOrigin: 'firestore',
        },
        'firestore'
      );
      if (normalized) out.push(normalized);
    }
    if (!authToken) {
      firestoreApkCache = { fetchedAtMs: now, releases: out };
    }
    return out;
  } catch {
    return firestoreApkCache?.releases || [];
  }
}

async function resolveMergedApkInfo(bypassCache = false, adminToken?: string) {
  const fsSettings = await fetchPublicSettingsForServer(bypassCache);
  const githubRepo = fsSettings.apkGithubRepo;
  const [githubReleases, fsReleases] = await Promise.all([
    githubRepo ? fetchGithubApkReleases(githubRepo, bypassCache) : Promise.resolve([]),
    fetchFirestoreApkReleasesFromRest(bypassCache, adminToken),
  ]);
  const ghUnified = githubReleases
    .map((g) => normalizeUnifiedApkRelease({ ...g, published: true, storageProvider: 'github_release', sourceOrigin: 'github_release' }, 'github_release'))
    .filter((item): item is UnifiedApkReleaseItem => Boolean(item));

  const allPublished = mergePermanentApkReleases([fsReleases, ghUnified], false);
  const adminAll = adminToken ? mergePermanentApkReleases([fsReleases, ghUnified], true) : allPublished;
  const latestArchive = allPublished[0] || null;
  const latestGithub = githubReleases[0] || null;
  const adminUrlValid = isValidApkDownloadTarget(fsSettings.apkDownloadUrl);
  const adminApkUrl = adminUrlValid ? fsSettings.apkDownloadUrl.trim() : '';

  const archiveBeatsSettingsBySemver =
    Boolean(latestArchive?.versionName) &&
    isValidSemverVersion(latestArchive!.versionName) &&
    (!isValidSemverVersion(fsSettings.appVersion) ||
      compareSemverVersions(latestArchive!.versionName, fsSettings.appVersion) >= 0);

  const useArchive =
    Boolean(latestArchive?.downloadUrl) &&
    (!adminApkUrl ||
      archiveBeatsSettingsBySemver ||
      (latestArchive!.versionCode > 0 && latestArchive!.versionCode >= fsSettings.latestVersionCode));

  const downloadUrl = useArchive
    ? latestArchive!.downloadUrl
    : adminApkUrl || latestArchive?.downloadUrl || '';
  const source: 'github_release' | 'server_file' | 'external_url' | 'pwa_only' = useArchive
    ? latestArchive!.storageProvider === 'github_release'
      ? 'github_release'
      : latestArchive!.storageProvider === 'server_vault'
      ? 'server_file'
      : 'external_url'
    : adminApkUrl
    ? adminApkUrl.startsWith('/api/app/releases/')
      ? 'server_file'
      : 'external_url'
    : latestGithub?.downloadUrl
    ? 'github_release'
    : 'pwa_only';

  const versionName =
    useArchive && latestArchive?.versionName
      ? latestArchive.versionName
      : fsSettings.appVersion || latestGithub?.version || '2.4.0';
  const versionCode =
    useArchive && latestArchive && latestArchive.versionCode > 0
      ? Math.max(latestArchive.versionCode, fsSettings.latestVersionCode)
      : Math.max(fsSettings.latestVersionCode, latestGithub?.versionCode || 0, 240);
  const sizeBytes =
    useArchive && latestArchive?.sizeBytes
      ? latestArchive.sizeBytes
      : fsSettings.apkFileSizeBytes || latestGithub?.sizeBytes || 0;
  const releaseDate =
    (useArchive && latestArchive?.releaseDateIso) || fsSettings.releaseDate || latestGithub?.releaseDate || '';
  const releaseNotes =
    (useArchive && latestArchive?.whatsNew) ||
    fsSettings.releaseNotes ||
    latestGithub?.whatsNew ||
    fsSettings.updateNoticeText ||
    '';

  return {
    configured: Boolean(downloadUrl),
    available: Boolean(downloadUrl) && fsSettings.updateAvailable !== false,
    updateAvailable: fsSettings.updateAvailable !== false,
    forceUpdate: Boolean(latestArchive?.isForceUpdate ?? fsSettings.forceUpdate),
    source,
    releaseId: latestArchive?.releaseId || '',
    appName: fsSettings.appName,
    packageName: 'com.agbattle.app',
    version: versionName,
    versionName,
    versionCode,
    minSupportedVersion: latestArchive?.minSupportedVersion || fsSettings.minSupportedVersion,
    minSupportedVersionCode: latestArchive?.minSupportedVersionCode || fsSettings.minSupportedVersionCode,
    downloadUrl,
    externalUrl: adminApkUrl,
    githubRepo,
    fileName: latestArchive?.fileName || latestGithub?.fileName || sanitizeApkFileName('', versionName),
    sizeBytes,
    releaseDate,
    updateTitle: fsSettings.updateTitle,
    updateDescription: fsSettings.updateDescription,
    whatsNew: releaseNotes,
    releaseNotes,
    notes: releaseNotes,
    releaseHtmlUrl: latestArchive?.htmlUrl || latestGithub?.htmlUrl || '',
    debugApkUrl: latestArchive?.debugApkUrl || latestGithub?.debugApkUrl || '',
    checksumUrl: latestArchive?.checksumUrl || latestGithub?.checksumUrl || '',
    allReleases: allPublished,
    previousReleases: allPublished.slice(1),
    totalReleases: allPublished.length,
    ...(adminToken ? { adminAllReleases: adminAll } : {}),
    updatedAtMs: latestArchive?.releasedAtMs || (releaseDate ? Date.parse(releaseDate) || Date.now() : Date.now()),
  };
}

async function verifyCaller(req: ApiRequest): Promise<VerifiedCaller | null> {
  const token = getBearerToken(req);
  if (!token) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        FIREBASE_WEB_API_KEY
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
      }>;
    };
    const user = data.users?.[0];
    if (!user?.localId) return null;
    return {
      uid: user.localId,
      email: (user.email || '').trim().toLowerCase(),
      emailVerified: Boolean(user.emailVerified),
      token,
    };
  } catch {
    return null;
  }
}

async function isAuthorizedAdmin(
  caller: VerifiedCaller,
  requiredPermission?: string
): Promise<boolean> {
  if (
    isVerifiedOwnerIdentity({
      uid: caller.uid,
      email: caller.email,
      emailVerified: caller.emailVerified,
    })
  ) {
    return true;
  }
  try {
    const docResp = await fetch(
      `${getFirestoreDocsBase()}/admins/${encodeURIComponent(caller.uid)}`,
      {
        headers: { Authorization: `Bearer ${caller.token}` },
      }
    );
    if (!docResp.ok) return false;
    const docJson = (await docResp.json()) as FirestoreDocResponse;
    const fields = docJson.fields;
    if (!fields) return false;
    if (fields.active?.booleanValue === false) return false;

    const role = (fields.role?.stringValue || 'admin').toLowerCase();
    if (role === 'owner' || role === 'super_admin') return true;

    const customPerms =
      fields.customPermissions?.arrayValue?.values
        ?.map((v) => v.stringValue || '')
        .filter(Boolean) || [];

    if (customPerms.length > 0 && requiredPermission) {
      return customPerms.includes(requiredPermission);
    }

    if (requiredPermission === 'admob') {
      return role === 'admin';
    }
    return [
      'admin',
      'tournament_manager',
      'support_manager',
      'finance_manager',
      'junior_moderator',
    ].includes(role);
  } catch {
    return false;
  }
}

function getClientIp(req: ApiRequest): string {
  const fwd = String(req.headers['x-forwarded-for'] || '');
  if (fwd) return fwd.split(',')[0].trim();
  const realIp = String(req.headers['x-real-ip'] || '');
  if (realIp) return realIp.trim();
  return req.socket?.remoteAddress || 'Unknown';
}

function parseUserAgentInfo(ua: string) {
  const lower = ua.toLowerCase();
  const isMobile = /android|iphone|ipod|mobile/.test(lower);
  const isTablet = /ipad|tablet/.test(lower);
  const deviceType = isTablet ? 'Tablet' : isMobile ? 'Mobile' : 'Desktop';

  let osName = 'Unknown OS';
  if (lower.includes('android')) osName = 'Android';
  else if (lower.includes('iphone') || lower.includes('ipad') || lower.includes('ios'))
    osName = 'iOS';
  else if (lower.includes('windows')) osName = 'Windows';
  else if (lower.includes('mac os') || lower.includes('macintosh')) osName = 'macOS';
  else if (lower.includes('linux')) osName = 'Linux';

  let browserName = 'Browser';
  if (lower.includes('edg/')) browserName = 'Edge';
  else if (lower.includes('opr/') || lower.includes('opera')) browserName = 'Opera';
  else if (lower.includes('samsungbrowser')) browserName = 'Samsung Internet';
  else if (lower.includes('chrome/')) browserName = 'Chrome';
  else if (lower.includes('firefox/')) browserName = 'Firefox';
  else if (lower.includes('safari/')) browserName = 'Safari';

  return { deviceType, osName, browserName };
}

export function getApiPathname(req: ApiRequest): string {
  const queryApiPath = req.query?.__apiPath;
  if (typeof queryApiPath === 'string' && queryApiPath.startsWith('/api')) {
    return queryApiPath;
  }
  const rawUrl = req.url || '/api/health';
  try {
    const u = new URL(rawUrl, 'https://ag-battle.vercel.app');
    const spPath = u.searchParams.get('__apiPath');
    if (spPath && spPath.startsWith('/api')) {
      return spPath;
    }
    if (u.pathname.startsWith('/api') && u.pathname !== '/api/router') {
      return u.pathname;
    }
    const routeParam = req.query?.route;
    if (Array.isArray(routeParam)) {
      return `/api/${routeParam.join('/')}`;
    }
    if (typeof routeParam === 'string' && routeParam) {
      return `/api/${routeParam}`;
    }
    return u.pathname;
  } catch {
    return '/api/health';
  }
}

function getQueryParam(req: ApiRequest, key: string): string {
  const qv = req.query?.[key];
  if (typeof qv === 'string') return qv;
  if (Array.isArray(qv) && qv[0]) return qv[0];
  try {
    const u = new URL(req.url || '/', 'https://ag-battle.vercel.app');
    return u.searchParams.get(key) || '';
  } catch {
    return '';
  }
}

function signRewardPayload(
  uid: string,
  nonce: string,
  placement: string,
  coins: number,
  expiresAtMs: number,
  purpose: 'watch_and_earn' | 'watch_and_join_free' | 'watch_and_join_paid' = 'watch_and_earn'
): string {
  const payload =
    purpose === 'watch_and_earn'
      ? `${uid}:${nonce}:${placement}:${coins}:${expiresAtMs}`
      : `${uid}:${nonce}:${placement}:${coins}:${expiresAtMs}:${purpose}`;
  const rawHmac = crypto
    .createHmac('sha256', getAdMobRewardHmacSecret())
    .update(payload)
    .digest('hex');
  return purpose === 'watch_and_earn'
    ? `${coins}.${expiresAtMs}.${rawHmac}`
    : `${coins}.${expiresAtMs}.${purpose}.${rawHmac}`;
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    await handleApiRequest(req, res);
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, 500, {
        error: 'Server temporarily unavailable. Please try again shortly.',
        detail: process.env.NODE_ENV === 'production' ? undefined : redactSensitiveText(err),
      });
    }
  }
}

async function handleApiRequest(req: ApiRequest, res: ApiResponse): Promise<void> {
  applyApiSecurityHeaders(res);

  const origin = String(req.headers.origin || '').trim();
  if (origin && isAllowedCorsOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Apk-Filename, X-Apk-Version, X-AG-Publish-Signature'
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  }

  if (req.method === 'OPTIONS') {
    if (origin && !isAllowedCorsOrigin(origin)) {
      sendJson(res, 403, { error: 'Origin not allowed' });
      return;
    }
    res.statusCode = 204;
    res.end();
    return;
  }

  const pathname = getApiPathname(req).replace(/\/+$/, '') || '/api/health';

  // Sliding-window rate limiting to prevent abuse and brute force attacks
  if (pathname !== '/api/health') {
    const clientIp = getClientIp(req);
    const isSensitiveRoute =
      pathname.startsWith('/api/admin/') ||
      pathname.startsWith('/api/webhooks/') ||
      pathname.startsWith('/api/admob/reward/') ||
      pathname === '/api/push/send' ||
      pathname === '/api/push/test-self';
    const limitResult = apiRateLimiter.check(
      `${isSensitiveRoute ? 'strict' : 'std'}:${clientIp}:${pathname.split('/').slice(0, 4).join('/')}`,
      isSensitiveRoute ? 45 : 180,
      60_000
    );
    res.setHeader('X-RateLimit-Remaining', String(limitResult.remaining));
    if (!limitResult.allowed) {
      res.setHeader('Retry-After', String(limitResult.retryAfterSec));
      sendJson(res, 429, { error: 'Too many requests. Please try again shortly.' });
      return;
    }
  }

  // 1. Health check
  if (pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      status: 'healthy',
      runtime: 'vercel-serverless',
      uptimeSec: Math.round(process.uptime()),
      timestampMs: Date.now(),
    });
    return;
  }

  // 1B. Owner-only API Key & Security Status (returns boolean configured flags only — never secret values)
  if (pathname === '/api/admin/security-status' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    if (
      !isVerifiedOwnerIdentity({
        uid: caller.uid,
        email: caller.email,
        emailVerified: caller.emailVerified,
      })
    ) {
      sendJson(res, 403, { error: 'Owner account verification required' });
      return;
    }
    sendJson(res, 200, buildOwnerSecurityStatus('vercel-serverless'));
    return;
  }

  // 2. App Version, Merged APK Release Info & Direct APK Redirect
  if (pathname === '/api/app/version' && req.method === 'GET') {
    const bypass = getQueryParam(req, 'refresh') === '1' || getQueryParam(req, 'force') === '1';
    const info = await resolveMergedApkInfo(bypass);
    const officialDownloadUrl = info.downloadUrl || OFFICIAL_APK_DOWNLOAD_PAGE_URL;
    sendJson(res, 200, {
      latest_version: info.versionName,
      minimum_supported_version: info.minSupportedVersion,
      download_url: officialDownloadUrl,
      official_download_page: OFFICIAL_APK_DOWNLOAD_PAGE_URL,
      release_notes: info.whatsNew || info.releaseNotes || '',
      release_date: info.releaseDate || '',
      mandatory_update: Boolean(info.forceUpdate),
      buildId:
        process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ||
        process.env.npm_package_version ||
        info.versionName,
      version: info.versionName,
      versionName: info.versionName,
      versionCode: info.versionCode,
      minSupportedVersion: info.minSupportedVersion,
      minSupportedVersionCode: info.minSupportedVersionCode,
      forceUpdate: info.forceUpdate,
      updateAvailable: info.updateAvailable,
      downloadUrl: officialDownloadUrl,
      releaseNotes: info.whatsNew || info.releaseNotes || '',
      releaseDate: info.releaseDate || '',
      updatedAtMs: info.updatedAtMs,
    });
    return;
  }

  if (pathname === '/api/app/releases' && req.method === 'GET') {
    const bypass = getQueryParam(req, 'refresh') === '1' || getQueryParam(req, 'force') === '1';
    const wantUnpublished = getQueryParam(req, 'includeUnpublished') === '1';
    let adminToken = '';
    if (wantUnpublished) {
      const caller = await verifyCaller(req);
      if (caller && (await isAuthorizedAdmin(caller, 'settings'))) {
        adminToken = caller.token;
      }
    }
    const info = await resolveMergedApkInfo(bypass, adminToken || undefined);
    const allPublished = info.allReleases || [];
    const list = adminToken && info.adminAllReleases ? info.adminAllReleases : allPublished;
    sendJson(res, 200, {
      latestRelease: allPublished[0] || null,
      previousReleases: allPublished.slice(1),
      allReleases: list,
      publishedCount: allPublished.length,
      totalCount: list.length,
    });
    return;
  }

  const releaseDownloadMatch = pathname.match(/^\/api\/app\/releases\/([a-zA-Z0-9_-]{3,128})\/download\.apk$/);
  if (releaseDownloadMatch && req.method === 'GET') {
    const releaseId = releaseDownloadMatch[1];
    const info = await resolveMergedApkInfo(false);
    const target = (info.allReleases || []).find((r) => r.releaseId === releaseId);
    if (target && target.downloadUrl && isValidPublicHttpsApkUrl(target.downloadUrl)) {
      res.statusCode = 302;
      res.setHeader('Location', target.downloadUrl);
      res.setHeader('Cache-Control', 'no-store');
      res.end();
      return;
    }
    sendJson(res, 404, { error: 'Requested APK release binary was not found.' });
    return;
  }

  if (pathname === '/api/app/apk-info' && req.method === 'GET') {
    const bypass = getQueryParam(req, 'refresh') === '1' || getQueryParam(req, 'force') === '1';
    const wantUnpublished = getQueryParam(req, 'includeUnpublished') === '1';
    let adminToken = '';
    if (wantUnpublished) {
      const caller = await verifyCaller(req);
      if (caller && (await isAuthorizedAdmin(caller, 'settings'))) {
        adminToken = caller.token;
      }
    }
    const info = await resolveMergedApkInfo(bypass, adminToken || undefined);
    sendJson(res, 200, info);
    return;
  }

  if (pathname === '/api/app/download.apk' && req.method === 'GET') {
    const info = await resolveMergedApkInfo(false);
    if (info.downloadUrl && isValidPublicHttpsApkUrl(info.downloadUrl)) {
      res.statusCode = 302;
      res.setHeader('Location', info.downloadUrl);
      res.setHeader('Cache-Control', 'no-store');
      res.end();
      return;
    }
    sendJson(res, 404, { error: 'APK package has not been published yet.' });
    return;
  }

  if (pathname === '/api/webhooks/apk-publish' && req.method === 'POST') {
    const secret = String(process.env.APK_PUBLISH_WEBHOOK_SECRET || '').trim();
    if (!secret) {
      sendJson(res, 503, { error: 'APK_PUBLISH_WEBHOOK_SECRET is not configured.' });
      return;
    }
    const rawBuf = await readRawBody(req);
    const sigHeader = String(req.headers['x-ag-publish-signature'] || '');
    if (!verifyHmacSha256Signature(rawBuf, sigHeader, secret)) {
      sendJson(res, 401, { error: 'Invalid webhook signature.' });
      return;
    }
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON payload.' });
      return;
    }
    publicSettingsCache = null;
    githubReleaseCache.clear();
    sendJson(res, 200, {
      ok: true,
      jobId: String(payload.jobId || ''),
      status: payload.status === 'published' ? 'published' : 'failed',
    });
    return;
  }

  if (pathname === '/api/admin/apk-verify-url' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'settings');
    if (!allowed) {
      sendJson(res, 403, { error: 'Settings permission required' });
      return;
    }
    const body = await readJsonBody(req);
    const candidate = typeof body.url === 'string' ? body.url.trim() : '';
    try {
      const head = await safeFetchApkHead(candidate, 8000);
      sendJson(res, 200, {
        ok: head.ok,
        status: head.status,
        finalUrl: head.finalUrl,
        sizeBytes: head.sizeBytes,
        contentType: head.contentType,
        redirects: head.redirects,
      });
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not validate or reach APK URL',
      });
    }
    return;
  }

  if (pathname === '/api/admin/apk-automation-status' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'settings');
    if (!allowed) {
      sendJson(res, 403, { error: 'Settings permission required' });
      return;
    }
    const ghRepo = sanitizeGithubRepo(process.env.GITHUB_REPO || '');
    const certs = String(process.env.OFFICIAL_APK_CERT_SHA256 || '')
      .split(/[\n,;]+/)
      .map(normalizeCertFingerprint)
      .filter((s) => s.length === 64);
    sendJson(res, 200, {
      directVaultAvailable: false,
      githubRepoConfigured: Boolean(ghRepo),
      githubRepo: ghRepo,
      githubTokenConfigured: Boolean(String(process.env.GITHUB_TOKEN || '').trim()),
      vercelHookConfigured: isValidVercelDeployHookUrl(String(process.env.VERCEL_DEPLOY_HOOK_URL || '')),
      webhookSecretConfigured: Boolean(String(process.env.APK_PUBLISH_WEBHOOK_SECRET || '').trim()),
      certPinningConfigured: certs.length > 0,
      officialCertCount: certs.length,
    });
    return;
  }

  if (pathname === '/api/admin/apk-jobs' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'settings');
    if (!allowed) {
      sendJson(res, 403, { error: 'Settings permission required' });
      return;
    }
    try {
      const resp = await fetch(`${getFirestoreDocsBase()}/apkPublishJobs?pageSize=50`, {
        headers: { Authorization: `Bearer ${caller.token}`, Accept: 'application/json' },
      });
      if (!resp.ok) {
        sendJson(res, 200, { jobs: [] });
        return;
      }
      const data = (await resp.json()) as {
        documents?: Array<{ fields?: Record<string, Record<string, unknown>> }>;
      };
      const jobs = (data.documents || []).map((d) => {
        const f = d.fields || {};
        const str = (k: string) => String((f[k] as { stringValue?: string } | undefined)?.stringValue || '');
        const num = (k: string) =>
          Number(
            (f[k] as { integerValue?: string; doubleValue?: number } | undefined)?.integerValue ??
              (f[k] as { doubleValue?: number } | undefined)?.doubleValue ??
              0
          );
        const bool = (k: string) => Boolean((f[k] as { booleanValue?: boolean } | undefined)?.booleanValue);
        return {
          id: str('id'),
          action: str('action'),
          status: str('status'),
          releaseType: str('releaseType') || undefined,
          sourceUrl: str('sourceUrl') || undefined,
          releaseId: str('releaseId') || undefined,
          versionName: str('versionName') || undefined,
          versionCode: num('versionCode') || undefined,
          packageName: str('packageName') || undefined,
          sizeBytes: num('sizeBytes') || undefined,
          sha256: str('sha256') || undefined,
          signingCertSha256: str('signingCertSha256') || undefined,
          downloadUrl: str('downloadUrl') || undefined,
          releaseNotes: str('releaseNotes') || undefined,
          forceUpdate: bool('forceUpdate'),
          notifyUsers: bool('notifyUsers'),
          vercelDeployTriggered: bool('vercelDeployTriggered'),
          githubReleaseUrl: str('githubReleaseUrl') || undefined,
          errorMessage: str('errorMessage') || undefined,
          createdByEmail: str('createdByEmail'),
          createdAtMs: num('createdAtMs'),
          updatedAtMs: num('updatedAtMs'),
          steps: [],
        };
      });
      jobs.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      sendJson(res, 200, { jobs });
    } catch {
      sendJson(res, 200, { jobs: [] });
    }
    return;
  }

  if (pathname === '/api/admin/apk-auto-publish' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'settings');
    if (!allowed) {
      sendJson(res, 403, { error: 'Settings permission required' });
      return;
    }
    const body = await readJsonBody(req);
    const rawUrl = typeof body.apkUrl === 'string' ? body.apkUrl.trim() : '';
    const releaseNotes = typeof body.releaseNotes === 'string' ? body.releaseNotes.trim().slice(0, 4000) : '';
    const releaseType =
      body.releaseType === 'bugfix' || body.releaseType === 'security' ? body.releaseType : 'release';
    const forceUpdate = Boolean(body.forceUpdate);
    const notifyUsers = body.notifyUsers !== false;
    const minCode = Math.max(0, Math.floor(Number(body.minSupportedVersionCode) || 0));
    const now = Date.now();
    const jobId = `job_${now}_${crypto.randomBytes(3).toString('hex')}`;

    try {
      const validated = await validatePublicHttpsUrl(rawUrl);
      const info = await resolveMergedApkInfo(false, caller.token);
      const ghRepo = sanitizeGithubRepo(info.githubRepo || process.env.GITHUB_REPO || '');
      const ghToken = String(process.env.GITHUB_TOKEN || '').trim();
      if (!ghRepo || !ghToken) {
        sendJson(res, 400, {
          ok: false,
          error:
            'Automated publishing on Vercel requires GITHUB_REPO and GITHUB_TOKEN secrets to dispatch the verification & GitHub Release workflow.',
        });
        return;
      }

      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      const callbackUrl = host ? `https://${host}/api/webhooks/apk-publish` : '';

      const dispatchResp = await fetch(
        `https://api.github.com/repos/${ghRepo}/actions/workflows/auto-publish-apk.yml/dispatches`,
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
              min_version_code: String(minCode),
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

      const jobRecord: Record<string, unknown> = {
        id: jobId,
        action: 'github_actions_publish',
        status: 'queued',
        releaseType,
        sourceUrl: validated.url.toString().slice(0, 600),
        releaseNotes,
        forceUpdate,
        notifyUsers,
        steps: [
          {
            step: 'validating',
            status: 'done',
            detail: `Validated public HTTPS host ${validated.hostname}`,
            atMs: now,
          },
          {
            step: 'uploading',
            status: 'running',
            detail: `Queued auto-publish-apk.yml on ${ghRepo}`,
            atMs: now,
          },
        ],
        createdByUid: caller.uid,
        createdByEmail: (caller.email || OWNER_EMAIL).toLowerCase(),
        createdAtMs: now,
        updatedAtMs: now,
      };
      await commitApkPublishJobFirestore(caller.token, jobRecord, true);
      sendJson(res, 202, { ok: true, mode: 'github_actions', job: jobRecord });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Automated APK publish failed.';
      sendJson(res, 400, { ok: false, error: msg });
    }
    return;
  }

  if (pathname === '/api/admin/apk-rollback' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'settings');
    if (!allowed) {
      sendJson(res, 403, { error: 'Settings permission required' });
      return;
    }
    const body = await readJsonBody(req);
    const releaseId = typeof body.releaseId === 'string' ? body.releaseId.trim() : '';
    const versionCode = Math.max(0, Math.floor(Number(body.versionCode) || 0));
    const notifyUsers = Boolean(body.notifyUsers);

    const info = await resolveMergedApkInfo(true, caller.token);
    const pool = info.adminAllReleases || info.allReleases || [];
    const target = pool.find(
      (r) => (releaseId && r.releaseId === releaseId) || (versionCode > 0 && r.versionCode === versionCode)
    );
    if (!target) {
      sendJson(res, 404, { error: 'Target archived APK release not found.' });
      return;
    }

    const now = Date.now();
    const docPath = `projects/${FIREBASE_PROJECT_ID}/databases/${FIREBASE_DATABASE_ID}/documents/settings/public`;
    const patchFields: Record<string, Record<string, unknown>> = {
      appVersion: { stringValue: target.versionName.slice(0, 32) },
      latestVersionCode: { integerValue: String(Math.max(1, target.versionCode)) },
      apkDownloadUrl: { stringValue: target.downloadUrl.slice(0, 600) },
      apkFileSizeBytes: { integerValue: String(Math.max(0, Math.floor(target.sizeBytes || 0))) },
      releaseNotes: { stringValue: (target.whatsNew || '').slice(0, 2000) },
      releaseDate: {
        stringValue: (target.releaseDateIso || new Date(target.releasedAtMs || now).toISOString()).slice(0, 10),
      },
      forceUpdate: { booleanValue: Boolean(target.isForceUpdate) },
      updateAvailable: { booleanValue: true },
    };
    const commitResp = await fetch(
      `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIREBASE_DATABASE_ID}/documents:commit`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${caller.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          writes: [
            {
              update: { name: docPath, fields: patchFields },
              updateMask: { fieldPaths: Object.keys(patchFields) },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
        }),
      }
    );
    if (!commitResp.ok) {
      sendJson(res, 500, { error: 'Failed to update live release pointer in Firestore.' });
      return;
    }
    publicSettingsCache = null;
    githubReleaseCache.clear();
    const hookRes = await triggerVercelDeployHook(String(process.env.VERCEL_DEPLOY_HOOK_URL || ''));
    const jobRecord: Record<string, unknown> = {
      id: `job_rb_${now}_${crypto.randomBytes(3).toString('hex')}`,
      action: 'rollback',
      status: 'rolled_back',
      releaseId: target.releaseId,
      versionName: target.versionName,
      versionCode: target.versionCode,
      sizeBytes: target.sizeBytes || 0,
      downloadUrl: target.downloadUrl,
      releaseNotes: target.whatsNew || '',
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
      createdByUid: caller.uid,
      createdByEmail: (caller.email || OWNER_EMAIL).toLowerCase(),
      createdAtMs: now,
      updatedAtMs: now,
    };
    await commitApkPublishJobFirestore(caller.token, jobRecord, true);
    sendJson(res, 200, { ok: true, target, job: jobRecord, vercelDeployTriggered: hookRes.triggered });
    return;
  }

  if (pathname === '/api/admin/apk-binary' && req.method === 'DELETE') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'settings');
    if (!allowed) {
      sendJson(res, 403, { error: 'Settings permission required' });
      return;
    }
    sendJson(res, 405, {
      error:
        'Permanent release archive protection is active: uploaded APK binaries cannot be deleted or overwritten. Use Publish / Unpublish instead.',
    });
    return;
  }

  if (pathname === '/api/admin/apk-upload' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'settings');
    if (!allowed) {
      sendJson(res, 403, { error: 'Settings permission required' });
      return;
    }
    sendJson(res, 501, {
      error:
        'Direct server vault upload requires the Node.js server runtime. Use Firebase Storage upload or a permanent HTTPS APK URL instead.',
    });
    return;
  }

  if (pathname === '/api/admin/apk-config' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'settings');
    if (!allowed) {
      sendJson(res, 403, { error: 'Settings permission required' });
      return;
    }

    const body = await readJsonBody(req);
    const patchFields: Record<string, Record<string, unknown>> = {};
    const updateMask: string[] = [];

    if (typeof body.externalUrl === 'string') {
      const urlVal = body.externalUrl.trim().slice(0, 600);
      if (urlVal && !isValidPublicHttpsApkUrl(urlVal)) {
        sendJson(res, 400, { error: 'External APK download URL must be a valid public HTTPS URL.' });
        return;
      }
      patchFields.apkDownloadUrl = { stringValue: urlVal };
      updateMask.push('apkDownloadUrl');
    }
    if (typeof body.githubRepo === 'string') {
      const cleanRepo = sanitizeGithubRepo(body.githubRepo);
      if (body.githubRepo.trim() && !cleanRepo) {
        sendJson(res, 400, { error: 'GitHub Repository must look like owner/repo.' });
        return;
      }
      patchFields.apkGithubRepo = { stringValue: cleanRepo };
      updateMask.push('apkGithubRepo');
    }
    if (typeof body.version === 'string' && body.version.trim()) {
      patchFields.appVersion = { stringValue: body.version.trim().slice(0, 32) };
      updateMask.push('appVersion');
    }
    if (typeof body.versionCode === 'number' && Number.isFinite(body.versionCode)) {
      patchFields.latestVersionCode = {
        integerValue: String(Math.max(1, Math.min(999999, Math.floor(body.versionCode)))),
      };
      updateMask.push('latestVersionCode');
    }

    if (updateMask.length > 0) {
      const maskQuery = updateMask.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&');
      const fsResp = await fetch(`${getFirestoreDocsBase()}/settings/public?${maskQuery}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${caller.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields: patchFields }),
      });
      if (!fsResp.ok) {
        const errText = await fsResp.text().catch(() => '');
        sendJson(res, 500, { error: errText || 'Could not update settings in Firestore.' });
        return;
      }
      publicSettingsCache = null;
      githubReleaseCache.clear();
    }

    sendJson(res, 200, { ok: true });
    return;
  }

  // 3. Session Client Context (IP, Geo from Vercel headers, User-Agent)
  if (pathname === '/api/session/client-context' && req.method === 'GET') {
    const ua = String(req.headers['user-agent'] || '');
    const parsedUa = parseUserAgentInfo(ua);
    const geoCountry = decodeURIComponent(
      String(req.headers['x-vercel-ip-country'] || '')
    );
    const geoState = decodeURIComponent(
      String(req.headers['x-vercel-ip-country-region'] || '')
    );
    const geoCity = decodeURIComponent(String(req.headers['x-vercel-ip-city'] || ''));
    const approxRegion = [geoCity, geoState, geoCountry].filter(Boolean).join(', ');

    sendJson(res, 200, {
      ipAddress: getClientIp(req),
      geoCountry: geoCountry || undefined,
      geoState: geoState || undefined,
      geoCity: geoCity || undefined,
      approxRegion: approxRegion || undefined,
      ...parsedUa,
    });
    return;
  }

  // 4. Admin Live System Health
  if (pathname === '/api/admin/system-health' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'dashboard');
    if (!allowed) {
      sendJson(res, 403, { error: 'Live metrics permission required' });
      return;
    }

    const mem = process.memoryUsage();
    const rssMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
    const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
    const heapTotalMb = Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10;

    let firestoreOk = false;
    let firestoreLatencyMs = 0;
    const fsStart = Date.now();
    try {
      const fsResp = await fetch(`${getFirestoreDocsBase()}/settings/public`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${caller.token}` },
      });
      firestoreOk = fsResp.ok;
      firestoreLatencyMs = Math.max(1, Date.now() - fsStart);
    } catch {
      firestoreOk = false;
      firestoreLatencyMs = Math.max(1, Date.now() - fsStart);
    }

    let subscriptionsCount = 0;
    let uniqueUsersCount = 0;
    try {
      const uids = new Set<string>();
      const [pushResp, fcmResp] = await Promise.all([
        fetch(`${getFirestoreDocsBase()}/pushSubscriptions?pageSize=200`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
        fetch(`${getFirestoreDocsBase()}/fcmTokens?pageSize=200`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
      ]);
      if (pushResp?.ok) {
        const pushData = (await pushResp.json()) as {
          documents?: Array<{ fields?: { uid?: { stringValue?: string } } }>;
        };
        const docs = Array.isArray(pushData.documents) ? pushData.documents : [];
        subscriptionsCount += docs.length;
        for (const d of docs) {
          const u = d.fields?.uid?.stringValue;
          if (u) uids.add(u);
        }
      }
      if (fcmResp?.ok) {
        const fcmData = (await fcmResp.json()) as {
          documents?: Array<{ fields?: { uid?: { stringValue?: string } } }>;
        };
        const docs = Array.isArray(fcmData.documents) ? fcmData.documents : [];
        subscriptionsCount += docs.length;
        for (const d of docs) {
          const u = d.fields?.uid?.stringValue;
          if (u) uids.add(u);
        }
      }
      uniqueUsersCount = uids.size || subscriptionsCount;
    } catch {
      subscriptionsCount = 0;
      uniqueUsersCount = 0;
    }

    let cameraPublishersCount = 0;
    try {
      const camResp = await fetch(`${getFirestoreDocsBase()}/cameraSignals?pageSize=100`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${caller.token}` },
      });
      if (camResp.ok) {
        const camData = (await camResp.json()) as {
          documents?: Array<{
            fields?: {
              active?: { booleanValue?: boolean };
              updatedAtMs?: { integerValue?: string; doubleValue?: number };
            };
          }>;
        };
        const now = Date.now();
        for (const d of camData.documents || []) {
          const active = d.fields?.active?.booleanValue === true;
          const updatedAtMs = Number(
            d.fields?.updatedAtMs?.integerValue || d.fields?.updatedAtMs?.doubleValue || 0
          );
          if (active && (!updatedAtMs || now - updatedAtMs < 120_000)) {
            cameraPublishersCount += 1;
          }
        }
      }
    } catch {
      cameraPublishersCount = 0;
    }

    let recordingFiles = 0;
    let recordingBytes = 0;
    try {
      const recResp = await fetch(`${getFirestoreDocsBase()}/screenRecordings?pageSize=200`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${caller.token}` },
      });
      if (recResp.ok) {
        const recData = (await recResp.json()) as {
          documents?: Array<{
            fields?: {
              status?: { stringValue?: string };
              sizeBytes?: { integerValue?: string; doubleValue?: number };
            };
          }>;
        };
        for (const d of recData.documents || []) {
          if (d.fields?.status?.stringValue === 'Saved') {
            recordingFiles += 1;
            const sz = Number(
              d.fields?.sizeBytes?.integerValue || d.fields?.sizeBytes?.doubleValue || 0
            );
            if (Number.isFinite(sz) && sz > 0) recordingBytes += sz;
          }
        }
      }
    } catch {
      recordingFiles = 0;
      recordingBytes = 0;
    }

    sendJson(res, 200, {
      ok: firestoreOk,
      status: firestoreOk ? 'healthy' : 'degraded',
      timestampMs: Date.now(),
      uptimeSec: Math.round(process.uptime()),
      nodeVersion: process.version,
      firestore: {
        ok: firestoreOk,
        latencyMs: firestoreLatencyMs,
      },
      memory: {
        rssMb,
        heapUsedMb,
        heapTotalMb,
      },
      realtime: {
        cameraPublishersCount,
        cameraViewersCount: 0,
        wsClientsCount: 0,
      },
      push: {
        subscriptionsCount,
        uniqueUsersCount,
        scheduledJobsCount: 0,
      },
      storage: {
        recordingFiles,
        recordingBytes,
        maxQuotaBytes: 0,
        usedPct: 0,
        pendingChunkSessions: 0,
      },
    });
    return;
  }

  // 5. AdMob OAuth 2.0 Reauthorization, Reporting & Events
  if (pathname === '/api/admob/oauth/status' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'admob');
    if (!allowed) {
      sendJson(res, 403, { error: 'AdMob management permission required' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, {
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
    return;
  }

  if (pathname === '/api/admob/oauth/url' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'admob');
    if (!allowed) {
      sendJson(res, 403, { error: 'AdMob management permission required' });
      return;
    }
    const clientId = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_ID);
    const clientSecret = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_SECRET);
    if (!clientId || !clientSecret) {
      sendJson(res, 400, {
        error:
          'ADMOB_CLIENT_ID and ADMOB_CLIENT_SECRET must be set in server environment secrets before reconnecting AdMob.',
      });
      return;
    }
    const redirectUri = getAdMobOAuthRedirectUri();
    const { url, nonce, scope } = createAdMobOAuthAuthorizationUrl({
      clientId,
      adminUid: caller.uid,
      redirectUri,
    });
    res.setHeader('Set-Cookie', buildAdMobOAuthStateCookie(nonce));
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, { url, redirectUri, scope });
    return;
  }

  if (
    (pathname === ADMOB_OAUTH_CALLBACK_PATH || pathname === `${ADMOB_OAUTH_CALLBACK_PATH}/`) &&
    req.method === 'GET'
  ) {
    res.setHeader('Set-Cookie', buildClearAdMobOAuthStateCookie());
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    const sendHtml = (status: number, html: string) => {
      res.statusCode = status;
      res.end(html);
    };

    const oauthErr = getQueryParam(req, 'error').trim();
    if (oauthErr) {
      const oauthDesc = getQueryParam(req, 'error_description').trim();
      sendHtml(
        400,
        renderAdMobOAuthCallbackHtml(false, `Google OAuth denied: ${redactSensitiveText(oauthDesc || oauthErr)}`)
      );
      return;
    }

    const code = getQueryParam(req, 'code').trim();
    const state = getQueryParam(req, 'state').trim();
    const cookieNonce = parseCookieValue(req.headers.cookie, ADMOB_OAUTH_STATE_COOKIE_NAME);

    const consumed = consumeAdMobOAuthState(state, cookieNonce);
    if (!consumed || !code) {
      sendHtml(
        400,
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
      sendHtml(
        500,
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
      let tokenResp: Response;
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
        sendHtml(
          400,
          renderAdMobOAuthCallbackHtml(
            false,
            formatAdMobOAuthError(tokenData.error, tokenData.error_description, tokenResp.status, [clientSecret])
          )
        );
        return;
      }

      if (!tokenData.refresh_token) {
        sendHtml(
          400,
          renderAdMobOAuthCallbackHtml(
            false,
            'Google did not return a refresh token. Remove previous app access at https://myaccount.google.com/permissions and click Reconnect AdMob again.'
          )
        );
        return;
      }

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

      sendHtml(200, renderAdMobOAuthCallbackHtml(true, undefined, verifyWarning));
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Google OAuth token exchange timed out. Please try again.'
          : redactSensitiveText(
              err instanceof Error ? err.message : 'Unable to exchange OAuth authorization code.'
            );
      sendHtml(500, renderAdMobOAuthCallbackHtml(false, msg));
    }
    return;
  }

  if (pathname === '/api/admob/oauth/test' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'admob');
    if (!allowed) {
      sendJson(res, 403, { error: 'AdMob management permission required' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const summary = await fetchAdMobReportingSummary(fetch, { bypassAccessTokenCache: true });
    sendJson(res, 200, { admobReport: summary });
    return;
  }

  if (pathname === '/api/admob/oauth/disconnect' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'admob');
    if (!allowed) {
      sendJson(res, 403, { error: 'AdMob management permission required' });
      return;
    }
    clearAuthorizedAdMobRefreshToken();
    sendJson(res, 200, { ok: true, status: getAdMobOAuthStatusSnapshot() });
    return;
  }

  if (pathname === '/api/admob/reporting' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'admob');
    if (!allowed) {
      sendJson(res, 403, { error: 'AdMob management permission required' });
      return;
    }

    const admobReport = await fetchAdMobReportingSummary();

    const nowMs = Date.now();
    let pendingVerificationCount = 0;
    for (const s of rewardedSessions.values()) {
      if (!s.used && s.expiresAtMs > nowMs) {
        pendingVerificationCount += 1;
      }
    }

    const trackedSummary = {
      impressions: 0,
      clicks: 0,
      loaded: 0,
      failed: 0,
      failedRewardRequests: 0,
      noFillCount: 0,
      pendingVerificationCount,
      rewardedCompletions: 0,
      coinsDistributed: 0,
      byFormat: {} as Record<string, { impressions: number; clicks: number; rewarded: number; failed: number; noFill: number }>,
      byPlacement: {} as Record<string, { impressions: number; clicks: number; rewarded: number; failed: number }>,
      dailyStats: [] as Array<{ dayKey: string; rewardedCompletions: number; coinsDistributed: number; failed: number; noFill: number }>,
      recentRewards: [] as Array<{ txId: string; userId: string; format: string; placement: string; coins: number; atMs: number; status: 'SUCCESS' }>,
      recentErrors: [] as Array<{ format: string; placement?: string; errorCode?: number; errorMessage?: string; isNoFill?: boolean; atMs: number; createdAtMs: number }>,
      updatedAtMs: Date.now(),
    };
    const dailyMap = new Map<string, { dayKey: string; rewardedCompletions: number; coinsDistributed: number; failed: number; noFill: number }>();
    try {
      const evResp = await fetch(`${getFirestoreDocsBase()}/admobEvents?pageSize=500`, {
        headers: { Authorization: `Bearer ${caller.token}` },
      });
      if (evResp.ok) {
        const evData = (await evResp.json()) as {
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
        for (const docItem of evData.documents || []) {
          const f = docItem.fields;
          if (!f) continue;
          const docId = (docItem.name || '').split('/').pop() || '';
          const ev = f.eventType?.stringValue || '';
          const fmt = f.format?.stringValue || 'rewarded';
          const placement = (f.placement?.stringValue || '').trim().slice(0, 48);
          const userId = (f.userId?.stringValue || '').trim();
          const coins = Math.max(0, Math.floor(Number(f.coins?.integerValue ?? f.coins?.doubleValue ?? 0)));
          const ts = Number(f.createdAtMs?.integerValue ?? f.createdAtMs?.doubleValue ?? 0);
          const dayKey = ts > 0 ? new Date(ts).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
          const dayRow = dailyMap.get(dayKey) || { dayKey, rewardedCompletions: 0, coinsDistributed: 0, failed: 0, noFill: 0 };
          if (ts > trackedSummary.updatedAtMs) trackedSummary.updatedAtMs = ts;
          const fmtRow = trackedSummary.byFormat[fmt] || { impressions: 0, clicks: 0, rewarded: 0, failed: 0, noFill: 0 };
          const pRow = placement
            ? trackedSummary.byPlacement[placement] || { impressions: 0, clicks: 0, rewarded: 0, failed: 0 }
            : null;
          if (ev === 'impression') {
            trackedSummary.impressions += 1;
            fmtRow.impressions += 1;
            if (pRow) pRow.impressions += 1;
          } else if (ev === 'click') {
            trackedSummary.clicks += 1;
            fmtRow.clicks += 1;
            if (pRow) pRow.clicks += 1;
          } else if (ev === 'loaded') {
            trackedSummary.loaded += 1;
          } else if (ev === 'failed') {
            trackedSummary.failed += 1;
            fmtRow.failed += 1;
            dayRow.failed += 1;
            if (fmt === 'rewarded' || fmt === 'rewarded_interstitial') {
              trackedSummary.failedRewardRequests += 1;
            }
            const errorCode = f.errorCode?.integerValue !== undefined ? Number(f.errorCode.integerValue) : f.errorCode?.doubleValue;
            const isNoFill = Boolean(f.isNoFill?.booleanValue) || errorCode === 3;
            if (isNoFill) {
              trackedSummary.noFillCount += 1;
              fmtRow.noFill += 1;
              dayRow.noFill += 1;
            }
            if (pRow) pRow.failed += 1;
            trackedSummary.recentErrors.push({
              format: fmt,
              placement: placement || undefined,
              errorCode: Number.isFinite(errorCode) ? errorCode : undefined,
              errorMessage: f.errorMessage?.stringValue || undefined,
              isNoFill,
              atMs: ts,
              createdAtMs: ts,
            });
          } else if (ev === 'rewarded') {
            trackedSummary.rewardedCompletions += 1;
            fmtRow.rewarded += 1;
            trackedSummary.coinsDistributed += coins;
            dayRow.rewardedCompletions += 1;
            dayRow.coinsDistributed += coins;
            if (pRow) pRow.rewarded += 1;
            trackedSummary.recentRewards.push({
              txId: docId || `rw_${ts}`,
              userId,
              format: fmt,
              placement: placement || 'watch_earn_verified',
              coins,
              atMs: ts,
              status: 'SUCCESS',
            });
          }
          trackedSummary.byFormat[fmt] = fmtRow;
          if (placement && pRow) trackedSummary.byPlacement[placement] = pRow;
          dailyMap.set(dayKey, dayRow);
        }
        trackedSummary.recentErrors.sort((a, b) => b.atMs - a.atMs);
        trackedSummary.recentErrors = trackedSummary.recentErrors.slice(0, 25);
        trackedSummary.recentRewards.sort((a, b) => b.atMs - a.atMs);
        trackedSummary.recentRewards = trackedSummary.recentRewards.slice(0, 30);
        trackedSummary.dailyStats = Array.from(dailyMap.values())
          .sort((a, b) => b.dayKey.localeCompare(a.dayKey))
          .slice(0, 7);
      }
    } catch {
      // Non-blocking fallback
    }

    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, {
      tracked: trackedSummary,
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
    return;
  }

  if (pathname === '/api/admob/events' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const body = await readJsonBody(req);
    const ev = body.eventType;
    if (ev !== 'impression' && ev !== 'click' && ev !== 'loaded' && ev !== 'failed' && ev !== 'rewarded') {
      sendJson(res, 400, { error: 'Invalid AdMob event type.' });
      return;
    }
    const allowedFormats = new Set(['banner', 'interstitial', 'rewarded', 'rewarded_interstitial', 'native', 'app_promo', 'app_open']);
    const fmtRaw = typeof body.format === 'string' ? body.format.trim().toLowerCase() : 'banner';
    const format = allowedFormats.has(fmtRaw) ? fmtRaw : 'banner';
    const placement = typeof body.placement === 'string' ? body.placement.trim().slice(0, 64) : '';
    const coins = Math.max(0, Math.min(500, Math.floor(Number(body.coins) || 0)));
    const errorCode =
      typeof body.errorCode === 'number' && Number.isFinite(body.errorCode)
        ? Math.floor(body.errorCode)
        : undefined;
    const errorMessage =
      typeof body.errorMessage === 'string' ? body.errorMessage.trim().slice(0, 200) : '';
    const isNoFill = typeof body.isNoFill === 'boolean' ? body.isNoFill : errorCode === 3;
    const eventId = `adm_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const fields: Record<string, unknown> = {
      userId: { stringValue: caller.uid },
      eventType: { stringValue: ev },
      format: { stringValue: format },
      coins: { integerValue: String(coins) },
      createdAtMs: { integerValue: String(Date.now()) },
      createdAt: { timestampValue: new Date().toISOString() },
    };
    if (placement) fields.placement = { stringValue: placement };
    if (errorCode !== undefined) fields.errorCode = { integerValue: String(errorCode) };
    if (errorMessage) fields.errorMessage = { stringValue: errorMessage };
    if (ev === 'failed') fields.isNoFill = { booleanValue: Boolean(isNoFill) };
    await fetch(`${getFirestoreDocsBase()}/admobEvents?documentId=${encodeURIComponent(eventId)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${caller.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields }),
    }).catch(() => {});

    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/admob/reward/session' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required. Please sign in again.' });
      return;
    }
    const body = await readJsonBody(req);
    const placementRaw =
      typeof body.format === 'string'
        ? body.format
        : typeof body.placement === 'string'
        ? body.placement
        : 'rewarded';
    const placement = placementRaw === 'rewarded_interstitial' ? 'rewarded_interstitial' : 'rewarded';

    const purpose: 'watch_and_earn' | 'watch_and_join_free' | 'watch_and_join_paid' =
      body.purpose === 'watch_and_join_free' || body.purpose === 'watch_and_join_paid'
        ? body.purpose
        : 'watch_and_earn';
    const isWatchJoin = purpose !== 'watch_and_earn';

    const settings = await fetchPublicSettingsForServer(false);
    const serverAllowedCoins =
      placement === 'rewarded_interstitial'
        ? settings.admobRewardedInterstitialCoins
        : settings.admobRewardedCoins;
    const rawCoins =
      typeof body.expectedCoins === 'number'
        ? body.expectedCoins
        : typeof body.coins === 'number'
        ? body.coins
        : serverAllowedCoins;
    const requestedCoins = Number.isFinite(rawCoins)
      ? Math.max(0, Math.min(500, Math.floor(rawCoins)))
      : serverAllowedCoins;
    const coins = isWatchJoin ? 0 : Math.min(requestedCoins, serverAllowedCoins);

    const now = Date.now();
    const expiresAtMs = now + 15 * 60_000;
    const nonce = crypto.randomBytes(16).toString('hex');
    const signature = signRewardPayload(caller.uid, nonce, placement, coins, expiresAtMs, purpose);
    rewardedSessions.set(nonce, {
      uid: caller.uid,
      placement,
      purpose,
      coins,
      expiresAtMs,
      createdAtMs: now,
      used: false,
    });

    sendJson(res, 200, {
      nonce,
      signature,
      sig: signature,
      customData: `${nonce}:${signature}`,
      format: placement,
      purpose,
      expectedCoins: coins,
      expiresAtMs,
    });
    return;
  }

  if (pathname === '/api/admob/reward/verify' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required. Please sign in again.' });
      return;
    }
    const body = await readJsonBody(req);
    if (body.nativeRewarded === false) {
      sendJson(res, 400, { verified: false, error: 'Ad was not completed.' });
      return;
    }
    const nonce = typeof body.nonce === 'string' ? body.nonce.trim() : '';
    const sig =
      typeof body.signature === 'string'
        ? body.signature.trim()
        : typeof body.sig === 'string'
        ? body.sig.trim()
        : '';
    const placementRaw =
      typeof body.format === 'string'
        ? body.format
        : typeof body.placement === 'string'
        ? body.placement
        : 'rewarded';
    const placement = placementRaw === 'rewarded_interstitial' ? 'rewarded_interstitial' : 'rewarded';

    const mem = nonce ? rewardedSessions.get(nonce) : undefined;
    if (mem) {
      if (mem.used) {
        sendJson(res, 409, { verified: false, error: 'Duplicate reward claim blocked.' });
        return;
      }
      if (mem.uid !== caller.uid || mem.placement !== placement) {
        sendJson(res, 403, { verified: false, error: 'Invalid reward session ownership or format.' });
        return;
      }
      if (Date.now() > mem.expiresAtMs) {
        sendJson(res, 410, { verified: false, error: 'Reward session expired. Please watch again.' });
        return;
      }
      const requireSsvOnly = process.env.ADMOB_REQUIRE_SSV === 'true';
      if (!mem.ssvVerified && requireSsvOnly) {
        sendJson(res, 403, { verified: false, error: 'Google AdMob SSV verification callback required.' });
        return;
      }
      if (!mem.ssvVerified && Date.now() - mem.createdAtMs < MIN_AD_WATCH_MS) {
        sendJson(res, 400, { verified: false, error: 'Please watch the complete rewarded video before proceeding.' });
        return;
      }
      mem.used = true;
      const loggedPlacement = mem.purpose === 'watch_and_earn' ? 'watch_earn_verified' : mem.purpose;
      const txId = mem.ssvTransactionId || `agadm_${nonce.slice(0, 16)}`;
      await fetch(
        `${getFirestoreDocsBase()}/admobEvents?documentId=${encodeURIComponent(`adm_rw_${nonce.slice(0, 24)}`)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${caller.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fields: {
              userId: { stringValue: caller.uid },
              eventType: { stringValue: 'rewarded' },
              format: { stringValue: placement },
              placement: { stringValue: loggedPlacement },
              coins: { integerValue: String(mem.coins) },
              createdAtMs: { integerValue: String(Date.now()) },
              createdAt: { timestampValue: new Date().toISOString() },
            },
          }),
        }
      ).catch(() => {});
      sendJson(res, 200, {
        verified: true,
        nonce,
        format: placement,
        purpose: mem.purpose,
        coins: mem.coins,
        coinsApproved: mem.coins,
        verificationMethod: mem.ssvVerified ? 'admob_ssv' : 'native_signed_session',
        transactionId: txId,
      });
      return;
    }

    if (nonce && sig) {
      const parts = sig.split('.');
      if (parts.length === 3 || parts.length === 4) {
        const parsedCoins = Math.floor(Number(parts[0]));
        const parsedExpiry = Math.floor(Number(parts[1]));
        const parsedPurpose: 'watch_and_earn' | 'watch_and_join_free' | 'watch_and_join_paid' =
          parts.length === 4 &&
          (parts[2] === 'watch_and_join_free' || parts[2] === 'watch_and_join_paid')
            ? parts[2]
            : 'watch_and_earn';
        const providedHex = parts.length === 4 ? parts[3] : parts[2];
        if (
          Number.isFinite(parsedCoins) &&
          parsedCoins >= 0 &&
          parsedCoins <= 500 &&
          Number.isFinite(parsedExpiry) &&
          Date.now() <= parsedExpiry
        ) {
          const expectedSig = signRewardPayload(
            caller.uid,
            nonce,
            placement,
            parsedCoins,
            parsedExpiry,
            parsedPurpose
          );
          const a = Buffer.from(sig, 'utf8');
          const b = Buffer.from(expectedSig, 'utf8');
          if (a.length === b.length && crypto.timingSafeEqual(a, b) && providedHex.length === 64) {
            const eventDocId = `adm_rw_${nonce.slice(0, 24)}`;
            // Cross-instance duplicate replay check against Firestore
            const existingCheck = await fetch(`${getFirestoreDocsBase()}/admobEvents/${encodeURIComponent(eventDocId)}`, {
              headers: { Authorization: `Bearer ${caller.token}` },
            }).catch(() => null);
            if (existingCheck && existingCheck.status === 200) {
              sendJson(res, 409, { verified: false, error: 'Duplicate reward claim blocked.' });
              return;
            }
            rewardedSessions.set(nonce, {
              uid: caller.uid,
              placement,
              purpose: parsedPurpose,
              coins: parsedCoins,
              expiresAtMs: parsedExpiry,
              createdAtMs: Date.now(),
              used: true,
            });
            const loggedPlacement =
              parsedPurpose === 'watch_and_earn' ? 'watch_earn_verified' : parsedPurpose;
            await fetch(
              `${getFirestoreDocsBase()}/admobEvents?documentId=${encodeURIComponent(eventDocId)}`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${caller.token}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  fields: {
                    userId: { stringValue: caller.uid },
                    eventType: { stringValue: 'rewarded' },
                    format: { stringValue: placement },
                    placement: { stringValue: loggedPlacement },
                    coins: { integerValue: String(parsedCoins) },
                    createdAtMs: { integerValue: String(Date.now()) },
                    createdAt: { timestampValue: new Date().toISOString() },
                  },
                }),
              }
            ).catch(() => {});
            sendJson(res, 200, {
              verified: true,
              nonce,
              format: placement,
              purpose: parsedPurpose,
              coins: parsedCoins,
              coinsApproved: parsedCoins,
              verificationMethod: 'native_signed_session',
              transactionId: `agadm_${nonce.slice(0, 16)}`,
            });
            return;
          }
        }
      }
    }

    sendJson(res, 400, { verified: false, error: 'Invalid or expired reward session' });
    return;
  }

  if (pathname === '/api/admob/ssv' && req.method === 'GET') {
    try {
      const fullUrl = req.url || '';
      const qIdx = fullUrl.indexOf('?');
      const rawQuery = qIdx >= 0 ? fullUrl.slice(qIdx + 1) : '';
      const sigMarker = '&signature=';
      const sigIdx = rawQuery.indexOf(sigMarker);
      if (sigIdx <= 0) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Missing SSV signature payload.');
        return;
      }

      const rawContentToVerify = rawQuery.slice(0, sigIdx);
      const decodedContentToVerify = decodeURIComponent(rawContentToVerify);
      const signatureB64 = getQueryParam(req, 'signature').trim();
      const keyId = getQueryParam(req, 'key_id').trim();
      const transactionId = getQueryParam(req, 'transaction_id').trim();
      const customData = getQueryParam(req, 'custom_data').trim();
      const userId = getQueryParam(req, 'user_id').trim();

      if (!signatureB64 || !keyId || !transactionId) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Incomplete AdMob SSV callback parameters.');
        return;
      }

      const keys = await getAdMobGoogleVerifierKeys();
      const pem = keys.get(keyId);
      if (!pem) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Unknown AdMob SSV key_id.');
        return;
      }

      const sigNorm = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
      const sigBuf = Buffer.from(sigNorm, 'base64');
      const verifyBytes = (payload: string) => {
        const verifier = crypto.createVerify('SHA256');
        verifier.update(Buffer.from(payload, 'utf8'));
        return verifier.verify(pem, sigBuf);
      };
      if (!verifyBytes(rawContentToVerify) && !(decodedContentToVerify !== rawContentToVerify && verifyBytes(decodedContentToVerify))) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Invalid AdMob SSV signature.');
        return;
      }

      if (!customData) {
        // AdMob "Verify URL" test ping with optional custom_data omitted: signature is valid.
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('OK');
        return;
      }

      if (usedSsvTransactionIds.has(transactionId)) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('OK');
        return;
      }

      const [nonce] = customData.split(':');
      const session = nonce ? rewardedSessions.get(nonce) : undefined;
      if (session && !session.used && (!userId || session.uid === userId)) {
        session.ssvVerified = true;
        session.ssvTransactionId = transactionId;
        usedSsvTransactionIds.set(transactionId, Date.now());
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('OK');
    } catch {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('SSV verification failed.');
    }
    return;
  }

  // 6. Push Notification Endpoints
  if (pathname === '/api/push/vapid-public-key' && req.method === 'GET') {
    const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
    sendJson(res, 200, {
      configured: Boolean(publicKey),
      publicKey,
    });
    return;
  }

  if (pathname === '/api/push/stats' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'notifications');
    if (!allowed) {
      sendJson(res, 403, { error: 'Administrator permission required' });
      return;
    }
    let webPushCount = 0;
    let fcmTokenCount = 0;
    const uniqueUids = new Set<string>();
    const statsById: Record<string, { notificationId: string; totalTargets: number; sent: number; failed: number; pruned: number; scheduled: boolean; updatedAtMs: number; errors?: Array<{ code: string; message: string; count: number; platform: string }> }> = {};
    const deliveryLogs: Array<{ notificationId: string; title?: string; targetType?: string; totalTargets: number; sent: number; failed: number; pruned: number; scheduled: boolean; status?: string; errorSummary?: string; updatedAtMs: number }> = [];
    try {
      const [pushResp, fcmResp, logsResp] = await Promise.all([
        fetch(`${getFirestoreDocsBase()}/pushSubscriptions?pageSize=500`, {
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
        fetch(`${getFirestoreDocsBase()}/fcmTokens?pageSize=500`, {
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
        fetch(`${getFirestoreDocsBase()}/notificationDeliveryLogs?pageSize=100`, {
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
      ]);
      if (pushResp?.ok) {
        const pushData = (await pushResp.json()) as {
          documents?: Array<{ fields?: { uid?: { stringValue?: string } } }>;
        };
        const docs = Array.isArray(pushData.documents) ? pushData.documents : [];
        webPushCount = docs.length;
        for (const d of docs) {
          const u = d.fields?.uid?.stringValue;
          if (u) uniqueUids.add(u);
        }
      }
      if (fcmResp?.ok) {
        const fcmData = (await fcmResp.json()) as {
          documents?: Array<{ fields?: { uid?: { stringValue?: string } } }>;
        };
        const docs = Array.isArray(fcmData.documents) ? fcmData.documents : [];
        fcmTokenCount = docs.length;
        for (const d of docs) {
          const u = d.fields?.uid?.stringValue;
          if (u) uniqueUids.add(u);
        }
      }
      if (logsResp?.ok) {
        const logsData = (await logsResp.json()) as {
          documents?: Array<{ fields?: Record<string, FirestoreFieldValue> }>;
        };
        for (const d of logsData.documents || []) {
          const f = d.fields;
          if (!f) continue;
          const notificationId = f.notificationId?.stringValue || '';
          if (!notificationId) continue;
          const totalTargets = Number(f.totalTargets?.integerValue ?? f.totalTargets?.doubleValue ?? 0);
          const sent = Number(f.sent?.integerValue ?? f.sent?.doubleValue ?? 0);
          const failed = Number(f.failed?.integerValue ?? f.failed?.doubleValue ?? 0);
          const pruned = Number(f.pruned?.integerValue ?? f.pruned?.doubleValue ?? 0);
          const status = f.status?.stringValue || 'sent';
          const updatedAtMs = Number(f.createdAtMs?.integerValue ?? f.createdAtMs?.doubleValue ?? 0);
          const errorSummary = f.errorSummary?.stringValue || '';
          const entry = {
            notificationId,
            title: f.title?.stringValue || '',
            targetType: f.targetType?.stringValue || 'all',
            totalTargets,
            sent,
            failed,
            pruned,
            scheduled: status === 'scheduled',
            status,
            errorSummary,
            updatedAtMs,
          };
          deliveryLogs.push(entry);
          const prev = statsById[notificationId];
          if (!prev || updatedAtMs >= prev.updatedAtMs) {
            statsById[notificationId] = entry;
          }
        }
        deliveryLogs.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      }
    } catch {
      // Non-blocking stats fallback
    }
    sendJson(res, 200, {
      configured: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
      activeDeviceCount: webPushCount + fcmTokenCount,
      fcmTokenCount,
      webPushCount,
      scheduledCount: deliveryLogs.filter((l) => l.scheduled).length,
      uniqueUsersCount: uniqueUids.size,
      statsById,
      deliveryLogs: deliveryLogs.slice(0, 30),
      firebaseProjectId: FIREBASE_PROJECT_ID,
    });
    return;
  }

  if (pathname === '/api/push/diagnostics' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'notifications');
    if (!allowed) {
      sendJson(res, 403, { error: 'Administrator permission required' });
      return;
    }
    let activeFcmTokens = 0;
    let activeWebPushSubs = 0;
    try {
      const [pushResp, fcmResp] = await Promise.all([
        fetch(`${getFirestoreDocsBase()}/pushSubscriptions?pageSize=250`, {
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
        fetch(`${getFirestoreDocsBase()}/fcmTokens?pageSize=250`, {
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
      ]);
      if (pushResp?.ok) {
        const d = (await pushResp.json()) as { documents?: unknown[] };
        activeWebPushSubs = Array.isArray(d.documents) ? d.documents.length : 0;
      }
      if (fcmResp?.ok) {
        const d = (await fcmResp.json()) as { documents?: unknown[] };
        activeFcmTokens = Array.isArray(d.documents) ? d.documents.length : 0;
      }
    } catch {
      // ignore
    }
    sendJson(res, 200, {
      webFirebaseProjectId: FIREBASE_PROJECT_ID,
      webMessagingSenderId: '1012086664401',
      androidGoogleServicesPresent: false,
      androidProjectId: '',
      androidProjectNumber: '',
      androidPackageNames: [],
      projectMismatch: false,
      senderMismatch: false,
      fcmConfigured: Boolean(await getServerAdminMessaging()),
      vapidConfigured: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
      activeFcmTokens,
      activeWebPushSubs,
      scheduledCount: 0,
      recentErrors: [],
    });
    return;
  }

  if (pathname === '/api/push/fcm-register' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const body = await readJsonBody(req);
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!token || token.length < 20 || token.length > 512) {
      sendJson(res, 400, { error: 'Valid FCM device token is required' });
      return;
    }
    const rawHash = typeof body.tokenHash === 'string' ? body.tokenHash.trim() : '';
    const tokenHash = /^[a-f0-9]{16,128}$/.test(rawHash)
      ? rawHash
      : crypto.createHash('sha256').update(token).digest('hex');
    const platform =
      body.platform === 'ios' || body.platform === 'web' ? body.platform : 'android';
    const rawElig = (body.eligibility && typeof body.eligibility === 'object' ? body.eligibility : {}) as Record<string, unknown>;
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 128) : '';
    const appVersion = typeof body.appVersion === 'string' ? body.appVersion.trim().slice(0, 40) : '';
    const senderId = typeof body.senderId === 'string' ? body.senderId.trim().slice(0, 40) : '';
    const fields: Record<string, unknown> = {
      tokenHash: { stringValue: tokenHash },
      uid: { stringValue: caller.uid },
      token: { stringValue: token.slice(0, 512) },
      platform: { stringValue: platform },
      active: { booleanValue: rawElig.active !== false },
      verified: { booleanValue: Boolean(rawElig.verified) },
      participant: { booleanValue: Boolean(rawElig.participant) },
      importanceNotice: { booleanValue: rawElig.importanceNotice !== false },
      updatedAtMs: { integerValue: String(Date.now()) },
      updatedAt: { timestampValue: new Date().toISOString() },
    };
    if (deviceId) fields.deviceId = { stringValue: deviceId };
    if (appVersion) fields.appVersion = { stringValue: appVersion };
    if (senderId) fields.senderId = { stringValue: senderId };

    const fsResp = await fetch(
      `${getFirestoreDocsBase()}/fcmTokens/${encodeURIComponent(tokenHash)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${caller.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields }),
      }
    ).catch(() => null);

    sendJson(res, fsResp?.ok ? 200 : 500, fsResp?.ok ? { ok: true, tokenHash } : { error: 'Could not persist FCM token' });
    return;
  }

  if (pathname === '/api/push/subscribe' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const body = await readJsonBody(req);
    const sub = (body.subscription && typeof body.subscription === 'object' ? body.subscription : null) as {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
    } | null;
    const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint.trim() : '';
    const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
    const authKey = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';
    if (!endpoint.startsWith('https://') || p256dh.length < 16 || authKey.length < 8) {
      sendJson(res, 400, { error: 'Invalid push subscription payload' });
      return;
    }
    const endpointHash = crypto.createHash('sha256').update(endpoint).digest('hex');
    const rawElig = (body.eligibility && typeof body.eligibility === 'object' ? body.eligibility : {}) as Record<string, unknown>;
    const ua = String(req.headers['user-agent'] || '').slice(0, 180);
    const fields: Record<string, unknown> = {
      endpointHash: { stringValue: endpointHash },
      uid: { stringValue: caller.uid },
      endpoint: { stringValue: endpoint.slice(0, 2048) },
      p256dh: { stringValue: p256dh.slice(0, 512) },
      auth: { stringValue: authKey.slice(0, 256) },
      active: { booleanValue: rawElig.active !== false },
      verified: { booleanValue: Boolean(rawElig.verified) },
      participant: { booleanValue: Boolean(rawElig.participant) },
      importanceNotice: { booleanValue: rawElig.importanceNotice !== false },
      userAgent: { stringValue: ua },
      updatedAtMs: { integerValue: String(Date.now()) },
      updatedAt: { timestampValue: new Date().toISOString() },
    };
    const fsResp = await fetch(
      `${getFirestoreDocsBase()}/pushSubscriptions/${encodeURIComponent(endpointHash)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${caller.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields }),
      }
    ).catch(() => null);
    sendJson(res, fsResp?.ok ? 200 : 500, fsResp?.ok ? { ok: true, endpointHash } : { error: 'Could not persist push subscription' });
    return;
  }

  if (pathname === '/api/push/unsubscribe' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const body = await readJsonBody(req);
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!endpoint) {
      sendJson(res, 400, { error: 'Endpoint required' });
      return;
    }
    const endpointHash = crypto.createHash('sha256').update(endpoint).digest('hex');
    await fetch(
      `${getFirestoreDocsBase()}/pushSubscriptions/${encodeURIComponent(endpointHash)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${caller.token}` },
      }
    ).catch(() => null);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (
    (pathname === '/api/push/test-self' || pathname === '/api/push/send') &&
    req.method === 'POST'
  ) {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const isTestSelf = pathname === '/api/push/test-self';
    if (!isTestSelf) {
      const allowed = await isAuthorizedAdmin(caller, 'notifications');
      if (!allowed) {
        sendJson(res, 403, { error: 'Administrator permission required' });
        return;
      }
    }
    const body = await readJsonBody(req);
    const title =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : 'AG BATTLE Alert';
    const message =
      typeof body.message === 'string' && body.message.trim()
        ? body.message.trim().slice(0, 2000)
        : 'Notifications are active on this device.';
    const notificationId =
      typeof body.notificationId === 'string' && body.notificationId.trim()
        ? body.notificationId.trim().slice(0, 128)
        : `push_${Date.now()}`;
    const category =
      typeof body.category === 'string' && body.category.trim() ? body.category.trim() : 'push';
    const priority: 'normal' | 'urgent' = body.priority === 'urgent' ? 'urgent' : 'normal';
    const imageUrl =
      typeof body.imageUrl === 'string' && /^https:\/\/[^\s]+$/i.test(body.imageUrl.trim())
        ? body.imageUrl.trim().slice(0, 600)
        : undefined;
    const targetTournamentId =
      typeof body.targetTournamentId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.targetTournamentId.trim())
        ? body.targetTournamentId.trim()
        : undefined;
    const ticketId =
      typeof body.ticketId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.ticketId.trim())
        ? body.ticketId.trim()
        : '';
    const targetType = isTestSelf
      ? 'user'
      : body.targetType === 'group' ||
        body.targetType === 'user' ||
        body.targetType === 'users' ||
        body.targetType === 'tournament'
      ? body.targetType
      : 'all';
    const targetGroup =
      body.targetGroup === 'verified' || body.targetGroup === 'participants'
        ? body.targetGroup
        : 'active';
    const targetUserId = isTestSelf
      ? caller.uid
      : typeof body.targetUserId === 'string'
      ? body.targetUserId.trim()
      : undefined;
    const targetUserIds = new Set<string>(
      Array.isArray(body.targetUserIds) ? body.targetUserIds.map(String) : []
    );
    if (targetType === 'tournament' && targetTournamentId) {
      try {
        const slotsResp = await fetch(
          `${getFirestoreDocsBase()}/tournaments/${encodeURIComponent(targetTournamentId)}/slots?pageSize=200`,
          { headers: { Authorization: `Bearer ${caller.token}` } }
        );
        if (slotsResp.ok) {
          const slotsData = (await slotsResp.json()) as {
            documents?: Array<{ fields?: { userId?: { stringValue?: string } } }>;
          };
          for (const d of slotsData.documents || []) {
            const u = d.fields?.userId?.stringValue;
            if (u) targetUserIds.add(u);
          }
        }
      } catch {
        // non-blocking
      }
    }
    const url =
      typeof body.url === 'string' && body.url.startsWith('/')
        ? body.url.slice(0, 240)
        : category === 'tournament' || category === 'match_update'
        ? '/?dest=contests'
        : category === 'reward' || category === 'payment' || category === 'coins'
        ? '/?dest=wallet'
        : category === 'app_update'
        ? '/?dest=update'
        : '/?dest=announcements';
    const destination =
      category === 'reward' || category === 'payment' || category === 'coins'
        ? 'wallet'
        : category === 'tournament' || category === 'match_update'
        ? 'contests'
        : category === 'app_update'
        ? 'update'
        : 'announcements';

    const matchesDoc = (fields?: {
      uid?: { stringValue?: string };
      active?: { booleanValue?: boolean };
      verified?: { booleanValue?: boolean };
      participant?: { booleanValue?: boolean };
    }): boolean => {
      const uid = fields?.uid?.stringValue || '';
      if (!uid) return false;
      if (targetType === 'all') return true;
      if (targetType === 'user') return Boolean(targetUserId && uid === targetUserId);
      if (targetType === 'users' || targetType === 'tournament') return targetUserIds.has(uid);
      if (targetType === 'group') {
        if (targetGroup === 'active') return fields?.active?.booleanValue !== false;
        if (targetGroup === 'verified') return Boolean(fields?.verified?.booleanValue);
        if (targetGroup === 'participants') return Boolean(fields?.participant?.booleanValue);
      }
      return true;
    };

    try {
      const [pushResp, fcmResp] = await Promise.all([
        fetch(`${getFirestoreDocsBase()}/pushSubscriptions?pageSize=250`, {
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
        fetch(`${getFirestoreDocsBase()}/fcmTokens?pageSize=250`, {
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
      ]);

      const webTargets: Array<{ hash: string; sub: { endpoint: string; keys: { p256dh: string; auth: string } } }> = [];
      if (pushResp?.ok) {
        const pushData = (await pushResp.json()) as {
          documents?: Array<{
            fields?: {
              uid?: { stringValue?: string };
              endpointHash?: { stringValue?: string };
              endpoint?: { stringValue?: string };
              p256dh?: { stringValue?: string };
              auth?: { stringValue?: string };
              active?: { booleanValue?: boolean };
              verified?: { booleanValue?: boolean };
              participant?: { booleanValue?: boolean };
            };
          }>;
        };
        for (const doc of pushData.documents || []) {
          const f = doc.fields;
          if (!matchesDoc(f)) continue;
          const endpoint = f?.endpoint?.stringValue || '';
          const p256dh = f?.p256dh?.stringValue || '';
          const authSecret = f?.auth?.stringValue || '';
          if (endpoint && p256dh && authSecret) {
            webTargets.push({
              hash: f?.endpointHash?.stringValue || crypto.createHash('sha256').update(endpoint).digest('hex'),
              sub: { endpoint, keys: { p256dh, auth: authSecret } },
            });
          }
        }
      }

      const fcmTargets: Array<{ hash: string; token: string }> = [];
      if (fcmResp?.ok) {
        const fcmData = (await fcmResp.json()) as {
          documents?: Array<{
            fields?: {
              uid?: { stringValue?: string };
              tokenHash?: { stringValue?: string };
              token?: { stringValue?: string };
              active?: { booleanValue?: boolean };
              verified?: { booleanValue?: boolean };
              participant?: { booleanValue?: boolean };
            };
          }>;
        };
        for (const doc of fcmData.documents || []) {
          const f = doc.fields;
          if (!matchesDoc(f)) continue;
          const tok = (f?.token?.stringValue || '').trim();
          if (tok.length >= 20) {
            fcmTargets.push({
              hash: f?.tokenHash?.stringValue || crypto.createHash('sha256').update(tok).digest('hex'),
              token: tok,
            });
          }
        }
      }

      let sent = 0;
      let failed = 0;
      let pruned = 0;
      const errorCodes = new Map<string, number>();
      const deadFcmHashes: string[] = [];
      const deadWebHashes: string[] = [];

      const vapidPub = (process.env.VAPID_PUBLIC_KEY || '').trim();
      const vapidPriv = (process.env.VAPID_PRIVATE_KEY || '').trim();
      const vapidSub = (process.env.VAPID_SUBJECT || 'mailto:support@agbattle.app').trim();
      if (webTargets.length > 0 && vapidPub && vapidPriv) {
        setVapidDetails(vapidSub, vapidPub, vapidPriv);
        const webPayload = JSON.stringify({
          notification: {
            title,
            body: message,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            image: imageUrl,
            tag: notificationId,
          },
          data: {
            notificationId,
            category,
            priority,
            url,
            destination,
            tournamentId: targetTournamentId || '',
            ticketId,
            title,
            body: message,
          },
        });
        await Promise.all(
          webTargets.map(async (item) => {
            try {
              await sendWebPushNotification(item.sub, webPayload, { urgency: 'high', TTL: 86400 });
              sent += 1;
            } catch (err) {
              failed += 1;
              const statusCode =
                typeof err === 'object' && err !== null && 'statusCode' in err
                  ? Number((err as { statusCode?: number }).statusCode)
                  : 0;
              const key = `web_push:HTTP_${statusCode || 0}`;
              errorCodes.set(key, (errorCodes.get(key) || 0) + 1);
              if (statusCode === 404 || statusCode === 410) {
                deadWebHashes.push(item.hash);
              }
            }
          })
        );
      }

      const messaging = await getServerAdminMessaging();
      if (fcmTargets.length > 0 && messaging) {
        const channelId =
          priority === 'urgent' || category === 'important' || category === 'maintenance' || category === 'app_update'
            ? 'ag_battle_urgent'
            : category === 'payment'
            ? 'ag_battle_payments'
            : category === 'reward' || category === 'coins'
            ? 'ag_battle_rewards'
            : category === 'tournament' || category === 'match_update'
            ? 'ag_battle_tournaments'
            : 'ag_battle_alerts';
        for (let i = 0; i < fcmTargets.length; i += 500) {
          const chunk = fcmTargets.slice(i, i + 500);
          try {
            const batch = await messaging.sendEachForMulticast({
              tokens: chunk.map((t) => t.token),
              notification: { title, body: message, ...(imageUrl ? { imageUrl } : {}) },
              android: {
                priority: 'high',
                ttl: 86400_000,
                notification: {
                  channelId,
                  icon: 'ic_stat_ag_battle',
                  color: priority === 'urgent' ? '#EF4444' : '#38BDF8',
                  sound: 'default',
                  defaultSound: true,
                  priority: priority === 'urgent' ? 'max' : 'high',
                  visibility: 'public',
                  tag: notificationId,
                  ...(imageUrl ? { imageUrl } : {}),
                },
              },
              data: {
                notificationId,
                tag: notificationId,
                category,
                priority,
                url,
                destination,
                tournamentId: targetTournamentId || '',
                ticketId,
                imageUrl: imageUrl || '',
                title,
                body: message,
                sentAtMs: String(Date.now()),
              },
            });
            sent += batch.successCount;
            failed += batch.failureCount;
            batch.responses.forEach((resp, idx) => {
              if (!resp.success && resp.error) {
                const code = resp.error.code || 'messaging/unknown';
                errorCodes.set(`fcm:${code}`, (errorCodes.get(`fcm:${code}`) || 0) + 1);
                if (
                  code === 'messaging/registration-token-not-registered' ||
                  code === 'messaging/invalid-registration-token' ||
                  code === 'messaging/mismatched-credential'
                ) {
                  deadFcmHashes.push(chunk[idx].hash);
                }
              }
            });
          } catch {
            failed += chunk.length;
            errorCodes.set('fcm:BATCH_ERR', (errorCodes.get('fcm:BATCH_ERR') || 0) + chunk.length);
          }
        }
      }

      if (deadWebHashes.length > 0) {
        pruned += deadWebHashes.length;
        await Promise.allSettled(
          deadWebHashes.map((h) =>
            fetch(`${getFirestoreDocsBase()}/pushSubscriptions/${encodeURIComponent(h)}`, {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${caller.token}` },
            })
          )
        );
      }
      if (deadFcmHashes.length > 0) {
        pruned += deadFcmHashes.length;
        await Promise.allSettled(
          deadFcmHashes.map((h) =>
            fetch(`${getFirestoreDocsBase()}/fcmTokens/${encodeURIComponent(h)}`, {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${caller.token}` },
            })
          )
        );
      }

      const totalTargets = webTargets.length + fcmTargets.length;
      const errorSummary = Array.from(errorCodes.entries())
        .map(([k, v]) => `${k}(x${v})`)
        .join('; ');
      if (!isTestSelf) {
        const logId = `plog_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const status = totalTargets === 0 ? 'no_tokens' : sent > 0 && failed === 0 ? 'sent' : sent > 0 ? 'partial' : 'failed';
        await fetch(`${getFirestoreDocsBase()}/notificationDeliveryLogs?documentId=${encodeURIComponent(logId)}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${caller.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              notificationId: { stringValue: notificationId },
              title: { stringValue: title.slice(0, 120) },
              channel: { stringValue: fcmTargets.length > 0 && webTargets.length > 0 ? 'mixed' : fcmTargets.length > 0 ? 'fcm' : 'web_push' },
              targetType: { stringValue: targetType },
              totalTargets: { integerValue: String(totalTargets) },
              sent: { integerValue: String(sent) },
              failed: { integerValue: String(failed) },
              pruned: { integerValue: String(pruned) },
              status: { stringValue: status },
              ...(errorSummary ? { errorSummary: { stringValue: errorSummary.slice(0, 600) } } : {}),
              createdAtMs: { integerValue: String(Date.now()) },
              createdAt: { timestampValue: new Date().toISOString() },
            },
          }),
        }).catch(() => null);
      }

      sendJson(res, 200, {
        ok: true,
        sent,
        failed,
        pruned,
        totalTargets,
        scheduled: false,
      });
    } catch {
      sendJson(res, 500, { error: 'Could not dispatch push notification' });
    }
    return;
  }

  if (pathname === '/api/support/notify' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const body = await readJsonBody(req);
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
      sendJson(res, 400, { error: 'Valid support notify type and ticketId are required' });
      return;
    }

    try {
      const ticketResp = await fetch(
        `${getFirestoreDocsBase()}/supportTickets/${encodeURIComponent(ticketId)}`,
        { headers: { Authorization: `Bearer ${caller.token}` } }
      );
      if (!ticketResp.ok) {
        sendJson(res, ticketResp.status === 404 ? 404 : 403, { error: 'Ticket not found or inaccessible' });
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
      const notificationId = `sup_${ticketId}_${Date.now()}`;
      const customMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 400) : '';
      const customTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';

      const targetUidSet = new Set<string>();
      let title = customTitle || 'AG BATTLE Support';
      let message = customMessage || ticketSubject;

      if (type === 'user_new_ticket' || type === 'user_message') {
        if (!ticketUserId || ticketUserId !== caller.uid) {
          sendJson(res, 403, { error: 'Only ticket owner can notify support staff' });
          return;
        }
        ['YQyQTr6i04dKU2UritZ22N9GgM13', 'c43b705a-c773-4497-b0db-c965bccfb95b', ticketAssignedUid]
          .filter(Boolean)
          .forEach((u) => targetUidSet.add(u));
        try {
          const presResp = await fetch(`${getFirestoreDocsBase()}/support_presence/global`, {
            headers: { Authorization: `Bearer ${caller.token}` },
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
              if (agentUid) targetUidSet.add(agentUid);
            }
          }
        } catch {
          // Optional
        }
        targetUidSet.delete(caller.uid);
        title =
          customTitle ||
          (type === 'user_new_ticket' ? `New Ticket ${ticketCode}` : `New Message · ${ticketCode}`);
        message = customMessage || ticketSubject;
      } else {
        const isSupportAdmin = await isAuthorizedAdmin(caller, 'support');
        if (!isSupportAdmin) {
          sendJson(res, 403, { error: 'Support staff authorization required' });
          return;
        }
        const assignedTarget =
          type === 'ticket_assigned' &&
          typeof body.assignedAdminUid === 'string' &&
          /^[a-zA-Z0-9_-]{1,128}$/.test(body.assignedAdminUid.trim())
            ? body.assignedAdminUid.trim()
            : ticketUserId;
        if (assignedTarget) targetUidSet.add(assignedTarget);
        message =
          type === 'ticket_assigned'
            ? `Ticket ${ticketCode} has been assigned to you: ${ticketSubject}`
            : type === 'status_update'
            ? `Update on ticket ${ticketCode}: ${customMessage || 'Status updated.'}`
            : customMessage
            ? `Our support team has replied to your ticket ${ticketCode}: ${customMessage}`
            : `Our support team has replied to your ticket ${ticketCode}.`;
      }

      if (targetUidSet.size === 0) {
        sendJson(res, 200, { ok: true, sent: 0, totalTargets: 0 });
        return;
      }

      const [pushResp, fcmResp] = await Promise.all([
        fetch(`${getFirestoreDocsBase()}/pushSubscriptions?pageSize=250`, {
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
        fetch(`${getFirestoreDocsBase()}/fcmTokens?pageSize=250`, {
          headers: { Authorization: `Bearer ${caller.token}` },
        }).catch(() => null),
      ]);

      const webTargets: Array<{ endpoint: string; keys: { p256dh: string; auth: string } }> = [];
      if (pushResp?.ok) {
        const pushData = (await pushResp.json()) as {
          documents?: Array<{
            fields?: {
              uid?: { stringValue?: string };
              endpoint?: { stringValue?: string };
              p256dh?: { stringValue?: string };
              auth?: { stringValue?: string };
            };
          }>;
        };
        for (const docItem of pushData.documents || []) {
          const f = docItem.fields;
          const uid = f?.uid?.stringValue || '';
          if (!targetUidSet.has(uid)) continue;
          const endpoint = f?.endpoint?.stringValue || '';
          const p256dh = f?.p256dh?.stringValue || '';
          const authSecret = f?.auth?.stringValue || '';
          if (endpoint && p256dh && authSecret) {
            webTargets.push({ endpoint, keys: { p256dh, auth: authSecret } });
          }
        }
      }

      const fcmTokens: string[] = [];
      if (fcmResp?.ok) {
        const fcmData = (await fcmResp.json()) as {
          documents?: Array<{
            fields?: {
              uid?: { stringValue?: string };
              token?: { stringValue?: string };
            };
          }>;
        };
        for (const docItem of fcmData.documents || []) {
          const f = docItem.fields;
          const uid = f?.uid?.stringValue || '';
          if (!targetUidSet.has(uid)) continue;
          const tok = (f?.token?.stringValue || '').trim();
          if (tok.length >= 20) fcmTokens.push(tok);
        }
      }

      let sent = 0;
      let failed = 0;
      const vapidPub = (process.env.VAPID_PUBLIC_KEY || '').trim();
      const vapidPriv = (process.env.VAPID_PRIVATE_KEY || '').trim();
      const vapidSub = (process.env.VAPID_SUBJECT || 'mailto:support@agbattle.app').trim();
      if (webTargets.length > 0 && vapidPub && vapidPriv) {
        setVapidDetails(vapidSub, vapidPub, vapidPriv);
        const webPayload = JSON.stringify({
          notification: {
            title,
            body: message,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: notificationId,
          },
          data: {
            notificationId,
            category: 'personal',
            url: deepLinkUrl,
            destination: 'support',
            ticketId,
            title,
            body: message,
          },
        });
        await Promise.all(
          webTargets.map(async (sub) => {
            try {
              await sendWebPushNotification(sub, webPayload, { urgency: 'high', TTL: 86400 });
              sent += 1;
            } catch {
              failed += 1;
            }
          })
        );
      }

      const messaging = await getServerAdminMessaging();
      if (fcmTokens.length > 0 && messaging) {
        for (let i = 0; i < fcmTokens.length; i += 500) {
          const chunk = fcmTokens.slice(i, i + 500);
          try {
            const batch = await messaging.sendEachForMulticast({
              tokens: chunk,
              notification: { title, body: message },
              android: {
                priority: 'high',
                ttl: 86400_000,
                notification: {
                  channelId: 'ag_battle_alerts',
                  icon: 'ic_stat_ag_battle',
                  color: '#38BDF8',
                  sound: 'default',
                  defaultSound: true,
                  priority: 'high',
                  visibility: 'public',
                  tag: notificationId,
                },
              },
              data: {
                notificationId,
                tag: notificationId,
                category: 'personal',
                url: deepLinkUrl,
                destination: 'support',
                ticketId,
                title,
                body: message,
                sentAtMs: String(Date.now()),
              },
            });
            sent += batch.successCount;
            failed += batch.failureCount;
          } catch {
            failed += chunk.length;
          }
        }
      }

      sendJson(res, 200, {
        ok: true,
        sent,
        failed,
        totalTargets: webTargets.length + fcmTokens.length,
      });
    } catch {
      sendJson(res, 500, { error: 'Could not dispatch support push alert' });
    }
    return;
  }

  // 7. Recording / Camera Vault Stats
  if (pathname === '/api/recordings/stats' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'recordings_view');
    if (!allowed) {
      sendJson(res, 403, { error: 'Recordings permission required' });
      return;
    }
    let totalFiles = 0;
    let totalBytes = 0;
    try {
      const recResp = await fetch(`${getFirestoreDocsBase()}/screenRecordings?pageSize=200`, {
        headers: { Authorization: `Bearer ${caller.token}` },
      });
      if (recResp.ok) {
        const recData = (await recResp.json()) as {
          documents?: Array<{
            fields?: {
              status?: { stringValue?: string };
              sizeBytes?: { integerValue?: string; doubleValue?: number };
            };
          }>;
        };
        for (const d of recData.documents || []) {
          if (d.fields?.status?.stringValue === 'Saved') {
            totalFiles += 1;
            const sz = Number(
              d.fields?.sizeBytes?.integerValue || d.fields?.sizeBytes?.doubleValue || 0
            );
            if (Number.isFinite(sz) && sz > 0) totalBytes += sz;
          }
        }
      }
    } catch {
      totalFiles = 0;
      totalBytes = 0;
    }
    sendJson(res, 200, {
      totalFiles,
      totalBytes,
      maxQuotaBytes: 0,
      usedPct: 0,
      pendingChunkSessions: 0,
    });
    return;
  }

  if (pathname === '/api/camera/sessions' && req.method === 'GET') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const allowed = await isAuthorizedAdmin(caller, 'screen_share_view');
    if (!allowed) {
      sendJson(res, 403, { error: 'Screen share monitoring permission required' });
      return;
    }
    const sessions: Array<{
      uid: string;
      username: string;
      cameraType: string;
      sharingStatus: string;
      sessionId: string;
      updatedAtMs: number;
    }> = [];
    try {
      const camResp = await fetch(`${getFirestoreDocsBase()}/cameraSignals?pageSize=100`, {
        headers: { Authorization: `Bearer ${caller.token}` },
      });
      if (camResp.ok) {
        const camData = (await camResp.json()) as {
          documents?: Array<{
            fields?: {
              uid?: { stringValue?: string };
              username?: { stringValue?: string };
              cameraType?: { stringValue?: string };
              sharingStatus?: { stringValue?: string };
              sessionId?: { stringValue?: string };
              active?: { booleanValue?: boolean };
              updatedAtMs?: { integerValue?: string; doubleValue?: number };
            };
          }>;
        };
        const now = Date.now();
        for (const d of camData.documents || []) {
          const f = d.fields;
          if (!f || f.active?.booleanValue !== true) continue;
          const updatedAtMs = Number(f.updatedAtMs?.integerValue || f.updatedAtMs?.doubleValue || 0);
          if (updatedAtMs && now - updatedAtMs >= 120_000) continue;
          sessions.push({
            uid: f.uid?.stringValue || '',
            username: f.username?.stringValue || 'Player',
            cameraType: f.cameraType?.stringValue || 'screen',
            sharingStatus: f.sharingStatus?.stringValue || 'Sharing Active',
            sessionId: f.sessionId?.stringValue || '',
            updatedAtMs,
          });
        }
      }
    } catch {
      // Return empty active session list safely
    }
    sendJson(res, 200, { sessions, serverTimeMs: Date.now() });
    return;
  }

  sendJson(res, 404, { error: `API route not found: ${pathname}` });
}

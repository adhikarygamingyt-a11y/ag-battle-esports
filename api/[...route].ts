import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0372029095';
const FIREBASE_DATABASE_ID =
  process.env.FIREBASE_DATABASE_ID || 'agbattle-india-mumbai';
const FIREBASE_WEB_API_KEY =
  process.env.FIREBASE_WEB_API_KEY ||
  process.env.VITE_FIREBASE_API_KEY ||
  'AIzaSyDShiAbrFn5kq3682Wv88lcBjfBr5_noBg';
const OWNER_EMAIL = 'adhikarygamingyt@gmail.com';
const ADMOB_REWARD_HMAC_SECRET =
  process.env.ADMOB_REWARD_HMAC_SECRET ||
  process.env.ADMOB_SSV_KEY ||
  'ag_battle_admob_reward_hmac_v1';

interface ApiRequest extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse extends ServerResponse {
  status?: (code: number) => ApiResponse;
  json?: (payload: unknown) => void;
}

interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  token: string;
}

interface FirestoreDocResponse {
  fields?: Record<
    string,
    {
      stringValue?: string;
      booleanValue?: boolean;
      arrayValue?: { values?: Array<{ stringValue?: string }> };
    }
  >;
}

const rewardedSessions = new Map<
  string,
  { uid: string; placement: string; coins: number; createdAtMs: number; used: boolean }
>();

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
  if (caller.email === OWNER_EMAIL) return true;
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

function getApiPathname(req: ApiRequest): string {
  const rawUrl = req.url || '/api/health';
  try {
    const u = new URL(rawUrl, 'https://ag-battle.vercel.app');
    if (u.pathname.startsWith('/api')) {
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

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const origin = String(req.headers.origin || '');
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const pathname = getApiPathname(req).replace(/\/+$/, '');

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

  // 2. App Version & APK Info
  if (pathname === '/api/app/version' && req.method === 'GET') {
    sendJson(res, 200, {
      buildId:
        process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ||
        process.env.npm_package_version ||
        '2.4.11',
      updatedAtMs: Date.now(),
    });
    return;
  }

  if (pathname === '/api/app/apk-info' && req.method === 'GET') {
    sendJson(res, 200, {
      available: false,
      appName: 'AG BATTLE',
      packageName: 'com.agbattle.app',
      versionName: '2.4.11',
      downloadUrl: 'https://github.com/adhikarygamingyt/ag-battle/releases/latest',
      source: 'github-releases',
    });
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
    try {
      const pushResp = await fetch(`${getFirestoreDocsBase()}/pushSubscriptions?pageSize=200`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${caller.token}` },
      });
      if (pushResp.ok) {
        const pushData = (await pushResp.json()) as { documents?: unknown[] };
        subscriptionsCount = Array.isArray(pushData.documents) ? pushData.documents.length : 0;
      }
    } catch {
      subscriptionsCount = 0;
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
        cameraPublishersCount: 0,
        cameraViewersCount: 0,
        wsClientsCount: 0,
      },
      push: {
        subscriptionsCount,
        uniqueUsersCount: subscriptionsCount,
        scheduledJobsCount: 0,
      },
      storage: {
        recordingFiles: 0,
        recordingBytes: 0,
        maxQuotaBytes: 0,
        usedPct: 0,
        pendingChunkSessions: 0,
      },
    });
    return;
  }

  // 5. AdMob Reporting & Events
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

    const pubId = (process.env.ADMOB_PUBLISHER_ID || '').trim();
    const clientId = (process.env.ADMOB_CLIENT_ID || '').trim();
    const clientSecret = (process.env.ADMOB_CLIENT_SECRET || '').trim();
    const refreshToken = (process.env.ADMOB_REFRESH_TOKEN || '').trim();

    let admobReport: {
      configured: boolean;
      estimatedEarningsUsd: number;
      impressions: number;
      clicks: number;
      observedEcpmUsd: number;
      matchRate: number;
      periodDays: number;
      error?: string;
    } = {
      configured: false,
      estimatedEarningsUsd: 0,
      impressions: 0,
      clicks: 0,
      observedEcpmUsd: 0,
      matchRate: 0,
      periodDays: 30,
    };

    if (pubId && clientId && clientSecret && refreshToken) {
      try {
        const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type: 'refresh_token',
          }).toString(),
        });
        const tokenData = (await tokenResp.json()) as {
          access_token?: string;
          error_description?: string;
        };
        if (!tokenResp.ok || !tokenData.access_token) {
          throw new Error(tokenData.error_description || 'AdMob OAuth token exchange failed.');
        }

        const endD = new Date();
        const startD = new Date(Date.now() - 30 * 86400_000);
        const toDateObj = (d: Date) => ({
          year: d.getUTCFullYear(),
          month: d.getUTCMonth() + 1,
          day: d.getUTCDate(),
        });

        const accountName = pubId.startsWith('accounts/') ? pubId : `accounts/${pubId}`;
        const reportResp = await fetch(
          `https://admob.googleapis.com/v1/${accountName}/networkReport:generate`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${tokenData.access_token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              reportSpec: {
                dateRange: { startDate: toDateObj(startD), endDate: toDateObj(endD) },
                dimensions: ['FORMAT'],
                metrics: [
                  'ESTIMATED_EARNINGS',
                  'IMPRESSIONS',
                  'CLICKS',
                  'OBSERVED_ECPM',
                  'MATCH_RATE',
                ],
              },
            }),
          }
        );

        const rows = (await reportResp.json()) as Array<{
          row?: {
            metricValues?: Record<
              string,
              { microsValue?: string; integerValue?: string; doubleValue?: number }
            >;
          };
        }>;
        if (!reportResp.ok || !Array.isArray(rows)) {
          throw new Error('AdMob Reporting API returned an error.');
        }

        let earningsMicros = 0;
        let apiImpr = 0;
        let apiClicks = 0;
        let matchSum = 0;
        let matchCount = 0;
        for (const entry of rows) {
          const mv = entry?.row?.metricValues;
          if (!mv) continue;
          earningsMicros += Number(mv.ESTIMATED_EARNINGS?.microsValue || 0);
          apiImpr += Number(mv.IMPRESSIONS?.integerValue || 0);
          apiClicks += Number(mv.CLICKS?.integerValue || 0);
          if (typeof mv.MATCH_RATE?.doubleValue === 'number') {
            matchSum += mv.MATCH_RATE.doubleValue;
            matchCount += 1;
          }
        }
        const earningsUsd = earningsMicros / 1_000_000;
        admobReport = {
          configured: true,
          estimatedEarningsUsd: Number(earningsUsd.toFixed(4)),
          impressions: apiImpr,
          clicks: apiClicks,
          observedEcpmUsd:
            apiImpr > 0 ? Number(((earningsUsd / apiImpr) * 1000).toFixed(2)) : 0,
          matchRate: matchCount > 0 ? Number(((matchSum / matchCount) * 100).toFixed(1)) : 0,
          periodDays: 30,
        };
      } catch (err) {
        admobReport = {
          ...admobReport,
          configured: true,
          error: err instanceof Error ? err.message : 'Unable to query AdMob Reporting API.',
        };
      }
    }

    sendJson(res, 200, {
      tracked: {
        impressions: 0,
        clicks: 0,
        loaded: 0,
        failed: 0,
        rewardedCompletions: 0,
        coinsDistributed: 0,
        byFormat: {},
        updatedAtMs: Date.now(),
      },
      admobReport,
    });
    return;
  }

  if (pathname === '/api/admob/events' && req.method === 'POST') {
    await readJsonBody(req);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/admob/reward/session' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const body = await readJsonBody(req);
    const placement = typeof body.placement === 'string' ? body.placement : 'rewarded';
    const coins = typeof body.coins === 'number' ? Math.max(0, Math.min(500, body.coins)) : 10;
    const nonce = crypto.randomBytes(16).toString('hex');
    const sig = crypto
      .createHmac('sha256', ADMOB_REWARD_HMAC_SECRET)
      .update(`${caller.uid}:${nonce}:${placement}:${coins}`)
      .digest('hex');
    rewardedSessions.set(nonce, {
      uid: caller.uid,
      placement,
      coins,
      createdAtMs: Date.now(),
      used: false,
    });
    sendJson(res, 200, { nonce, sig, customData: `${caller.uid}:${nonce}` });
    return;
  }

  if (pathname === '/api/admob/reward/verify' && req.method === 'POST') {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const body = await readJsonBody(req);
    const nonce = typeof body.nonce === 'string' ? body.nonce : '';
    const sig = typeof body.sig === 'string' ? body.sig : '';
    const placement = typeof body.placement === 'string' ? body.placement : 'rewarded';
    const coins = typeof body.coins === 'number' ? Math.max(0, Math.min(500, body.coins)) : 10;

    const mem = nonce ? rewardedSessions.get(nonce) : undefined;
    if (mem && !mem.used && mem.uid === caller.uid) {
      mem.used = true;
      sendJson(res, 200, { verified: true, coins: mem.coins });
      return;
    }

    const expectedSig = crypto
      .createHmac('sha256', ADMOB_REWARD_HMAC_SECRET)
      .update(`${caller.uid}:${nonce}:${placement}:${coins}`)
      .digest('hex');

    if (nonce && sig && sig === expectedSig) {
      sendJson(res, 200, { verified: true, coins });
      return;
    }

    sendJson(res, 400, { verified: false, error: 'Invalid or expired reward session' });
    return;
  }

  if (pathname === '/api/admob/ssv' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, ssv: 'received' });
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
    let count = 0;
    try {
      const pushResp = await fetch(`${getFirestoreDocsBase()}/pushSubscriptions?pageSize=200`, {
        headers: { Authorization: `Bearer ${caller.token}` },
      });
      if (pushResp.ok) {
        const pushData = (await pushResp.json()) as { documents?: unknown[] };
        count = Array.isArray(pushData.documents) ? pushData.documents.length : 0;
      }
    } catch {
      count = 0;
    }
    sendJson(res, 200, {
      configured: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
      activeDeviceCount: count,
      uniqueUsersCount: count,
      statsById: {},
    });
    return;
  }

  if (
    (pathname === '/api/push/fcm-register' ||
      pathname === '/api/push/subscribe' ||
      pathname === '/api/push/unsubscribe') &&
    req.method === 'POST'
  ) {
    const caller = await verifyCaller(req);
    if (!caller) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    await readJsonBody(req);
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
    sendJson(res, 200, { sent: 0, totalTargets: 0, scheduled: false });
    return;
  }

  // 7. Recording / Camera Vault Stats (JSON fallback for serverless)
  if (pathname === '/api/recordings/stats' && req.method === 'GET') {
    sendJson(res, 200, {
      totalFiles: 0,
      totalBytes: 0,
      maxQuotaBytes: 0,
      usedPct: 0,
      pendingChunkSessions: 0,
    });
    return;
  }

  if (pathname === '/api/camera/sessions' && req.method === 'GET') {
    sendJson(res, 200, { sessions: [], serverTimeMs: Date.now() });
    return;
  }

  sendJson(res, 404, { error: `API route not found: ${pathname}` });
}

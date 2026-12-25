import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ADMOB_REPORT_SCOPE = 'https://www.googleapis.com/auth/admob.report';
export const ADMOB_OAUTH_CALLBACK_PATH = '/api/admob/oauth/callback';
export const ADMOB_OAUTH_STATE_COOKIE_NAME = 'ag_admob_oauth_nonce';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 200;
const DATA_DIR = path.resolve(process.cwd(), '.data');
const TOKEN_STORE_FILE = path.resolve(DATA_DIR, 'admob-oauth-token.enc.json');

export interface AdMobPendingOAuthState {
  nonceHash: string;
  codeVerifier: string;
  adminUid: string;
  clientIdHash: string;
  redirectUri: string;
  expiresAt: number;
}

interface EncryptedTokenFile {
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
  clientIdHash: string;
  scope: string;
  authorizedAtMs: number;
  authorizedByUid?: string;
  revoked?: boolean;
  revokedReason?: string;
  lastSuccessAtMs?: number;
}

interface RuntimeTokenRecord {
  refreshToken: string;
  clientIdHash: string;
  scope: string;
  authorizedAtMs: number;
  authorizedByUid?: string;
  revoked?: boolean;
  revokedReason?: string;
  lastSuccessAtMs?: number;
}

interface AccessTokenCache {
  accessToken: string;
  expiresAtMs: number;
  tokenHash: string;
  clientIdHash: string;
}

const globalStore = globalThis as typeof globalThis & {
  __agAdMobOAuthStates?: Map<string, AdMobPendingOAuthState>;
  __agAdMobRuntimeToken?: RuntimeTokenRecord | null;
  __agAdMobAccessTokenCache?: AccessTokenCache | null;
  __agAdMobLastSuccessAtMs?: number;
  __agAdMobEphemeralEncKey?: Buffer;
};

const pendingStates = (globalStore.__agAdMobOAuthStates ??= new Map());

export function normalizeEnvSecret(raw: string | undefined): string {
  let val = (raw ?? '').trim();
  if (val.length >= 2) {
    const first = val[0];
    const last = val[val.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      val = val.slice(1, -1).trim();
    }
  }
  return val;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function getAppUrl(): string {
  const raw = normalizeEnvSecret(process.env['APP_URL']);
  if (!raw) return '';
  return raw.replace(/\/+$/, '');
}

export function getAdMobOAuthRedirectUri(): string {
  const appUrl = getAppUrl();
  if (!appUrl) {
    return `http://localhost:3000${ADMOB_OAUTH_CALLBACK_PATH}`;
  }
  return `${appUrl}${ADMOB_OAUTH_CALLBACK_PATH}`;
}

export function isAdMobAppUrlConfigured(): boolean {
  const appUrl = getAppUrl();
  if (!appUrl) return false;
  try {
    const parsed = new URL(appUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getAdMobOAuthExpectedOrigin(): string | null {
  const appUrl = getAppUrl();
  if (!appUrl) return null;
  try {
    return new URL(appUrl).origin;
  } catch {
    return null;
  }
}

function getEncryptionKey(clientSecret?: string): Buffer {
  const explicitKey = normalizeEnvSecret(process.env['ADMOB_TOKEN_ENCRYPTION_KEY']);
  const secretMaterial = explicitKey || normalizeEnvSecret(clientSecret || process.env['ADMOB_CLIENT_SECRET']);
  if (secretMaterial) {
    return crypto
      .createHash('sha256')
      .update(`agbattle:admob-oauth-store:v1:${secretMaterial}`, 'utf8')
      .digest();
  }
  if (!globalStore.__agAdMobEphemeralEncKey) {
    globalStore.__agAdMobEphemeralEncKey = crypto.randomBytes(32);
  }
  return globalStore.__agAdMobEphemeralEncKey;
}

function encryptSecret(plaintext: string, key: Buffer): { iv: string; tag: string; ciphertext: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptSecret(payload: { iv: string; tag: string; ciphertext: string }, key: Buffer): string | null {
  try {
    const iv = Buffer.from(payload.iv, 'base64');
    const tag = Buffer.from(payload.tag, 'base64');
    const ciphertext = Buffer.from(payload.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const rawVal = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return undefined;
}

export function buildAdMobOAuthStateCookie(nonce: string): string {
  return `${ADMOB_OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(nonce)}; HttpOnly; Secure; SameSite=None; Path=${ADMOB_OAUTH_CALLBACK_PATH}; Max-Age=600`;
}

export function buildClearAdMobOAuthStateCookie(): string {
  return `${ADMOB_OAUTH_STATE_COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Path=${ADMOB_OAUTH_CALLBACK_PATH}; Max-Age=0`;
}

export function createAdMobOAuthAuthorizationUrl(params: {
  clientId: string;
  adminUid: string;
  redirectUri?: string;
}): {
  url: string;
  nonce: string;
  redirectUri: string;
  scope: string;
} {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  const redirectUri = params.redirectUri || getAdMobOAuthRedirectUri();
  const cleanClientId = normalizeEnvSecret(params.clientId);

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    adminUid: params.adminUid,
    clientIdHash: sha256Hex(cleanClientId),
    redirectUri,
    expiresAt: now + STATE_TTL_MS,
  });

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', cleanClientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', ADMOB_REPORT_SCOPE);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('include_granted_scopes', 'false');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return {
    url: authUrl.toString(),
    nonce,
    redirectUri,
    scope: ADMOB_REPORT_SCOPE,
  };
}

export function consumeAdMobOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): AdMobPendingOAuthState | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use CSRF protection
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expectedBuf.length !== actualBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) return null;

  return entry;
}

function readEncryptedFileMeta(): EncryptedTokenFile | null {
  try {
    if (!fs.existsSync(TOKEN_STORE_FILE)) return null;
    const raw = fs.readFileSync(TOKEN_STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<EncryptedTokenFile>;
    if (
      parsed.version !== 1 ||
      typeof parsed.iv !== 'string' ||
      typeof parsed.tag !== 'string' ||
      typeof parsed.ciphertext !== 'string' ||
      typeof parsed.clientIdHash !== 'string'
    ) {
      return null;
    }
    return parsed as EncryptedTokenFile;
  } catch {
    return null;
  }
}

function writeEncryptedFileMeta(record: EncryptedTokenFile): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(TOKEN_STORE_FILE, JSON.stringify(record), { mode: 0o600 });
  } catch {
    // Serverless environments with read-only filesystems keep the token in runtime memory
  }
}

export function saveAuthorizedAdMobRefreshToken(params: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  scope?: string;
  authorizedByUid?: string;
  lastSuccessAtMs?: number;
}): void {
  const cleanToken = normalizeEnvSecret(params.refreshToken);
  const cleanClientId = normalizeEnvSecret(params.clientId);
  if (!cleanToken || !cleanClientId) return;

  const clientIdHash = sha256Hex(cleanClientId);
  const scope = (params.scope || ADMOB_REPORT_SCOPE).trim();
  const authorizedAtMs = Date.now();
  const lastSuccessAtMs = params.lastSuccessAtMs;

  globalStore.__agAdMobRuntimeToken = {
    refreshToken: cleanToken,
    clientIdHash,
    scope,
    authorizedAtMs,
    authorizedByUid: params.authorizedByUid,
    revoked: false,
    lastSuccessAtMs,
  };
  if (lastSuccessAtMs) {
    globalStore.__agAdMobLastSuccessAtMs = lastSuccessAtMs;
  }
  clearAdMobAccessTokenCache();

  const key = getEncryptionKey(params.clientSecret);
  const encrypted = encryptSecret(cleanToken, key);
  writeEncryptedFileMeta({
    version: 1,
    ...encrypted,
    clientIdHash,
    scope,
    authorizedAtMs,
    authorizedByUid: params.authorizedByUid,
    revoked: false,
    lastSuccessAtMs,
  });
}

export function markAdMobStoredTokenRevoked(reason: string): void {
  clearAdMobAccessTokenCache();
  if (globalStore.__agAdMobRuntimeToken) {
    globalStore.__agAdMobRuntimeToken = {
      ...globalStore.__agAdMobRuntimeToken,
      revoked: true,
      revokedReason: reason.slice(0, 240),
    };
  }
  const existing = readEncryptedFileMeta();
  if (existing && !existing.revoked) {
    writeEncryptedFileMeta({
      ...existing,
      revoked: true,
      revokedReason: reason.slice(0, 240),
    });
  }
}

export function recordAdMobReportingSuccess(timestampMs: number = Date.now()): void {
  globalStore.__agAdMobLastSuccessAtMs = timestampMs;
  if (globalStore.__agAdMobRuntimeToken) {
    globalStore.__agAdMobRuntimeToken.lastSuccessAtMs = timestampMs;
  }
  const existing = readEncryptedFileMeta();
  if (existing && !existing.revoked) {
    // Avoid excessive disk writes: update at most every 5 minutes
    if (!existing.lastSuccessAtMs || timestampMs - existing.lastSuccessAtMs > 5 * 60 * 1000) {
      writeEncryptedFileMeta({
        ...existing,
        lastSuccessAtMs: timestampMs,
      });
    }
  }
}

export function getAdMobLastSuccessAtMs(): number | undefined {
  if (globalStore.__agAdMobLastSuccessAtMs) return globalStore.__agAdMobLastSuccessAtMs;
  const meta = readEncryptedFileMeta();
  return meta?.lastSuccessAtMs;
}

export function clearAuthorizedAdMobRefreshToken(): void {
  globalStore.__agAdMobRuntimeToken = null;
  clearAdMobAccessTokenCache();
  try {
    if (fs.existsSync(TOKEN_STORE_FILE)) {
      fs.unlinkSync(TOKEN_STORE_FILE);
    }
  } catch {
    // Ignore read-only filesystem errors
  }
}

export function getCachedAdMobAccessToken(refreshToken: string, clientId: string): string | null {
  const cache = globalStore.__agAdMobAccessTokenCache;
  if (!cache) return null;
  if (cache.expiresAtMs <= Date.now() + 60_000) {
    globalStore.__agAdMobAccessTokenCache = null;
    return null;
  }
  if (cache.tokenHash !== sha256Hex(refreshToken) || cache.clientIdHash !== sha256Hex(clientId)) {
    return null;
  }
  return cache.accessToken;
}

export function setCachedAdMobAccessToken(
  refreshToken: string,
  clientId: string,
  accessToken: string,
  expiresInSec: number
): void {
  const safeExpiresSec = Math.max(60, Math.min(3600, Number(expiresInSec) || 3500));
  globalStore.__agAdMobAccessTokenCache = {
    accessToken,
    expiresAtMs: Date.now() + safeExpiresSec * 1000,
    tokenHash: sha256Hex(refreshToken),
    clientIdHash: sha256Hex(clientId),
  };
}

export function clearAdMobAccessTokenCache(): void {
  globalStore.__agAdMobAccessTokenCache = null;
}

export function resolveActiveAdMobRefreshToken(params: {
  clientId: string;
  clientSecret: string;
  envRefreshToken: string;
}): {
  token: string | null;
  source: 'oauth_reconnect' | 'env' | 'none';
  clientMatchHint: 'matched' | 'mismatch_possible' | 'missing_credentials' | 'unknown';
  storedRevoked: boolean;
} {
  const cleanClientId = normalizeEnvSecret(params.clientId);
  const cleanEnvToken = normalizeEnvSecret(params.envRefreshToken);
  if (!cleanClientId) {
    return {
      token: cleanEnvToken || null,
      source: cleanEnvToken ? 'env' : 'none',
      clientMatchHint: 'missing_credentials',
      storedRevoked: false,
    };
  }
  const clientIdHash = sha256Hex(cleanClientId);

  // 1. Check runtime memory token from OAuth reconnect flow
  const mem = globalStore.__agAdMobRuntimeToken;
  if (mem) {
    if (mem.clientIdHash !== clientIdHash) {
      return {
        token: cleanEnvToken || null,
        source: cleanEnvToken ? 'env' : 'none',
        clientMatchHint: 'mismatch_possible',
        storedRevoked: Boolean(mem.revoked),
      };
    }
    if (!mem.revoked && mem.refreshToken) {
      return {
        token: mem.refreshToken,
        source: 'oauth_reconnect',
        clientMatchHint: 'matched',
        storedRevoked: false,
      };
    }
    if (mem.revoked && !cleanEnvToken) {
      return {
        token: null,
        source: 'none',
        clientMatchHint: 'matched',
        storedRevoked: true,
      };
    }
  }

  // 2. Check encrypted file store from OAuth reconnect flow
  const fileMeta = readEncryptedFileMeta();
  if (fileMeta) {
    if (fileMeta.clientIdHash !== clientIdHash) {
      return {
        token: cleanEnvToken || null,
        source: cleanEnvToken ? 'env' : 'none',
        clientMatchHint: 'mismatch_possible',
        storedRevoked: Boolean(fileMeta.revoked),
      };
    }
    if (!fileMeta.revoked) {
      const decrypted = decryptSecret(fileMeta, getEncryptionKey(params.clientSecret));
      if (decrypted) {
        globalStore.__agAdMobRuntimeToken = {
          refreshToken: decrypted,
          clientIdHash: fileMeta.clientIdHash,
          scope: fileMeta.scope,
          authorizedAtMs: fileMeta.authorizedAtMs,
          authorizedByUid: fileMeta.authorizedByUid,
          revoked: false,
          lastSuccessAtMs: fileMeta.lastSuccessAtMs,
        };
        return {
          token: decrypted,
          source: 'oauth_reconnect',
          clientMatchHint: 'matched',
          storedRevoked: false,
        };
      }
    }
  }

  // 3. Fall back to ADMOB_REFRESH_TOKEN environment variable
  if (cleanEnvToken) {
    return {
      token: cleanEnvToken,
      source: 'env',
      clientMatchHint: 'unknown',
      storedRevoked: Boolean(fileMeta?.revoked || mem?.revoked),
    };
  }

  return {
    token: null,
    source: 'none',
    clientMatchHint: 'missing_credentials',
    storedRevoked: Boolean(fileMeta?.revoked || mem?.revoked),
  };
}

export function renderAdMobOAuthCallbackHtml(
  success: boolean,
  message?: string,
  warning?: string
): string {
  const payload = success
    ? { type: 'ADMOB_OAUTH_SUCCESS', ...(warning ? { warning } : {}) }
    : { type: 'ADMOB_OAUTH_ERROR', error: message || 'AdMob OAuth authorization failed.' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const title = success ? 'AdMob Connected' : 'AdMob Authorization Failed';
  const heading = success ? 'AdMob OAuth Authorized' : 'Authorization Failed';
  const bodyText = success
    ? warning
      ? warning
      : 'Authorization succeeded. Returning to the AG BATTLE Admin Console...'
    : message || 'Could not complete AdMob OAuth authorization. Close this window and try again.';

  const safeText = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${safeText(title)}</title>
    <style>
      body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#050914;color:#e9eefb;font-family:system-ui,-apple-system,sans-serif;padding:24px;text-align:center}
      .card{max-width:420px;border:1px solid ${success ? '#10b981' : '#ef4444'}66;background:#0b1530;border-radius:16px;padding:24px}
      h1{font-size:18px;margin:0 0 10px;color:${success ? '#34d399' : '#f87171'}}
      p{font-size:13px;line-height:1.5;color:#cbd5e1;margin:0}
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${safeText(heading)}</h1>
      <p>${safeText(bodyText)}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        try {
          if (window.opener && window.opener !== window) {
            window.opener.postMessage(msg, window.location.origin);
            setTimeout(function () { window.close(); }, ${success && !warning ? 350 : 1200});
          }
        } catch (e) {}
      })();
    </script>
  </body>
</html>`;
}

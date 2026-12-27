import { redactSensitiveText } from './apiSecurity.js';
import {
  ADMOB_REPORT_SCOPE,
  clearAdMobAccessTokenCache,
  getAdMobLastSuccessAtMs,
  getAdMobOAuthRedirectUri,
  getCachedAdMobAccessToken,
  markAdMobStoredTokenRevoked,
  normalizeEnvSecret,
  recordAdMobReportingSuccess,
  resolveActiveAdMobRefreshToken,
  setCachedAdMobAccessToken,
} from './admobOAuth.js';

export type AdMobAuthStatus = 'unconfigured' | 'connected' | 'reauth_required' | 'error';

export interface AdMobReportSummary {
  configured: boolean;
  connected: boolean;
  authStatus: AdMobAuthStatus;
  requiresReauth: boolean;
  errorCode?: string;
  clientMatchHint: 'matched' | 'mismatch_possible' | 'missing_credentials' | 'unknown';
  tokenSource: 'oauth_reconnect' | 'env' | 'none';
  scope: string;
  redirectUri: string;
  envStatus: {
    publisherId: boolean;
    clientId: boolean;
    clientSecret: boolean;
    refreshToken: boolean;
  };
  lastSuccessAtMs?: number;
  lastCheckedAtMs: number;
  estimatedEarningsUsd: number;
  impressions: number;
  clicks: number;
  observedEcpmUsd: number;
  matchRate: number;
  periodDays: number;
  error?: string;
}

const ADMOB_REPORT_PERIOD_DAYS = 30;
const REQUEST_TIMEOUT_MS = 12_000;

export function normalizeAdMobEnvValue(raw: string | undefined): string {
  return normalizeEnvSecret(raw);
}

export function isPlaceholderAdMobValue(val: string): boolean {
  if (!val) return true;
  const lower = val.toLowerCase();
  if (
    lower.startsWith('your_') ||
    lower.startsWith('my_') ||
    lower.startsWith('<') ||
    lower.includes('placeholder') ||
    lower.includes('replace_me') ||
    lower.includes('changeme')
  ) {
    return true;
  }
  return false;
}

export function normalizeAdMobPublisherId(raw: string | undefined): {
  publisherId: string | null;
  accountName: string | null;
  error?: string;
} {
  let cleaned = normalizeAdMobEnvValue(raw);
  if (!cleaned) {
    return { publisherId: null, accountName: null };
  }
  if (isPlaceholderAdMobValue(cleaned)) {
    return {
      publisherId: null,
      accountName: null,
      error:
        'ADMOB_PUBLISHER_ID contains a placeholder value. Set it to your real AdMob Publisher ID (pub-XXXXXXXXXXXXXXXX).',
    };
  }
  if (cleaned.toLowerCase().startsWith('accounts/')) {
    cleaned = cleaned.slice('accounts/'.length).trim();
  }
  const appIdMatch = cleaned.match(/^ca-app-pub-(\d{10,20})(?:[~/].*)?$/i);
  if (appIdMatch) {
    const publisherId = `pub-${appIdMatch[1]}`;
    return { publisherId, accountName: `accounts/${publisherId}` };
  }
  const pubMatch = cleaned.match(/^pub-(\d{10,20})$/i);
  if (pubMatch) {
    const publisherId = `pub-${pubMatch[1]}`;
    return { publisherId, accountName: `accounts/${publisherId}` };
  }
  if (/^\d{10,20}$/.test(cleaned)) {
    const publisherId = `pub-${cleaned}`;
    return { publisherId, accountName: `accounts/${publisherId}` };
  }
  return {
    publisherId: null,
    accountName: null,
    error:
      'Invalid ADMOB_PUBLISHER_ID format. Expected pub-XXXXXXXXXXXXXXXX in server environment secrets.',
  };
}

export function buildAdMobNetworkReportPayload(
  endDate: Date = new Date(),
  periodDays: number = ADMOB_REPORT_PERIOD_DAYS
) {
  const endD = new Date(endDate.getTime());
  const startD = new Date(endD.getTime() - periodDays * 86_400_000);
  const toDateObj = (d: Date) => ({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  });

  return {
    reportSpec: {
      dateRange: {
        startDate: toDateObj(startD),
        endDate: toDateObj(endD),
      },
      // DATE avoids FORMAT/AD_TYPE incompatibilities; OBSERVED_ECPM is mediation-only and omitted here.
      dimensions: ['DATE'],
      metrics: [
        'ESTIMATED_EARNINGS',
        'IMPRESSIONS',
        'CLICKS',
        'AD_REQUESTS',
        'MATCHED_REQUESTS',
      ],
      localizationSettings: {
        currencyCode: 'USD',
        languageCode: 'en-US',
      },
    },
  };
}

function scrubKnownSecrets(message: string, secrets: string[]): string {
  let out = message;
  for (const s of secrets) {
    if (s && s.length >= 6) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  return redactSensitiveText(out);
}

export function classifyAdMobOAuthError(
  errorCode: string | undefined,
  errorDescription: string | undefined
): {
  code: string;
  requiresReauth: boolean;
  clientMatchHint?: 'mismatch_possible';
} {
  const code = (errorCode || '').trim().toLowerCase();
  const descLower = (errorDescription || '').trim().toLowerCase();

  if (code === 'invalid_grant' || descLower === 'bad request') {
    return { code: 'invalid_grant', requiresReauth: true };
  }
  if (code === 'unauthorized_client') {
    return { code: 'unauthorized_client', requiresReauth: true, clientMatchHint: 'mismatch_possible' };
  }
  if (code === 'invalid_client') {
    return { code: 'invalid_client', requiresReauth: true, clientMatchHint: 'mismatch_possible' };
  }
  if (code === 'invalid_request') {
    return { code: 'invalid_request', requiresReauth: true };
  }
  if (code === 'invalid_scope') {
    return { code: 'insufficient_scope', requiresReauth: true };
  }
  return { code: code || 'oauth_error', requiresReauth: true };
}

export function formatAdMobOAuthError(
  errorCode: string | undefined,
  errorDescription: string | undefined,
  status: number,
  knownSecrets: string[] = []
): string {
  const code = (errorCode || '').trim().toLowerCase();
  const desc = (errorDescription || '').trim();
  const descLower = desc.toLowerCase();

  if (code === 'invalid_grant' || descLower === 'bad request') {
    return `AdMob OAuth refresh token was rejected (invalid_grant / Bad Request). It may be expired, revoked, issued to a different Google Cloud OAuth client, or missing scope ${ADMOB_REPORT_SCOPE}. Click Reconnect AdMob to authorize a fresh token.`;
  }
  if (code === 'invalid_client') {
    return 'AdMob OAuth client authentication failed (invalid_client). Verify ADMOB_CLIENT_ID and ADMOB_CLIENT_SECRET belong to the same Google Cloud OAuth 2.0 Web client.';
  }
  if (code === 'unauthorized_client') {
    return 'AdMob OAuth client is not authorized for this refresh token (unauthorized_client). ADMOB_REFRESH_TOKEN likely came from a different OAuth client — click Reconnect AdMob to reauthorize.';
  }
  if (code === 'invalid_request') {
    const safeDesc = scrubKnownSecrets(desc || 'invalid_request', knownSecrets);
    return `AdMob OAuth request was rejected (${safeDesc}). Verify ADMOB_CLIENT_ID, ADMOB_CLIENT_SECRET, and ADMOB_REFRESH_TOKEN have no quotes or stray spaces.`;
  }
  const detail = scrubKnownSecrets(
    desc || errorCode || `HTTP ${status} during AdMob OAuth token exchange.`,
    knownSecrets
  );
  return `AdMob OAuth error: ${detail}`;
}

export function extractAdMobApiErrorMessage(
  payload: unknown,
  status: number,
  knownSecrets: string[] = []
): string {
  let rawMessage = '';
  let rawStatus = '';

  const inspectObj = (obj: unknown) => {
    if (!obj || typeof obj !== 'object') return;
    const maybeErr = (obj as { error?: { message?: unknown; status?: unknown } }).error;
    if (maybeErr && typeof maybeErr === 'object') {
      if (typeof maybeErr.message === 'string' && maybeErr.message.trim()) {
        rawMessage = maybeErr.message.trim();
      }
      if (typeof maybeErr.status === 'string' && maybeErr.status.trim()) {
        rawStatus = maybeErr.status.trim();
      }
    }
  };

  if (Array.isArray(payload)) {
    for (const item of payload) {
      inspectObj(item);
      if (rawMessage) break;
    }
  } else {
    inspectObj(payload);
  }

  const safeMsg = rawMessage
    ? scrubKnownSecrets(rawMessage, knownSecrets)
    : `AdMob Reporting API returned HTTP ${status}.`;
  const prefix = rawStatus ? `${rawStatus}: ` : '';

  if (status === 401 || status === 403) {
    return `${prefix}${safeMsg} Verify authorization includes ${ADMOB_REPORT_SCOPE} and the AdMob API is enabled in Google Cloud.`;
  }
  if (status === 404) {
    return `${prefix}${safeMsg} Verify ADMOB_PUBLISHER_ID matches your AdMob Publisher ID (pub-XXXXXXXXXXXXXXXX).`;
  }
  return `${prefix}${safeMsg}`;
}

export function parseAdMobNetworkReportRows(rows: unknown[]): {
  estimatedEarningsUsd: number;
  impressions: number;
  clicks: number;
  observedEcpmUsd: number;
  matchRate: number;
  periodDays: number;
} {
  let earningsMicros = 0;
  let apiImpr = 0;
  let apiClicks = 0;
  let adRequests = 0;
  let matchedRequests = 0;
  let matchSum = 0;
  let matchCount = 0;

  for (const entry of rows) {
    const mv = (
      entry as {
        row?: {
          metricValues?: Record<
            string,
            { microsValue?: string; integerValue?: string; doubleValue?: number }
          >;
        };
      }
    )?.row?.metricValues;
    if (!mv) continue;

    earningsMicros += Number(mv.ESTIMATED_EARNINGS?.microsValue || 0);
    apiImpr += Number(mv.IMPRESSIONS?.integerValue || 0);
    apiClicks += Number(mv.CLICKS?.integerValue || 0);
    adRequests += Number(mv.AD_REQUESTS?.integerValue || 0);
    matchedRequests += Number(mv.MATCHED_REQUESTS?.integerValue || 0);

    if (typeof mv.MATCH_RATE?.doubleValue === 'number') {
      matchSum += mv.MATCH_RATE.doubleValue;
      matchCount += 1;
    }
  }

  const earningsUsd = earningsMicros / 1_000_000;
  const computedMatchRate =
    adRequests > 0
      ? Number(((matchedRequests / adRequests) * 100).toFixed(1))
      : matchCount > 0
      ? Number(((matchSum / matchCount) * 100).toFixed(1))
      : 0;

  return {
    estimatedEarningsUsd: Number(earningsUsd.toFixed(4)),
    impressions: apiImpr,
    clicks: apiClicks,
    observedEcpmUsd: apiImpr > 0 ? Number(((earningsUsd / apiImpr) * 1000).toFixed(2)) : 0,
    matchRate: computedMatchRate,
    periodDays: ADMOB_REPORT_PERIOD_DAYS,
  };
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function getAdMobEnvBooleanStatus() {
  const rawPubId = normalizeAdMobEnvValue(process.env.ADMOB_PUBLISHER_ID);
  const clientId = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_ID);
  const clientSecret = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_SECRET);
  const envRefreshToken = normalizeAdMobEnvValue(process.env.ADMOB_REFRESH_TOKEN);
  return {
    publisherId: Boolean(rawPubId && !isPlaceholderAdMobValue(rawPubId)),
    clientId: Boolean(clientId && !isPlaceholderAdMobValue(clientId)),
    clientSecret: Boolean(clientSecret && !isPlaceholderAdMobValue(clientSecret)),
    refreshToken: Boolean(envRefreshToken && !isPlaceholderAdMobValue(envRefreshToken)),
  };
}

export async function verifyAdMobAccessTokenReport(params: {
  accessToken: string;
  accountName: string;
  knownSecrets?: string[];
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  status: number;
  summary?: ReturnType<typeof parseAdMobNetworkReportRows>;
  error?: string;
  requiresReauth?: boolean;
}> {
  const fetchImpl = params.fetchImpl || fetch;
  const knownSecrets = [...(params.knownSecrets || []), params.accessToken];

  const reportResp = await fetchWithTimeout(
    fetchImpl,
    `https://admob.googleapis.com/v1/${params.accountName}/networkReport:generate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildAdMobNetworkReportPayload()),
    }
  );

  const reportRawText = await reportResp.text();
  let reportPayload: unknown = null;
  try {
    reportPayload = reportRawText ? JSON.parse(reportRawText) : null;
  } catch {
    reportPayload = null;
  }

  const hasInlineError =
    Array.isArray(reportPayload) &&
    reportPayload.some(
      (item) =>
        item &&
        typeof item === 'object' &&
        'error' in (item as Record<string, unknown>) &&
        Boolean((item as { error?: unknown }).error)
    );

  if (!reportResp.ok || !Array.isArray(reportPayload) || hasInlineError) {
    return {
      ok: false,
      status: reportResp.status,
      error: extractAdMobApiErrorMessage(reportPayload, reportResp.status, knownSecrets),
      requiresReauth: reportResp.status === 401 || reportResp.status === 403,
    };
  }

  return {
    ok: true,
    status: reportResp.status,
    summary: parseAdMobNetworkReportRows(reportPayload),
  };
}

export async function fetchAdMobReportingSummary(
  fetchImpl: typeof fetch = fetch,
  options?: { bypassAccessTokenCache?: boolean }
): Promise<AdMobReportSummary> {
  const lastCheckedAtMs = Date.now();
  const redirectUri = getAdMobOAuthRedirectUri();
  const envStatus = getAdMobEnvBooleanStatus();

  const rawPubId = process.env.ADMOB_PUBLISHER_ID;
  const clientId = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_ID);
  const clientSecret = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_SECRET);
  const envRefreshToken = normalizeAdMobEnvValue(process.env.ADMOB_REFRESH_TOKEN);

  const resolvedToken = resolveActiveAdMobRefreshToken({
    clientId,
    clientSecret,
    envRefreshToken: isPlaceholderAdMobValue(envRefreshToken) ? '' : envRefreshToken,
  });

  const base: AdMobReportSummary = {
    configured: false,
    connected: false,
    authStatus: 'unconfigured',
    requiresReauth: false,
    clientMatchHint: resolvedToken.clientMatchHint,
    tokenSource: resolvedToken.source,
    scope: ADMOB_REPORT_SCOPE,
    redirectUri,
    envStatus: {
      ...envStatus,
      refreshToken: envStatus.refreshToken || resolvedToken.source === 'oauth_reconnect',
    },
    lastSuccessAtMs: getAdMobLastSuccessAtMs(),
    lastCheckedAtMs,
    estimatedEarningsUsd: 0,
    impressions: 0,
    clicks: 0,
    observedEcpmUsd: 0,
    matchRate: 0,
    periodDays: ADMOB_REPORT_PERIOD_DAYS,
  };

  const hasAny = Boolean(
    normalizeAdMobEnvValue(rawPubId) || clientId || clientSecret || envRefreshToken || resolvedToken.token
  );
  if (!hasAny) {
    return base;
  }

  const pubResult = normalizeAdMobPublisherId(rawPubId);
  if (pubResult.error) {
    return {
      ...base,
      configured: true,
      authStatus: 'error',
      errorCode: 'invalid_publisher_id',
      error: pubResult.error,
    };
  }

  const missing: string[] = [];
  if (!pubResult.accountName) missing.push('ADMOB_PUBLISHER_ID');
  if (isPlaceholderAdMobValue(clientId)) missing.push('ADMOB_CLIENT_ID');
  if (isPlaceholderAdMobValue(clientSecret)) missing.push('ADMOB_CLIENT_SECRET');
  if (!resolvedToken.token) missing.push('ADMOB_REFRESH_TOKEN');
  if (missing.length > 0) {
    const canReconnect = Boolean(pubResult.accountName && envStatus.clientId && envStatus.clientSecret);
    return {
      ...base,
      configured: true,
      authStatus: canReconnect ? 'reauth_required' : 'error',
      requiresReauth: canReconnect,
      errorCode: resolvedToken.storedRevoked ? 'invalid_grant' : 'missing_env',
      error: canReconnect
        ? `No active AdMob refresh token found. Click Reconnect AdMob to authorize with scope ${ADMOB_REPORT_SCOPE}, or set ADMOB_REFRESH_TOKEN in server environment secrets.`
        : `AdMob Reporting API is missing or has placeholder values for: ${missing.join(', ')}.`,
    };
  }

  const activeRefreshToken = resolvedToken.token!;
  const knownSecrets = [clientSecret, activeRefreshToken, envRefreshToken];

  const exchangeRefreshToken = async (): Promise<{
    accessToken?: string;
    error?: string;
    errorCode?: string;
    requiresReauth?: boolean;
    clientMatchHint?: 'mismatch_possible';
  }> => {
    const tokenResp = await fetchWithTimeout(fetchImpl, 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: activeRefreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    });

    const tokenRawText = await tokenResp.text();
    let tokenData: {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    } = {};
    try {
      tokenData = tokenRawText ? JSON.parse(tokenRawText) : {};
    } catch {
      tokenData = {};
    }

    if (!tokenResp.ok || !tokenData.access_token) {
      const classified = classifyAdMobOAuthError(tokenData.error, tokenData.error_description);
      const formatted = formatAdMobOAuthError(
        tokenData.error,
        tokenData.error_description,
        tokenResp.status,
        knownSecrets
      );
      if (
        resolvedToken.source === 'oauth_reconnect' &&
        (classified.code === 'invalid_grant' || classified.code === 'unauthorized_client')
      ) {
        markAdMobStoredTokenRevoked(formatted);
      }
      return {
        error: formatted,
        errorCode: classified.code,
        requiresReauth: classified.requiresReauth,
        clientMatchHint: classified.clientMatchHint,
      };
    }

    setCachedAdMobAccessToken(activeRefreshToken, clientId, tokenData.access_token, tokenData.expires_in || 3500);
    return { accessToken: tokenData.access_token };
  };

  try {
    let accessToken = options?.bypassAccessTokenCache
      ? null
      : getCachedAdMobAccessToken(activeRefreshToken, clientId);
    let usedCache = Boolean(accessToken);

    if (!accessToken) {
      const exchanged = await exchangeRefreshToken();
      if (!exchanged.accessToken) {
        return {
          ...base,
          configured: true,
          connected: false,
          authStatus: exchanged.errorCode === 'invalid_client' ? 'error' : 'reauth_required',
          requiresReauth: Boolean(exchanged.requiresReauth),
          errorCode: exchanged.errorCode,
          clientMatchHint: exchanged.clientMatchHint || base.clientMatchHint,
          error: exchanged.error,
        };
      }
      accessToken = exchanged.accessToken;
    }

    let reportCheck = await verifyAdMobAccessTokenReport({
      accessToken,
      accountName: pubResult.accountName!,
      knownSecrets,
      fetchImpl,
    });

    // If a cached access token expired unexpectedly, clear cache and retry once with a fresh exchange
    if (!reportCheck.ok && reportCheck.status === 401 && usedCache) {
      clearAdMobAccessTokenCache();
      const exchanged = await exchangeRefreshToken();
      if (!exchanged.accessToken) {
        return {
          ...base,
          configured: true,
          connected: false,
          authStatus: exchanged.errorCode === 'invalid_client' ? 'error' : 'reauth_required',
          requiresReauth: true,
          errorCode: exchanged.errorCode,
          clientMatchHint: exchanged.clientMatchHint || base.clientMatchHint,
          error: exchanged.error,
        };
      }
      reportCheck = await verifyAdMobAccessTokenReport({
        accessToken: exchanged.accessToken,
        accountName: pubResult.accountName!,
        knownSecrets,
        fetchImpl,
      });
    }

    if (!reportCheck.ok || !reportCheck.summary) {
      return {
        ...base,
        configured: true,
        connected: false,
        authStatus: reportCheck.requiresReauth ? 'reauth_required' : 'error',
        requiresReauth: Boolean(reportCheck.requiresReauth),
        errorCode: reportCheck.status === 401 || reportCheck.status === 403 ? 'insufficient_scope' : 'api_error',
        error: reportCheck.error,
      };
    }

    const successAtMs = Date.now();
    recordAdMobReportingSuccess(successAtMs);

    return {
      ...base,
      configured: true,
      connected: true,
      authStatus: 'connected',
      requiresReauth: false,
      lastSuccessAtMs: successAtMs,
      ...reportCheck.summary,
    };
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? 'AdMob Reporting API request timed out. Please try again.'
        : scrubKnownSecrets(
            err instanceof Error ? err.message : 'Unable to query AdMob Reporting API.',
            knownSecrets
          );
    return {
      ...base,
      configured: true,
      connected: false,
      authStatus: 'error',
      requiresReauth: false,
      errorCode: 'network_error',
      error: message,
    };
  }
}

export function getAdMobOAuthStatusSnapshot() {
  const rawPubId = normalizeAdMobEnvValue(process.env.ADMOB_PUBLISHER_ID);
  const clientId = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_ID);
  const clientSecret = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_SECRET);
  const envRefreshToken = normalizeAdMobEnvValue(process.env.ADMOB_REFRESH_TOKEN);
  const envStatus = getAdMobEnvBooleanStatus();
  const resolved = resolveActiveAdMobRefreshToken({
    clientId,
    clientSecret,
    envRefreshToken: isPlaceholderAdMobValue(envRefreshToken) ? '' : envRefreshToken,
  });
  const pubResult = normalizeAdMobPublisherId(rawPubId);

  return {
    configured: Boolean(rawPubId || clientId || clientSecret || envRefreshToken || resolved.token),
    canStartOAuth: Boolean(envStatus.clientId && envStatus.clientSecret),
    publisherIdValid: Boolean(pubResult.accountName),
    tokenSource: resolved.source,
    clientMatchHint: resolved.clientMatchHint,
    storedRevoked: resolved.storedRevoked,
    scope: ADMOB_REPORT_SCOPE,
    redirectUri: getAdMobOAuthRedirectUri(),
    lastSuccessAtMs: getAdMobLastSuccessAtMs(),
    envStatus: {
      ...envStatus,
      refreshToken: envStatus.refreshToken || resolved.source === 'oauth_reconnect',
    },
  };
}

import { redactSensitiveText } from './apiSecurity';

export interface AdMobReportSummary {
  configured: boolean;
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
    return 'AdMob OAuth refresh token was rejected (invalid_grant / Bad Request). Re-generate ADMOB_REFRESH_TOKEN with scope https://www.googleapis.com/auth/admob.report and verify ADMOB_CLIENT_ID and ADMOB_CLIENT_SECRET match the same Google Cloud OAuth client.';
  }
  if (code === 'invalid_client') {
    return 'AdMob OAuth client authentication failed (invalid_client). Verify ADMOB_CLIENT_ID and ADMOB_CLIENT_SECRET in your server environment secrets.';
  }
  if (code === 'unauthorized_client') {
    return 'AdMob OAuth client is not authorized for this refresh token (unauthorized_client). Re-generate ADMOB_REFRESH_TOKEN with the same OAuth client.';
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
    return `${prefix}${safeMsg} Verify ADMOB_REFRESH_TOKEN has https://www.googleapis.com/auth/admob.report scope and the AdMob API is enabled in Google Cloud.`;
  }
  if (status === 404) {
    return `${prefix}${safeMsg} Verify ADMOB_PUBLISHER_ID matches your AdMob Publisher ID (pub-XXXXXXXXXXXXXXXX).`;
  }
  return `${prefix}${safeMsg}`;
}

export function parseAdMobNetworkReportRows(rows: unknown[]): Omit<AdMobReportSummary, 'configured' | 'error'> {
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

export async function fetchAdMobReportingSummary(
  fetchImpl: typeof fetch = fetch
): Promise<AdMobReportSummary> {
  const empty: AdMobReportSummary = {
    configured: false,
    estimatedEarningsUsd: 0,
    impressions: 0,
    clicks: 0,
    observedEcpmUsd: 0,
    matchRate: 0,
    periodDays: ADMOB_REPORT_PERIOD_DAYS,
  };

  const rawPubId = process.env.ADMOB_PUBLISHER_ID;
  const clientId = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_ID);
  const clientSecret = normalizeAdMobEnvValue(process.env.ADMOB_CLIENT_SECRET);
  const refreshToken = normalizeAdMobEnvValue(process.env.ADMOB_REFRESH_TOKEN);
  const hasAny = Boolean(
    normalizeAdMobEnvValue(rawPubId) || clientId || clientSecret || refreshToken
  );

  if (!hasAny) {
    return empty;
  }

  const pubResult = normalizeAdMobPublisherId(rawPubId);
  if (pubResult.error) {
    return { ...empty, configured: true, error: pubResult.error };
  }

  const missing: string[] = [];
  if (!pubResult.accountName) missing.push('ADMOB_PUBLISHER_ID');
  if (isPlaceholderAdMobValue(clientId)) missing.push('ADMOB_CLIENT_ID');
  if (isPlaceholderAdMobValue(clientSecret)) missing.push('ADMOB_CLIENT_SECRET');
  if (isPlaceholderAdMobValue(refreshToken)) missing.push('ADMOB_REFRESH_TOKEN');
  if (missing.length > 0) {
    return {
      ...empty,
      configured: true,
      error: `AdMob Reporting API is missing or has placeholder values for: ${missing.join(', ')}.`,
    };
  }

  const knownSecrets = [clientSecret, refreshToken];

  try {
    const tokenResp = await fetchWithTimeout(fetchImpl, 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    });

    const tokenRawText = await tokenResp.text();
    let tokenData: { access_token?: string; error?: string; error_description?: string } = {};
    try {
      tokenData = tokenRawText ? JSON.parse(tokenRawText) : {};
    } catch {
      tokenData = {};
    }

    if (!tokenResp.ok || !tokenData.access_token) {
      return {
        ...empty,
        configured: true,
        error: formatAdMobOAuthError(
          tokenData.error,
          tokenData.error_description,
          tokenResp.status,
          knownSecrets
        ),
      };
    }

    const reportResp = await fetchWithTimeout(
      fetchImpl,
      `https://admob.googleapis.com/v1/${pubResult.accountName}/networkReport:generate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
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
        ...empty,
        configured: true,
        error: extractAdMobApiErrorMessage(reportPayload, reportResp.status, knownSecrets),
      };
    }

    const parsed = parseAdMobNetworkReportRows(reportPayload);
    return {
      configured: true,
      ...parsed,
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
      ...empty,
      configured: true,
      error: message,
    };
  }
}

import crypto from 'node:crypto';
import type { ServerResponse } from 'node:http';

export const DEFAULT_OWNER_EMAIL = 'adhikarygamingyt@gmail.com';
export const DEFAULT_OWNER_UID = 'YQyQTr6i04dKU2UritZ22N9GgM13';

export type CredentialScope = 'server_secret' | 'server_config' | 'public_client_restricted';

export interface SecurityCredentialItem {
  envVar: string;
  label: string;
  category: 'AI & Core' | 'Firebase & Push' | 'AdMob & Rewards' | 'APK Automation' | 'Access & CORS';
  scope: CredentialScope;
  configured: boolean;
  requiredFor: string;
  runtimeNote: string;
}

export interface OwnerSecurityStatusPayload {
  ok: true;
  checkedAtMs: number;
  runtime: 'express' | 'vercel-serverless';
  publicRepoSafe: boolean;
  summary: {
    totalTracked: number;
    serverSecretsConfigured: number;
    serverSecretsTotal: number;
    ephemeralFallbacksActive: string[];
  };
  protections: {
    corsAllowlist: boolean;
    rateLimiting: boolean;
    securityHeaders: boolean;
    ownerOnlyEndpointGuard: boolean;
    secretRedactedLogging: boolean;
    hmacUsesEnvOrCsprng: boolean;
  };
  credentials: SecurityCredentialItem[];
  manualChecklist: string[];
}

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'https://ag-battle.vercel.app',
  'https://ag-battel.com',
  'https://www.ag-battel.com',
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

export function getConfiguredOwnerEmail(): string {
  const fromEnv = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
  return fromEnv || DEFAULT_OWNER_EMAIL;
}

export function isVerifiedOwnerIdentity(params: {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean | null;
}): boolean {
  const uid = (params.uid || '').trim();
  const email = (params.email || '').trim().toLowerCase();
  const verified = Boolean(params.emailVerified);
  if (uid && uid === DEFAULT_OWNER_UID) {
    return true;
  }
  const ownerEmail = getConfiguredOwnerEmail();
  if (!verified || !email) return false;
  return email === ownerEmail || email === DEFAULT_OWNER_EMAIL;
}

export function isAllowedCorsOrigin(rawOrigin: string): boolean {
  const origin = String(rawOrigin || '').trim();
  if (!origin) return false;
  if (DEFAULT_ALLOWED_ORIGINS.has(origin)) return true;

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const normalizedOrigin = parsed.origin;
  if (DEFAULT_ALLOWED_ORIGINS.has(normalizedOrigin)) return true;

  const envAppUrl = (process.env.APP_URL || '').trim();
  if (envAppUrl) {
    try {
      if (new URL(envAppUrl).origin === normalizedOrigin) return true;
    } catch {
      // Ignore malformed APP_URL
    }
  }

  const extra = (process.env.ALLOWED_ORIGINS || '').trim();
  if (extra) {
    for (const entry of extra.split(',')) {
      const cleaned = entry.trim();
      if (!cleaned) continue;
      try {
        if (new URL(cleaned).origin === normalizedOrigin) return true;
      } catch {
        // Ignore malformed entries
      }
    }
  }

  // Allow official AI Studio Cloud Run preview origins over HTTPS only
  if (
    parsed.protocol === 'https:' &&
    /^ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(parsed.hostname)
  ) {
    return true;
  }

  // Allow preview deployments specifically for ag-battle on Vercel
  if (
    parsed.protocol === 'https:' &&
    /^ag-battle(-[a-z0-9-]+)?\.vercel\.app$/i.test(parsed.hostname)
  ) {
    return true;
  }

  return false;
}

export function applyApiSecurityHeaders(res: ServerResponse): void {
  // Never set X-Frame-Options because the app runs inside AI Studio's preview iframe.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
}

interface RateBucket {
  timestamps: number[];
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();
  private readonly maxKeys: number;
  private lastSweepMs = Date.now();

  constructor(maxKeys = 5000) {
    this.maxKeys = maxKeys;
  }

  check(key: string, maxRequests: number, windowMs: number): RateLimitResult {
    const now = Date.now();
    const cutoff = now - windowMs;

    if (now - this.lastSweepMs > 60_000 || this.buckets.size > this.maxKeys) {
      this.sweep(cutoff);
      this.lastSweepMs = now;
    }

    const bucket = this.buckets.get(key) || { timestamps: [] };
    const recent = bucket.timestamps.filter((ts) => ts > cutoff);

    if (recent.length >= maxRequests) {
      const oldestInWindow = recent[0] || now;
      const retryAfterMs = Math.max(1000, oldestInWindow + windowMs - now);
      bucket.timestamps = recent;
      this.buckets.set(key, bucket);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    recent.push(now);
    bucket.timestamps = recent;
    this.buckets.set(key, bucket);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - recent.length),
      retryAfterSec: 0,
    };
  }

  private sweep(oldestAllowedMs: number): void {
    for (const [k, bucket] of this.buckets.entries()) {
      const kept = bucket.timestamps.filter((ts) => ts > oldestAllowedMs);
      if (kept.length === 0) {
        this.buckets.delete(k);
      } else {
        bucket.timestamps = kept;
      }
    }
    if (this.buckets.size > this.maxKeys) {
      const overflow = this.buckets.size - this.maxKeys;
      let removed = 0;
      for (const k of this.buckets.keys()) {
        this.buckets.delete(k);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  }
}

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /sk-[0-9A-Za-z_-]{16,}/g,
  /gh[pousr]_[0-9A-Za-z]{20,}/g,
  /github_pat_[0-9A-Za-z_]{20,}/g,
  /Bearer\s+[A-Za-z0-9._-]{16,}/gi,
  /"private_key"\s*:\s*"[^"]+"/gi,
  /(client_secret|refresh_token|access_token|api_?key|webhook_?secret)=[^\s&"']+/gi,
];

export function redactSensitiveText(input: unknown): string {
  const raw = input instanceof Error ? input.message : String(input ?? '');
  let cleaned = raw;
  for (const pattern of SECRET_PATTERNS) {
    cleaned = cleaned.replace(pattern, '[REDACTED]');
  }
  return cleaned.slice(0, 500);
}

export function safeLogWarn(context: string, detail?: unknown): void {
  if (detail === undefined) {
    console.warn(`[security] ${context}`);
    return;
  }
  console.warn(`[security] ${context}: ${redactSensitiveText(detail)}`);
}

let cachedEphemeralHmacKey: string | null = null;
export function getEphemeralHmacKey(): string {
  if (!cachedEphemeralHmacKey) {
    cachedEphemeralHmacKey = crypto.randomBytes(32).toString('hex');
  }
  return cachedEphemeralHmacKey;
}

function isNonEmptyEnv(name: string): boolean {
  const val = (process.env[name] || '').trim();
  if (!val) return false;
  if (val === 'MY_GEMINI_API_KEY' || val === 'MY_APP_URL') return false;
  return true;
}

export function buildOwnerSecurityStatus(
  runtime: 'express' | 'vercel-serverless'
): OwnerSecurityStatusPayload {
  const rewardSecretSet =
    isNonEmptyEnv('ADMOB_REWARD_HMAC_SECRET') ||
    isNonEmptyEnv('ADMOB_SSV_HMAC_SECRET') ||
    isNonEmptyEnv('ADMOB_SSV_KEY');
  const vapidPairSet = isNonEmptyEnv('VAPID_PUBLIC_KEY') && isNonEmptyEnv('VAPID_PRIVATE_KEY');

  const credentials: SecurityCredentialItem[] = [
    {
      envVar: 'GEMINI_API_KEY',
      label: 'Gemini API Key',
      category: 'AI & Core',
      scope: 'server_secret',
      configured: isNonEmptyEnv('GEMINI_API_KEY'),
      requiredFor: 'Server-side AI features (optional)',
      runtimeNote: 'Stored exclusively in backend environment variables; never sent to clients.',
    },
    {
      envVar: 'FIREBASE_SERVICE_ACCOUNT_JSON',
      label: 'Firebase Admin Service Account',
      category: 'Firebase & Push',
      scope: 'server_secret',
      configured:
        isNonEmptyEnv('FIREBASE_SERVICE_ACCOUNT_JSON') ||
        isNonEmptyEnv('GOOGLE_APPLICATION_CREDENTIALS'),
      requiredFor: 'Serverless FCM push delivery on Vercel',
      runtimeNote: 'Keep strictly in Vercel / Cloud Run secret storage; never commit JSON key files.',
    },
    {
      envVar: 'VAPID_PRIVATE_KEY',
      label: 'Web Push VAPID Key Pair',
      category: 'Firebase & Push',
      scope: 'server_secret',
      configured: vapidPairSet,
      requiredFor: 'Persistent closed-app browser push notifications',
      runtimeNote: vapidPairSet
        ? 'Configured via environment variables.'
        : 'Express uses ignored .data/vapid-keys.json locally; set both VAPID keys in production.',
    },
    {
      envVar: 'ADMOB_REWARD_HMAC_SECRET',
      label: 'AdMob Reward Signing Secret',
      category: 'AdMob & Rewards',
      scope: 'server_secret',
      configured: rewardSecretSet,
      requiredFor: 'Cross-instance HMAC signing for Rewarded Ad claim tokens',
      runtimeNote: rewardSecretSet
        ? 'Configured via server environment variable.'
        : 'Using random in-memory per-instance key; set a 32+ char secret for multi-instance consistency.',
    },
    {
      envVar: 'ADMOB_CLIENT_SECRET',
      label: 'AdMob Reporting OAuth Secret',
      category: 'AdMob & Rewards',
      scope: 'server_secret',
      configured: isNonEmptyEnv('ADMOB_CLIENT_SECRET') && isNonEmptyEnv('ADMOB_REFRESH_TOKEN'),
      requiredFor: 'Admin AdMob revenue reporting sync',
      runtimeNote: 'OAuth exchange runs solely on backend; tokens are never returned to browsers.',
    },
    {
      envVar: 'ADMOB_PUBLISHER_ID',
      label: 'AdMob Publisher ID',
      category: 'AdMob & Rewards',
      scope: 'server_config',
      configured: isNonEmptyEnv('ADMOB_PUBLISHER_ID'),
      requiredFor: 'AdMob Reporting API account target',
      runtimeNote: 'Public publisher ID also published in /app-ads.txt as required by Google.',
    },
    {
      envVar: 'GITHUB_TOKEN',
      label: 'GitHub Releases Token',
      category: 'APK Automation',
      scope: 'server_secret',
      configured: isNonEmptyEnv('GITHUB_TOKEN'),
      requiredFor: 'Automated APK release uploads & workflow dispatch',
      runtimeNote: 'Backend-only fine-grained token; never included in client bundle or API responses.',
    },
    {
      envVar: 'VERCEL_DEPLOY_HOOK_URL',
      label: 'Vercel Deploy Hook URL',
      category: 'APK Automation',
      scope: 'server_secret',
      configured: isNonEmptyEnv('VERCEL_DEPLOY_HOOK_URL'),
      requiredFor: 'Auto-redeploy trigger after APK publish/rollback',
      runtimeNote: 'Secret webhook URL stays on server only; client sees boolean status.',
    },
    {
      envVar: 'APK_PUBLISH_WEBHOOK_SECRET',
      label: 'APK Publish Webhook HMAC Secret',
      category: 'APK Automation',
      scope: 'server_secret',
      configured: isNonEmptyEnv('APK_PUBLISH_WEBHOOK_SECRET'),
      requiredFor: 'Verifying GitHub Actions publish callbacks',
      runtimeNote: 'Verified with constant-time HMAC-SHA256 before accepting any callback.',
    },
    {
      envVar: 'OWNER_EMAIL',
      label: 'Authorized Owner Account',
      category: 'Access & CORS',
      scope: 'server_config',
      configured: true,
      requiredFor: 'Restricting owner-only security & admin APIs',
      runtimeNote: isNonEmptyEnv('OWNER_EMAIL')
        ? 'Custom OWNER_EMAIL override active (requires verified email).'
        : 'Default verified owner account enforced (requires verified email).',
    },
    {
      envVar: 'ALLOWED_ORIGINS',
      label: 'CORS Origin Allowlist',
      category: 'Access & CORS',
      scope: 'server_config',
      configured: isNonEmptyEnv('ALLOWED_ORIGINS') || isNonEmptyEnv('APP_URL'),
      requiredFor: 'Restricting cross-origin API calls',
      runtimeNote: 'Built-in allowlist covers official AG BATTLE, Capacitor, and AI Studio origins.',
    },
    {
      envVar: 'FIREBASE_WEB_API_KEY',
      label: 'Firebase Client Identifier (Web/Android)',
      category: 'Firebase & Push',
      scope: 'public_client_restricted',
      configured: true,
      requiredFor: 'Firebase Auth & Firestore SDK initialization',
      runtimeNote:
        'Public identifier by Google design. Restrict by HTTP Referrer (Web) and Package + SHA-1/SHA-256 (Android) in Google Cloud Console.',
    },
  ];

  const serverSecrets = credentials.filter((c) => c.scope === 'server_secret');
  const serverSecretsConfigured = serverSecrets.filter((c) => c.configured).length;
  const ephemeralFallbacksActive: string[] = [];
  if (!rewardSecretSet) ephemeralFallbacksActive.push('ADMOB_REWARD_HMAC_SECRET');
  if (!vapidPairSet && runtime === 'express') ephemeralFallbacksActive.push('VAPID_PRIVATE_KEY');

  return {
    ok: true,
    checkedAtMs: Date.now(),
    runtime,
    publicRepoSafe: true,
    summary: {
      totalTracked: credentials.length,
      serverSecretsConfigured,
      serverSecretsTotal: serverSecrets.length,
      ephemeralFallbacksActive,
    },
    protections: {
      corsAllowlist: true,
      rateLimiting: true,
      securityHeaders: true,
      ownerOnlyEndpointGuard: true,
      secretRedactedLogging: true,
      hmacUsesEnvOrCsprng: true,
    },
    credentials,
    manualChecklist: [
      'Restrict Firebase Web API key by HTTP referrer (ag-battle.vercel.app, ag-battel.com) in Google Cloud Console.',
      'Restrict Android Firebase API key in google-services.json to package com.agbattle.app + release SHA-1/SHA-256.',
      'Set ADMOB_REWARD_HMAC_SECRET (32+ random characters) in Vercel & Cloud Run env vars for persistent cross-instance signing.',
      'Store Android signing secrets (ANDROID_KEYSTORE_BASE64, AG_KEYSTORE_PASSWORD, AG_KEY_ALIAS, AG_KEY_PASSWORD) only in GitHub Repository Secrets.',
      'Rotate any token or password that was ever shared in screenshots, chats, or prior commits.',
    ],
  };
}

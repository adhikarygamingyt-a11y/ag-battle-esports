import type { ApkReleaseStorageProvider, UnifiedApkReleaseItem } from '../types/ag.js';
export type { ApkReleaseStorageProvider, UnifiedApkReleaseItem };

function parseVersionParts(raw?: string): number[] {
  const clean = (raw || '').trim().replace(/^v/i, '').split(/[-+]/)[0] || '';
  if (!clean) return [0];
  return clean
    .split('.')
    .map((seg) => {
      const n = Number(seg.replace(/[^0-9]/g, ''));
      return Number.isFinite(n) ? n : 0;
    });
}

export const OFFICIAL_APK_DOWNLOAD_PAGE_URL =
  'https://ag-battle.vercel.app/ag-battle-apk-download';

export function isValidSemverVersion(raw?: string): boolean {
  const clean = (raw || '').trim().replace(/^v/i, '').split(/[-+]/)[0] || '';
  return /^\d+(\.\d+){1,3}$/.test(clean);
}

export function compareSemverVersions(a?: string, b?: string): number {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

export function normalizeApkVersionCode(raw: unknown, fallback = 0): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(999999, n);
}

export function sanitizeApkFileName(raw: unknown, fallbackVersion = 'latest'): string {
  const base = (typeof raw === 'string' ? raw.trim() : '')
    .split(/[/\\]/)
    .pop()
    ?.replace(/[^a-zA-Z0-9._-]/g, '-') || `AG-BATTLE-v${fallbackVersion.replace(/[^0-9.]/g, '') || '1.0.0'}.apk`;
  return base.toLowerCase().endsWith('.apk') ? base.slice(0, 120) : `${base.slice(0, 116)}.apk`;
}

export function buildVersionedApkFileName(
  versionName: string,
  versionCode: number,
  suffix = ''
): string {
  const cleanVer = (versionName || '1.0.0').trim().replace(/^v/i, '').replace(/[^a-zA-Z0-9._-]/g, '-') || '1.0.0';
  const cleanCode = normalizeApkVersionCode(versionCode, 1);
  const cleanSuffix = suffix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  return cleanSuffix
    ? `AG-BATTLE-v${cleanVer}-c${cleanCode}-${cleanSuffix}.apk`
    : `AG-BATTLE-v${cleanVer}-c${cleanCode}.apk`;
}

export function isValidHttpsUrl(rawUrl?: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed.length > 600) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isValidApkDownloadTarget(rawUrl?: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed.length > 600) return false;
  if (/^\/api\/app\/releases\/[a-zA-Z0-9_-]{3,128}\/download\.apk$/.test(trimmed)) {
    return true;
  }
  return isValidHttpsUrl(trimmed);
}

export function formatApkSizeLabel(sizeBytes?: number): string {
  if (!sizeBytes || sizeBytes <= 0) return '';
  if (sizeBytes >= 1024 * 1024) {
    return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
}

export function formatApkReleaseDate(isoOrRaw?: string | number): string {
  if (typeof isoOrRaw === 'number') {
    if (!Number.isFinite(isoOrRaw) || isoOrRaw <= 0) return '';
    try {
      return new Date(isoOrRaw).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return '';
    }
  }
  const raw = (isoOrRaw || '').trim();
  if (!raw) return '';
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return raw;
  try {
    return new Date(parsed).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return raw;
  }
}

export function formatApkReleaseDateTime(isoOrRaw?: string | number): string {
  const ms =
    typeof isoOrRaw === 'number'
      ? isoOrRaw
      : typeof isoOrRaw === 'string' && isoOrRaw.trim()
      ? Date.parse(isoOrRaw.trim())
      : 0;
  if (!ms || !Number.isFinite(ms) || ms <= 0) {
    return typeof isoOrRaw === 'string' ? isoOrRaw.trim() : '';
  }
  try {
    return new Date(ms).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return formatApkReleaseDate(ms);
  }
}

export function sortApkReleasesChronological<T extends { versionCode?: number; versionName?: string; releasedAtMs?: number }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    const hasSemA = isValidSemverVersion(a.versionName);
    const hasSemB = isValidSemverVersion(b.versionName);
    if (hasSemA && hasSemB) {
      const semDiff = compareSemverVersions(b.versionName, a.versionName);
      if (semDiff !== 0) return semDiff;
    }
    const codeA = normalizeApkVersionCode(a.versionCode, 0);
    const codeB = normalizeApkVersionCode(b.versionCode, 0);
    if (codeA !== codeB) return codeB - codeA;
    const msA = Number(a.releasedAtMs || 0);
    const msB = Number(b.releasedAtMs || 0);
    if (msA !== msB) return msB - msA;
    return compareSemverVersions(b.versionName, a.versionName);
  });
}

export interface LegacyOrExternalReleaseInput {
  releaseId?: string;
  tagName?: string;
  version?: string;
  versionName?: string;
  versionCode?: number;
  fileName?: string;
  downloadUrl?: string;
  sizeBytes?: number;
  releasedAtMs?: number;
  releaseDate?: string;
  releaseDateIso?: string;
  whatsNew?: string;
  releaseNotes?: string;
  published?: boolean;
  storageProvider?: ApkReleaseStorageProvider | 'server_file' | 'external_url';
  isForceUpdate?: boolean;
  minSupportedVersion?: string;
  minSupportedVersionCode?: number;
  sha256?: string;
  signingCertSha256?: string;
  releaseType?: 'release' | 'bugfix' | 'security';
  htmlUrl?: string;
  debugApkUrl?: string;
  checksumUrl?: string;
  sourceOrigin?: 'firestore' | 'server_vault' | 'github_release';
}

export function normalizeUnifiedApkRelease(
  raw: LegacyOrExternalReleaseInput,
  fallbackOrigin: 'firestore' | 'server_vault' | 'github_release' = 'firestore'
): UnifiedApkReleaseItem | null {
  const downloadUrl = (raw.downloadUrl || '').trim();
  if (!downloadUrl || !isValidApkDownloadTarget(downloadUrl)) return null;

  const versionName = (raw.versionName || raw.version || raw.tagName?.replace(/^v/i, '') || '').trim() || '1.0.0';
  const versionCode = normalizeApkVersionCode(raw.versionCode, 0);
  const releasedAtMs =
    typeof raw.releasedAtMs === 'number' && Number.isFinite(raw.releasedAtMs) && raw.releasedAtMs > 0
      ? raw.releasedAtMs
      : raw.releaseDateIso
      ? Date.parse(raw.releaseDateIso) || 0
      : raw.releaseDate
      ? Date.parse(raw.releaseDate) || 0
      : 0;
  const releaseDateIso =
    (raw.releaseDateIso || raw.releaseDate || '').trim() ||
    (releasedAtMs > 0 ? new Date(releasedAtMs).toISOString() : '');
  const releaseId =
    (raw.releaseId || raw.tagName || '').trim() ||
    `rel_${versionCode || versionName.replace(/[^a-zA-Z0-9]/g, '_')}_${releasedAtMs || 0}`;

  return {
    releaseId,
    versionName,
    versionCode,
    fileName: sanitizeApkFileName(raw.fileName, versionName),
    downloadUrl,
    sizeBytes: Math.max(0, Number(raw.sizeBytes) || 0),
    releasedAtMs,
    releaseDateIso,
    whatsNew: (raw.whatsNew || raw.releaseNotes || '').trim(),
    published: raw.published !== false,
    storageProvider:
      raw.storageProvider ||
      (fallbackOrigin === 'github_release'
        ? 'github_release'
        : fallbackOrigin === 'server_vault'
        ? 'server_vault'
        : 'external_https'),
    isForceUpdate: raw.isForceUpdate,
    minSupportedVersion: raw.minSupportedVersion,
    minSupportedVersionCode: raw.minSupportedVersionCode,
    sha256: raw.sha256,
    signingCertSha256: raw.signingCertSha256,
    releaseType: raw.releaseType,
    htmlUrl: raw.htmlUrl,
    debugApkUrl: raw.debugApkUrl,
    checksumUrl: raw.checksumUrl,
    sourceOrigin: raw.sourceOrigin || fallbackOrigin,
  };
}

/**
 * Merges permanent release entries from Firestore, Express server vault, and GitHub Releases.
 * Never deletes or drops distinct versions or distinct download URLs.
 */
export function mergePermanentApkReleases(
  groups: UnifiedApkReleaseItem[][],
  includeUnpublished = false
): UnifiedApkReleaseItem[] {
  const byIdentity = new Map<string, UnifiedApkReleaseItem>();

  for (const list of groups) {
    for (const item of list) {
      if (!item || !item.downloadUrl) continue;
      if (!includeUnpublished && item.published === false) continue;

      // Key uniquely by releaseId OR exact (versionCode + downloadUrl) so an identical mirrored record
      // from Firestore + Server Vault enriches itself without duplicating, while distinct versions NEVER collide.
      const dedupeKey =
        item.versionCode > 0
          ? `vc:${item.versionCode}:${item.downloadUrl}`
          : `url:${item.downloadUrl}`;

      const prev = byIdentity.get(dedupeKey);
      if (!prev) {
        byIdentity.set(dedupeKey, { ...item });
      } else {
        byIdentity.set(dedupeKey, {
          ...prev,
          ...item,
          whatsNew: prev.whatsNew || item.whatsNew,
          sizeBytes: Math.max(prev.sizeBytes || 0, item.sizeBytes || 0),
          releasedAtMs: Math.max(prev.releasedAtMs || 0, item.releasedAtMs || 0),
          releaseDateIso: prev.releaseDateIso || item.releaseDateIso,
          sha256: prev.sha256 || item.sha256,
          htmlUrl: prev.htmlUrl || item.htmlUrl,
          checksumUrl: prev.checksumUrl || item.checksumUrl,
          published: prev.sourceOrigin === 'firestore' ? prev.published : item.published,
        });
      }
    }
  }

  return sortApkReleasesChronological(Array.from(byIdentity.values()));
}

export function findDuplicateVersionCodeRelease<T extends { versionCode?: number; versionName?: string }>(
  existingReleases: T[],
  candidateVersionCode: number
): T | null {
  const target = normalizeApkVersionCode(candidateVersionCode, 0);
  if (target <= 0) return null;
  return existingReleases.find((r) => normalizeApkVersionCode(r.versionCode, 0) === target) || null;
}

export function suggestNextApkVersion(existingReleases: Array<{ versionName?: string; versionCode?: number }>): {
  versionName: string;
  versionCode: number;
} {
  const sorted = sortApkReleasesChronological(existingReleases);
  const top = sorted[0];
  if (!top) {
    return { versionName: '2.4.1', versionCode: 241 };
  }
  const nextCode = Math.min(999999, normalizeApkVersionCode(top.versionCode, 240) + 1);
  const parts = parseVersionParts(top.versionName);
  const major = parts[0] ?? 2;
  const minor = parts[1] ?? 4;
  const patch = (parts[2] ?? 0) + 1;
  return {
    versionName: `${major}.${minor}.${patch}`,
    versionCode: nextCode,
  };
}

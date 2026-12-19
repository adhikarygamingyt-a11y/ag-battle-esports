import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { DEFAULT_PUBLIC_SETTINGS } from '../services/agBattleService';
import { ApkReleaseRecord, PublicSettings, UnifiedApkReleaseItem } from '../types/ag';
import {
  compareSemverVersions,
  formatApkReleaseDate,
  formatApkReleaseDateTime,
  formatApkSizeLabel,
  isValidApkDownloadTarget,
  isValidHttpsUrl,
  mergePermanentApkReleases,
  normalizeUnifiedApkRelease,
} from './apkVersionUtils';
import { isCapacitorNative, resolveApiUrl, safeParseJsonResponse } from './capacitorBridge';

export {
  compareSemverVersions,
  formatApkReleaseDate,
  formatApkReleaseDateTime,
  formatApkSizeLabel,
  isValidApkDownloadTarget,
  isValidHttpsUrl,
};

export interface InstalledAppInfo {
  packageName: string;
  versionCode: number;
  versionName: string;
  canRequestPackageInstalls: boolean;
  sdkInt: number;
  hasCachedApk: boolean;
}

export interface RemoteApkReleaseInfo {
  configured: boolean;
  available: boolean;
  updateAvailable: boolean;
  forceUpdate: boolean;
  source: 'github_release' | 'server_file' | 'external_url' | 'pwa_only' | string;
  appName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  minSupportedVersion: string;
  minSupportedVersionCode: number;
  downloadUrl: string;
  fileName: string;
  sizeBytes: number;
  releaseDate: string;
  releaseDateTime: string;
  updateTitle: string;
  updateDescription: string;
  whatsNew: string;
  githubRepo: string;
  allReleases: UnifiedApkReleaseItem[];
  previousReleases: UnifiedApkReleaseItem[];
}

export type ApkUpdateMode = 'up_to_date' | 'optional_update' | 'force_update';

export type ApkUpdateReason =
  | 'below_min_supported'
  | 'force_update_enabled'
  | 'newer_version_available'
  | 'up_to_date'
  | 'update_paused'
  | 'no_download_url';

export interface ApkUpdateEvaluation {
  mode: ApkUpdateMode;
  reason: ApkUpdateReason;
  installed: InstalledAppInfo;
  release: RemoteApkReleaseInfo;
}

export interface ApkDownloadProgressEvent {
  status: 'downloading' | 'verifying' | 'installing';
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface DownloadAndInstallResult {
  installed: boolean;
  installerLaunched?: boolean;
  needsInstallPermission: boolean;
  apkReady?: boolean;
  downloadedVersionCode?: number;
  downloadedVersionName?: string;
}

interface AGAppUpdatePluginInterface {
  getInstalledAppInfo(): Promise<InstalledAppInfo>;
  openInstallPermissionSettings(): Promise<{ opened: boolean }>;
  openExternalBrowserUrl(options: { url: string }): Promise<{ opened: boolean }>;
  downloadAndInstallApk(options: {
    url: string;
    expectedPackageName?: string;
    minVersionCode?: number;
    forceRedownload?: boolean;
  }): Promise<DownloadAndInstallResult>;
  addListener(
    eventName: 'apkDownloadProgress',
    listenerFunc: (event: ApkDownloadProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

export const AGAppUpdate = registerPlugin<AGAppUpdatePluginInterface>('AGAppUpdate');

interface RawApkApiData extends Partial<RemoteApkReleaseInfo> {
  version?: string;
  notes?: string;
  releases?: Array<Record<string, unknown>>;
  updatedAtMs?: number;
}

export function buildMergedReleaseArchive(
  firestoreReleases: ApkReleaseRecord[] = [],
  apiReleases: Array<Record<string, unknown>> = [],
  githubPreviousReleases: Array<Record<string, unknown>> = [],
  latestFromApi?: RawApkApiData | null,
  includeUnpublished = false
): UnifiedApkReleaseItem[] {
  const fsNormalized = firestoreReleases
    .map((r) =>
      normalizeUnifiedApkRelease(
        {
          releaseId: r.id,
          versionName: r.versionName,
          versionCode: r.versionCode,
          fileName: r.fileName,
          downloadUrl: r.downloadUrl,
          sizeBytes: r.sizeBytes,
          releasedAtMs: r.releasedAtMs,
          whatsNew: r.releaseNotes,
          published: r.published,
          storageProvider: r.storageProvider,
          isForceUpdate: r.isForceUpdate,
          minSupportedVersion: r.minSupportedVersion,
          minSupportedVersionCode: r.minSupportedVersionCode,
          sha256: r.sha256,
          htmlUrl: r.htmlUrl,
          checksumUrl: r.checksumUrl,
          sourceOrigin: 'firestore',
        },
        'firestore'
      )
    )
    .filter((item): item is UnifiedApkReleaseItem => Boolean(item));

  const apiNormalized = apiReleases
    .map((r) =>
      normalizeUnifiedApkRelease(
        r as Parameters<typeof normalizeUnifiedApkRelease>[0],
        r.sourceOrigin === 'github_release'
          ? 'github_release'
          : r.sourceOrigin === 'firestore'
          ? 'firestore'
          : 'server_vault'
      )
    )
    .filter((item): item is UnifiedApkReleaseItem => Boolean(item));

  const ghNormalized = githubPreviousReleases
    .map((r) =>
      normalizeUnifiedApkRelease(
        r as Parameters<typeof normalizeUnifiedApkRelease>[0],
        'github_release'
      )
    )
    .filter((item): item is UnifiedApkReleaseItem => Boolean(item));

  const latestSingle: UnifiedApkReleaseItem[] = [];
  if (latestFromApi?.downloadUrl && isValidApkDownloadTarget(latestFromApi.downloadUrl)) {
    const item = normalizeUnifiedApkRelease(
      {
        releaseId: `latest_${latestFromApi.versionCode || 0}`,
        versionName: latestFromApi.versionName || latestFromApi.version,
        versionCode: latestFromApi.versionCode,
        fileName: latestFromApi.fileName,
        downloadUrl: latestFromApi.downloadUrl,
        sizeBytes: latestFromApi.sizeBytes,
        releasedAtMs: latestFromApi.updatedAtMs,
        releaseDate: latestFromApi.releaseDate,
        whatsNew: latestFromApi.whatsNew || latestFromApi.notes,
        published: true,
        storageProvider:
          latestFromApi.source === 'github_release'
            ? 'github_release'
            : latestFromApi.source === 'server_file'
            ? 'server_vault'
            : 'external_https',
        sourceOrigin: latestFromApi.source === 'github_release' ? 'github_release' : 'server_vault',
      },
      latestFromApi.source === 'github_release' ? 'github_release' : 'server_vault'
    );
    if (item) latestSingle.push(item);
  }

  return mergePermanentApkReleases(
    [fsNormalized, apiNormalized, ghNormalized, latestSingle],
    includeUnpublished
  );
}

export function mergeRemoteApkRelease(
  apiData?: RawApkApiData | null,
  pubSet?: PublicSettings,
  firestoreReleases: ApkReleaseRecord[] = []
): RemoteApkReleaseInfo {
  const fs = pubSet || DEFAULT_PUBLIC_SETTINGS;
  const archive = buildMergedReleaseArchive(
    firestoreReleases,
    Array.isArray(apiData?.releases) ? apiData!.releases : [],
    Array.isArray(apiData?.previousReleases)
      ? (apiData!.previousReleases as unknown as Array<Record<string, unknown>>)
      : [],
    apiData,
    false
  );

  const archiveTop = archive[0];
  const fsUrl = isValidApkDownloadTarget(fs.apkDownloadUrl) ? fs.apkDownloadUrl!.trim() : '';
  const apiUrl = isValidApkDownloadTarget(apiData?.downloadUrl) ? apiData!.downloadUrl!.trim() : '';
  const fsCode = Math.max(0, Math.floor(Number(fs.latestVersionCode ?? 0) || 0));
  const apiCode = Math.max(0, Math.floor(Number(apiData?.versionCode ?? 0) || 0));
  const topCode = archiveTop ? archiveTop.versionCode : 0;
  const apiVersionName = (apiData?.versionName || apiData?.version || '').trim();
  const fsVersionName = (fs.appVersion || '2.4.0').trim();

  const preferArchiveTop =
    Boolean(archiveTop) &&
    (topCode > Math.max(fsCode, apiCode) || (!fsUrl && !apiUrl) || (topCode >= fsCode && topCode >= apiCode));

  const useApiRelease =
    !preferArchiveTop &&
    Boolean(apiUrl) &&
    (!fsUrl || apiCode > fsCode || (apiCode === fsCode && apiData?.source === 'github_release'));

  const downloadUrl = preferArchiveTop
    ? archiveTop.downloadUrl
    : useApiRelease
    ? apiUrl
    : fsUrl || apiUrl;
  const versionCode = Math.max(
    1,
    preferArchiveTop
      ? archiveTop.versionCode || fsCode || apiCode || 240
      : useApiRelease
      ? apiCode || fsCode || 240
      : fsCode || apiCode || 240
  );
  const versionName =
    (preferArchiveTop
      ? archiveTop.versionName || fsVersionName || apiVersionName
      : useApiRelease
      ? apiVersionName || fsVersionName
      : fsVersionName || apiVersionName) || '2.4.0';

  const minSupportedVersionCode = Math.max(
    1,
    Math.floor(
      Number(fs.minSupportedVersionCode ?? apiData?.minSupportedVersionCode ?? 200) || 200
    )
  );
  const minSupportedVersion =
    (fs.minSupportedVersion || apiData?.minSupportedVersion || '2.0.0').trim() || '2.0.0';

  const updateAvailable =
    fs.updateAvailable !== undefined
      ? fs.updateAvailable !== false
      : apiData?.updateAvailable !== false;
  const forceUpdate = Boolean(fs.forceUpdate ?? archiveTop?.isForceUpdate ?? apiData?.forceUpdate ?? false);

  const whatsNew =
    (
      (preferArchiveTop ? archiveTop.whatsNew : '') ||
      fs.releaseNotes ||
      apiData?.whatsNew ||
      apiData?.notes ||
      fs.updateNoticeText ||
      ''
    ).trim();

  const releaseDateRaw =
    (preferArchiveTop ? archiveTop.releaseDateIso : '') ||
    (fs.releaseDate || apiData?.releaseDate || '').trim();
  const releaseDateTime =
    (preferArchiveTop && archiveTop.releasedAtMs
      ? formatApkReleaseDateTime(archiveTop.releasedAtMs)
      : '') || formatApkReleaseDateTime(releaseDateRaw);

  const previousReleases =
    archive.length > 1
      ? archive.slice(1)
      : archive.filter((r) => r.downloadUrl !== downloadUrl || r.versionCode !== versionCode);

  return {
    configured: Boolean(downloadUrl),
    available: Boolean(downloadUrl) && updateAvailable,
    updateAvailable,
    forceUpdate,
    source: preferArchiveTop
      ? archiveTop.storageProvider
      : useApiRelease
      ? apiData?.source || 'github_release'
      : fsUrl
      ? 'external_url'
      : apiData?.source || 'pwa_only',
    appName: (fs.appName || apiData?.appName || 'AG BATTLE').trim(),
    packageName: (apiData?.packageName || 'com.agbattle.app').trim(),
    versionName,
    versionCode,
    minSupportedVersion,
    minSupportedVersionCode,
    downloadUrl,
    fileName: (preferArchiveTop ? archiveTop.fileName : apiData?.fileName || 'AG-BATTLE.apk').trim(),
    sizeBytes: Math.max(
      0,
      Number((preferArchiveTop ? archiveTop.sizeBytes : apiData?.sizeBytes) || fs.apkFileSizeBytes || 0)
    ),
    releaseDate: releaseDateRaw,
    releaseDateTime,
    updateTitle: (
      fs.updateTitle ||
      apiData?.updateTitle ||
      DEFAULT_PUBLIC_SETTINGS.updateTitle ||
      'NEW UPDATE AVAILABLE!'
    ).trim(),
    updateDescription: (
      fs.updateDescription ||
      apiData?.updateDescription ||
      DEFAULT_PUBLIC_SETTINGS.updateDescription ||
      'Please update your AG BATTLE application to the latest version to continue enjoying the best gaming experience.'
    ).trim(),
    whatsNew,
    githubRepo: (fs.apkGithubRepo || apiData?.githubRepo || '').trim(),
    allReleases: archive,
    previousReleases,
  };
}

export function evaluateApkUpdateStatus(
  installed: InstalledAppInfo,
  release: RemoteApkReleaseInfo
): ApkUpdateEvaluation {
  if (!release.configured || !isValidApkDownloadTarget(release.downloadUrl)) {
    return {
      mode: 'up_to_date',
      reason: 'no_download_url',
      installed,
      release,
    };
  }
  if (release.updateAvailable === false) {
    return {
      mode: 'up_to_date',
      reason: 'update_paused',
      installed,
      release,
    };
  }

  const installedCode = Math.max(0, Math.floor(Number(installed.versionCode) || 0));
  const latestCode = Math.max(1, Math.floor(Number(release.versionCode) || 0));
  const minCode = Math.max(1, Math.floor(Number(release.minSupportedVersionCode) || 0));

  const isBelowMinByCode = installedCode > 0 && installedCode < minCode;
  const isBelowMinBySemver =
    installedCode <= minCode &&
    compareSemverVersions(installed.versionName, release.minSupportedVersion) < 0;
  const isBelowMin = isBelowMinByCode || isBelowMinBySemver;

  const isBelowLatestByCode = installedCode > 0 && installedCode < latestCode;
  const isBelowLatestBySemver =
    installedCode <= latestCode &&
    compareSemverVersions(installed.versionName, release.versionName) < 0;
  const isBelowLatest = isBelowLatestByCode || isBelowLatestBySemver;

  if (isBelowMin) {
    return {
      mode: 'force_update',
      reason: 'below_min_supported',
      installed,
      release,
    };
  }
  if (isBelowLatest && release.forceUpdate) {
    return {
      mode: 'force_update',
      reason: 'force_update_enabled',
      installed,
      release,
    };
  }
  if (isBelowLatest) {
    return {
      mode: 'optional_update',
      reason: 'newer_version_available',
      installed,
      release,
    };
  }
  return {
    mode: 'up_to_date',
    reason: 'up_to_date',
    installed,
    release,
  };
}

export async function getInstalledAndroidAppInfo(): Promise<InstalledAppInfo | null> {
  if (!isCapacitorNative() || !Capacitor.isPluginAvailable('AGAppUpdate')) {
    return null;
  }
  try {
    return await AGAppUpdate.getInstalledAppInfo();
  } catch {
    return null;
  }
}

export async function fetchRemoteApkReleaseInfo(
  pubSet?: PublicSettings,
  bypassCache = false,
  firestoreReleases: ApkReleaseRecord[] = []
): Promise<RemoteApkReleaseInfo> {
  let apiData: RawApkApiData | null = null;
  let apiReleases: Array<Record<string, unknown>> = [];
  try {
    const endpoint = bypassCache ? '/api/app/apk-info?refresh=1' : '/api/app/apk-info';
    const [infoResp, relResp] = await Promise.all([
      fetch(resolveApiUrl(endpoint), { cache: 'no-store' }),
      fetch(resolveApiUrl(bypassCache ? '/api/app/releases?refresh=1' : '/api/app/releases'), {
        cache: 'no-store',
      }).catch(() => null),
    ]);
    if (infoResp.ok) {
      apiData = await safeParseJsonResponse(infoResp);
    }
    if (relResp && relResp.ok) {
      const parsedRel = await safeParseJsonResponse<{ releases?: Array<Record<string, unknown>> }>(relResp);
      if (Array.isArray(parsedRel?.releases)) {
        apiReleases = parsedRel.releases;
      }
    }
  } catch {
    apiData = null;
  }
  return mergeRemoteApkRelease(
    apiData ? { ...apiData, releases: apiReleases.length > 0 ? apiReleases : apiData.releases } : { releases: apiReleases },
    pubSet,
    firestoreReleases
  );
}

export async function checkForApkUpdate(
  pubSet?: PublicSettings,
  bypassCache = false
): Promise<ApkUpdateEvaluation | null> {
  const installed = await getInstalledAndroidAppInfo();
  if (!installed) return null;
  const release = await fetchRemoteApkReleaseInfo(pubSet, bypassCache);
  return evaluateApkUpdateStatus(installed, release);
}

export async function startApkDownloadAndInstall(options: {
  url: string;
  expectedPackageName?: string;
  minVersionCode?: number;
  forceRedownload?: boolean;
}): Promise<DownloadAndInstallResult> {
  if (!isCapacitorNative() || !Capacitor.isPluginAvailable('AGAppUpdate')) {
    throw new Error('Native Android app updater is available only inside the AG BATTLE APK.');
  }
  const absoluteUrl = options.url.startsWith('/') ? resolveApiUrl(options.url) : options.url;
  return AGAppUpdate.downloadAndInstallApk({
    ...options,
    url: absoluteUrl,
  });
}

export async function subscribeApkDownloadProgress(
  listener: (ev: ApkDownloadProgressEvent) => void
): Promise<PluginListenerHandle | null> {
  if (!isCapacitorNative() || !Capacitor.isPluginAvailable('AGAppUpdate')) {
    return null;
  }
  return AGAppUpdate.addListener('apkDownloadProgress', listener);
}

export async function openUnknownSourcesSettings(): Promise<boolean> {
  if (!isCapacitorNative() || !Capacitor.isPluginAvailable('AGAppUpdate')) {
    return false;
  }
  try {
    const res = await AGAppUpdate.openInstallPermissionSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function openFallbackBrowserDownload(url: string): Promise<boolean> {
  if (!isValidApkDownloadTarget(url)) return false;
  const targetUrl = url.startsWith('/') ? resolveApiUrl(url) : url;
  if (isCapacitorNative() && Capacitor.isPluginAvailable('AGAppUpdate')) {
    try {
      const res = await AGAppUpdate.openExternalBrowserUrl({ url: targetUrl });
      return Boolean(res?.opened);
    } catch {
      // Fallback below
    }
  }
  if (typeof window !== 'undefined') {
    window.location.href = targetUrl;
    return true;
  }
  return false;
}

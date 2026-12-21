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
  isValidSemverVersion,
  mergePermanentApkReleases,
  normalizeUnifiedApkRelease,
  OFFICIAL_APK_DOWNLOAD_PAGE_URL,
} from './apkVersionUtils';
import { isCapacitorNative, resolveApiUrl, safeParseJsonResponse } from './capacitorBridge';

export {
  compareSemverVersions,
  formatApkReleaseDate,
  formatApkReleaseDateTime,
  formatApkSizeLabel,
  isValidApkDownloadTarget,
  isValidHttpsUrl,
  isValidSemverVersion,
  OFFICIAL_APK_DOWNLOAD_PAGE_URL,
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
  officialDownloadPageUrl?: string;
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
  const rawApiDownloadUrl =
    apiData?.downloadUrl ||
    (apiData as { download_url?: string } | null)?.download_url ||
    '';
  const apiUrl = isValidApkDownloadTarget(rawApiDownloadUrl) ? rawApiDownloadUrl.trim() : '';
  const fsCode = Math.max(0, Math.floor(Number(fs.latestVersionCode ?? 0) || 0));
  const apiCode = Math.max(0, Math.floor(Number(apiData?.versionCode ?? 0) || 0));
  const topCode = archiveTop ? archiveTop.versionCode : 0;
  const apiVersionName = (
    (apiData as { latest_version?: string } | null)?.latest_version ||
    apiData?.versionName ||
    apiData?.version ||
    ''
  ).trim();
  const hasExplicitFsVersion = Boolean((fs.appVersion || '').trim());
  const fsVersionName = (fs.appVersion || '').trim();
  const topVersionName = (archiveTop?.versionName || '').trim();

  // Compare strictly by semantic version first so v3.0.0 always beats v2.4.0
  // even when versionCode metadata is missing or equal.
  const apiVsFsSemver =
    isValidSemverVersion(apiVersionName) && isValidSemverVersion(fsVersionName)
      ? compareSemverVersions(apiVersionName, fsVersionName)
      : isValidSemverVersion(apiVersionName) && !hasExplicitFsVersion
      ? 1
      : 0;
  const topVsBestSemver =
    archiveTop && isValidSemverVersion(topVersionName)
      ? Math.max(
          isValidSemverVersion(fsVersionName) ? compareSemverVersions(topVersionName, fsVersionName) : 1,
          isValidSemverVersion(apiVersionName) ? compareSemverVersions(topVersionName, apiVersionName) : 1
        )
      : 0;
  const topBeatsBothBySemver =
    Boolean(archiveTop) &&
    isValidSemverVersion(topVersionName) &&
    (!isValidSemverVersion(fsVersionName) || compareSemverVersions(topVersionName, fsVersionName) >= 0) &&
    (!isValidSemverVersion(apiVersionName) || compareSemverVersions(topVersionName, apiVersionName) >= 0);

  const preferArchiveTop =
    Boolean(archiveTop) &&
    (topBeatsBothBySemver ||
      topVsBestSemver > 0 ||
      topCode > Math.max(fsCode, apiCode) ||
      (!fsUrl && !apiUrl));

  const useApiRelease =
    !preferArchiveTop &&
    Boolean(apiUrl) &&
    (!fsUrl ||
      apiVsFsSemver > 0 ||
      (apiVsFsSemver === 0 &&
        (apiCode > fsCode || (apiCode === fsCode && apiData?.source === 'github_release'))));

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
      ? archiveTop.versionName || apiVersionName || fsVersionName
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
    (
      (apiData as { minimum_supported_version?: string } | null)?.minimum_supported_version ||
      fs.minSupportedVersion ||
      apiData?.minSupportedVersion ||
      '2.0.0'
    ).trim() || '2.0.0';

  const updateAvailable =
    fs.updateAvailable !== undefined
      ? fs.updateAvailable !== false
      : apiData?.updateAvailable !== false;
  const apiMandatory = (apiData as { mandatory_update?: boolean } | null)?.mandatory_update;
  const forceUpdate = Boolean(
    fs.forceUpdate ?? archiveTop?.isForceUpdate ?? apiMandatory ?? apiData?.forceUpdate ?? false
  );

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
    officialDownloadPageUrl: OFFICIAL_APK_DOWNLOAD_PAGE_URL,
    fileName: (preferArchiveTop ? archiveTop.fileName : apiData?.fileName || `AG-BATTLE-v${versionName}.apk`).trim(),
    sizeBytes: Math.max(
      0,
      Number((preferArchiveTop ? archiveTop.sizeBytes : apiData?.sizeBytes) || fs.apkFileSizeBytes || 0)
    ),
    releaseDate: releaseDateRaw,
    releaseDateTime,
    updateTitle: (
      fs.updateTitle ||
      apiData?.updateTitle ||
      'NEW VERSION AVAILABLE!'
    ).trim(),
    updateDescription: (
      fs.updateDescription ||
      apiData?.updateDescription ||
      'A new version of AG BATTLE is now available.'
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
  if (release.updateAvailable === false) {
    return {
      mode: 'up_to_date',
      reason: 'update_paused',
      installed,
      release,
    };
  }
  const hasDownloadTarget =
    isValidApkDownloadTarget(release.downloadUrl) ||
    isValidHttpsUrl(release.officialDownloadPageUrl);
  if (!release.configured && !hasDownloadTarget) {
    return {
      mode: 'up_to_date',
      reason: 'no_download_url',
      installed,
      release,
    };
  }

  const installedCode = Math.max(0, Math.floor(Number(installed.versionCode) || 0));
  const latestCode = Math.max(0, Math.floor(Number(release.versionCode) || 0));
  const minCode = Math.max(0, Math.floor(Number(release.minSupportedVersionCode) || 0));

  const semverVsMin =
    isValidSemverVersion(installed.versionName) && isValidSemverVersion(release.minSupportedVersion)
      ? compareSemverVersions(installed.versionName, release.minSupportedVersion)
      : 0;
  const semverVsLatest =
    isValidSemverVersion(installed.versionName) && isValidSemverVersion(release.versionName)
      ? compareSemverVersions(installed.versionName, release.versionName)
      : 0;

  // Semantic version takes priority when valid (e.g., 1.0.0 < 2.0.0 < 3.0.0);
  // fall back to Android versionCode only when semver strings match or are absent.
  const isBelowMin =
    semverVsMin < 0 ||
    (semverVsMin === 0 && minCode > 0 && installedCode > 0 && installedCode < minCode);

  const isBelowLatest =
    semverVsLatest < 0 ||
    (semverVsLatest === 0 && latestCode > 0 && installedCode > 0 && installedCode < latestCode);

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

const LAST_VERIFIED_VERSION_KEY = 'ag_battle_last_verified_release_v1';

function saveLastVerifiedRelease(info: RemoteApkReleaseInfo): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      LAST_VERIFIED_VERSION_KEY,
      JSON.stringify({
        savedAtMs: Date.now(),
        versionName: info.versionName,
        versionCode: info.versionCode,
        minSupportedVersion: info.minSupportedVersion,
        minSupportedVersionCode: info.minSupportedVersionCode,
        forceUpdate: info.forceUpdate,
        updateAvailable: info.updateAvailable,
        downloadUrl: info.downloadUrl,
        officialDownloadPageUrl: info.officialDownloadPageUrl || OFFICIAL_APK_DOWNLOAD_PAGE_URL,
        fileName: info.fileName,
        releaseDate: info.releaseDate,
        whatsNew: info.whatsNew,
        configured: info.configured,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function readLastVerifiedRelease(): RawApkApiData | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(LAST_VERIFIED_VERSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RawApkApiData;
    return parsed && typeof parsed === 'object' ? parsed : null;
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
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (!isOffline) {
    try {
      const endpoint = bypassCache ? '/api/app/apk-info?refresh=1' : '/api/app/apk-info';
      const versionEndpoint = bypassCache ? '/api/app/version?refresh=1' : '/api/app/version';
      const [infoResp, relResp, verResp] = await Promise.all([
        fetch(resolveApiUrl(endpoint), { cache: 'no-store' }).catch(() => null),
        fetch(resolveApiUrl(bypassCache ? '/api/app/releases?refresh=1' : '/api/app/releases'), {
          cache: 'no-store',
        }).catch(() => null),
        fetch(resolveApiUrl(versionEndpoint), { cache: 'no-store' }).catch(() => null),
      ]);
      if (infoResp && infoResp.ok) {
        apiData = await safeParseJsonResponse(infoResp);
      }
      if (verResp && verResp.ok) {
        const verData = await safeParseJsonResponse<RawApkApiData>(verResp);
        if (verData) {
          const infoVer = (apiData?.versionName || apiData?.version || '').trim();
          const verVer = (
            (verData as { latest_version?: string }).latest_version ||
            verData.versionName ||
            verData.version ||
            ''
          ).trim();
          const verIsNewer =
            isValidSemverVersion(verVer) &&
            (!isValidSemverVersion(infoVer) || compareSemverVersions(verVer, infoVer) > 0);
          apiData = verIsNewer
            ? { ...(apiData || {}), ...verData }
            : { ...verData, ...(apiData || {}) };
        }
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
  }

  if (!apiData) {
    apiData = readLastVerifiedRelease();
  }

  const merged = mergeRemoteApkRelease(
    apiData ? { ...apiData, releases: apiReleases.length > 0 ? apiReleases : apiData.releases } : { releases: apiReleases },
    pubSet,
    firestoreReleases
  );

  if (!isOffline && merged.configured) {
    saveLastVerifiedRelease(merged);
  }
  return merged;
}

export async function checkForApkUpdate(
  pubSet?: PublicSettings,
  bypassCache = false
): Promise<ApkUpdateEvaluation | null> {
  try {
    const installed = await getInstalledAndroidAppInfo();
    if (!installed) return null;
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const release = await fetchRemoteApkReleaseInfo(pubSet, bypassCache);
    if (isOffline && !release.configured) {
      return null;
    }
    return evaluateApkUpdateStatus(installed, release);
  } catch {
    return null;
  }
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

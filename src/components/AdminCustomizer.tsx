import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Coins,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Smartphone,
  UploadCloud,
  Wallet,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { auth, DEFAULT_LOGO_URL } from '../firebase';
import {
  DEFAULT_ABOUT_TEXT,
  DEFAULT_CONTACT_TEXT,
  DEFAULT_FAQ_TEXT,
  DEFAULT_INSTAGRAM_URL,
  DEFAULT_PRIVACY_POLICY,
  DEFAULT_PUBLIC_SETTINGS,
  DEFAULT_REDEEM_TIERS,
  DEFAULT_SUPPORT_EMAIL,
  DEFAULT_TELEGRAM_HANDLE,
  DEFAULT_TELEGRAM_URL,
  DEFAULT_TERMS_CONDITIONS,
  DEFAULT_TOURNAMENT_RULES,
  DEFAULT_UPI_TIERS,
  DEFAULT_WHATSAPP_CHANNEL_URL,
  DEFAULT_WITHDRAW_COIN_RATE,
  parseHiddenModes,
  parseSpinSlices,
  publishNewApkRelease,
  saveAppSettings,
  seedSampleTournaments,
  subscribeAllApkReleases,
  updateApkReleaseEntry,
  uploadApkToFirebaseStorage,
} from '../services/agBattleService';
import {
  ApkReleaseRecord,
  FEATURED_CATEGORIES,
  PaymentSettings,
  PublicSettings,
} from '../types/ag';
import {
  formatApkReleaseDateTime,
  formatApkSizeLabel,
  suggestNextApkVersion,
} from '../utils/apkVersionUtils';
import { buildMergedReleaseArchive } from '../utils/appUpdateBridge';
import { resolveApiUrl } from '../utils/capacitorBridge';
import { createSmartInboxAndPushAlerts } from '../services/pushNotificationService';
import { readCompressedImage } from '../utils/imageUtils';
import { RedeemCodePhoto, UpiMethodPhoto } from './PaymentMethodArtwork';
import { SocialMediaBannerManager } from './AdminBannerManager';
import { AdminApkAutoPublishPanel } from './AdminApkAutoPublishPanel';
import { AdminApiSecurityPanel } from './AdminApiSecurityPanel';

type CustomizeSubTab =
  | 'brand'
  | 'banners'
  | 'modules'
  | 'economy'
  | 'wallet'
  | 'support'
  | 'pages'
  | 'system';

const ACCENT_PRESETS = ['#2f7bff', '#0ea5e9', '#6d28d9', '#10b981', '#f59e0b', '#ef4444'];

interface AdminCustomizerProps {
  setDraft: PublicSettings;
  setSetDraft: React.Dispatch<React.SetStateAction<PublicSettings>>;
  upiDraft: string;
  setUpiDraft: (v: string) => void;
  paySet: PaymentSettings;
  onSaveAll: (e: React.FormEvent) => void;
  onExportJson: () => void;
  showToast: (msg: string) => void;
}

export function AdminCustomizer({
  setDraft,
  setSetDraft,
  upiDraft,
  setUpiDraft,
  paySet,
  onSaveAll,
  onExportJson,
  showToast,
}: AdminCustomizerProps) {
  const [subTab, setSubTab] = useState<CustomizeSubTab>('brand');
  const [savingPhoto, setSavingPhoto] = useState<
    'logo' | 'promo' | 'upi' | 'redeem' | null
  >(null);
  const [apkExternalUrl, setApkExternalUrl] = useState('');
  const [apkGithubRepo, setApkGithubRepo] = useState('');
  const [apkFileName, setApkFileName] = useState('ag-battle.apk');
  const [apkHostedSource, setApkHostedSource] = useState<
    'github_release' | 'server_file' | 'external_url' | 'pwa_only'
  >('pwa_only');
  const [apkHostedSize, setApkHostedSize] = useState(0);
  const [apkPackageName, setApkPackageName] = useState('com.agbattle.app');
  const [apkSha256Input, setApkSha256Input] = useState('');
  const [apkConnectorType, setApkConnectorType] = useState<'twa' | 'webview' | 'capacitor' | 'cordova' | 'external'>('capacitor');
  const [apkAssetLinksReady, setApkAssetLinksReady] = useState(false);
  const [apkBusy, setApkBusy] = useState(false);
  const [firestoreReleases, setFirestoreReleases] = useState<ApkReleaseRecord[]>([]);
  const [apiReleasesRaw, setApiReleasesRaw] = useState<Array<Record<string, unknown>>>([]);
  const [newRelVersionName, setNewRelVersionName] = useState('');
  const [newRelVersionCode, setNewRelVersionCode] = useState<number>(241);
  const [newRelNotes, setNewRelNotes] = useState('');
  const [newRelExternalUrl, setNewRelExternalUrl] = useState('');
  const [newRelForceUpdate, setNewRelForceUpdate] = useState(false);
  const [newRelPublished, setNewRelPublished] = useState(true);
  const [newRelFile, setNewRelFile] = useState<File | null>(null);
  const [newRelProgress, setNewRelProgress] = useState<number>(0);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteDraft, setEditingNoteDraft] = useState('');
  const [confirmRollbackKey, setConfirmRollbackKey] = useState<string | null>(null);

  const loadApkInfo = async (bypassCache = false) => {
    try {
      const endpoint = bypassCache ? '/api/app/apk-info?refresh=1' : '/api/app/apk-info';
      const [res, relRes] = await Promise.all([
        fetch(resolveApiUrl(endpoint), { cache: 'no-store' }),
        fetch(resolveApiUrl(bypassCache ? '/api/app/releases?refresh=1' : '/api/app/releases'), {
          cache: 'no-store',
        }).catch(() => null),
      ]);
      if (relRes && relRes.ok) {
        const relJson = (await relRes.json().catch(() => null)) as {
          releases?: Array<Record<string, unknown>>;
        } | null;
        if (Array.isArray(relJson?.releases)) {
          setApiReleasesRaw(relJson.releases);
        }
      }
      if (!res.ok) return;
      const data = (await res.json()) as {
        source?: 'github_release' | 'server_file' | 'external_url' | 'pwa_only';
        externalUrl?: string;
        githubRepo?: string;
        downloadUrl?: string;
        fileName?: string;
        sizeBytes?: number;
        packageName?: string;
        sha256Fingerprints?: string[];
        connectorType?: 'twa' | 'webview' | 'capacitor' | 'cordova' | 'external';
        assetLinksReady?: boolean;
        releases?: Array<Record<string, unknown>>;
      };
      setApkHostedSource(data.source || 'pwa_only');
      setApkHostedSize(data.sizeBytes || 0);
      setApkFileName(data.fileName || 'ag-battle.apk');
      if (typeof data.githubRepo === 'string') setApkGithubRepo(data.githubRepo);
      if (data.packageName) setApkPackageName(data.packageName);
      if (Array.isArray(data.sha256Fingerprints)) {
        setApkSha256Input(data.sha256Fingerprints.join('\n'));
      }
      if (data.connectorType) setApkConnectorType(data.connectorType);
      setApkAssetLinksReady(Boolean(data.assetLinksReady));
      if (Array.isArray(data.releases) && data.releases.length > 0) {
        setApiReleasesRaw(data.releases);
      }
      if (data.externalUrl) {
        setApkExternalUrl(data.externalUrl);
      } else if (data.source === 'external_url' && data.downloadUrl) {
        setApkExternalUrl(data.downloadUrl);
      } else {
        setApkExternalUrl('');
      }
    } catch {
      // Ignore offline fetch failure
    }
  };

  useEffect(() => {
    void loadApkInfo();
    const unsub = subscribeAllApkReleases(
      (list) => setFirestoreReleases(list),
      () => {
        // Non-fatal if rules deny unauthenticated preview
      }
    );
    return () => unsub();
  }, []);

  const allUnifiedReleases = useMemo(
    () => buildMergedReleaseArchive(firestoreReleases, apiReleasesRaw, [], null, true),
    [firestoreReleases, apiReleasesRaw]
  );

  useEffect(() => {
    if (!newRelVersionName) {
      const suggestion = suggestNextApkVersion(
        allUnifiedReleases.length > 0
          ? allUnifiedReleases
          : [{ versionName: setDraft.appVersion || '2.4.0', versionCode: setDraft.latestVersionCode || 240 }]
      );
      setNewRelVersionName(suggestion.versionName);
      setNewRelVersionCode(suggestion.versionCode);
    }
  }, [allUnifiedReleases, newRelVersionName, setDraft.appVersion, setDraft.latestVersionCode]);

  const copyConnectorValue = (label: string, value: string) => {
    if (!value) return;
    void navigator.clipboard?.writeText(value).then(() => {
      showToast(`Copied ${label}`);
    });
  };

  const handleSaveApkConnector = async () => {
    const user = auth.currentUser;
    if (!user) return showToast('Admin login session required');
    const cleanPkg = apkPackageName.trim() || 'com.agbattle.app';
    if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(cleanPkg)) {
      return showToast('Package Name must look like com.agbattle.app');
    }
    const cleanRepo = apkGithubRepo.trim();
    if (cleanRepo && !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(cleanRepo)) {
      return showToast('GitHub Repository must look like owner/repo (e.g. adhikary/ag-battle)');
    }
    setApkBusy(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch(resolveApiUrl('/api/admin/apk-config'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          packageName: cleanPkg,
          githubRepo: cleanRepo,
          sha256Fingerprints: apkSha256Input,
          connectorType: apkConnectorType,
          version: setDraft.appVersion || '2.4.0',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to save APK Connector settings');
      setSetDraft((s) => ({ ...s, apkGithubRepo: cleanRepo }));
      await loadApkInfo(true);
      showToast('APK Connector & GitHub Release sync saved cleanly');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save APK Connector config');
    } finally {
      setApkBusy(false);
    }
  };

  const handlePublishPermanentRelease = async () => {
    const user = auth.currentUser;
    if (!user) return showToast('Admin login session required');
    const cleanVer = newRelVersionName.trim().replace(/^v/i, '');
    const cleanCode = Math.floor(Number(newRelVersionCode) || 0);
    if (!cleanVer || cleanCode <= 0) {
      return showToast('Enter a valid Version Name (e.g. 2.5.0) and positive Version Code.');
    }
    if (allUnifiedReleases.some((r) => r.versionCode === cleanCode)) {
      return showToast(
        `Version Code #${cleanCode} already exists in All APK Releases. Every upload must use a brand-new Version Code.`
      );
    }

    const trimmedUrl = newRelExternalUrl.trim();
    if (!newRelFile && !trimmedUrl) {
      return showToast('Select a .apk file OR paste a permanent HTTPS APK download URL.');
    }
    if (trimmedUrl && !trimmedUrl.startsWith('https://')) {
      return showToast('External APK download link must start with https://');
    }

    setApkBusy(true);
    setNewRelProgress(0);
    try {
      let downloadUrl = trimmedUrl;
      let fileName = `AG-BATTLE-v${cleanVer}-c${cleanCode}.apk`;
      let sizeBytes = 0;
      let storageProvider: 'firebase_storage' | 'server_vault' | 'external_https' = 'external_https';
      let storagePath: string | undefined;

      if (newRelFile) {
        if (!newRelFile.name.toLowerCase().endsWith('.apk')) {
          throw new Error('Only signed/valid .apk files are allowed.');
        }
        try {
          const uploaded = await uploadApkToFirebaseStorage(
            newRelFile,
            cleanVer,
            cleanCode,
            (pct) => setNewRelProgress(pct)
          );
          downloadUrl = uploaded.downloadUrl;
          fileName = uploaded.fileName;
          sizeBytes = uploaded.sizeBytes;
          storagePath = uploaded.storagePath;
          storageProvider = 'firebase_storage';
        } catch {
          // Fallback cleanly to Express persistent release vault when Firebase Storage is unavailable
          const token = await user.getIdToken();
          const res = await fetch(resolveApiUrl('/api/admin/apk-upload'), {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/octet-stream',
              'X-Apk-Filename': newRelFile.name,
              'X-Apk-Version': cleanVer,
              'X-Apk-Version-Code': String(cleanCode),
              'X-Apk-Notes': encodeURIComponent(newRelNotes.trim()),
            },
            body: newRelFile,
          });
          const data = (await res.json().catch(() => ({}))) as {
            error?: string;
            downloadUrl?: string;
            fileName?: string;
            sizeBytes?: number;
          };
          if (!res.ok || !data.downloadUrl) {
            throw new Error(data.error || 'APK binary upload failed');
          }
          downloadUrl = data.downloadUrl;
          fileName = data.fileName || fileName;
          sizeBytes = data.sizeBytes || newRelFile.size;
          storageProvider = 'server_vault';
          setNewRelProgress(100);
        }
      }

      const created = await publishNewApkRelease({
        versionName: cleanVer,
        versionCode: cleanCode,
        downloadUrl,
        fileName,
        storageProvider,
        storagePath,
        sizeBytes,
        releaseNotes: newRelNotes,
        published: newRelPublished,
        isForceUpdate: newRelForceUpdate,
        minSupportedVersion: setDraft.minSupportedVersion || '2.0.0',
        minSupportedVersionCode: setDraft.minSupportedVersionCode ?? 200,
        packageName: apkPackageName.trim() || 'com.agbattle.app',
        actorEmail: user.email || '',
        actorUid: user.uid,
      });

      if (created.published) {
        setSetDraft((s) => ({
          ...s,
          appVersion: created.versionName,
          latestVersionCode: created.versionCode,
          apkDownloadUrl: created.downloadUrl,
          apkFileSizeBytes: created.sizeBytes,
          releaseNotes: created.releaseNotes,
          releaseDate: new Date(created.releasedAtMs).toISOString().slice(0, 10),
          forceUpdate: Boolean(created.isForceUpdate),
          updateAvailable: true,
        }));
        setApkExternalUrl(created.downloadUrl);
        void createSmartInboxAndPushAlerts({
          notificationId: `apk_${created.versionCode}`,
          title: created.isForceUpdate
            ? `Required Update: AG BATTLE v${created.versionName}`
            : `New Update Available: AG BATTLE v${created.versionName}`,
          message:
            (created.releaseNotes || '').trim().slice(0, 260) ||
            `AG BATTLE v${created.versionName} (#${created.versionCode}) is now available to download.`,
          category: 'app_update',
          priority: created.isForceUpdate ? 'urgent' : 'normal',
          targetType: 'all',
          actionLabel: 'Update Now',
          actionUrl: '/download',
          url: '/download',
        });
      }

      setNewRelFile(null);
      setNewRelNotes('');
      setNewRelExternalUrl('');
      setNewRelProgress(0);
      const nextHint = suggestNextApkVersion([created, ...allUnifiedReleases]);
      setNewRelVersionName(nextHint.versionName);
      setNewRelVersionCode(nextHint.versionCode);
      await loadApkInfo(true);
      showToast(
        `Archived & ${created.published ? 'published' : 'staged'} AG BATTLE v${created.versionName} (#${created.versionCode}). Previous builds preserved!`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to publish APK release');
    } finally {
      setApkBusy(false);
    }
  };

  const handleToggleReleasePublish = async (rel: ApkReleaseRecord) => {
    setApkBusy(true);
    try {
      await updateApkReleaseEntry(rel.id, { published: !rel.published });
      showToast(
        !rel.published
          ? `Published v${rel.versionName} (#${rel.versionCode}) to All APK Releases`
          : `Unpublished v${rel.versionName} (#${rel.versionCode}) from public list (history preserved)`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update release visibility');
    } finally {
      setApkBusy(false);
    }
  };

  const handleSaveReleaseNotesEdit = async (rel: ApkReleaseRecord) => {
    setApkBusy(true);
    try {
      await updateApkReleaseEntry(rel.id, { releaseNotes: editingNoteDraft });
      setEditingNoteId(null);
      showToast(`Updated release notes for v${rel.versionName}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save release notes');
    } finally {
      setApkBusy(false);
    }
  };

  const handleRollbackRelease = async (rel: {
    releaseId: string;
    versionName: string;
    versionCode: number;
    downloadUrl: string;
    sizeBytes: number;
    whatsNew: string;
    releaseDateIso: string;
    isForceUpdate?: boolean;
  }) => {
    const user = auth.currentUser;
    if (!user) return showToast('Admin login session required');
    const rowKey = `${rel.releaseId}_${rel.versionCode}`;
    if (confirmRollbackKey !== rowKey) {
      setConfirmRollbackKey(rowKey);
      window.setTimeout(() => {
        setConfirmRollbackKey((prev) => (prev === rowKey ? null : prev));
      }, 6000);
      showToast(`Tap Rollback again to make v${rel.versionName} (#${rel.versionCode}) live.`);
      return;
    }
    setConfirmRollbackKey(null);
    setApkBusy(true);
    try {
      const token = await user.getIdToken();
      const resp = await fetch(resolveApiUrl('/api/admin/apk-rollback'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          releaseId: rel.releaseId,
          versionCode: rel.versionCode,
          notifyUsers: false,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Rollback failed.');
      }
      setSetDraft((s) => ({
        ...s,
        appVersion: rel.versionName,
        latestVersionCode: rel.versionCode,
        apkDownloadUrl: rel.downloadUrl,
        apkFileSizeBytes: rel.sizeBytes,
        releaseNotes: rel.whatsNew,
        releaseDate: (rel.releaseDateIso || new Date().toISOString()).slice(0, 10),
        forceUpdate: Boolean(rel.isForceUpdate),
        updateAvailable: true,
      }));
      await loadApkInfo(true);
      showToast(
        `Rolled back live download pointer to v${rel.versionName} (#${rel.versionCode}). All releases preserved!`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not rollback APK release.');
    } finally {
      setApkBusy(false);
    }
  };

  const subTabs: { id: CustomizeSubTab; label: string; icon: React.ReactNode }[] = [
    { id: 'brand', label: 'Brand & Home', icon: <Palette className="w-4 h-4" /> },
    { id: 'banners', label: 'Social Banners', icon: <ImageIcon className="w-4 h-4" /> },
    { id: 'modules', label: 'Modules (A–Z)', icon: <Layers className="w-4 h-4" /> },
    { id: 'economy', label: 'Earn & Spin', icon: <Coins className="w-4 h-4" /> },
    { id: 'wallet', label: 'Wallet & Payouts', icon: <Wallet className="w-4 h-4" /> },
    { id: 'support', label: 'Support & Social', icon: <Globe className="w-4 h-4" /> },
    { id: 'pages', label: 'Pages & Ads', icon: <FileText className="w-4 h-4" /> },
    { id: 'system', label: 'System & Backups', icon: <Settings className="w-4 h-4" /> },
  ];

  const hiddenModes = parseHiddenModes(setDraft.hiddenModesCsv);
  const spinPreviewSlices = parseSpinSlices(setDraft.spinSlicesCsv);

  const handleToggleMode = (mode: string) => {
    const next = new Set(hiddenModes);
    if (next.has(mode)) {
      next.delete(mode);
    } else {
      next.add(mode);
    }
    setSetDraft((s) => ({ ...s, hiddenModesCsv: Array.from(next).join(', ') }));
  };

  const handleImageUpload = async (
    field: 'logoUrl' | 'promoBannerUrl' | 'upiLogoUrl' | 'redeemLogoUrl',
    file: File | undefined,
    maxWidth: number
  ) => {
    if (!file) return;
    setSavingPhoto(
      field === 'logoUrl'
        ? 'logo'
        : field === 'promoBannerUrl'
        ? 'promo'
        : field === 'upiLogoUrl'
        ? 'upi'
        : 'redeem'
    );
    try {
      const compressed = await readCompressedImage(file, maxWidth);
      const next = { ...setDraft, [field]: compressed };
      setSetDraft(next);
      await saveAppSettings(next, { upi: upiDraft.trim() || paySet.upi });
      showToast(
        field === 'logoUrl'
          ? 'App logo updated live'
          : field === 'promoBannerUrl'
          ? 'Home promo banner updated live'
          : field === 'upiLogoUrl'
          ? 'UPI photo updated live'
          : 'Google Play Redeem photo updated live'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not upload image');
    } finally {
      setSavingPhoto(null);
    }
  };

  const handleRestoreImage = async (
    field: 'logoUrl' | 'promoBannerUrl' | 'upiLogoUrl' | 'redeemLogoUrl'
  ) => {
    const nextValue = field === 'logoUrl' ? DEFAULT_LOGO_URL : '';
    const next = { ...setDraft, [field]: nextValue };
    setSetDraft(next);
    try {
      await saveAppSettings(next, { upi: upiDraft.trim() || paySet.upi });
      showToast('Default artwork restored');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not restore image');
    }
  };

  const renderToggleRow = (
    key: keyof PublicSettings,
    title: string,
    description: string,
    invertTruth = false
  ) => {
    const rawVal = setDraft[key];
    const enabled = invertTruth ? Boolean(rawVal) : rawVal !== false;
    return (
      <div
        key={String(key)}
        className="rounded-xl border border-[#1d315c] bg-[#081024] p-3.5 flex items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <div className="text-xs font-extrabold text-white">{title}</div>
          <div className="text-[11px] text-[#94a3b8] mt-0.5">{description}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          onClick={() =>
            setSetDraft((s) => ({
              ...s,
              [key]: invertTruth ? !Boolean(s[key]) : s[key] === false,
            }))
          }
          className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
            enabled
              ? invertTruth
                ? 'bg-red-500'
                : 'bg-[#2563eb]'
              : 'bg-[#1a294d]'
          }`}
        >
          <span
            className={`block w-5 h-5 rounded-full bg-white transition-transform ${
              enabled ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>
    );
  };

  return (
    <form onSubmit={onSaveAll} className="space-y-5">
      {/* Header Strip with Persistent Save Action */}
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-white">A-to-Z App Customization</h2>
          <p className="text-xs text-[#94a3b8]">
            Control branding, home layout, module switches, earn rewards, spin wheel, payouts, legal pages, and ads.
          </p>
        </div>
        <button
          type="submit"
          className="h-10 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-xs font-extrabold text-white inline-flex items-center gap-2 shrink-0 whitespace-nowrap transition-colors shadow"
        >
          <Save className="w-4 h-4 shrink-0" />
          <span>Save All Changes</span>
        </button>
      </div>

      {/* Horizontal Sub-Tab Bar */}
      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Customization areas">
        {subTabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={subTab === item.id}
            onClick={() => setSubTab(item.id)}
            className={`h-10 px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-2 shrink-0 whitespace-nowrap transition-colors ${
              subTab === item.id
                ? 'bg-[#2563eb] border-[#3b82f6] text-white shadow'
                : 'bg-[#0b1530] border-[#1d315c] text-[#94a3b8] hover:text-white'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {/* 1. BRAND & HOME */}
      {subTab === 'brand' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
            <div className="lg:col-span-2 rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3.5">
              <h3 className="text-sm font-extrabold text-white">Identity, Home &amp; Live Banners</h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    App Name
                  </span>
                  <input
                    className="ag-input"
                    value={setDraft.appName}
                    onChange={(e) => setSetDraft((s) => ({ ...s, appName: e.target.value }))}
                    placeholder="AG BATTLE"
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    App Tagline
                  </span>
                  <input
                    className="ag-input"
                    value={setDraft.tagline || ''}
                    onChange={(e) => setSetDraft((s) => ({ ...s, tagline: e.target.value }))}
                    placeholder="PLAY · EARN · WIN"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Home Section Heading
                  </span>
                  <input
                    className="ag-input"
                    value={setDraft.homeSectionTitle || ''}
                    onChange={(e) =>
                      setSetDraft((s) => ({ ...s, homeSectionTitle: e.target.value }))
                    }
                    placeholder="Featured Tournaments"
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Primary Accent Color
                  </span>
                  <div className="flex flex-wrap items-center gap-2 mt-1.5">
                    {ACCENT_PRESETS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setSetDraft((s) => ({ ...s, accentColor: hex }))}
                        className={`w-7 h-7 rounded-lg border-2 transition-transform ${
                          (setDraft.accentColor || '#2f7bff').toLowerCase() === hex.toLowerCase()
                            ? 'border-white scale-110'
                            : 'border-transparent'
                        }`}
                        style={{ backgroundColor: hex }}
                        aria-label={`Select color ${hex}`}
                      />
                    ))}
                    <input
                      type="color"
                      value={setDraft.accentColor || '#2f7bff'}
                      onChange={(e) => setSetDraft((s) => ({ ...s, accentColor: e.target.value }))}
                      className="w-9 h-7 rounded cursor-pointer bg-transparent border border-[#22345c]"
                      aria-label="Custom accent color"
                    />
                  </div>
                </div>
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Live Announcement Ticker (leave empty to hide)
                </span>
                <textarea
                  rows={2}
                  className="ag-input"
                  value={setDraft.announcement}
                  onChange={(e) => setSetDraft((s) => ({ ...s, announcement: e.target.value }))}
                  placeholder="Write a live notice shown in player notifications & banners..."
                />
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Maintenance Mode Screen Message
                </span>
                <input
                  className="ag-input"
                  value={setDraft.maintenanceMessage || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, maintenanceMessage: e.target.value }))
                  }
                  placeholder="Scheduled maintenance is in progress. Please check back soon."
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Home Carousel Promo Title
                  </span>
                  <input
                    className="ag-input"
                    value={setDraft.promoTitle || ''}
                    onChange={(e) => setSetDraft((s) => ({ ...s, promoTitle: e.target.value }))}
                    placeholder="JOIN AG BATTLE COMMUNITY"
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Home Carousel Promo Subtitle
                  </span>
                  <input
                    className="ag-input"
                    value={setDraft.promoSubtitle || ''}
                    onChange={(e) => setSetDraft((s) => ({ ...s, promoSubtitle: e.target.value }))}
                    placeholder="Daily Free Fire custom rooms & instant payouts"
                  />
                </div>
              </div>
            </div>

            {/* App Logo & Home Promo Banner Uploads */}
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3 text-center">
                <h3 className="text-sm font-extrabold text-white">App Logo</h3>
                <img
                  src={setDraft.logoUrl || DEFAULT_LOGO_URL}
                  alt="App Logo"
                  className="w-28 h-28 rounded-full object-cover mx-auto border-2 border-[#25407c]"
                  referrerPolicy="no-referrer"
                />
                <input
                  type="file"
                  accept="image/*"
                  disabled={savingPhoto === 'logo'}
                  className="ag-input text-xs"
                  onChange={(e) => void handleImageUpload('logoUrl', e.target.files?.[0], 480)}
                />
                {setDraft.logoUrl !== DEFAULT_LOGO_URL ? (
                  <button
                    type="button"
                    className="ag-btn sm ghost"
                    onClick={() => void handleRestoreImage('logoUrl')}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restore Default Logo</span>
                  </button>
                ) : null}
              </div>

              <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
                <h3 className="text-sm font-extrabold text-white">Custom Home Promo Banner</h3>
                {setDraft.promoBannerUrl ? (
                  <img
                    src={setDraft.promoBannerUrl}
                    alt="Home Promo Banner"
                    className="w-full h-24 rounded-xl object-cover border border-[#25407c]"
                  />
                ) : (
                  <p className="text-[11px] text-[#94a3b8]">
                    Optional wide banner shown in the Home hero carousel.
                  </p>
                )}
                <input
                  type="file"
                  accept="image/*"
                  disabled={savingPhoto === 'promo'}
                  className="ag-input text-xs"
                  onChange={(e) =>
                    void handleImageUpload('promoBannerUrl', e.target.files?.[0], 960)
                  }
                />
                {setDraft.promoBannerUrl ? (
                  <button
                    type="button"
                    className="ag-btn sm ghost"
                    onClick={() => void handleRestoreImage('promoBannerUrl')}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Remove Custom Promo Banner</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {/* Tournament Modes Visibility Grid */}
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-white">Home Tournament Modes</h3>
                <p className="text-xs text-[#94a3b8]">
                  Show or hide individual game modes on the player Home screen.
                </p>
              </div>
              <button
                type="button"
                className="text-xs font-bold text-[#38bdf8] hover:underline"
                onClick={() => setSetDraft((s) => ({ ...s, hiddenModesCsv: '' }))}
              >
                Show All Modes
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
              {FEATURED_CATEGORIES.map((mode) => {
                const visible = !hiddenModes.has(mode);
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => handleToggleMode(mode)}
                    className={`rounded-xl border px-3 py-2.5 text-left text-xs font-bold transition-colors flex items-center justify-between gap-2 ${
                      visible
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                        : 'border-[#1d315c] bg-[#081024] text-slate-400'
                    }`}
                  >
                    <span className="truncate">{mode}</span>
                    <span className="text-[10px] uppercase">
                      {visible ? 'Shown' : 'Hidden'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 1B. SOCIAL MEDIA BANNER MANAGEMENT */}
      {subTab === 'banners' && (
        <SocialMediaBannerManager
          setDraft={setDraft}
          setSetDraft={setSetDraft}
          upiDraft={upiDraft}
          paySet={paySet}
          showToast={showToast}
        />
      )}

      {/* 2. MODULES (A-Z FEATURE SWITCHES) */}
      {subTab === 'modules' && (
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-4">
          <div>
            <h3 className="text-sm font-extrabold text-white">Feature &amp; Module Toggles (A–Z)</h3>
            <p className="text-xs text-[#94a3b8]">
              Turn any app feature or screen on or off instantly for all players. Click Save All Changes to publish.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {renderToggleRow(
              'maintenance',
              'Maintenance Mode',
              'Blocks non-admin players with your custom maintenance screen message.',
              true
            )}
            {renderToggleRow(
              'registration',
              'New Player Registration',
              'Allow new players to create accounts via Email or Google.'
            )}
            {renderToggleRow(
              'google',
              'Google Sign-In Button',
              'Show 1-tap Continue with Google on Sign-In and Sign-Up.'
            )}
            {renderToggleRow(
              'earnEnabled',
              'Earn Tab & Rewards Hub',
              'Show the bottom Earn navigation tab and rewards dashboard.'
            )}
            {renderToggleRow(
              'dailyTasksEnabled',
              'Daily Tasks & Login Streak',
              'Enable Daily Login streak and Daily Task check-in / match bonuses.'
            )}
            {renderToggleRow(
              'spinEnabled',
              'Spin & Win Lucky Wheel',
              'Enable daily Spin & Win wheel on Home and Earn.'
            )}
            {renderToggleRow(
              'watchAdsEnabled',
              'Free Coin Bonus Claims',
              'Enable daily bonus coin claims inside the Earn tab.'
            )}
            {renderToggleRow(
              'leaderboardEnabled',
              'Top Players Leaderboard',
              'Show floating leaderboard trophy button and Top Players rankings.'
            )}
            {renderToggleRow(
              'referralEnabled',
              'Refer & Earn System',
              'Allow players to invite friends and claim referral coin rewards.'
            )}
            {renderToggleRow(
              'rulesCardEnabled',
              'Home Rules Quick Card',
              'Show Rules & Updates quick tile on the player Home dashboard.'
            )}
            {renderToggleRow(
              'myContestsEnabled',
              'Home My Contests Quick Card',
              'Show My Contests quick tile on the player Home dashboard.'
            )}
            {renderToggleRow(
              'upiPayoutEnabled',
              'UPI Withdrawals',
              'Enable ₹1,000 – ₹5,000 UPI withdrawal requests for Game Win Coins.'
            )}
            {renderToggleRow(
              'redeemPayoutEnabled',
              'Google Play Redeem Withdrawals',
              'Enable ₹10 – ₹100 Google Play Redeem Code withdrawal requests.'
            )}
          </div>
        </div>
      )}

      {/* 3. EARN & SPIN ECONOMY */}
      {subTab === 'economy' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-white">Daily Tasks &amp; Watch Ads Economy</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Daily Login Coins (0–500)
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="ag-input font-mono"
                  value={setDraft.dailyLoginCoins ?? 5}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      dailyLoginCoins: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Daily Check-In Task Coins (0–500)
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="ag-input font-mono"
                  value={setDraft.dailyCheckInCoins ?? 5}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      dailyCheckInCoins: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Join Match Task Coins (0–500)
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="ag-input font-mono"
                  value={setDraft.joinTaskCoins ?? 10}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      joinTaskCoins: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Play Game Task Coins (0–500)
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="ag-input font-mono"
                  value={setDraft.playTaskCoins ?? 15}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      playTaskCoins: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Watch Single Ad Coins (0–500)
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="ag-input font-mono"
                  value={setDraft.watchAdCoins ?? 10}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      watchAdCoins: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Daily Watch Ads Limit (1–50)
                </span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  className="ag-input font-mono"
                  value={setDraft.watchAdsDailyLimit ?? 6}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      watchAdsDailyLimit: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Watch All Ads Bonus Coins (0–1000)
                </span>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  className="ag-input font-mono"
                  value={setDraft.watchAdBonusCoins ?? 30}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      watchAdBonusCoins: Math.max(0, Math.min(1000, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Ad Preview Timer (Seconds, 3–30)
                </span>
                <input
                  type="number"
                  min={3}
                  max={30}
                  className="ag-input font-mono"
                  value={setDraft.adDurationSeconds ?? 5}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      adDurationSeconds: Math.max(3, Math.min(30, Number(e.target.value) || 5)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Daily Free Spins Limit (1–50)
                </span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  className="ag-input font-mono"
                  value={setDraft.spinsDailyLimit ?? 3}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      spinsDailyLimit: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Mission: Complete Profile Coins (0–500)
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="ag-input font-mono"
                  value={setDraft.missionProfileCoins ?? 10}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      missionProfileCoins: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Mission: Visit Tournaments Coins (0–500)
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="ag-input font-mono"
                  value={setDraft.missionTourCoins ?? 5}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      missionTourCoins: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Mission: Read News Coins (0–500)
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="ag-input font-mono"
                  value={setDraft.missionAnnCoins ?? 5}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      missionAnnCoins: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Mission: Referral Activity Coins (0–500)
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="ag-input font-mono"
                  value={setDraft.missionReferralCoins ?? 15}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      missionReferralCoins: Math.max(0, Math.min(500, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-white">Spin &amp; Win Wheel Slices</h3>
                <p className="text-xs text-[#94a3b8]">
                  Enter exactly 8 comma-separated values using coin numbers (0–1000), <code className="text-sky-300">2x</code>, or <code className="text-sky-300">X</code>.
                </p>
              </div>
              <button
                type="button"
                className="text-xs font-bold text-[#38bdf8] hover:underline"
                onClick={() =>
                  setSetDraft((s) => ({
                    ...s,
                    spinSlicesCsv: DEFAULT_PUBLIC_SETTINGS.spinSlicesCsv,
                  }))
                }
              >
                Reset Wheel Defaults
              </button>
            </div>
            <input
              className="ag-input font-mono"
              value={setDraft.spinSlicesCsv || '100,50,2x,30,5,20,X,10'}
              onChange={(e) => setSetDraft((s) => ({ ...s, spinSlicesCsv: e.target.value }))}
              placeholder="100,50,2x,30,5,20,X,10"
            />
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
              {spinPreviewSlices.map((sl, idx) => (
                <div
                  key={`${sl.label}-${idx}`}
                  className="rounded-xl border border-[#243c72] p-2.5 text-center"
                  style={{ backgroundColor: sl.color }}
                >
                  <div className="text-[10px] text-white/75 font-bold">#{idx + 1}</div>
                  <div className="text-sm font-extrabold text-white mt-0.5">{sl.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 4. WALLET, WITHDRAWALS & METHOD PHOTOS */}
      {subTab === 'wallet' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-white">Wallet &amp; Coin Economy</h3>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Admin Receiving UPI ID (Top-ups)
                </span>
                <input
                  className="ag-input font-mono"
                  value={upiDraft}
                  onChange={(e) => setUpiDraft(e.target.value)}
                  placeholder="yourid@upi"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Deposit Coins per Rs. 1
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    className="ag-input font-mono"
                    value={setDraft.coinRate}
                    onChange={(e) =>
                      setSetDraft((s) => ({ ...s, coinRate: Number(e.target.value) || 1 }))
                    }
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Withdraw Coins per Rs. 1 (120 = 1,200 𝐀𝐆 / ₹10)
                  </span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    className="ag-input font-mono"
                    value={setDraft.withdrawCoinRate ?? DEFAULT_WITHDRAW_COIN_RATE}
                    onChange={(e) =>
                      setSetDraft((s) => ({
                        ...s,
                        withdrawCoinRate: Math.max(
                          1,
                          Number(e.target.value) || DEFAULT_WITHDRAW_COIN_RATE
                        ),
                      }))
                    }
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Min Top-up (Rs.)
                  </span>
                  <input
                    type="number"
                    className="ag-input font-mono"
                    value={setDraft.minTopup}
                    onChange={(e) =>
                      setSetDraft((s) => ({ ...s, minTopup: Number(e.target.value) || 10 }))
                    }
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Quick Top-up Presets (Rs., CSV)
                  </span>
                  <input
                    className="ag-input font-mono"
                    value={setDraft.quickTopupPresets || '20,50,100,200,500'}
                    onChange={(e) =>
                      setSetDraft((s) => ({ ...s, quickTopupPresets: e.target.value }))
                    }
                    placeholder="20,50,100,200,500"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    New Player Referral Bonus
                  </span>
                  <input
                    type="number"
                    className="ag-input font-mono"
                    value={setDraft.refUser}
                    onChange={(e) =>
                      setSetDraft((s) => ({ ...s, refUser: Number(e.target.value) || 0 }))
                    }
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Referrer Bonus
                  </span>
                  <input
                    type="number"
                    className="ag-input font-mono"
                    value={setDraft.refRef}
                    onChange={(e) =>
                      setSetDraft((s) => ({ ...s, refRef: Number(e.target.value) || 0 }))
                    }
                  />
                </div>
              </div>
            </div>

            {/* Withdrawal Methods, Tiers & Notice */}
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-white">Withdrawal Methods, Tiers &amp; Notice</h3>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    UPI Payouts
                  </span>
                  <select
                    className="ag-input"
                    value={setDraft.upiPayoutEnabled !== false ? '1' : '0'}
                    onChange={(e) =>
                      setSetDraft((s) => ({ ...s, upiPayoutEnabled: e.target.value === '1' }))
                    }
                  >
                    <option value="1">Enabled</option>
                    <option value="0">Paused</option>
                  </select>
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Google Play Redeem
                  </span>
                  <select
                    className="ag-input"
                    value={setDraft.redeemPayoutEnabled !== false ? '1' : '0'}
                    onChange={(e) =>
                      setSetDraft((s) => ({ ...s, redeemPayoutEnabled: e.target.value === '1' }))
                    }
                  >
                    <option value="1">Enabled</option>
                    <option value="0">Paused</option>
                  </select>
                </div>
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  UPI Tiers (INR:Coins, e.g. 1000:120000,2000:240000)
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.upiWithdrawTiers ?? DEFAULT_UPI_TIERS}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, upiWithdrawTiers: e.target.value }))
                  }
                  placeholder={DEFAULT_UPI_TIERS}
                />
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Redeem Tiers (INR:Coins, e.g. 10:1200,30:3600,50:6000,100:12000)
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.redeemWithdrawTiers ?? DEFAULT_REDEEM_TIERS}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, redeemWithdrawTiers: e.target.value }))
                  }
                  placeholder={DEFAULT_REDEEM_TIERS}
                />
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Withdrawal Screen Info Notice
                </span>
                <textarea
                  rows={2}
                  className="ag-input text-xs"
                  value={setDraft.withdrawNoticeText || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, withdrawNoticeText: e.target.value }))
                  }
                  placeholder="Only Game Win Coins won in tournaments can be withdrawn."
                />
              </div>
            </div>
          </div>

          {/* Distinct UPI Photo & Google Play Redeem Code Photo Uploads */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white">UPI Section Photo</h3>
                  <p className="text-xs text-[#94a3b8]">Shown on every UPI Payout option row</p>
                </div>
                <UpiMethodPhoto src={setDraft.upiLogoUrl} size="lg" />
              </div>
              <input
                type="file"
                accept="image/*"
                disabled={savingPhoto === 'upi'}
                className="ag-input text-xs"
                onChange={(e) => void handleImageUpload('upiLogoUrl', e.target.files?.[0], 320)}
              />
              {setDraft.upiLogoUrl ? (
                <button
                  type="button"
                  className="ag-btn sm ghost"
                  onClick={() => void handleRestoreImage('upiLogoUrl')}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Use Built-in UPI Photo</span>
                </button>
              ) : null}
            </div>

            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white">Redeem Code Section Photo</h3>
                  <p className="text-xs text-[#94a3b8]">
                    Shown on every Google Play Redeem Code option row
                  </p>
                </div>
                <RedeemCodePhoto src={setDraft.redeemLogoUrl} size="lg" />
              </div>
              <input
                type="file"
                accept="image/*"
                disabled={savingPhoto === 'redeem'}
                className="ag-input text-xs"
                onChange={(e) => void handleImageUpload('redeemLogoUrl', e.target.files?.[0], 320)}
              />
              {setDraft.redeemLogoUrl ? (
                <button
                  type="button"
                  className="ag-btn sm ghost"
                  onClick={() => void handleRestoreImage('redeemLogoUrl')}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Use Built-in Redeem Photo</span>
                </button>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* 5. SUPPORT & SOCIAL LINKS */}
      {subTab === 'support' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Official Support Email
              </span>
              <input
                className="ag-input font-mono"
                value={setDraft.supportEmail || ''}
                onChange={(e) => setSetDraft((s) => ({ ...s, supportEmail: e.target.value }))}
                placeholder={DEFAULT_SUPPORT_EMAIL}
              />
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                WhatsApp Display Label / Number
              </span>
              <input
                className="ag-input"
                value={setDraft.whatsappNumber || ''}
                onChange={(e) => setSetDraft((s) => ({ ...s, whatsappNumber: e.target.value }))}
                placeholder="WhatsApp Official Channel or +91..."
              />
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                WhatsApp Channel URL
              </span>
              <input
                className="ag-input font-mono"
                value={setDraft.whatsappUrl || ''}
                onChange={(e) => setSetDraft((s) => ({ ...s, whatsappUrl: e.target.value }))}
                placeholder={DEFAULT_WHATSAPP_CHANNEL_URL}
              />
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Telegram Support Handle
              </span>
              <input
                className="ag-input font-mono"
                value={setDraft.telegramHandle || ''}
                onChange={(e) => setSetDraft((s) => ({ ...s, telegramHandle: e.target.value }))}
                placeholder={DEFAULT_TELEGRAM_HANDLE}
              />
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Telegram Support URL
              </span>
              <input
                className="ag-input font-mono"
                value={setDraft.telegramUrl || ''}
                onChange={(e) => setSetDraft((s) => ({ ...s, telegramUrl: e.target.value }))}
                placeholder={DEFAULT_TELEGRAM_URL}
              />
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Official Instagram URL
              </span>
              <input
                className="ag-input font-mono"
                value={setDraft.instagramUrl || ''}
                onChange={(e) => setSetDraft((s) => ({ ...s, instagramUrl: e.target.value }))}
                placeholder={DEFAULT_INSTAGRAM_URL}
              />
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Official Website URL
              </span>
              <input
                className="ag-input font-mono"
                value={setDraft.websiteUrl || ''}
                onChange={(e) => setSetDraft((s) => ({ ...s, websiteUrl: e.target.value }))}
                placeholder="https://agbattle.app"
              />
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                YouTube Channel URL (optional)
              </span>
              <input
                className="ag-input font-mono"
                value={setDraft.youtubeUrl || ''}
                onChange={(e) => setSetDraft((s) => ({ ...s, youtubeUrl: e.target.value }))}
                placeholder="https://youtube.com/@..."
              />
            </div>
          </div>

          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3.5">
            <div>
              <h3 className="text-sm font-extrabold text-white">
                Support Desk Availability &amp; Expected Response Notice
              </h3>
              <p className="text-[11px] text-[#94a3b8]">
                Shown on Support Home ONLY when configured here. Leave empty to hide response timing notices.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Support Availability Info (optional)
                </span>
                <input
                  className="ag-input text-xs"
                  value={setDraft.supportAvailabilityText || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, supportAvailabilityText: e.target.value }))
                  }
                  placeholder="e.g. Daily 10:00 AM – 11:00 PM IST"
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Expected Response Time Info (optional)
                </span>
                <input
                  className="ag-input text-xs"
                  value={setDraft.supportExpectedResponseText || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, supportExpectedResponseText: e.target.value }))
                  }
                  placeholder="e.g. Typical reply within 15–30 minutes"
                />
              </div>
            </div>
            {renderToggleRow(
              'supportAcceptingChat',
              'Accepting Live Chat & Support Tickets',
              'Allow players to start real-time chat conversations and open new support tickets.'
            )}
          </div>
        </div>
      )}

      {/* 6. PAGES, RULES & ADS */}
      {subTab === 'pages' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-white">Tournament Rules</h3>
                <button
                  type="button"
                  onClick={() =>
                    setSetDraft((s) => ({ ...s, rulesText: DEFAULT_TOURNAMENT_RULES }))
                  }
                  className="text-xs font-bold text-[#38bdf8] hover:underline whitespace-nowrap"
                >
                  Reset Official Rules
                </button>
              </div>
              <textarea
                rows={6}
                className="ag-input text-xs"
                value={setDraft.rulesText ?? DEFAULT_TOURNAMENT_RULES}
                onChange={(e) => setSetDraft((s) => ({ ...s, rulesText: e.target.value }))}
              />

              <div className="flex items-center justify-between pt-1">
                <h3 className="text-sm font-extrabold text-white">Contact Us Page</h3>
                <button
                  type="button"
                  onClick={() => setSetDraft((s) => ({ ...s, contactText: DEFAULT_CONTACT_TEXT }))}
                  className="text-xs font-bold text-[#38bdf8] hover:underline whitespace-nowrap"
                >
                  Reset Contact Us
                </button>
              </div>
              <textarea
                rows={6}
                className="ag-input text-xs"
                value={setDraft.contactText ?? DEFAULT_CONTACT_TEXT}
                onChange={(e) => setSetDraft((s) => ({ ...s, contactText: e.target.value }))}
              />

              <div className="flex items-center justify-between pt-1">
                <h3 className="text-sm font-extrabold text-white">About AG BATTLE Page</h3>
                <button
                  type="button"
                  onClick={() => setSetDraft((s) => ({ ...s, aboutText: DEFAULT_ABOUT_TEXT }))}
                  className="text-xs font-bold text-[#38bdf8] hover:underline whitespace-nowrap"
                >
                  Reset About Us
                </button>
              </div>
              <textarea
                rows={6}
                className="ag-input text-xs"
                value={setDraft.aboutText ?? DEFAULT_ABOUT_TEXT}
                onChange={(e) => setSetDraft((s) => ({ ...s, aboutText: e.target.value }))}
              />
            </div>

            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-white">FAQ Content</h3>
                <button
                  type="button"
                  onClick={() => setSetDraft((s) => ({ ...s, faqText: DEFAULT_FAQ_TEXT }))}
                  className="text-xs font-bold text-[#38bdf8] hover:underline whitespace-nowrap"
                >
                  Reset FAQ
                </button>
              </div>
              <textarea
                rows={6}
                className="ag-input text-xs"
                value={setDraft.faqText ?? DEFAULT_FAQ_TEXT}
                onChange={(e) => setSetDraft((s) => ({ ...s, faqText: e.target.value }))}
              />

              <div className="flex items-center justify-between pt-1">
                <h3 className="text-sm font-extrabold text-white">Privacy Policy</h3>
                <button
                  type="button"
                  onClick={() =>
                    setSetDraft((s) => ({ ...s, privacyText: DEFAULT_PRIVACY_POLICY }))
                  }
                  className="text-xs font-bold text-[#38bdf8] hover:underline whitespace-nowrap"
                >
                  Reset Privacy
                </button>
              </div>
              <textarea
                rows={6}
                className="ag-input text-xs"
                value={setDraft.privacyText ?? DEFAULT_PRIVACY_POLICY}
                onChange={(e) => setSetDraft((s) => ({ ...s, privacyText: e.target.value }))}
              />

              <div className="flex items-center justify-between pt-1">
                <h3 className="text-sm font-extrabold text-white">Terms &amp; Conditions</h3>
                <button
                  type="button"
                  onClick={() =>
                    setSetDraft((s) => ({ ...s, termsText: DEFAULT_TERMS_CONDITIONS }))
                  }
                  className="text-xs font-bold text-[#38bdf8] hover:underline whitespace-nowrap"
                >
                  Reset Terms
                </button>
              </div>
              <textarea
                rows={5}
                className="ag-input text-xs"
                value={setDraft.termsText ?? DEFAULT_TERMS_CONDITIONS}
                onChange={(e) => setSetDraft((s) => ({ ...s, termsText: e.target.value }))}
              />
            </div>
          </div>
        </div>
      )}

      {/* 7. SYSTEM & BACKUPS */}
      {subTab === 'system' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white">
                    APK Auto-Update &amp; Force Update Release Manager
                  </h3>
                  <p className="text-[11px] text-[#94a3b8]">
                    Control latest Android APK version, version code, download URL, release notes, and mandatory lockouts.
                  </p>
                </div>
                <span
                  className={`rounded-lg border px-2.5 py-1 text-[10.5px] font-extrabold uppercase tracking-wider ${
                    setDraft.updateAvailable === false
                      ? 'border-slate-500/40 bg-slate-800/60 text-slate-300'
                      : setDraft.forceUpdate
                      ? 'border-red-500/40 bg-red-950/50 text-red-200'
                      : 'border-sky-500/40 bg-sky-950/50 text-sky-200'
                  }`}
                >
                  {setDraft.updateAvailable === false
                    ? 'Updates Paused'
                    : setDraft.forceUpdate
                    ? 'Force Update Active'
                    : 'Optional Prompt'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Latest Version Name
                  </span>
                  <input
                    className="ag-input font-mono text-xs"
                    value={setDraft.appVersion || '2.4.0'}
                    onChange={(e) => setSetDraft((s) => ({ ...s, appVersion: e.target.value }))}
                    placeholder="2.5.0"
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Latest Version Code (Integer)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={999999}
                    className="ag-input font-mono text-xs"
                    value={setDraft.latestVersionCode ?? 240}
                    onChange={(e) =>
                      setSetDraft((s) => ({
                        ...s,
                        latestVersionCode: Math.max(
                          1,
                          Math.min(999999, Math.floor(Number(e.target.value) || 1))
                        ),
                      }))
                    }
                    placeholder="250"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Min Supported Version Name
                  </span>
                  <input
                    className="ag-input font-mono text-xs"
                    value={setDraft.minSupportedVersion || '2.0.0'}
                    onChange={(e) =>
                      setSetDraft((s) => ({ ...s, minSupportedVersion: e.target.value }))
                    }
                    placeholder="2.4.0"
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Min Supported Version Code
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={999999}
                    className="ag-input font-mono text-xs"
                    value={setDraft.minSupportedVersionCode ?? 200}
                    onChange={(e) =>
                      setSetDraft((s) => ({
                        ...s,
                        minSupportedVersionCode: Math.max(
                          1,
                          Math.min(999999, Math.floor(Number(e.target.value) || 1))
                        ),
                      }))
                    }
                    placeholder="240"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {renderToggleRow(
                  'updateAvailable',
                  'Update Availability Active',
                  'Enable update checks and live APK download links'
                )}
                {renderToggleRow(
                  'forceUpdate',
                  'Mandatory Force Update',
                  'Require ALL older APK versions to update before using app',
                  true
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Official HTTPS APK Download URL
                  </span>
                  <input
                    className="ag-input font-mono text-xs"
                    value={setDraft.apkDownloadUrl ?? apkExternalUrl}
                    onChange={(e) => {
                      const val = e.target.value;
                      setApkExternalUrl(val);
                      setSetDraft((s) => ({ ...s, apkDownloadUrl: val }));
                    }}
                    placeholder="https://github.com/.../AG-BATTLE.apk"
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Release Date
                  </span>
                  <input
                    type="date"
                    className="ag-input font-mono text-xs"
                    value={(setDraft.releaseDate || '').slice(0, 10)}
                    onChange={(e) => setSetDraft((s) => ({ ...s, releaseDate: e.target.value }))}
                  />
                </div>
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Update Screen Title
                </span>
                <input
                  className="ag-input text-xs"
                  value={setDraft.updateTitle ?? 'NEW UPDATE AVAILABLE!'}
                  onChange={(e) => setSetDraft((s) => ({ ...s, updateTitle: e.target.value }))}
                  placeholder="NEW UPDATE AVAILABLE!"
                />
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Update Screen Description
                </span>
                <textarea
                  rows={2}
                  className="ag-input text-xs"
                  value={
                    setDraft.updateDescription ??
                    'Please update your AG BATTLE application to the latest version to continue enjoying the best gaming experience.'
                  }
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, updateDescription: e.target.value }))
                  }
                />
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  What&apos;s New / Release Notes
                </span>
                <textarea
                  rows={3}
                  className="ag-input text-xs"
                  value={setDraft.releaseNotes || ''}
                  onChange={(e) => setSetDraft((s) => ({ ...s, releaseNotes: e.target.value }))}
                  placeholder="- Improved Watch & Earn rewarded ads&#10;- Faster tournament lobby & push alerts&#10;- Bug fixes and performance boost"
                />
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  App Home Notice Banner (leave empty to hide)
                </span>
                <input
                  className="ag-input text-xs"
                  value={setDraft.updateNoticeText || ''}
                  onChange={(e) => setSetDraft((s) => ({ ...s, updateNoticeText: e.target.value }))}
                  placeholder="e.g. New v2.4.0 live with instant room alerts!"
                />
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Admin Idle Lock Timeout (Minutes, 5–240)
                </span>
                <input
                  type="number"
                  min={5}
                  max={240}
                  className="ag-input font-mono text-xs"
                  value={setDraft.adminIdleTimeoutMinutes ?? 30}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      adminIdleTimeoutMinutes: Math.max(
                        5,
                        Math.min(240, Number(e.target.value) || 30)
                      ),
                    }))
                  }
                />
              </div>
            </div>

            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-white">App Access, Backups &amp; Presets</h3>
              <div className="rounded-xl border border-[#1d315c] bg-[#081024] p-3.5 flex items-center gap-3">
                <ShieldCheck className="w-5 h-5 text-[#38bdf8] shrink-0" />
                <div>
                  <p className="text-xs font-extrabold text-white">Verified Administrator Session</p>
                  <p className="text-[11px] text-[#94a3b8]">
                    RBAC &amp; privacy sanitization active. Player phone numbers are never exported.
                  </p>
                </div>
              </div>
              <button type="button" className="ag-btn" onClick={onExportJson}>
                Download Sanitized JSON Backup
              </button>
              <button
                type="button"
                className="ag-btn ghost"
                onClick={async () => {
                  await seedSampleTournaments();
                  showToast('Added 3 sample tournaments');
                }}
              >
                Add Sample Tournaments
              </button>
              <button
                type="button"
                className="ag-btn ghost"
                onClick={() => {
                  setSetDraft((prev) => ({
                    ...DEFAULT_PUBLIC_SETTINGS,
                    logoUrl: prev.logoUrl || DEFAULT_LOGO_URL,
                  }));
                  showToast('Loaded default presets into form — click Save All Changes to apply');
                }}
              >
                Reset All Settings to Factory Defaults
              </button>
            </div>
          </div>

          {/* Owner-Only API Key & Security Status */}
          <AdminApiSecurityPanel />

          {/* Android APK Connector Setup */}
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#38bdf8]" />
                  <span>Android APK Connector Setup</span>
                </h3>
                <p className="text-[11.5px] text-[#94a3b8] mt-0.5">
                  Connect AG BATTLE to Capacitor, Apache Cordova, PWABuilder, Bubblewrap, or any Android APK builder using these verified endpoints.
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                  apkAssetLinksReady
                    ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300'
                    : 'border-amber-500/40 bg-amber-950/50 text-amber-200'
                }`}
              >
                {apkAssetLinksReady ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                <span>
                  {apkAssetLinksReady
                    ? 'Asset Links Verified'
                    : 'Add SHA-256 for Full-Screen TWA'}
                </span>
              </span>
            </div>

            {typeof window !== 'undefined' ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {[
                    {
                      label: 'Live Web App URL (Server URL)',
                      value: window.location.origin,
                    },
                    {
                      label: 'Capacitor Config JSON Endpoint',
                      value: `${window.location.origin}/capacitor.config.json`,
                    },
                    {
                      label: 'Apache Cordova Config XML URL',
                      value: `${window.location.origin}/config.xml`,
                    },
                    {
                      label: 'PWA Web Manifest URL',
                      value: `${window.location.origin}/manifest.webmanifest`,
                    },
                    {
                      label: 'Digital Asset Links URL',
                      value: `${window.location.origin}/.well-known/assetlinks.json`,
                    },
                    {
                      label: 'App Launcher Icon (512×512 PNG)',
                      value: `${window.location.origin}/pwa-512x512.png`,
                    },
                    {
                      label: 'Public AG Battle APK Download Page',
                      value: `${window.location.origin}/ag-battle-apk-download`,
                    },
                  ].map((endpoint) => (
                    <div
                      key={endpoint.label}
                      className="rounded-xl border border-[#1a2f5c] bg-[#081024] px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[10.5px] font-bold uppercase tracking-wide text-[#7dd3fc]">
                          {endpoint.label}
                        </div>
                        <div className="text-xs font-mono text-white truncate mt-0.5">
                          {endpoint.value}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyConnectorValue(endpoint.label, endpoint.value)}
                        className="ag-btn sm ghost shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </button>
                    </div>
                  ))}
                </div>

                {/* Capacitor & Apache Cordova Quick-Connect Bar */}
                <div className="rounded-xl border border-sky-500/30 bg-[#07122a] p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-white">
                      Capacitor &amp; Cordova Live APK Connectors ({apkPackageName || 'com.agbattle.app'})
                    </div>
                    <div className="text-[11px] font-mono text-sky-200/90 mt-0.5 truncate">
                      Capacitor: npm run cap:apk-debug · Cordova: cordova platform add android &amp;&amp; cordova build android
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const capJson = JSON.stringify(
                          {
                            appId: apkPackageName.trim() || 'com.agbattle.app',
                            appName: setDraft.appName || 'AG BATTLE',
                            webDir: 'dist',
                            backgroundColor: '#04060b',
                            server: {
                              url: window.location.origin,
                              errorPath: 'offline.html',
                              androidScheme: 'https',
                              cleartext: false,
                            },
                            plugins: {
                              SplashScreen: {
                                launchShowDuration: 1800,
                                launchAutoHide: true,
                                backgroundColor: '#04060b',
                                androidScaleType: 'CENTER_CROP',
                                showSpinner: false,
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
                          },
                          null,
                          2
                        );
                        copyConnectorValue('capacitor.config.json', capJson);
                      }}
                      className="ag-btn sm ghost"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy capacitor.config.json</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const pkg = apkPackageName.trim() || 'com.agbattle.app';
                        const name = setDraft.appName || 'AG BATTLE';
                        const ver = (setDraft.appVersion || '2.4.0').replace(/[^0-9.]/g, '') || '2.4.0';
                        const cordovaXml = `<?xml version='1.0' encoding='utf-8'?>\n<widget id="${pkg}" version="${ver}" xmlns="http://www.w3.org/ns/widgets" xmlns:cdv="http://cordova.apache.org/ns/1.0">\n  <name>${name}</name>\n  <content src="${window.location.origin}" />\n  <access origin="*" />\n  <allow-navigation href="https://*.run.app/*" />\n  <allow-navigation href="https://*.firebaseapp.com/*" />\n  <allow-navigation href="https://*.google.com/*" />\n  <preference name="StatusBarBackgroundColor" value="#04060b" />\n  <preference name="AndroidWindowSplashScreenBackground" value="#04060b" />\n  <preference name="AndroidXEnabled" value="true" />\n</widget>`;
                        copyConnectorValue('Cordova config.xml', cordovaXml);
                      }}
                      className="ag-btn sm ghost"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Cordova config.xml</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        copyConnectorValue(
                          'Cordova APK Build Command',
                          'cordova platform add android && cordova build android'
                        )
                      }
                      className="ag-btn sm ghost"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Cordova CLI</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        copyConnectorValue(
                          'Capacitor APK Build Command',
                          'npm run cap:apk-debug'
                        )
                      }
                      className="ag-btn sm ghost"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Capacitor CLI</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Android Package Name (Application ID)
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={apkPackageName}
                  onChange={(e) => setApkPackageName(e.target.value)}
                  placeholder="com.agbattle.app"
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  GitHub Releases Repo (owner/repo)
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={apkGithubRepo}
                  onChange={(e) => setApkGithubRepo(e.target.value)}
                  placeholder="adhikarygaming/ag-battle"
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  APK Connector Mode
                </span>
                <select
                  className="ag-input text-xs"
                  value={apkConnectorType}
                  onChange={(e) =>
                    setApkConnectorType(
                      e.target.value as 'twa' | 'webview' | 'capacitor' | 'cordova' | 'external'
                    )
                  }
                >
                  <option value="capacitor">Capacitor / Native Android (AdMob + Auto Updates)</option>
                  <option value="cordova">Apache Cordova (config.xml + Cordova CLI / Cloud Builder)</option>
                  <option value="twa">TWA / Chrome Custom Tabs (Google Login)</option>
                  <option value="webview">Embedded Android WebView</option>
                  <option value="external">Custom External APK Builder</option>
                </select>
              </div>
            </div>

            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Play Console / Signing Keystore SHA-256 Fingerprints (one per line or comma-separated)
              </span>
              <textarea
                rows={2}
                className="ag-input font-mono text-xs"
                value={apkSha256Input}
                onChange={(e) => setApkSha256Input(e.target.value)}
                placeholder="AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99"
              />
            </div>

            <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3 text-[11px] text-[#94a3b8] space-y-1">
              <p className="font-bold text-[#38bdf8]">
                GitHub Actions Automated Release Workflow (.github/workflows/build-android-apk.yml)
              </p>
              <p>
                Add <span className="font-mono text-white">ANDROID_KEYSTORE_BASE64</span>,{' '}
                <span className="font-mono text-white">AG_KEYSTORE_PASSWORD</span>,{' '}
                <span className="font-mono text-white">AG_KEY_ALIAS</span>,{' '}
                <span className="font-mono text-white">AG_KEY_PASSWORD</span>, and optional{' '}
                <span className="font-mono text-white">ADMOB_ANDROID_APP_ID</span> to GitHub Repository Secrets. Every push builds signed + debug APKs, increments <span className="font-mono text-white">versionCode</span>, and publishes to GitHub Releases automatically while preserving older versions.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-[#94a3b8] max-w-2xl">
                Connect your GitHub <span className="font-mono text-sky-300">owner/repo</span> above or upload a binary below to publish live on <span className="font-mono text-sky-300">/ag-battle-apk-download</span>.
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={apkBusy}
                  onClick={() => void loadApkInfo(true)}
                  className="ag-btn sm ghost"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Sync GitHub Releases</span>
                </button>
                <button
                  type="button"
                  disabled={apkBusy}
                  onClick={() => void handleSaveApkConnector()}
                  className="ag-btn sm"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{apkBusy ? 'Saving...' : 'Save Connector Settings'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Fully Automatic APK URL Publishing Pipeline */}
          <AdminApkAutoPublishPanel
            setDraft={setDraft}
            setSetDraft={setSetDraft}
            onPublished={() => loadApkInfo(true)}
            showToast={showToast}
          />

          {/* Permanent APK Version Management & Release History (Append-Only — Never Overwrites or Deletes Previous Releases) */}
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Archive className="w-4 h-4 text-[#38bdf8]" />
                  <span>Permanent APK Release History &amp; Version Vault</span>
                </h3>
                <p className="text-[11.5px] text-[#94a3b8] mt-0.5">
                  Every uploaded release is archived permanently under a unique version code and filename. Historical builds are never deleted or overwritten.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const url = `${window.location.origin}/ag-battle-apk-download`;
                    void navigator.clipboard?.writeText(url).then(() => {
                      showToast('Copied AG Battle APK Download link');
                    });
                  }}
                  className="ag-btn sm ghost"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Download Page</span>
                </button>
                <a
                  href="/ag-battle-apk-download"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ag-btn sm"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>View Archive Page</span>
                </a>
              </div>
            </div>

            {/* Publish New APK Release Card */}
            <div className="rounded-xl border border-sky-500/35 bg-[#071128] p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5" />
                    <span>Publish New Immutable APK Release</span>
                  </h4>
                  <p className="text-[11px] text-[#94a3b8] mt-0.5">
                    Active source: <strong className="text-white">{apkHostedSource}</strong> · Latest filename:{' '}
                    <span className="font-mono text-sky-300">{apkFileName}</span>
                    {apkHostedSize ? ` (${formatApkSizeLabel(apkHostedSize)})` : ''}
                  </p>
                </div>
                <span className="rounded-lg border border-emerald-500/35 bg-emerald-950/40 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                  Append-Only · Safe Archive
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Version Name
                  </span>
                  <input
                    className="ag-input font-mono text-xs"
                    value={newRelVersionName}
                    onChange={(e) => setNewRelVersionName(e.target.value)}
                    placeholder="2.4.1"
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Unique Version Code
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={999999}
                    className="ag-input font-mono text-xs"
                    value={newRelVersionCode}
                    onChange={(e) =>
                      setNewRelVersionCode(Math.max(1, Math.floor(Number(e.target.value) || 1)))
                    }
                  />
                </div>
                <div className="sm:col-span-2">
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Upload Signed .APK File (or paste HTTPS URL below)
                  </span>
                  <input
                    type="file"
                    accept=".apk,application/vnd.android.package-archive"
                    disabled={apkBusy}
                    onChange={(e) => setNewRelFile(e.target.files?.[0] || null)}
                    className="ag-input text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Or External HTTPS APK URL (if not uploading binary)
                  </span>
                  <input
                    className="ag-input font-mono text-xs"
                    value={newRelExternalUrl}
                    onChange={(e) => setNewRelExternalUrl(e.target.value)}
                    placeholder="https://github.com/.../AG-BATTLE-v2.4.1.apk"
                  />
                </div>
                <div className="flex flex-wrap items-end gap-4 pb-1">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newRelPublished}
                      onChange={(e) => setNewRelPublished(e.target.checked)}
                      className="rounded border-[#2a4580]"
                    />
                    <span>Publish immediately (set Latest)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newRelForceUpdate}
                      onChange={(e) => setNewRelForceUpdate(e.target.checked)}
                      className="rounded border-amber-500/50"
                    />
                    <span>Force Update</span>
                  </label>
                </div>
              </div>

              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  What&apos;s New / Release Notes
                </span>
                <textarea
                  rows={2}
                  className="ag-input text-xs"
                  value={newRelNotes}
                  onChange={(e) => setNewRelNotes(e.target.value)}
                  placeholder="Describe improvements, fixes, and new features in this APK release..."
                />
              </div>

              {newRelProgress > 0 && apkBusy ? (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-mono text-sky-300">
                    <span>Uploading permanent APK binary...</span>
                    <span>{newRelProgress}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#0e1b3b] overflow-hidden">
                    <div
                      className="h-full bg-[#1ea1ff] transition-all"
                      style={{ width: `${newRelProgress}%` }}
                    />
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[11px] text-[#94a3b8]">
                  Filename will lock as{' '}
                  <span className="font-mono text-white">
                    AG-BATTLE-v{(newRelVersionName || '2.4.1').replace(/^v/i, '')}-c{newRelVersionCode}.apk
                  </span>
                </p>
                <button
                  type="button"
                  disabled={apkBusy}
                  onClick={() => void handlePublishPermanentRelease()}
                  className="ag-btn sm"
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  <span>{apkBusy ? 'Publishing Release...' : 'Publish New APK Release'}</span>
                </button>
              </div>
            </div>

            {/* All APK Releases Archive */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">
                  All APK Releases ({allUnifiedReleases.length})
                </h4>
                <span className="text-[11px] text-[#94a3b8]">
                  Ordered newest first · No delete or overwrite allowed
                </span>
              </div>

              {allUnifiedReleases.length === 0 ? (
                <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-4 text-xs text-[#94a3b8]">
                  No archived APK releases yet. Publish your first release above or sync GitHub Releases.
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                  {allUnifiedReleases.map((rel, idx) => {
                    const fsMatch = firestoreReleases.find(
                      (r) =>
                        r.id === rel.releaseId ||
                        (r.versionCode === rel.versionCode && r.downloadUrl === rel.downloadUrl)
                    );
                    const isLatest = idx === 0 && rel.published !== false;
                    return (
                      <div
                        key={`${rel.releaseId}_${rel.versionCode}_${idx}`}
                        className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-extrabold text-white">
                                v{rel.versionName}
                              </span>
                              <span className="font-mono text-[11px] font-bold text-[#38bdf8]">
                                #{rel.versionCode}
                              </span>
                              <span
                                className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                                  isLatest
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                    : 'bg-slate-800/80 text-slate-300 border border-slate-600/40'
                                }`}
                              >
                                {isLatest ? 'Latest' : 'Previous'}
                              </span>
                              {rel.published === false ? (
                                <span className="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase bg-amber-950/60 text-amber-200 border border-amber-500/40">
                                  Unpublished
                                </span>
                              ) : null}
                              <span className="text-[11px] text-[#94a3b8]">
                                {formatApkReleaseDateTime(rel.releasedAtMs || rel.releaseDateIso) || 'Archived'}
                              </span>
                              {rel.sizeBytes > 0 ? (
                                <span className="font-mono text-[11px] text-sky-300">
                                  {formatApkSizeLabel(rel.sizeBytes)}
                                </span>
                              ) : null}
                            </div>
                            <p className="font-mono text-[11px] text-[#7d8db0] truncate">
                              {rel.fileName} · {rel.storageProvider}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => copyConnectorValue(`v${rel.versionName} URL`, rel.downloadUrl)}
                              className="ag-btn sm ghost"
                            >
                              <Copy className="w-3 h-3" />
                              <span>Copy URL</span>
                            </button>
                            <a
                              href={rel.downloadUrl}
                              download={rel.fileName}
                              rel="noopener noreferrer"
                              className="ag-btn sm ghost"
                            >
                              <Download className="w-3 h-3" />
                              <span>APK</span>
                            </a>
                            {!isLatest && rel.published !== false ? (
                              <button
                                type="button"
                                disabled={apkBusy}
                                onClick={() => void handleRollbackRelease(rel)}
                                className="ag-btn sm ghost"
                                title="Promote this archived release to become the live APK download pointer without deleting any release"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>
                                  {confirmRollbackKey === `${rel.releaseId}_${rel.versionCode}`
                                    ? 'Confirm Rollback'
                                    : 'Rollback'}
                                </span>
                              </button>
                            ) : null}
                            {fsMatch ? (
                              <>
                                <button
                                  type="button"
                                  disabled={apkBusy}
                                  onClick={() => {
                                    setEditingNoteId(editingNoteId === fsMatch.id ? null : fsMatch.id);
                                    setEditingNoteDraft(fsMatch.releaseNotes || '');
                                  }}
                                  className="ag-btn sm ghost"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>Notes</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={apkBusy}
                                  onClick={() => void handleToggleReleasePublish(fsMatch)}
                                  className="ag-btn sm ghost"
                                >
                                  {fsMatch.published ? (
                                    <>
                                      <EyeOff className="w-3 h-3" />
                                      <span>Unpublish</span>
                                    </>
                                  ) : (
                                    <>
                                      <Eye className="w-3 h-3" />
                                      <span>Publish</span>
                                    </>
                                  )}
                                </button>
                              </>
                            ) : null}
                          </div>
                        </div>

                        {rel.whatsNew && editingNoteId !== fsMatch?.id ? (
                          <p className="text-[11.5px] text-[#cbd5e1] whitespace-pre-line border-t border-[#14254a] pt-2">
                            {rel.whatsNew}
                          </p>
                        ) : null}

                        {fsMatch && editingNoteId === fsMatch.id ? (
                          <div className="border-t border-[#14254a] pt-2.5 space-y-2">
                            <textarea
                              rows={2}
                              className="ag-input text-xs"
                              value={editingNoteDraft}
                              onChange={(e) => setEditingNoteDraft(e.target.value)}
                              placeholder="Edit release notes for this archived release..."
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingNoteId(null)}
                                className="ag-btn sm ghost"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={apkBusy}
                                onClick={() => void handleSaveReleaseNotesEdit(fsMatch)}
                                className="ag-btn sm"
                              >
                                Save Notes
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </form>
  );
}

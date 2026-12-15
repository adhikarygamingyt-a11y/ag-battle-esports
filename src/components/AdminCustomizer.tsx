import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  Palette,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Smartphone,
  Trash2,
  UploadCloud,
  Wallet,
} from 'lucide-react';
import { useEffect, useState } from 'react';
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
  saveAppSettings,
  seedSampleTournaments,
} from '../services/agBattleService';
import { FEATURED_CATEGORIES, PaymentSettings, PublicSettings } from '../types/ag';
import { resolveApiUrl } from '../utils/capacitorBridge';
import { readCompressedImage } from '../utils/imageUtils';
import { RedeemCodePhoto, UpiMethodPhoto } from './PaymentMethodArtwork';
import { SocialMediaBannerManager } from './AdminBannerManager';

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

  const loadApkInfo = async (bypassCache = false) => {
    try {
      const endpoint = bypassCache ? '/api/app/apk-info?refresh=1' : '/api/app/apk-info';
      const res = await fetch(resolveApiUrl(endpoint), { cache: 'no-store' });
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
  }, []);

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
      await loadApkInfo(true);
      showToast('APK Connector & GitHub Release sync saved cleanly');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save APK Connector config');
    } finally {
      setApkBusy(false);
    }
  };

  const handleSaveApkUrl = async () => {
    const user = auth.currentUser;
    if (!user) return showToast('Admin login session required');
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
          externalUrl: apkExternalUrl.trim(),
          fileName: apkFileName.trim() || 'ag-battle.apk',
          version: setDraft.appVersion || '2.4.0',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to save APK URL');
      await loadApkInfo();
      showToast('APK download link saved cleanly');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save APK config');
    } finally {
      setApkBusy(false);
    }
  };

  const handleUploadApkFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.apk')) {
      showToast('Please select a valid .apk Android package file');
      return;
    }
    const user = auth.currentUser;
    if (!user) return showToast('Admin login session required');
    setApkBusy(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch(resolveApiUrl('/api/admin/apk-upload'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/octet-stream',
          'X-Apk-Filename': file.name,
          'X-Apk-Version': setDraft.appVersion || '2.4.0',
        },
        body: file,
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to upload APK binary');
      await loadApkInfo();
      showToast(`Uploaded ${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'APK upload failed');
    } finally {
      setApkBusy(false);
    }
  };

  const handleDeleteApkFile = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setApkBusy(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch(resolveApiUrl('/api/admin/apk-binary'), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        await loadApkInfo();
        showToast('Removed hosted APK binary');
      }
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
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-white">App Version &amp; Update Notices</h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Current App Version
                  </span>
                  <input
                    className="ag-input font-mono text-xs"
                    value={setDraft.appVersion || '2.4.0'}
                    onChange={(e) => setSetDraft((s) => ({ ...s, appVersion: e.target.value }))}
                    placeholder="2.4.0"
                  />
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Min Supported Version
                  </span>
                  <input
                    className="ag-input font-mono text-xs"
                    value={setDraft.minSupportedVersion || '2.0.0'}
                    onChange={(e) =>
                      setSetDraft((s) => ({ ...s, minSupportedVersion: e.target.value }))
                    }
                    placeholder="2.0.0"
                  />
                </div>
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  App Update Notice Banner (leave empty to hide)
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

          {/* Android APK Download Page & Package Hosting */}
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Download className="w-4 h-4 text-[#38bdf8]" />
                  <span>AG Battle APK Download (/ag-battle-apk-download)</span>
                </h3>
                <p className="text-[11.5px] text-[#94a3b8] mt-0.5">
                  Share your public APK landing page or attach a direct .apk release file for players.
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
                  <span>Copy Link</span>
                </button>
                <a
                  href="/ag-battle-apk-download"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ag-btn sm"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Page</span>
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-4 space-y-2.5">
                <p className="text-xs font-extrabold text-white">
                  Option A · Upload Signed .APK File Directly
                </p>
                <p className="text-[11px] text-[#94a3b8]">
                  Current status:{' '}
                  <strong className="text-[#38bdf8]">
                    {apkHostedSource === 'github_release'
                      ? `GitHub Release Live (${apkGithubRepo} · ${apkFileName}${apkHostedSize ? ` · ${(apkHostedSize / (1024 * 1024)).toFixed(2)} MB` : ''})`
                      : apkHostedSource === 'server_file'
                      ? `Hosted (${apkFileName} · ${(apkHostedSize / (1024 * 1024)).toFixed(2)} MB)`
                      : apkHostedSource === 'external_url'
                      ? 'External HTTPS APK URL active'
                      : 'PWA Install Fallback (no .apk attached yet)'}
                  </strong>
                </p>
                <input
                  type="file"
                  accept=".apk,application/vnd.android.package-archive"
                  disabled={apkBusy}
                  onChange={(e) => void handleUploadApkFile(e.target.files?.[0])}
                  className="ag-input text-xs"
                />
                {apkHostedSource === 'server_file' ? (
                  <button
                    type="button"
                    disabled={apkBusy}
                    onClick={() => void handleDeleteApkFile()}
                    className="ag-btn sm ghost text-red-300 border-red-500/40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Hosted APK Binary</span>
                  </button>
                ) : null}
              </div>

              <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-4 space-y-2.5">
                <p className="text-xs font-extrabold text-white">
                  Option B · External HTTPS APK Download Link
                </p>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Direct HTTPS .APK URL (GitHub Releases / R2 / Firebase)
                  </span>
                  <input
                    className="ag-input font-mono text-xs"
                    value={apkExternalUrl}
                    onChange={(e) => setApkExternalUrl(e.target.value)}
                    placeholder="https://example.com/downloads/ag-battle.apk"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={apkBusy}
                    onClick={() => void handleSaveApkUrl()}
                    className="ag-btn sm"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>{apkBusy ? 'Saving...' : 'Save APK Link'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}

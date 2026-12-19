import {
  ArrowDown,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Coins,
  Download,
  ExternalLink,
  Gift,
  Headphones,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Trophy,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../firebase';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  DEFAULT_PUBLIC_SETTINGS,
  DEFAULT_TELEGRAM_HANDLE,
  DEFAULT_TELEGRAM_URL,
  resolvePublicSettings,
  subscribePublishedApkReleases,
} from '../services/agBattleService';
import { ApkReleaseRecord, PublicSettings } from '../types/ag';
import {
  formatApkReleaseDate,
  formatApkReleaseDateTime,
  formatApkSizeLabel,
  mergeRemoteApkRelease,
} from '../utils/appUpdateBridge';
import { ToastBar } from './ToastBar';

interface PreviousApkRelease {
  tagName: string;
  version: string;
  versionCode?: number;
  releaseDate: string;
  whatsNew: string;
  downloadUrl: string;
  fileName: string;
  sizeBytes: number;
  htmlUrl: string;
  debugApkUrl?: string;
  checksumUrl?: string;
}

interface ApkInfoResponse {
  configured: boolean;
  available?: boolean;
  updateAvailable?: boolean;
  forceUpdate?: boolean;
  source: 'github_release' | 'server_file' | 'external_url' | 'pwa_only';
  downloadUrl: string;
  hostedFallbackUrl?: string;
  githubRepo?: string;
  fileName: string;
  version: string;
  versionName?: string;
  versionCode?: number;
  sizeBytes?: number;
  releaseDate?: string;
  whatsNew?: string;
  notes?: string;
  releaseHtmlUrl?: string;
  debugApkUrl?: string;
  checksumUrl?: string;
  packageName?: string;
  connectorType?: string;
  previousReleases?: Array<Record<string, unknown>>;
  releases?: Array<Record<string, unknown>>;
  sha256?: string;
  updatedAtMs?: number;
}

interface PreviewScreenItem {
  id: string;
  code: string;
  title: string;
  subtitle: string;
}

const PREVIEW_SCREENS: PreviewScreenItem[] = [
  {
    id: 'lobby',
    code: 'SCREEN 01',
    title: 'Tournament Lobby',
    subtitle: 'Browse Free Fire Solo, Duo, Squad & Clash Squad rooms with instant slot booking.',
  },
  {
    id: 'refer',
    code: 'SCREEN 02',
    title: 'Refer & Earn',
    subtitle: 'Share your invite code with squadmates and claim instant bonus coins.',
  },
  {
    id: 'account',
    code: 'SCREEN 03',
    title: 'Wallet & Account',
    subtitle: 'Manage winnings, transaction ledger, room credentials, and support.',
  },
];

function formatReleaseDateLabel(isoDate?: string, fallbackMs?: number): string {
  const ms = isoDate ? Date.parse(isoDate) : fallbackMs || 0;
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

function PreviewScreenMock({
  screenId,
  appName,
  logoUrl,
  large = false,
}: {
  screenId: string;
  appName: string;
  logoUrl: string;
  large?: boolean;
}) {
  if (screenId === 'lobby') {
    return (
      <div
        className={`w-full h-full bg-[#060d1f] text-white flex flex-col justify-between overflow-hidden select-none ${
          large ? 'p-5 text-xs' : 'p-2.5 text-[8px]'
        }`}
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between border-b border-[#14254a] pb-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <img
                src={logoUrl}
                alt={appName}
                className={`${large ? 'w-6 h-6' : 'w-4 h-4'} rounded-full object-cover border border-[#2a4a8c]`}
                referrerPolicy="no-referrer"
              />
              <span className="font-extrabold tracking-wide truncate">{appName}</span>
            </div>
            <span className="font-mono font-bold text-[#38bdf8]">1,250 C</span>
          </div>

          <div className="rounded-xl bg-gradient-to-br from-[#1649b8] via-[#0c2766] to-[#081533] border border-[#2b5ec9]/60 p-2.5">
            <p className={`${large ? 'text-[10px]' : 'text-[7px]'} font-bold uppercase tracking-wider text-sky-200`}>
              Daily Scrims
            </p>
            <p className={`${large ? 'text-base' : 'text-[10px]'} font-black uppercase mt-0.5 leading-tight`}>
              Bermuda Pro Cup
            </p>
            <div className="flex items-center justify-between mt-1.5 text-sky-100/90">
              <span>Squad · Entry 20 C</span>
              <span className="font-bold text-amber-300">Prize 1,500</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="font-bold uppercase tracking-wider text-slate-400">Live Matches</p>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="rounded-lg bg-[#0d1936] border border-[#1d3568] p-2">
                <p className="font-extrabold text-sky-300">CS Headshot</p>
                <p className="text-slate-400 mt-0.5">Room Open</p>
                <p className="font-mono text-white font-bold mt-1">32 / 48 Slots</p>
              </div>
              <div className="rounded-lg bg-[#0d1936] border border-[#1d3568] p-2">
                <p className="font-extrabold text-emerald-300">Lone Wolf</p>
                <p className="text-slate-400 mt-0.5">1v1 Battle</p>
                <p className="font-mono text-white font-bold mt-1">Fast Join</p>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1 border-t border-[#14254a] pt-1.5 text-center text-slate-400 font-semibold">
          <span className="text-[#38bdf8]">Home</span>
          <span>Play</span>
          <span>Earn</span>
          <span>Account</span>
        </div>
      </div>
    );
  }

  if (screenId === 'refer') {
    return (
      <div
        className={`w-full h-full bg-[#060d1f] text-white flex flex-col justify-between overflow-hidden select-none ${
          large ? 'p-5 text-xs' : 'p-2.5 text-[8px]'
        }`}
      >
        <div className="space-y-2.5">
          <div className="flex items-center justify-between border-b border-[#14254a] pb-1.5">
            <span className="font-bold text-slate-200">Refer &amp; Earn</span>
            <span className="font-mono text-[#38bdf8] font-bold">+10 Coins</span>
          </div>

          <div className="rounded-xl bg-gradient-to-b from-[#2f6df6] to-[#1742b0] p-3 text-center space-y-1.5 shadow-lg">
            <div className={`${large ? 'w-11 h-11' : 'w-7 h-7'} mx-auto rounded-xl bg-white/15 flex items-center justify-center`}>
              <Gift className={`${large ? 'w-6 h-6' : 'w-4 h-4'} text-amber-300`} />
            </div>
            <p className={`${large ? 'text-sm' : 'text-[10px]'} font-extrabold`}>
              Refer Your Squad
            </p>
            <p className="text-sky-100/90 leading-snug">
              Invite friends and earn instant rewards when they join their first match.
            </p>
            <div className="rounded-lg bg-[#07122c]/90 border border-sky-300/30 py-1.5 px-2 font-mono font-extrabold tracking-widest text-amber-300">
              AGB2026
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-center font-semibold">
            <div className="rounded-lg bg-[#0d1936] border border-[#1d3568] py-1.5 text-emerald-300">
              WhatsApp
            </div>
            <div className="rounded-lg bg-[#0d1936] border border-[#1d3568] py-1.5 text-sky-300">
              Telegram
            </div>
            <div className="rounded-lg bg-[#0d1936] border border-[#1d3568] py-1.5 text-slate-200">
              Copy Link
            </div>
          </div>
        </div>

        <div className="rounded-lg bg-[#0b1530] border border-[#192f5d] p-2 flex items-center justify-between">
          <span className="text-slate-300">Total Invited</span>
          <span className="font-mono font-bold text-[#38bdf8]">24 Players</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`w-full h-full bg-[#060d1f] text-white flex flex-col justify-between overflow-hidden select-none ${
        large ? 'p-5 text-xs' : 'p-2.5 text-[8px]'
      }`}
    >
      <div className="space-y-2">
        <div className="rounded-xl bg-gradient-to-r from-[#0e2457] to-[#174299] border border-[#2a54a8] p-2.5 flex items-center gap-2">
          <img
            src={logoUrl}
            alt={appName}
            className={`${large ? 'w-10 h-10' : 'w-6 h-6'} rounded-full object-cover border border-white/25`}
            referrerPolicy="no-referrer"
          />
          <div className="min-w-0">
            <p className="font-extrabold truncate">{appName} Player</p>
            <p className="text-sky-200 font-mono truncate">FF UID: 284910442</p>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="rounded-lg bg-[#0d1936] border border-[#1d3568] px-2.5 py-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-slate-200">
              <Wallet className={`${large ? 'w-4 h-4' : 'w-3 h-3'} text-[#38bdf8]`} />
              <span>My Wallet</span>
            </span>
            <span className="font-mono font-bold text-emerald-300">UPI / Redeem</span>
          </div>
          <div className="rounded-lg bg-[#0d1936] border border-[#1d3568] px-2.5 py-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-slate-200">
              <Users className={`${large ? 'w-4 h-4' : 'w-3 h-3'} text-[#38bdf8]`} />
              <span>Joined Rooms</span>
            </span>
            <span className="font-mono text-slate-300">Room ID &amp; Pass</span>
          </div>
          <div className="rounded-lg bg-[#0d1936] border border-[#1d3568] px-2.5 py-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-slate-200">
              <ShieldCheck className={`${large ? 'w-4 h-4' : 'w-3 h-3'} text-emerald-400`} />
              <span>Fair-Play Shield</span>
            </span>
            <span className="font-mono text-emerald-300">Verified</span>
          </div>
          <div className="rounded-lg bg-[#0d1936] border border-[#1d3568] px-2.5 py-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-slate-200">
              <Headphones className={`${large ? 'w-4 h-4' : 'w-3 h-3'} text-[#38bdf8]`} />
              <span>Customer Support</span>
            </span>
            <span className="text-slate-400">24/7 Desk</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1 border-t border-[#14254a] pt-1.5 text-center text-slate-400 font-semibold">
        <span>Home</span>
        <span>Play</span>
        <span>Earn</span>
        <span className="text-[#38bdf8]">Account</span>
      </div>
    </div>
  );
}

export function ApkDownloadPage() {
  const [pubSet, setPubSet] = useState<PublicSettings>(DEFAULT_PUBLIC_SETTINGS);
  const [apkInfo, setApkInfo] = useState<ApkInfoResponse>({
    configured: false,
    source: 'pwa_only',
    downloadUrl: '',
    fileName: 'AG-BATTLE.apk',
    version: DEFAULT_PUBLIC_SETTINGS.appVersion || '2.4.0',
    packageName: 'com.agbattle.app',
  });
  const [firestoreReleases, setFirestoreReleases] = useState<ApkReleaseRecord[]>([]);
  const [showAllReleases, setShowAllReleases] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [checkingApk, setCheckingApk] = useState(false);
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [activeScreenIdx, setActiveScreenIdx] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState('');

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 3200);
  };

  useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'public'),
      (snap) => {
        if (snap.exists()) {
          setPubSet(resolvePublicSettings(snap.data() as Partial<PublicSettings>));
        }
      },
      () => {
        // Keep defaults cleanly if offline
      }
    );
    const unsubReleases = subscribePublishedApkReleases(
      (items) => setFirestoreReleases(items),
      () => {
        // Keep API fallback cleanly
      }
    );
    return () => {
      unsubSettings();
      unsubReleases();
    };
  }, []);

  const refreshApkInfo = async (bypassCache = false) => {
    setCheckingApk(true);
    try {
      const endpoint = bypassCache ? '/api/app/apk-info?refresh=1' : '/api/app/apk-info';
      const [res, relRes] = await Promise.all([
        fetch(endpoint, { cache: 'no-store' }),
        fetch(bypassCache ? '/api/app/releases?refresh=1' : '/api/app/releases', {
          cache: 'no-store',
        }).catch(() => null),
      ]);
      const relJson =
        relRes && relRes.ok
          ? ((await relRes.json().catch(() => null)) as {
              releases?: Array<Record<string, unknown>>;
            } | null)
          : null;
      if (!res.ok) return;
      const data = (await res.json()) as ApkInfoResponse | null;
      if (data) {
        setApkInfo({
          ...data,
          releases: Array.isArray(relJson?.releases) ? relJson!.releases : data.releases,
        });
        if (bypassCache) {
          showToast(
            data.configured && data.downloadUrl
              ? `APK v${data.version} ready to download.`
              : 'No compiled .apk release published yet.'
          );
        }
      }
    } catch {
      if (bypassCache) {
        showToast('Could not reach release check endpoint.');
      }
    } finally {
      setCheckingApk(false);
    }
  };

  useEffect(() => {
    void refreshApkInfo(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeScreenIdx === null) return;
      if (e.key === 'Escape') {
        setActiveScreenIdx(null);
      } else if (e.key === 'ArrowRight') {
        setActiveScreenIdx((i) => (i === null ? null : (i + 1) % PREVIEW_SCREENS.length));
      } else if (e.key === 'ArrowLeft') {
        setActiveScreenIdx((i) =>
          i === null ? null : (i - 1 + PREVIEW_SCREENS.length) % PREVIEW_SCREENS.length
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeScreenIdx]);

  const resolvedRelease = mergeRemoteApkRelease(
    {
      ...apkInfo,
      previousReleases: apkInfo.previousReleases as never,
    },
    pubSet,
    firestoreReleases
  );
  const latestArchiveItem = resolvedRelease.allReleases[0];
  const appName = resolvedRelease.appName || 'AG BATTLE';
  const logoSrc = '/assets/aistudio/pwa-maskable-512x512_0957547c.png';
  const telegramHandle = (pubSet.telegramHandle || DEFAULT_TELEGRAM_HANDLE).trim();
  const telegramUrl = (pubSet.telegramUrl || DEFAULT_TELEGRAM_URL).trim();
  const whatsappUrl = (pubSet.whatsappUrl || '').trim();
  const appVersion = resolvedRelease.versionName || '2.4.0';
  const appVersionCode = resolvedRelease.versionCode || 240;
  const sizeLabel = formatApkSizeLabel(resolvedRelease.sizeBytes);
  const releaseDateLabel =
    formatApkReleaseDate(resolvedRelease.releaseDate) ||
    formatReleaseDateLabel(apkInfo.releaseDate, apkInfo.updatedAtMs);
  const whatsNewText = resolvedRelease.whatsNew;
  const allArchiveReleases = resolvedRelease.allReleases;
  const previousReleases = resolvedRelease.previousReleases;
  const visibleReleases = showAllReleases ? allArchiveReleases : allArchiveReleases.slice(0, 12);
  const packageName = resolvedRelease.packageName || 'com.agbattle.app';
  const githubRepo = resolvedRelease.githubRepo;
  const updatePaused = resolvedRelease.updateAvailable === false;
  const hasDirectApk = Boolean(
    resolvedRelease.configured && resolvedRelease.downloadUrl && !updatePaused
  );
  const directApkUrl = resolvedRelease.downloadUrl;
  const directApkName = resolvedRelease.fileName || 'AG-BATTLE.apk';
  const githubReleasesPageUrl = githubRepo ? `https://github.com/${githubRepo}/releases` : '';

  useEffect(() => {
    document.title =
      appName.toUpperCase() === 'AG BATTLE'
        ? 'AG Battle APK Download'
        : `${appName} APK Download`;
  }, [appName]);

  const handleDownloadApk = async () => {
    if (hasDirectApk) {
      setDownloading(true);
      try {
        const link = document.createElement('a');
        link.href = directApkUrl;
        link.download = directApkName;
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        showToast(
          `Downloading ${directApkName} · v${appVersion}${sizeLabel ? ` (${sizeLabel})` : ''}...`
        );
      } finally {
        window.setTimeout(() => setDownloading(false), 900);
      }
      return;
    }

    if (updatePaused) {
      showToast('APK download is temporarily paused by the administrator.');
      return;
    }

    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        showToast(`${appName} app installed cleanly on your device.`);
        return;
      }
    }

    setInstallModalOpen(true);
  };

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const activeScreen = activeScreenIdx !== null ? PREVIEW_SCREENS[activeScreenIdx] : null;

  return (
    <div className="min-h-screen min-h-dvh bg-[#040711] text-[#f1f5f9] selection:bg-[#1e90ff]/30">
      {/* Subtle Top Atmospheric Field */}
      <div
        className="fixed inset-x-0 top-0 h-[560px] pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse 80% 55% at 50% -12%, rgba(28, 126, 255, 0.24), transparent 72%)',
        }}
        aria-hidden="true"
      />

      {/* Sticky Top Header (Single-Row 3-Zone Contract) */}
      <header className="sticky top-0 z-30 border-b border-[#112246]/90 bg-[#040814]/92 backdrop-blur-md pt-[env(safe-area-inset-top,0px)]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="/"
            className="flex items-center gap-2.5 min-w-0 shrink-0"
            aria-label={`${appName} Home`}
          >
            <img
              src={logoSrc}
              alt={appName}
              className="w-9 h-9 rounded-full object-cover border border-[#244380]"
              referrerPolicy="no-referrer"
            />
            <span
              className="text-base sm:text-lg font-extrabold tracking-tight uppercase text-white whitespace-nowrap"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {appName}
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#94a3b8]">
            <button
              type="button"
              onClick={() => scrollToSection('experience')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('previews')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Screenshots
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('support')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Support
            </button>
            <a
              href="/"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Web App
            </a>
          </nav>

          <button
            type="button"
            onClick={() => scrollToSection('official-download')}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-b from-[#1ea1ff] to-[#0f6cf5] hover:brightness-110 text-xs font-extrabold tracking-wide uppercase text-white inline-flex items-center gap-1.5 shadow-[0_6px_24px_rgba(30,161,255,0.32)] transition-[filter,transform] active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Get The App</span>
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      <main className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 pb-16">
        {/* HERO SECTION */}
        <section className="pt-10 sm:pt-14 pb-10 text-center max-w-2xl mx-auto">
          <p className="text-xs font-bold tracking-[0.22em] uppercase text-[#38bdf8]">
            Your Next Gaming Arena
          </p>

          <h1
            className="mt-4 text-[clamp(2.5rem,7vw,4.25rem)] font-black uppercase tracking-tight leading-[0.95] text-white"
            style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
          >
            Enter The
            <span className="block text-[#38bdf8]">{appName}</span>
            Arena.
          </h1>

          <p className="mt-5 text-[15px] sm:text-base leading-relaxed text-[#94a3b8] max-w-lg mx-auto">
            Your competitive Free Fire tournament destination. Discover matches, bring your squad,
            and step into the arena with {appName}.
          </p>

          <div className="mt-7 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 max-w-md sm:max-w-lg mx-auto">
            {hasDirectApk ? (
              <a
                href={directApkUrl}
                download={directApkName}
                rel="noopener noreferrer"
                onClick={() =>
                  showToast(
                    `Downloading ${directApkName}${sizeLabel ? ` (${sizeLabel})` : ''}...`
                  )
                }
                className="min-h-[50px] flex-1 rounded-xl bg-gradient-to-b from-[#1ea1ff] to-[#0d6ce8] hover:brightness-110 active:scale-[0.99] px-6 py-3 text-sm font-extrabold tracking-wider uppercase text-white inline-flex items-center justify-center gap-2 shadow-[0_12px_32px_rgba(14,120,255,0.38)] transition-[filter,transform] whitespace-nowrap"
              >
                <ArrowDown className="w-4 h-4 shrink-0" />
                <span>Download APK</span>
              </a>
            ) : (
              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownloadApk()}
                className="min-h-[50px] flex-1 rounded-xl bg-gradient-to-b from-[#1ea1ff] to-[#0d6ce8] hover:brightness-110 active:scale-[0.99] px-6 py-3 text-sm font-extrabold tracking-wider uppercase text-white inline-flex items-center justify-center gap-2 shadow-[0_12px_32px_rgba(14,120,255,0.38)] transition-[filter,transform] whitespace-nowrap cursor-pointer disabled:opacity-70"
              >
                <ArrowDown className="w-4 h-4 shrink-0" />
                <span>{downloading ? 'Preparing APK...' : 'Download APK'}</span>
              </button>
            )}

            <a
              href={telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[50px] flex-1 rounded-xl border border-[#1d3463] bg-[#0a1329] hover:bg-[#101c3b] px-6 py-3 text-sm font-extrabold tracking-wider uppercase text-white inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <ArrowRight className="w-4 h-4 text-[#38bdf8] shrink-0" />
              <span>Customer Support</span>
            </a>
          </div>

          <p className="mt-4 text-xs text-[#7d8db0]">
            Android APK <span aria-hidden="true">·</span> v{appVersion} (Code #{appVersionCode})
            {sizeLabel ? (
              <>
                {' '}
                <span aria-hidden="true">·</span> {sizeLabel}
              </>
            ) : null}
            {releaseDateLabel ? (
              <>
                {' '}
                <span aria-hidden="true">·</span> Released {releaseDateLabel}
              </>
            ) : null}{' '}
            <span aria-hidden="true">·</span> Support via Telegram {telegramHandle}
          </p>

          {/* Framed Emblem Card */}
          <div className="mt-9 max-w-[330px] mx-auto">
            <div className="rounded-3xl border border-[#1a3466] bg-gradient-to-b from-[#0b1836] to-[#060d1f] p-6 shadow-[0_24px_60px_rgba(10,72,180,0.22)]">
              <div className="relative mx-auto w-44 h-44 sm:w-48 sm:h-48 rounded-2xl bg-[#040a18] border border-[#1c3970] p-2 flex items-center justify-center overflow-hidden">
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    background:
                      'radial-gradient(circle, rgba(56, 189, 248, 0.2) 0%, transparent 70%)',
                  }}
                />
                <img
                  src={logoSrc}
                  alt={`${appName} Android app icon`}
                  className="relative w-full h-full rounded-xl object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="mt-4 rounded-xl border border-[#162d59] bg-[#081229] py-2.5 px-3 text-[11px] font-extrabold tracking-[0.18em] uppercase text-[#cbd5e1] flex items-center justify-center gap-2">
                <Zap className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
                <span>Play · Compete · Conquer</span>
              </div>
            </div>
          </div>
        </section>

        {/* CAPABILITIES / GAMING EXPERIENCE */}
        <section id="experience" className="py-10 sm:py-12 scroll-mt-20">
          <div className="text-center max-w-xl mx-auto">
            <p className="text-xs font-bold tracking-[0.2em] uppercase text-[#38bdf8]">
              The Gaming Experience
            </p>
            <h2
              className="mt-2 text-2xl sm:text-4xl font-black uppercase tracking-tight text-white"
              style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
            >
              Made For Competitors
            </h2>
            <p className="mt-2.5 text-sm text-[#94a3b8]">
              A tournament destination engineered for fast mobile rooms, verified results, and clean payouts.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4">
            <article className="rounded-2xl border border-[#16294f] bg-[#081022] p-6 space-y-3">
              <div className="w-11 h-11 rounded-xl border border-[#1e3a73] bg-[#0c1a3a] flex items-center justify-center text-[#38bdf8]">
                <Trophy className="w-5 h-5" />
              </div>
              <h3 className="text-base font-extrabold uppercase tracking-wide text-white">
                01. Tournament Arena
              </h3>
              <p className="text-sm leading-relaxed text-[#94a3b8]">
                Explore daily Free Fire custom rooms across Solo, Duo, Squad, Clash Squad, and Lone
                Wolf brackets directly inside the {appName} app.
              </p>
            </article>

            <article className="rounded-2xl border border-[#16294f] bg-[#081022] p-6 space-y-3">
              <div className="w-11 h-11 rounded-xl border border-[#1e3a73] bg-[#0c1a3a] flex items-center justify-center text-[#38bdf8]">
                <Zap className="w-5 h-5" />
              </div>
              <h3 className="text-base font-extrabold uppercase tracking-wide text-white">
                02. Built For Gamers
              </h3>
              <p className="text-sm leading-relaxed text-[#94a3b8]">
                Lightweight Android client with instant Room ID &amp; Password alerts, daily check-in
                rewards, spin bonuses, and live player rankings.
              </p>
            </article>

            <article className="rounded-2xl border border-[#16294f] bg-[#081022] p-6 space-y-3">
              <div className="w-11 h-11 rounded-xl border border-[#1e3a73] bg-[#0c1a3a] flex items-center justify-center text-[#38bdf8]">
                <Coins className="w-5 h-5" />
              </div>
              <h3 className="text-base font-extrabold uppercase tracking-wide text-white">
                03. Transparent Wallet
              </h3>
              <p className="text-sm leading-relaxed text-[#94a3b8]">
                Fair-play verified matches with itemized prize ledgers and fast UPI or Google Play
                withdrawal requests tracked end-to-end.
              </p>
            </article>
          </div>
        </section>

        {/* APP SCREENSHOTS GALLERY */}
        <section id="previews" className="py-8 sm:py-12 scroll-mt-20">
          <div className="text-center max-w-xl mx-auto">
            <p className="text-xs font-bold tracking-[0.2em] uppercase text-[#38bdf8]">
              App Preview
            </p>
            <h2
              className="mt-2 text-2xl sm:text-3xl font-black uppercase tracking-tight text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Inside {appName}
            </h2>
            <p className="mt-2 text-sm text-[#94a3b8]">
              Tap any screenshot to view it in full size.
            </p>
          </div>

          <div className="mt-7 grid grid-cols-3 gap-2.5 sm:gap-5 max-w-3xl mx-auto">
            {PREVIEW_SCREENS.map((screen, idx) => (
              <div key={screen.id} className="flex flex-col items-center">
                <button
                  type="button"
                  onClick={() => setActiveScreenIdx(idx)}
                  className="group w-full aspect-[9/17] rounded-xl sm:rounded-2xl border border-[#1c3363] hover:border-[#38bdf8] bg-[#060d1f] overflow-hidden shadow-lg transition-[border-color,transform] duration-150 hover:-translate-y-0.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#38bdf8]"
                  aria-label={`Inspect ${screen.title} preview`}
                >
                  <PreviewScreenMock screenId={screen.id} appName={appName} logoUrl={logoSrc} />
                </button>
                <span className="mt-2 text-[10px] sm:text-xs font-bold tracking-[0.16em] uppercase text-[#94a3b8]">
                  {screen.code}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* OFFICIAL ANDROID DOWNLOAD CTA PANEL */}
        <section id="official-download" className="py-8 scroll-mt-20">
          <div className="max-w-2xl mx-auto rounded-3xl border border-[#1b366d] bg-gradient-to-b from-[#0b1836] to-[#060d1e] p-6 sm:p-9 text-center shadow-[0_24px_70px_rgba(0,0,0,0.55)]">
            <img
              src={logoSrc}
              alt={`${appName} icon`}
              className="w-16 h-16 rounded-2xl object-cover mx-auto border border-[#2d57a8] shadow-[0_10px_28px_rgba(30,161,255,0.28)]"
              referrerPolicy="no-referrer"
            />

            <p className="mt-4 text-xs font-bold tracking-[0.2em] uppercase text-[#38bdf8]">
              Official Android Download
            </p>

            {hasDirectApk ? (
              <div className="mt-3 max-w-xl mx-auto rounded-2xl border border-emerald-500/35 bg-emerald-950/30 px-4 py-2.5 flex flex-wrap items-center justify-center gap-2 text-xs text-emerald-100">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="font-extrabold">
                  {resolvedRelease.forceUpdate
                    ? `Required Update Available: v${appVersion}`
                    : latestArchiveItem?.releaseType === 'bugfix'
                    ? `Bug Fix Update Available: v${appVersion}`
                    : latestArchiveItem?.releaseType === 'security'
                    ? `Security Update Available: v${appVersion}`
                    : `Update Available: v${appVersion}`}
                </span>
                <span className="text-emerald-200/80">
                  (#{appVersionCode}
                  {sizeLabel ? ` · ${sizeLabel}` : ''}
                  {releaseDateLabel ? ` · ${releaseDateLabel}` : ''})
                </span>
              </div>
            ) : null}

            <h2
              className="mt-2 text-3xl sm:text-4xl font-black uppercase tracking-tight text-white leading-none"
              style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
            >
              Ready To Compete?
            </h2>

            <p className="mt-3 text-sm text-[#94a3b8] max-w-md mx-auto">
              Get the official {appName} Android app
              {hasDirectApk ? ` (${directApkName})` : ''} or contact our support desk for help.
            </p>

            {/* Release Metadata Strip */}
            <div className="mt-5 grid grid-cols-2 sm:grid-cols-5 gap-2 max-w-xl mx-auto text-left">
              <div className="rounded-xl border border-[#19305c] bg-[#071128] px-3 py-2.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  Latest Version
                </span>
                <span className="block text-sm font-extrabold text-white mt-0.5 tabular-nums">
                  v{appVersion}
                </span>
              </div>
              <div className="rounded-xl border border-[#19305c] bg-[#071128] px-3 py-2.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  Version Code
                </span>
                <span className="block text-sm font-extrabold text-[#38bdf8] mt-0.5 font-mono tabular-nums">
                  #{appVersionCode}
                </span>
              </div>
              <div className="rounded-xl border border-[#19305c] bg-[#071128] px-3 py-2.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  File Size
                </span>
                <span className="block text-sm font-extrabold text-[#38bdf8] mt-0.5 tabular-nums">
                  {sizeLabel || (hasDirectApk ? 'Ready' : 'Pending')}
                </span>
              </div>
              <div className="rounded-xl border border-[#19305c] bg-[#071128] px-3 py-2.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  Release Date
                </span>
                <span className="block text-sm font-extrabold text-white mt-0.5 truncate">
                  {releaseDateLabel || (hasDirectApk ? 'Latest' : 'Awaiting Build')}
                </span>
              </div>
              <div className="col-span-2 sm:col-span-1 rounded-xl border border-[#19305c] bg-[#071128] px-3 py-2.5">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  Package ID
                </span>
                <span className="block text-xs font-mono font-bold text-[#cbd5e1] mt-1 truncate">
                  {packageName}
                </span>
              </div>
            </div>

            {whatsNewText ? (
              <div className="mt-4 max-w-xl mx-auto rounded-2xl border border-[#19305c] bg-[#071128] p-4 text-left">
                <p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#38bdf8]">
                  What&apos;s New in v{appVersion} (Code #{appVersionCode})
                </p>
                <p className="mt-1.5 text-xs text-[#cbd5e1] whitespace-pre-line leading-relaxed">
                  {whatsNewText}
                </p>
              </div>
            ) : null}

            <div className="mt-6 flex flex-col gap-3 max-w-md mx-auto">
              {hasDirectApk ? (
                <a
                  href={directApkUrl}
                  download={directApkName}
                  rel="noopener noreferrer"
                  onClick={() =>
                    showToast(
                      `Downloading ${directApkName}${sizeLabel ? ` (${sizeLabel})` : ''}...`
                    )
                  }
                  className="w-full min-h-[52px] rounded-xl bg-gradient-to-b from-[#1ea1ff] to-[#0d6ce8] hover:brightness-110 active:scale-[0.99] px-6 py-3 text-sm font-extrabold tracking-wider uppercase text-white inline-flex items-center justify-center gap-2 shadow-[0_10px_30px_rgba(14,120,255,0.35)] transition-[filter,transform] whitespace-nowrap"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>
                    Download {directApkName} · v{appVersion}
                    {sizeLabel ? ` (${sizeLabel})` : ''}
                  </span>
                </a>
              ) : (
                <div className="rounded-2xl border border-amber-500/35 bg-amber-950/25 p-4 text-left space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-extrabold uppercase tracking-wider text-amber-200">
                        {updatePaused ? 'APK Release Temporarily Paused' : 'APK Binary Pending Release'}
                      </p>
                      <p className="text-[11.5px] text-[#cbd5e1] mt-1 leading-relaxed">
                        {updatePaused
                          ? 'The administrator has temporarily paused APK downloads while preparing the next update.'
                          : `No compiled .apk asset has been published${githubRepo ? ` on ${githubRepo}` : ''} yet. Push your repo to trigger GitHub Actions or set the APK URL in Admin → System & Backups.`}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={checkingApk}
                      onClick={() => void refreshApkInfo(true)}
                      className="shrink-0 min-h-[34px] px-2.5 rounded-lg border border-amber-400/30 bg-[#0b1530] hover:bg-[#12224a] text-[11px] font-bold text-amber-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${checkingApk ? 'animate-spin' : ''}`} />
                      <span>{checkingApk ? 'Checking' : 'Refresh'}</span>
                    </button>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    {isInstallable ? (
                      <button
                        type="button"
                        onClick={() => void handleDownloadApk()}
                        className="flex-1 min-h-[44px] rounded-xl bg-gradient-to-b from-[#1ea1ff] to-[#0d6ce8] hover:brightness-110 px-4 py-2 text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Smartphone className="w-4 h-4 shrink-0" />
                        <span>Install Android App Now</span>
                      </button>
                    ) : null}

                    {githubReleasesPageUrl ? (
                      <a
                        href={githubReleasesPageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 min-h-[44px] rounded-xl border border-[#244586] bg-[#0a1634] hover:bg-[#112452] px-4 py-2 text-xs font-extrabold uppercase tracking-wider text-sky-200 inline-flex items-center justify-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        <span>GitHub APK Releases</span>
                      </a>
                    ) : null}
                  </div>
                </div>
              )}

              {hasDirectApk ? (
                <div className="flex flex-wrap items-center justify-center gap-3 text-[11px] font-bold text-[#7dd3fc]">
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Latest APK v{appVersion} Ready</span>
                  </span>
                  {apkInfo.checksumUrl ? (
                    <a
                      href={apkInfo.checksumUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:underline"
                    >
                      SHA-256 Checksum
                    </a>
                  ) : null}
                  {apkInfo.releaseHtmlUrl ? (
                    <a
                      href={apkInfo.releaseHtmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:underline"
                    >
                      GitHub Release Notes
                    </a>
                  ) : null}
                </div>
              ) : null}

              <a
                href={telegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[50px] rounded-xl border border-[#1d3463] bg-[#091227] hover:bg-[#101c3b] px-6 py-3 text-sm font-extrabold tracking-wider uppercase text-white inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <ArrowRight className="w-4 h-4 text-[#38bdf8] shrink-0" />
                <span>Customer Support</span>
              </a>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-[#7d8db0] max-w-md mx-auto">
              Download only if you trust the source. Android may ask you to approve installation from
              your browser.
            </p>
          </div>

          {allArchiveReleases.length > 0 ? (
            <div
              id="release-history"
              className="mt-6 max-w-2xl mx-auto rounded-3xl border border-[#16294f] bg-[#081022] p-5 sm:p-6 space-y-4 scroll-mt-20"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                    All APK Releases &amp; Release History
                  </h3>
                  <p className="text-[11px] text-[#94a3b8] mt-0.5">
                    Complete chronological archive of AG BATTLE Android builds (newest first).
                  </p>
                </div>
                <span className="text-[11px] font-mono text-[#7d8db0]">
                  {allArchiveReleases.length} permanent build{allArchiveReleases.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="space-y-3">
                {visibleReleases.map((rel, idx) => {
                  const isLatest = idx === 0;
                  const prevSize = formatApkSizeLabel(rel.sizeBytes);
                  const prevDateTime = formatApkReleaseDateTime(rel.releasedAtMs || rel.releaseDateIso);
                  return (
                    <div
                      key={`${rel.releaseId}_${rel.versionCode}_${idx}`}
                      className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isLatest
                          ? 'border-emerald-500/40 bg-[#091834]'
                          : 'border-[#1a2f5c] bg-[#060d1f]'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-white">
                            Version {rel.versionName}
                          </span>
                          <span className="text-[11px] font-mono font-bold text-[#38bdf8]">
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
                          {prevSize ? (
                            <span className="text-[11px] font-mono text-[#7dd3fc]">{prevSize}</span>
                          ) : null}
                        </div>
                        {prevDateTime ? (
                          <p className="text-[11px] text-[#94a3b8]">Released {prevDateTime}</p>
                        ) : null}
                        {rel.whatsNew ? (
                          <p className="text-[11.5px] text-[#cbd5e1] mt-1 whitespace-pre-line leading-relaxed">
                            {rel.whatsNew}
                          </p>
                        ) : null}
                      </div>
                      <a
                        href={rel.downloadUrl}
                        download={rel.fileName || `AG-BATTLE-v${rel.versionName}.apk`}
                        rel="noopener noreferrer"
                        onClick={() =>
                          showToast(
                            `Downloading ${rel.fileName || `AG-BATTLE-v${rel.versionName}.apk`}...`
                          )
                        }
                        className={`shrink-0 min-h-[42px] px-4 rounded-xl text-xs font-extrabold uppercase tracking-wide inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                          isLatest
                            ? 'bg-gradient-to-b from-[#1ea1ff] to-[#0d6ce8] text-white'
                            : 'border border-[#22417d] bg-[#0b1836] hover:bg-[#11244f] text-white'
                        }`}
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download APK</span>
                      </a>
                    </div>
                  );
                })}
              </div>

              {allArchiveReleases.length > 12 ? (
                <div className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => setShowAllReleases((s) => !s)}
                    className="min-h-[40px] px-4 rounded-xl border border-[#22417d] bg-[#0a1530] hover:bg-[#10214a] text-xs font-bold text-sky-300 cursor-pointer"
                  >
                    {showAllReleases
                      ? 'Show Recent 12 Releases Only'
                      : `View All ${allArchiveReleases.length} Historical Releases (${previousReleases.length} Previous)`}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        {/* SUPPORT SECTION */}
        <section id="support" className="py-6 scroll-mt-20">
          <div className="max-w-2xl mx-auto rounded-3xl border border-[#16294f] bg-[#081022] p-6 sm:p-8 text-center">
            <p className="text-xs font-bold tracking-[0.2em] uppercase text-[#38bdf8]">
              Need Help?
            </p>
            <h2
              className="mt-2 text-2xl sm:text-3xl font-black uppercase tracking-tight text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              We&apos;re On Telegram
            </h2>
            <p className="mt-2 text-sm text-[#94a3b8]">
              Contact the {appName} support account directly.
            </p>

            <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 max-w-md mx-auto">
              <a
                href={telegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[48px] flex-1 rounded-xl border border-[#203c75] bg-[#0b1631] hover:bg-[#112147] px-5 py-3 text-xs sm:text-sm font-extrabold tracking-wider uppercase text-white inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <Send className="w-4 h-4 text-[#38bdf8] shrink-0" />
                <span>Open {telegramHandle}</span>
              </a>

              {whatsappUrl ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[48px] flex-1 rounded-xl border border-[#1a4d3b] bg-[#091f19] hover:bg-[#0e2e25] px-5 py-3 text-xs sm:text-sm font-extrabold tracking-wider uppercase text-emerald-200 inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <ExternalLink className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>WhatsApp Channel</span>
                </a>
              ) : null}
            </div>
          </div>
        </section>

        {/* FOOTER */}
        <footer className="mt-8 pt-8 border-t border-[#122245] text-center space-y-2 text-xs text-[#7d8db0]">
          <p
            className="text-sm font-extrabold uppercase tracking-[0.14em] text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {appName}
          </p>
          <p className="text-[11px] font-bold tracking-[0.2em] uppercase text-[#94a3b8]">
            Play · Compete · Conquer
          </p>
          <p className="pt-1">
            © {new Date().getFullYear()} {appName}. All rights reserved.
          </p>
          <p>Independent tournament platform. Not affiliated with or endorsed by Garena.</p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 font-semibold text-[#38bdf8]">
            <a href="/" className="hover:underline">
              Open Web App
            </a>
            <span className="text-[#273d6b]" aria-hidden="true">·</span>
            <a href={telegramUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">
              Telegram Customer Support
            </a>
            <span className="text-[#273d6b]" aria-hidden="true">·</span>
            <a href="/privacy-policy" className="hover:underline">
              Privacy Policy
            </a>
            <span className="text-[#273d6b]" aria-hidden="true">·</span>
            <a href="/terms-and-conditions" className="hover:underline">
              Terms &amp; Conditions
            </a>
          </div>
        </footer>
      </main>

      {/* Fullscreen Screenshot Lightbox */}
      {activeScreen && activeScreenIdx !== null ? (
        <div
          className="fixed inset-0 z-50 bg-black/88 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveScreenIdx(null);
          }}
        >
          <div className="w-full max-w-sm space-y-3">
            <div className="flex items-center justify-between text-white">
              <div>
                <p className="text-[11px] font-bold tracking-[0.16em] uppercase text-[#38bdf8]">
                  {activeScreen.code} · {activeScreen.title}
                </p>
                <p className="text-xs text-[#94a3b8] mt-0.5">{activeScreen.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setActiveScreenIdx(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-[#101c3b] hover:bg-[#182a57] text-white flex items-center justify-center cursor-pointer shrink-0"
                aria-label="Close preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="aspect-[9/16] rounded-3xl border-2 border-[#254b96] bg-[#060d1f] overflow-hidden shadow-2xl">
              <PreviewScreenMock
                screenId={activeScreen.id}
                appName={appName}
                logoUrl={logoSrc}
                large
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() =>
                  setActiveScreenIdx(
                    (activeScreenIdx - 1 + PREVIEW_SCREENS.length) % PREVIEW_SCREENS.length
                  )
                }
                className="flex-1 min-h-[44px] rounded-xl border border-[#1d3463] bg-[#0a1329] hover:bg-[#112042] text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Previous</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setActiveScreenIdx((activeScreenIdx + 1) % PREVIEW_SCREENS.length)
                }
                className="flex-1 min-h-[44px] rounded-xl border border-[#1d3463] bg-[#0a1329] hover:bg-[#112042] text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Android Install Options Modal (used when no custom .apk package is hosted yet) */}
      {installModalOpen ? (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInstallModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-[#1e3970] bg-[#0a1329] p-6 text-white space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-sky-500/15 border border-sky-400/30 text-[#38bdf8] flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">Install {appName}</h3>
                  <p className="text-xs text-[#94a3b8]">Android Web App &amp; Direct Launch</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInstallModalOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-lg bg-[#111f42] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
                aria-label="Close install options"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border border-[#1a2f5c] bg-[#060d1f] p-4 space-y-2 text-xs text-[#cbd5e1] leading-relaxed">
              {isInstalled ? (
                <p>
                  {appName} is already installed on your device. Tap below to launch tournaments
                  directly.
                </p>
              ) : isIOS ? (
                <p>
                  In Safari, tap the <strong>Share</strong> icon and choose{' '}
                  <strong>Add to Home Screen</strong> to install {appName} on your iPhone or iPad.
                </p>
              ) : (
                <p>
                  Direct APK package has not been uploaded by the tournament organizer yet. You can
                  open Chrome&apos;s menu (<strong>⋮</strong>) → <strong>Install app</strong> /{' '}
                  <strong>Add to Home screen</strong> to install {appName} instantly, or contact
                  Telegram support for the latest APK link.
                </p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              {githubReleasesPageUrl ? (
                <a
                  href={githubReleasesPageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[44px] rounded-xl bg-[#1ea1ff] hover:bg-[#0f8ce8] text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center justify-center gap-1.5"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>GitHub APK Releases</span>
                </a>
              ) : (
                <a
                  href="/"
                  className="flex-1 min-h-[44px] rounded-xl bg-[#1ea1ff] hover:bg-[#0f8ce8] text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center justify-center gap-1.5"
                >
                  <span>Open {appName} Now</span>
                  <ArrowRight className="w-4 h-4" />
                </a>
              )}
              <a
                href={telegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[44px] rounded-xl border border-[#1d3463] bg-[#081024] hover:bg-[#111f42] text-xs font-extrabold uppercase tracking-wider text-white inline-flex items-center justify-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5 text-[#38bdf8]" />
                <span>Telegram Help</span>
              </a>
            </div>
          </div>
        </div>
      ) : null}

      <ToastBar message={toastMsg} />
    </div>
  );
}

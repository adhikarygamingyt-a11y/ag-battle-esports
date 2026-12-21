import { App } from '@capacitor/app';
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { DEFAULT_LOGO_URL } from '../firebase';
import {
  ApkUpdateEvaluation,
  formatApkReleaseDate,
  formatApkSizeLabel,
  OFFICIAL_APK_DOWNLOAD_PAGE_URL,
  openFallbackBrowserDownload,
} from '../utils/appUpdateBridge';
import { isCapacitorNative } from '../utils/capacitorBridge';

interface ForceUpdateOverlayProps {
  evaluation: ApkUpdateEvaluation;
  logoUrl?: string;
  onDismissOptional?: () => void;
  onRecheckInstalledVersion?: () => void;
}

export function ForceUpdateOverlay({
  evaluation,
  logoUrl,
  onDismissOptional,
  onRecheckInstalledVersion,
}: ForceUpdateOverlayProps) {
  const { mode, installed, release } = evaluation;
  const isMandatory = mode === 'force_update';
  const [openingSite, setOpeningSite] = useState(false);
  const [checkingVersion, setCheckingVersion] = useState(false);
  const [openedOnce, setOpenedOnce] = useState(false);
  const [noticeMsg, setNoticeMsg] = useState('');

  const sizeLabel = formatApkSizeLabel(release.sizeBytes);
  const releaseDateLabel = formatApkReleaseDate(release.releaseDate);
  const resolvedLogo = (logoUrl || '').trim() || DEFAULT_LOGO_URL;
  const officialSiteUrl =
    (release.officialDownloadPageUrl || '').trim() || OFFICIAL_APK_DOWNLOAD_PAGE_URL;

  // Block Android hardware back button & Escape key when mandatory update is active
  useEffect(() => {
    if (!isMandatory) return undefined;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);

    let backHandle: { remove: () => Promise<void> } | null = null;
    if (isCapacitorNative()) {
      void App.addListener('backButton', () => {
        // Intentionally suppress back navigation during mandatory update
      })
        .then((h) => {
          backHandle = h;
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (backHandle) {
        void backHandle.remove().catch(() => {});
      }
    };
  }, [isMandatory]);

  // Automatically re-verify installed version when user returns from installing the APK
  useEffect(() => {
    const triggerRecheck = () => {
      onRecheckInstalledVersion?.();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerRecheck();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', triggerRecheck);
    window.addEventListener('online', triggerRecheck);

    let resumeHandle: { remove: () => Promise<void> } | null = null;
    if (isCapacitorNative()) {
      void App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          triggerRecheck();
        }
      })
        .then((h) => {
          resumeHandle = h;
        })
        .catch(() => {});
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', triggerRecheck);
      window.removeEventListener('online', triggerRecheck);
      if (resumeHandle) {
        void resumeHandle.remove().catch(() => {});
      }
    };
  }, [onRecheckInstalledVersion]);

  const handleUpdateNow = async () => {
    setNoticeMsg('');
    setOpeningSite(true);
    setOpenedOnce(true);
    try {
      const opened = await openFallbackBrowserDownload(officialSiteUrl);
      if (!opened) {
        setNoticeMsg(
          `Please open ${officialSiteUrl} in your browser to download the latest AG BATTLE APK.`
        );
      }
    } catch {
      setNoticeMsg(
        `Please open ${officialSiteUrl} in your browser to download the latest AG BATTLE APK.`
      );
    } finally {
      window.setTimeout(() => setOpeningSite(false), 600);
    }
  };

  const handleManualRecheck = () => {
    setCheckingVersion(true);
    setNoticeMsg('');
    onRecheckInstalledVersion?.();
    window.setTimeout(() => setCheckingVersion(false), 900);
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-[#040711] flex flex-col items-center justify-between p-5 pt-[max(1.5rem,env(safe-area-inset-top,0px))] pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ag-force-update-title"
    >
      {/* Subtle Esports Ambient Background */}
      <div
        className="pointer-events-none fixed inset-0 overflow-hidden"
        aria-hidden="true"
      >
        <div
          className="absolute -top-28 left-1/2 -translate-x-1/2 w-[560px] h-[380px] rounded-full opacity-35 blur-3xl"
          style={{
            background:
              'radial-gradient(circle, rgba(30,161,255,0.65) 0%, rgba(13,108,232,0.18) 55%, transparent 80%)',
          }}
        />
        <div
          className="absolute bottom-0 inset-x-0 h-56 opacity-25"
          style={{
            background:
              'radial-gradient(ellipse at bottom, rgba(56,189,248,0.45) 0%, transparent 72%)',
          }}
        />
        <div
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(56,189,248,0.45) 1px, transparent 1px), linear-gradient(90deg, rgba(56,189,248,0.45) 1px, transparent 1px)',
            backgroundSize: '42px 42px',
          }}
        />
      </div>

      <div className="relative z-10 w-full flex-1 flex items-center justify-center py-4">
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="w-full max-w-md rounded-3xl border border-[#254b91] bg-gradient-to-b from-[#0b1838]/95 to-[#060d20]/98 p-6 sm:p-7 shadow-[0_28px_90px_rgba(0,0,0,0.85),0_0_40px_rgba(30,161,255,0.14)] space-y-5"
        >
          {/* Official AG BATTLE Logo & Header */}
          <div className="text-center space-y-3.5">
            <motion.div
              initial={{ scale: 0.88, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.08, duration: 0.38 }}
              className="relative w-22 h-22 mx-auto rounded-2xl border border-[#326cd6] bg-[#07112a] p-1.5 shadow-[0_12px_36px_rgba(30,161,255,0.38)]"
            >
              <img
                src={resolvedLogo}
                alt="AG BATTLE Logo"
                className="w-full h-full rounded-xl object-cover"
                referrerPolicy="no-referrer"
              />
            </motion.div>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#2853a1] bg-[#09183a] px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#38bdf8]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isMandatory ? 'Required Update' : 'Update Available'}</span>
            </div>

            <h1
              id="ag-force-update-title"
              className="text-[26px] sm:text-[28px] font-black uppercase tracking-tight leading-tight text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              NEW VERSION AVAILABLE!
            </h1>

            <p className="text-sm font-semibold text-sky-100 leading-snug">
              A new version of AG BATTLE is now available.
            </p>
          </div>

          {/* Installed vs Latest Version Comparison */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-[#1d3464] bg-[#071026] px-3.5 py-3.5 text-center">
              <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8db0]">
                Installed Version
              </span>
              <span className="block text-base font-black text-slate-200 mt-1 font-mono tabular-nums">
                v{installed.versionName}
              </span>
              <span className="block text-[10.5px] font-mono text-[#7d8db0] mt-0.5 tabular-nums">
                Build #{installed.versionCode}
              </span>
            </div>

            <div className="rounded-2xl border border-[#2c8fff]/60 bg-gradient-to-b from-[#0d285c]/80 to-[#081a3d]/90 px-3.5 py-3.5 text-center shadow-[0_0_24px_rgba(30,161,255,0.18)]">
              <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#7dd3fc]">
                Latest Version
              </span>
              <span className="block text-base font-black text-white mt-1 font-mono tabular-nums">
                v{release.versionName}
              </span>
              <span className="block text-[10.5px] font-mono text-[#38bdf8] mt-0.5 tabular-nums">
                Build #{release.versionCode}
                {sizeLabel ? ` · ${sizeLabel}` : ''}
              </span>
            </div>
          </div>

          {/* Core Update Copy */}
          <p className="text-center text-xs sm:text-[13px] text-[#cbd5e1] leading-relaxed">
            Please update our app to continue enjoying the latest features and improvements.
          </p>

          {/* Optional Release Notes */}
          {release.whatsNew ? (
            <div className="rounded-2xl border border-[#1a2f5c] bg-[#071026] p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[#38bdf8]">
                  What&apos;s New in v{release.versionName}
                </span>
                {releaseDateLabel ? (
                  <span className="text-[10.5px] text-[#94a3b8]">{releaseDateLabel}</span>
                ) : null}
              </div>
              <p className="text-xs text-[#e2e8f0] whitespace-pre-line leading-relaxed max-h-28 overflow-y-auto pr-1">
                {release.whatsNew}
              </p>
            </div>
          ) : null}

          {/* Post-Click Confirmation Banner */}
          {openedOnce ? (
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/30 p-3.5 flex items-start gap-2.5 text-xs text-emerald-100">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-extrabold text-emerald-200">
                  Official Download Page Opened
                </p>
                <p className="text-[11px] text-emerald-100/85 leading-relaxed">
                  Install AG BATTLE v{release.versionName} from the download website, then reopen the app. This screen clears automatically once verified.
                </p>
              </div>
            </div>
          ) : null}

          {noticeMsg ? (
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-100 leading-relaxed break-words">
              {noticeMsg}
            </div>
          ) : null}

          {/* Primary CTA */}
          <div className="space-y-2.5 pt-1">
            <motion.button
              type="button"
              whileTap={{ scale: 0.985 }}
              disabled={openingSite}
              onClick={() => void handleUpdateNow()}
              className="w-full min-h-[54px] rounded-2xl bg-gradient-to-b from-[#23a8ff] via-[#1282f7] to-[#0a5cd1] hover:brightness-110 px-6 py-3.5 text-sm font-black uppercase tracking-[0.12em] text-white flex items-center justify-center gap-2.5 shadow-[0_14px_38px_rgba(14,120,255,0.48)] transition-[filter,transform] disabled:opacity-75 cursor-pointer"
            >
              {openingSite ? (
                <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Download className="w-4 h-4 shrink-0" />
              )}
              <span>UPDATE NOW</span>
              <ArrowUpRight className="w-4 h-4 shrink-0 opacity-90" />
            </motion.button>

            <button
              type="button"
              disabled={checkingVersion}
              onClick={handleManualRecheck}
              className="w-full min-h-[44px] rounded-xl border border-[#1d3463] bg-[#081229] hover:bg-[#101c3b] text-xs font-bold uppercase tracking-wider text-sky-200 hover:text-white flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingVersion ? 'animate-spin' : ''}`} />
              <span>{checkingVersion ? 'Verifying Version...' : 'Check Again After Updating'}</span>
            </button>

            {!isMandatory && onDismissOptional ? (
              <button
                type="button"
                onClick={onDismissOptional}
                className="w-full min-h-[40px] rounded-xl text-xs font-bold uppercase tracking-wider text-[#94a3b8] hover:text-white transition-colors cursor-pointer"
              >
                Later
              </button>
            ) : null}
          </div>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#94a3b8] text-center pt-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Redirects securely to the official AG BATTLE download site.</span>
          </div>
        </motion.div>
      </div>

      {/* Required Footer */}
      <footer className="relative z-10 text-center pt-3">
        <p className="text-[11px] font-bold tracking-[0.14em] uppercase text-[#7d8db0]">
          AG BATTLE – Play. Compete. Win.
        </p>
      </footer>
    </div>
  );
}

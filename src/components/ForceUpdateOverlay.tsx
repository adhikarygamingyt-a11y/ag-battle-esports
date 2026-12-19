import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { DEFAULT_LOGO_URL } from '../firebase';
import {
  ApkDownloadProgressEvent,
  ApkUpdateEvaluation,
  formatApkReleaseDate,
  formatApkSizeLabel,
  openFallbackBrowserDownload,
  openUnknownSourcesSettings,
  startApkDownloadAndInstall,
  subscribeApkDownloadProgress,
} from '../utils/appUpdateBridge';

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
  const [phase, setPhase] = useState<
    'idle' | 'downloading' | 'verifying' | 'needs_permission' | 'installing' | 'error'
  >('idle');
  const [progress, setProgress] = useState(0);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(release.sizeBytes || 0);
  const [errorMsg, setErrorMsg] = useState('');
  const [installAttempted, setInstallAttempted] = useState(false);

  useEffect(() => {
    let active = true;
    let handle: { remove: () => Promise<void> } | null = null;
    void subscribeApkDownloadProgress((ev: ApkDownloadProgressEvent) => {
      if (!active) return;
      if (ev.status === 'downloading') {
        setPhase('downloading');
        setProgress(Math.max(0, Math.min(99, ev.progress || 0)));
        setDownloadedBytes(ev.downloadedBytes || 0);
        if (ev.totalBytes > 0) setTotalBytes(ev.totalBytes);
      } else if (ev.status === 'verifying') {
        setPhase('verifying');
        setProgress(100);
      } else if (ev.status === 'installing') {
        setPhase('installing');
        setProgress(100);
      }
    }).then((h) => {
      if (!active && h) {
        void h.remove().catch(() => {});
      } else {
        handle = h;
      }
    });
    return () => {
      active = false;
      if (handle) {
        void handle.remove().catch(() => {});
      }
    };
  }, []);

  const sizeLabel = formatApkSizeLabel(totalBytes || release.sizeBytes);
  const downloadedLabel = formatApkSizeLabel(downloadedBytes);
  const releaseDateLabel = formatApkReleaseDate(release.releaseDate);
  const resolvedLogo = (logoUrl || '').trim() || DEFAULT_LOGO_URL;

  const handleUpdateNow = async () => {
    setErrorMsg('');
    setInstallAttempted(true);
    setPhase('downloading');
    setProgress(0);
    try {
      const res = await startApkDownloadAndInstall({
        url: release.downloadUrl,
        expectedPackageName: release.packageName || 'com.agbattle.app',
        minVersionCode: release.versionCode,
      });
      if (res.needsInstallPermission) {
        setPhase('needs_permission');
        return;
      }
      setPhase('installing');
    } catch (err) {
      setPhase('error');
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'Could not download the latest AG BATTLE APK. Please check your internet connection.'
      );
    }
  };

  const handleGrantPermissionAndRetry = async () => {
    setErrorMsg('');
    await openUnknownSourcesSettings();
    onRecheckInstalledVersion?.();
  };

  const isBusy = phase === 'downloading' || phase === 'verifying';

  return (
    <div
      className="fixed inset-0 z-[100] bg-[#040814]/96 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ag-force-update-title"
    >
      <div className="w-full max-w-md rounded-3xl border border-[#244586] bg-gradient-to-b from-[#0b1736] to-[#060d20] p-6 shadow-[0_28px_80px_rgba(0,0,0,0.85)] space-y-5 my-auto">
        {/* Header / Brand Emblem */}
        <div className="text-center space-y-3">
          <div className="relative w-18 h-18 mx-auto rounded-2xl border border-[#2f63c7] bg-[#07112a] p-1.5 shadow-[0_10px_30px_rgba(30,161,255,0.28)]">
            <img
              src={resolvedLogo}
              alt={`${release.appName} logo`}
              className="w-full h-full rounded-xl object-cover"
              referrerPolicy="no-referrer"
            />
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#264b91] bg-[#091636] px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#38bdf8]">
            <Sparkles className="w-3.5 h-3.5" />
            <span>{isMandatory ? 'Mandatory Update' : 'App Update Ready'}</span>
          </div>

          <h1
            id="ag-force-update-title"
            className="text-2xl font-black uppercase tracking-tight text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {release.updateTitle || 'NEW UPDATE AVAILABLE!'}
          </h1>

          <p className="text-xs sm:text-[13px] text-[#cbd5e1] leading-relaxed">
            {release.updateDescription ||
              'Please update your AG BATTLE application to the latest version to continue enjoying the best gaming experience.'}
          </p>
        </div>

        {/* Version Comparison */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-2xl border border-[#1d3363] bg-[#071026] px-3.5 py-3">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
              Current Version
            </span>
            <span className="block text-sm font-extrabold text-slate-200 mt-1 tabular-nums">
              v{installed.versionName}
            </span>
            <span className="block text-[11px] font-mono text-[#7d8db0] mt-0.5 tabular-nums">
              Code #{installed.versionCode}
            </span>
          </div>

          <div className="rounded-2xl border border-sky-500/45 bg-sky-950/35 px-3.5 py-3">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#7dd3fc]">
              Latest Version
            </span>
            <span className="block text-sm font-extrabold text-white mt-1 tabular-nums">
              v{release.versionName}
            </span>
            <span className="block text-[11px] font-mono text-[#38bdf8] mt-0.5 tabular-nums">
              Code #{release.versionCode}
              {sizeLabel ? ` · ${sizeLabel}` : ''}
            </span>
          </div>
        </div>

        {/* What's New / Release Notes */}
        {release.whatsNew ? (
          <div className="rounded-2xl border border-[#1a2f5c] bg-[#071026] p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[#38bdf8]">
                What&apos;s New
              </span>
              {releaseDateLabel ? (
                <span className="text-[11px] text-[#94a3b8]">{releaseDateLabel}</span>
              ) : null}
            </div>
            <p className="text-xs text-[#e2e8f0] whitespace-pre-line leading-relaxed max-h-32 overflow-y-auto pr-1">
              {release.whatsNew}
            </p>
          </div>
        ) : null}

        {/* Progress Bar */}
        {phase === 'downloading' || phase === 'verifying' ? (
          <div className="rounded-2xl border border-[#1d3970] bg-[#08132d] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-white">
              <span>
                {phase === 'verifying'
                  ? 'Verifying Official APK...'
                  : 'Downloading Latest APK...'}
              </span>
              <span className="font-mono text-[#38bdf8] tabular-nums">
                {progress > 0 ? `${progress}%` : downloadedLabel || '...'}
              </span>
            </div>
            <div className="h-2 rounded-full bg-[#102046] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#1ea1ff] to-[#38bdf8] rounded-full transition-all duration-200"
                style={{ width: `${Math.max(8, progress)}%` }}
              />
            </div>
            {downloadedLabel && sizeLabel ? (
              <p className="text-[11px] text-[#94a3b8] font-mono tabular-nums">
                {downloadedLabel} / {sizeLabel}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Install Permission Required Guidance */}
        {phase === 'needs_permission' ? (
          <div className="rounded-2xl border border-amber-500/45 bg-amber-950/35 p-3.5 space-y-2.5 text-xs text-amber-100">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-extrabold text-amber-200">Install Permission Required</p>
                <p className="text-[11px] text-amber-100/90 mt-0.5 leading-relaxed">
                  Verified APK downloaded! Allow &ldquo;Install unknown apps&rdquo; for{' '}
                  {release.appName}, then tap Update Now to finish installing.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleGrantPermissionAndRetry()}
                className="flex-1 min-h-[42px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs px-3"
              >
                Allow Permission
              </button>
              <button
                type="button"
                onClick={() => void handleUpdateNow()}
                className="flex-1 min-h-[42px] rounded-xl border border-amber-400/50 bg-[#0b1530] text-amber-100 font-bold text-xs px-3"
              >
                Install Now
              </button>
            </div>
          </div>
        ) : null}

        {/* Installer Launched Confirmation */}
        {phase === 'installing' ? (
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/35 p-3.5 flex items-start gap-2.5 text-xs text-emerald-100">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-extrabold text-emerald-200">Android Installer Opened</p>
              <p className="text-[11px] text-emerald-100/85 leading-relaxed">
                Tap &ldquo;Update&rdquo; on the Android prompt. Your account, login session, and
                wallet coins remain safe.
              </p>
            </div>
          </div>
        ) : null}

        {/* Error Box */}
        {phase === 'error' && errorMsg ? (
          <div className="rounded-2xl border border-red-500/45 bg-red-950/40 p-3.5 space-y-2 text-xs text-red-100">
            <p className="font-bold text-red-200">{errorMsg}</p>
            <button
              type="button"
              onClick={() => void openFallbackBrowserDownload(release.downloadUrl)}
              className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#38bdf8] hover:underline"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Download Latest APK via Browser Instead</span>
            </button>
          </div>
        ) : null}

        {/* Primary CTA */}
        <div className="space-y-2.5">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleUpdateNow()}
            className="w-full min-h-[52px] rounded-2xl bg-gradient-to-b from-[#1ea1ff] to-[#0d6ce8] hover:brightness-110 active:scale-[0.99] px-6 py-3 text-sm font-black uppercase tracking-wider text-white flex items-center justify-center gap-2 shadow-[0_12px_32px_rgba(14,120,255,0.4)] disabled:opacity-60 cursor-pointer"
          >
            {isBusy ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowDownToLine className="w-4 h-4" />
            )}
            <span>
              {phase === 'downloading'
                ? `DOWNLOADING (${progress}%)`
                : phase === 'verifying'
                ? 'VERIFYING APK...'
                : phase === 'error'
                ? 'RETRY UPDATE NOW'
                : installAttempted && phase === 'installing'
                ? 'LAUNCH INSTALLER AGAIN'
                : 'UPDATE NOW'}
            </span>
          </button>

          {!isMandatory && onDismissOptional ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={onDismissOptional}
              className="w-full min-h-[44px] rounded-xl border border-[#1d3463] bg-[#081229] hover:bg-[#101c3b] text-xs font-bold uppercase tracking-wider text-[#94a3b8] hover:text-white disabled:opacity-50"
            >
              Later
            </button>
          ) : null}
        </div>

        {/* Security Note & Install Instructions */}
        <div className="space-y-2">
          <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#94a3b8] text-center">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Download the latest official version of AG BATTLE.</span>
          </div>
          <details className="rounded-xl border border-[#1a2f5c] bg-[#071026]/80 px-3.5 py-2 text-[11px] text-[#cbd5e1]">
            <summary className="cursor-pointer font-bold text-[#7dd3fc] select-none">
              Need help installing this update?
            </summary>
            <ol className="mt-2 list-decimal list-inside space-y-1 text-[#94a3b8] leading-relaxed">
              <li>Tap <strong>Update Now</strong> to download the verified APK file.</li>
              <li>If Android asks, approve <strong>Install unknown apps</strong> for AG BATTLE or your browser.</li>
              <li>Tap <strong>Update</strong> on the Android system prompt. Your account and coins stay safe.</li>
            </ol>
          </details>
        </div>
      </div>
    </div>
  );
}

import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  History,
  Link2,
  RefreshCw,
  Rocket,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { auth } from '../firebase';
import { subscribeApkPublishJobs } from '../services/agBattleService';
import { ApkPublishJobRecord, ApkReleaseType, PublicSettings } from '../types/ag';
import { formatApkReleaseDateTime, formatApkSizeLabel } from '../utils/apkVersionUtils';
import { resolveApiUrl } from '../utils/capacitorBridge';

interface AutomationStatus {
  directVaultAvailable: boolean;
  githubRepoConfigured: boolean;
  githubRepo: string;
  githubTokenConfigured: boolean;
  vercelHookConfigured: boolean;
  webhookSecretConfigured: boolean;
  certPinningConfigured: boolean;
  officialCertCount: number;
}

interface AdminApkAutoPublishPanelProps {
  setDraft: PublicSettings;
  setSetDraft: React.Dispatch<React.SetStateAction<PublicSettings>>;
  onPublished: () => Promise<void> | void;
  showToast: (msg: string) => void;
}

function getJobStatusBadgeClass(status: ApkPublishJobRecord['status']): string {
  switch (status) {
    case 'published':
      return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
    case 'rolled_back':
      return 'bg-amber-500/20 text-amber-200 border-amber-500/40';
    case 'failed':
      return 'bg-red-500/20 text-red-200 border-red-500/40';
    default:
      return 'bg-sky-500/20 text-sky-200 border-sky-500/40';
  }
}

export function AdminApkAutoPublishPanel({
  setDraft,
  setSetDraft,
  onPublished,
  showToast,
}: AdminApkAutoPublishPanelProps) {
  const [apkUrl, setApkUrl] = useState('');
  const [releaseType, setReleaseType] = useState<ApkReleaseType>('release');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [forceUpdate, setForceUpdate] = useState(false);
  const [notifyUsers, setNotifyUsers] = useState(true);
  const [publishMode, setPublishMode] = useState<'direct' | 'github_actions'>('direct');
  const [verifying, setVerifying] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [verifyInfo, setVerifyInfo] = useState<{
    ok: boolean;
    message: string;
    sizeBytes?: number;
  } | null>(null);
  const [status, setStatus] = useState<AutomationStatus | null>(null);
  const [apiJobs, setApiJobs] = useState<ApkPublishJobRecord[]>([]);
  const [fsJobs, setFsJobs] = useState<ApkPublishJobRecord[]>([]);
  const [activeJob, setActiveJob] = useState<ApkPublishJobRecord | null>(null);

  const loadStatusAndJobs = async () => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      const token = await user.getIdToken();
      const headers = { Authorization: `Bearer ${token}` };
      const [statusResp, jobsResp] = await Promise.all([
        fetch(resolveApiUrl('/api/admin/apk-automation-status'), { headers, cache: 'no-store' }),
        fetch(resolveApiUrl('/api/admin/apk-jobs'), { headers, cache: 'no-store' }),
      ]);
      if (statusResp.ok) {
        const s = (await statusResp.json()) as AutomationStatus;
        setStatus(s);
        if (!s.directVaultAvailable && s.githubTokenConfigured && s.githubRepoConfigured) {
          setPublishMode('github_actions');
        }
      }
      if (jobsResp.ok) {
        const j = (await jobsResp.json()) as { jobs?: ApkPublishJobRecord[] };
        if (Array.isArray(j.jobs)) setApiJobs(j.jobs);
      }
    } catch {
      // Non-fatal
    }
  };

  useEffect(() => {
    void loadStatusAndJobs();
    const unsub = subscribeApkPublishJobs(
      (list) => setFsJobs(list),
      () => {
        // Fallback cleanly to API jobs
      }
    );
    return () => unsub();
  }, []);

  const mergedJobs = useMemo(() => {
    const map = new Map<string, ApkPublishJobRecord>();
    for (const j of [...apiJobs, ...fsJobs]) {
      const existing = map.get(j.id);
      if (!existing || (j.updatedAtMs || 0) >= (existing.updatedAtMs || 0)) {
        map.set(j.id, j);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
      .slice(0, 20);
  }, [apiJobs, fsJobs]);

  const handleVerifyUrl = async () => {
    const user = auth.currentUser;
    if (!user) return showToast('Admin login required.');
    const trimmed = apkUrl.trim();
    if (!trimmed.startsWith('https://')) {
      setVerifyInfo({ ok: false, message: 'APK URL must start with https://' });
      return;
    }
    setVerifying(true);
    setVerifyInfo(null);
    try {
      const token = await user.getIdToken();
      const resp = await fetch(resolveApiUrl('/api/admin/apk-verify-url'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: number;
        sizeBytes?: number;
        contentType?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setVerifyInfo({
          ok: false,
          message: data.error || `URL returned HTTP ${data.status || resp.status}`,
        });
        return;
      }
      const sizeStr = data.sizeBytes ? ` · ${formatApkSizeLabel(data.sizeBytes)}` : '';
      setVerifyInfo({
        ok: true,
        sizeBytes: data.sizeBytes,
        message: `Reachable public HTTPS URL (HTTP ${data.status}${sizeStr})`,
      });
    } catch (err) {
      setVerifyInfo({
        ok: false,
        message: err instanceof Error ? err.message : 'Could not verify URL.',
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleAutoPublish = async () => {
    const user = auth.currentUser;
    if (!user) return showToast('Admin login required.');
    const trimmed = apkUrl.trim();
    if (!trimmed.startsWith('https://')) {
      return showToast('Enter a valid public HTTPS APK download URL.');
    }

    setPublishing(true);
    setActiveJob({
      id: 'pending',
      action: publishMode === 'github_actions' ? 'github_actions_publish' : 'auto_publish',
      status: 'validating',
      releaseType,
      sourceUrl: trimmed,
      steps: [
        {
          step: 'validating',
          status: 'running',
          detail: 'Submitting URL to secure verification & publishing pipeline...',
          atMs: Date.now(),
        },
      ],
      createdByEmail: user.email || '',
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    });

    try {
      const token = await user.getIdToken();
      const resp = await fetch(resolveApiUrl('/api/admin/apk-auto-publish'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          apkUrl: trimmed,
          releaseType,
          releaseNotes,
          forceUpdate,
          notifyUsers,
          minSupportedVersion: setDraft.minSupportedVersion || '2.0.0',
          minSupportedVersionCode: setDraft.minSupportedVersionCode ?? 200,
          mode: publishMode,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        mode?: string;
        error?: string;
        job?: ApkPublishJobRecord;
        release?: {
          versionName: string;
          versionCode: number;
          downloadUrl: string;
          sizeBytes: number;
          releaseNotes: string;
          releasedAtMs: number;
          isForceUpdate?: boolean;
        };
      };

      if (data.job) setActiveJob(data.job);
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Automated APK publishing failed.');
      }

      if (data.release) {
        setSetDraft((s) => ({
          ...s,
          appVersion: data.release!.versionName,
          latestVersionCode: data.release!.versionCode,
          apkDownloadUrl: data.release!.downloadUrl,
          apkFileSizeBytes: data.release!.sizeBytes,
          releaseNotes: data.release!.releaseNotes,
          releaseDate: new Date(data.release!.releasedAtMs).toISOString().slice(0, 10),
          forceUpdate: Boolean(data.release!.isForceUpdate),
          updateAvailable: true,
        }));
      }

      setApkUrl('');
      setReleaseNotes('');
      setVerifyInfo(null);
      await Promise.all([onPublished(), loadStatusAndJobs()]);
      showToast(
        data.mode === 'github_actions'
          ? 'GitHub Actions verification & release pipeline started.'
          : `Verified & published AG BATTLE v${data.release?.versionName || ''} (#${data.release?.versionCode || ''})!`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Auto-publish failed.';
      showToast(msg);
      await loadStatusAndJobs();
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="rounded-2xl border border-emerald-500/35 bg-[#09152c] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Rocket className="w-4 h-4 text-emerald-400" />
            <span>Fully Automatic APK URL Publishing Pipeline</span>
          </h3>
          <p className="text-[11.5px] text-[#94a3b8] mt-0.5 max-w-2xl">
            Paste a new HTTPS APK URL. The backend securely downloads, verifies APK integrity,
            package ID (<span className="font-mono text-white">com.agbattle.app</span>), version
            metadata, and signing key, archives permanently, updates{' '}
            <a
              href="https://ag-battle.vercel.app/ag-battle-apk-download"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#38bdf8] hover:underline"
            >
              ag-battle.vercel.app/ag-battle-apk-download
            </a>
            , and notifies players.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatusAndJobs()}
          className="ag-btn sm ghost"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Status</span>
        </button>
      </div>

      {/* Readiness Strip (Booleans Only — No Secrets Exposed) */}
      {status ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
          <div className="rounded-xl border border-[#1a2f5c] bg-[#071126] px-3 py-2">
            <span className="block text-[#7d8db0] uppercase font-bold text-[10px]">
              Permanent Vault
            </span>
            <span
              className={`font-extrabold ${
                status.directVaultAvailable ? 'text-emerald-300' : 'text-amber-200'
              }`}
            >
              {status.directVaultAvailable ? 'Ready' : 'Serverless (Use Actions)'}
            </span>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#071126] px-3 py-2">
            <span className="block text-[#7d8db0] uppercase font-bold text-[10px]">
              GitHub Releases
            </span>
            <span
              className={`font-extrabold ${
                status.githubTokenConfigured && status.githubRepoConfigured
                  ? 'text-emerald-300'
                  : 'text-amber-200'
              }`}
            >
              {status.githubTokenConfigured && status.githubRepoConfigured
                ? 'Auto-Upload Ready'
                : 'Add GITHUB_TOKEN'}
            </span>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#071126] px-3 py-2">
            <span className="block text-[#7d8db0] uppercase font-bold text-[10px]">
              Vercel Deploy Hook
            </span>
            <span
              className={`font-extrabold ${
                status.vercelHookConfigured ? 'text-emerald-300' : 'text-slate-300'
              }`}
            >
              {status.vercelHookConfigured ? 'Configured' : 'Live Sync Active'}
            </span>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#071126] px-3 py-2">
            <span className="block text-[#7d8db0] uppercase font-bold text-[10px]">
              Signing Key Lock
            </span>
            <span
              className={`font-extrabold ${
                status.certPinningConfigured ? 'text-emerald-300' : 'text-amber-200'
              }`}
            >
              {status.certPinningConfigured
                ? `${status.officialCertCount} Official Key${status.officialCertCount === 1 ? '' : 's'}`
                : 'Not Pinned Yet'}
            </span>
          </div>
        </div>
      ) : null}

      {/* URL Input & Options */}
      <div className="rounded-xl border border-[#1a3466] bg-[#071024] p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <div className="sm:col-span-3">
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              New APK Download URL (HTTPS only)
            </span>
            <div className="flex gap-2">
              <input
                type="url"
                className="ag-input font-mono text-xs flex-1"
                value={apkUrl}
                onChange={(e) => {
                  setApkUrl(e.target.value);
                  setVerifyInfo(null);
                }}
                placeholder="https://github.com/owner/repo/releases/download/.../AG-BATTLE.apk"
                disabled={publishing}
              />
              <button
                type="button"
                disabled={verifying || publishing || !apkUrl.trim()}
                onClick={() => void handleVerifyUrl()}
                className="ag-btn sm ghost shrink-0"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>{verifying ? 'Checking...' : 'Check URL'}</span>
              </button>
            </div>
          </div>
          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              Update Type
            </span>
            <select
              className="ag-input text-xs"
              value={releaseType}
              onChange={(e) => setReleaseType(e.target.value as ApkReleaseType)}
              disabled={publishing}
            >
              <option value="release">New Release</option>
              <option value="bugfix">Bug Fix Update</option>
              <option value="security">Security Patch</option>
            </select>
          </div>
        </div>

        {verifyInfo ? (
          <div
            className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
              verifyInfo.ok
                ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-200'
                : 'border-red-500/40 bg-red-950/35 text-red-200'
            }`}
          >
            {verifyInfo.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{verifyInfo.message}</span>
          </div>
        ) : null}

        <div>
          <span className="ag-lbl" style={{ marginTop: 0 }}>
            What&apos;s New / Bug Fixes (Optional — shown on website &amp; in-app dialog)
          </span>
          <textarea
            rows={2}
            className="ag-input text-xs"
            value={releaseNotes}
            onChange={(e) => setReleaseNotes(e.target.value)}
            placeholder="e.g. Fixed login crash, improved tournament lobby speed, updated push alerts..."
            disabled={publishing}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2 font-bold text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={forceUpdate}
                onChange={(e) => setForceUpdate(e.target.checked)}
                disabled={publishing}
              />
              <span>Force Update</span>
            </label>
            <label className="inline-flex items-center gap-2 font-bold text-white cursor-pointer">
              <input
                type="checkbox"
                checked={notifyUsers}
                onChange={(e) => setNotifyUsers(e.target.checked)}
                disabled={publishing}
              />
              <span>Notify Existing Users</span>
            </label>
            <select
              className="rounded-lg border border-[#22417d] bg-[#0b1836] px-2.5 py-1 text-[11px] font-bold text-sky-200"
              value={publishMode}
              onChange={(e) => setPublishMode(e.target.value as 'direct' | 'github_actions')}
              disabled={publishing}
            >
              <option value="direct">Pipeline: Server Verify &amp; Vault</option>
              <option value="github_actions">Pipeline: GitHub Actions (aapt2 + apksigner)</option>
            </select>
          </div>

          <button
            type="button"
            disabled={publishing || !apkUrl.trim()}
            onClick={() => void handleAutoPublish()}
            className="ag-btn sm"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{publishing ? 'Processing APK...' : 'Validate, Verify & Auto-Publish'}</span>
          </button>
        </div>

        {/* Active Job Step Log */}
        {activeJob ? (
          <div className="rounded-xl border border-[#1d3970] bg-[#050c1d] p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-extrabold text-white uppercase tracking-wider">
                Live Pipeline Status
              </span>
              <span
                className={`rounded-md border px-2 py-0.5 text-[10px] font-extrabold uppercase ${getJobStatusBadgeClass(
                  activeJob.status
                )}`}
              >
                {activeJob.status.replace('_', ' ')}
              </span>
            </div>
            <div className="space-y-1.5">
              {(activeJob.steps || []).map((st, idx) => (
                <div key={`${st.step}_${idx}`} className="flex items-start gap-2 text-[11px]">
                  {st.status === 'done' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  ) : st.status === 'failed' ? (
                    <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5 animate-spin" />
                  )}
                  <span className="text-[#cbd5e1]">
                    <strong className="uppercase text-[10px] text-white mr-1.5">{st.step}</strong>
                    {st.detail}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* Publishing History Log */}
      <div className="space-y-2">
        <h4 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
          <History className="w-3.5 h-3.5 text-[#38bdf8]" />
          <span>Update &amp; Publishing Job History ({mergedJobs.length})</span>
        </h4>
        {mergedJobs.length === 0 ? (
          <p className="text-xs text-[#94a3b8] rounded-xl border border-[#1a2f5c] bg-[#071024] p-3">
            No automated publishing or rollback jobs recorded yet.
          </p>
        ) : (
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {mergedJobs.map((job) => (
              <div
                key={job.id}
                className="rounded-xl border border-[#1a2f5c] bg-[#071024] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-extrabold uppercase ${getJobStatusBadgeClass(
                        job.status
                      )}`}
                    >
                      {job.status.replace('_', ' ')}
                    </span>
                    <span className="font-bold text-white">
                      {job.action === 'rollback'
                        ? 'Rollback'
                        : job.action === 'github_actions_publish'
                        ? 'GitHub Actions'
                        : job.releaseType === 'bugfix'
                        ? 'Bug Fix Publish'
                        : job.releaseType === 'security'
                        ? 'Security Publish'
                        : 'Auto-Publish'}
                    </span>
                    {job.versionName ? (
                      <span className="font-mono text-[#38bdf8] font-bold">
                        v{job.versionName}
                        {job.versionCode ? ` (#${job.versionCode})` : ''}
                      </span>
                    ) : null}
                    {job.sizeBytes ? (
                      <span className="font-mono text-[#94a3b8]">
                        {formatApkSizeLabel(job.sizeBytes)}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-[#94a3b8] truncate">
                    {formatApkReleaseDateTime(job.createdAtMs)}
                    {job.sha256 ? ` · SHA-256 ${job.sha256.slice(0, 12)}...` : ''}
                    {job.errorMessage ? ` · ${job.errorMessage}` : ''}
                  </p>
                </div>
                {job.githubReleaseUrl ? (
                  <a
                    href={job.githubReleaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ag-btn sm ghost"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Release</span>
                  </a>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

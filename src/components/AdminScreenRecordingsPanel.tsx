import {
  Camera,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  HardDrive,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UploadCloud,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auth } from '../firebase';
import {
  AdminActorMeta,
  deleteScreenRecordingRecord,
  logRecordingAdminAction,
} from '../services/adminManagementService';
import {
  fetchRecordingMediaBlob,
  fetchRecordingVaultStats,
  getRecordingTypeLabel,
  RecordingVaultStats,
} from '../services/screenRecordingService';
import {
  MonitoringRecordingType,
  ScreenRecordingRecord,
  ScreenRecordingStatus,
  UserProfile,
} from '../types/ag';

interface AdminScreenRecordingsPanelProps {
  recordings: ScreenRecordingRecord[];
  players: UserProfile[];
  canDelete: boolean;
  actor: AdminActorMeta;
  onInspectUser?: (user: UserProfile) => void;
  requestReauth: (label: string, onConfirmed: () => Promise<void>) => void;
  showToast: (msg: string) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(rem).padStart(2, '0')}s`;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

function statusBadgeClass(status: ScreenRecordingStatus): string {
  if (status === 'Saved') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  if (status === 'Recording') return 'bg-red-500/15 text-red-300 border-red-500/40';
  if (status === 'Uploading') return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
  if (status === 'Failed') return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
  return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
}

function recordingTypeBadgeClass(type?: MonitoringRecordingType): string {
  if (type === 'front_camera') return 'bg-violet-500/15 text-violet-300 border-violet-500/40';
  if (type === 'back_camera') return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40';
  return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
}

function normalizeRecType(rec: ScreenRecordingRecord): MonitoringRecordingType {
  if (rec.recordingType === 'front_camera' || rec.recordingType === 'back_camera') {
    return rec.recordingType;
  }
  return 'screen';
}

function formatCaptureSource(source?: ScreenRecordingRecord['captureSource']): string {
  switch (source) {
    case 'android_mediaprojection':
      return 'Android MediaProjection';
    case 'web_camera':
      return 'Live Camera Recorder';
    case 'manual_upload':
      return 'Uploaded Clip';
    default:
      return 'Screen Capture';
  }
}

export function AdminScreenRecordingsPanel({
  recordings,
  players,
  canDelete,
  actor,
  onInspectUser,
  requestReauth,
  showToast,
}: AdminScreenRecordingsPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ScreenRecordingStatus>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | MonitoringRecordingType>('all');
  const [dateFilter, setDateFilter] = useState('');
  const [showEnabledUsers, setShowEnabledUsers] = useState(true);

  const [vaultStats, setVaultStats] = useState<RecordingVaultStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  const [playerModal, setPlayerModal] = useState<{
    rec: ScreenRecordingRecord;
    blobUrl: string | null;
    loading: boolean;
    error: string | null;
    isPlaying: boolean;
  } | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const loadVaultStats = useCallback(async () => {
    setLoadingStats(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;
      const stats = await fetchRecordingVaultStats(idToken);
      setVaultStats(stats);
    } catch {
      // Non-blocking fallback to Firestore-calculated size
    } finally {
      setLoadingStats(false);
    }
  }, []);

  useEffect(() => {
    void loadVaultStats();
  }, [loadVaultStats, recordings.length]);

  useEffect(() => {
    return () => {
      if (playerModal?.blobUrl) {
        URL.revokeObjectURL(playerModal.blobUrl);
      }
    };
  }, [playerModal?.blobUrl]);

  const counts = useMemo(() => {
    const res = {
      Recording: 0,
      Uploading: 0,
      Saved: 0,
      Failed: 0,
      Stopped: 0,
      screen: 0,
      front_camera: 0,
      back_camera: 0,
      totalBytes: 0,
    };
    recordings.forEach((r) => {
      if (r.status in res) {
        res[r.status] += 1;
      }
      const rt = normalizeRecType(r);
      res[rt] += 1;
      if (r.status === 'Saved') {
        res.totalBytes += Number(r.sizeBytes || 0);
      }
    });
    return res;
  }, [recordings]);

  const recordingsByUserCount = useMemo(() => {
    const map = new Map<string, number>();
    recordings.forEach((r) => {
      map.set(r.userId, (map.get(r.userId) || 0) + 1);
    });
    return map;
  }, [recordings]);

  const monitoringUsers = useMemo(() => {
    const playerMap = new Map<string, UserProfile>();
    players.forEach((p) => playerMap.set(p.uid, p));

    const result: Array<{
      uid: string;
      username: string;
      email: string;
      sharingEnabled: boolean;
      sessionActive: boolean;
      cameraType: string;
      sharingStatus: string;
      recordingsCount: number;
      profile?: UserProfile;
    }> = [];

    const seen = new Set<string>();
    players.forEach((p) => {
      const recCount = recordingsByUserCount.get(p.uid) || 0;
      if (p.cameraSharingEnabled || p.cameraSessionActive || recCount > 0) {
        seen.add(p.uid);
        result.push({
          uid: p.uid,
          username: p.username || p.ign || p.name || 'Player',
          email: p.email || '',
          sharingEnabled: Boolean(p.cameraSharingEnabled),
          sessionActive: Boolean(p.cameraSessionActive),
          cameraType: p.cameraType || 'front',
          sharingStatus: p.cameraSharingStatus || 'Sharing Stopped',
          recordingsCount: recCount,
          profile: p,
        });
      }
    });

    // Include users who have recordings even if not currently in the loaded players slice
    recordings.forEach((r) => {
      if (!seen.has(r.userId)) {
        seen.add(r.userId);
        result.push({
          uid: r.userId,
          username: r.username || 'Player',
          email: r.userEmail || '',
          sharingEnabled: true,
          sessionActive: r.status === 'Recording',
          cameraType: normalizeRecType(r),
          sharingStatus: r.status === 'Recording' ? 'Sharing Active' : 'Sharing Stopped',
          recordingsCount: recordingsByUserCount.get(r.userId) || 1,
          profile: playerMap.get(r.userId),
        });
      }
    });

    return result.sort((a, b) => {
      if (a.sessionActive !== b.sessionActive) return a.sessionActive ? -1 : 1;
      return b.recordingsCount - a.recordingsCount;
    });
  }, [players, recordings, recordingsByUserCount]);

  const filteredRecordings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recordings.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (typeFilter !== 'all' && normalizeRecType(r) !== typeFilter) return false;
      if (dateFilter) {
        const dt = new Date(r.startedAtMs || r.createdAt?.toMillis?.() || 0);
        const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
          dt.getDate()
        ).padStart(2, '0')}`;
        if (iso !== dateFilter) return false;
      }
      if (q) {
        const matched = [
          r.id,
          r.userId,
          r.username,
          r.userEmail,
          r.matchId,
          r.matchTitle,
          r.roomId,
          getRecordingTypeLabel(normalizeRecType(r)),
        ].some((f) => String(f || '').toLowerCase().includes(q));
        if (!matched) return false;
      }
      return true;
    });
  }, [recordings, statusFilter, typeFilter, dateFilter, searchQuery]);

  const closePreview = () => {
    if (playerModal?.blobUrl) {
      URL.revokeObjectURL(playerModal.blobUrl);
    }
    setPlayerModal(null);
  };

  const handleOpenPlayer = async (rec: ScreenRecordingRecord) => {
    if (!rec.storagePath || rec.status !== 'Saved') {
      showToast('Video file is not finalized for playback yet.');
      return;
    }
    if (playerModal?.blobUrl) {
      URL.revokeObjectURL(playerModal.blobUrl);
    }
    setPlayerModal({ rec, blobUrl: null, loading: true, error: null, isPlaying: false });
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Admin session expired. Sign in again.');
      const blob = await fetchRecordingMediaBlob(rec, idToken);
      const blobUrl = URL.createObjectURL(blob);
      setPlayerModal({ rec, blobUrl, loading: false, error: null, isPlaying: true });
      void logRecordingAdminAction(rec, 'Played Recording', actor);
    } catch (err) {
      setPlayerModal({
        rec,
        blobUrl: null,
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to stream recording securely.',
        isPlaying: false,
      });
    }
  };

  const togglePlayPause = () => {
    const vid = videoElRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  };

  const handleDownload = async (rec: ScreenRecordingRecord) => {
    if (!rec.storagePath || rec.status !== 'Saved') {
      showToast('Recording is not saved yet.');
      return;
    }
    setDownloadingId(rec.id);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Admin session expired. Sign in again.');
      const blob = await fetchRecordingMediaBlob(rec, idToken);
      const url = URL.createObjectURL(blob);
      const ext = (rec.mimeType || '').includes('mp4') ? 'mp4' : 'webm';
      const typeSlug = normalizeRecType(rec);
      const safeName = `${(rec.username || rec.userId).replace(/[^a-zA-Z0-9_-]/g, '_')}_${typeSlug}_${rec.id}.${ext}`;
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      a.click();
      URL.revokeObjectURL(url);
      void logRecordingAdminAction(rec, 'Downloaded Recording', actor);
      showToast(`Downloaded ${safeName}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to download recording');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDelete = (rec: ScreenRecordingRecord) => {
    if (!canDelete) {
      showToast('Your role does not have recording deletion permission.');
      return;
    }
    requestReauth(`Delete monitoring recording ${rec.id} (${rec.username})`, async () => {
      await deleteScreenRecordingRecord(rec, actor);
      if (playerModal?.rec.id === rec.id) closePreview();
      void loadVaultStats();
      showToast('Recording permanently deleted from User Monitoring Storage & audited.');
    });
  };

  const usedBytes = vaultStats ? vaultStats.totalBytes : counts.totalBytes;
  const maxQuotaBytes = vaultStats?.maxQuotaBytes || 2 * 1024 * 1024 * 1024;
  const usagePct = Math.min(100, Math.round((usedBytes / Math.max(1, maxQuotaBytes)) * 100));

  return (
    <main className="space-y-4">
      {/* Header & Secure Vault Storage Usage */}
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/35 text-[#38bdf8] flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-base font-black tracking-wide text-white uppercase">
                USER MONITORING STORAGE
              </h2>
              <p className="text-xs text-[#94a3b8]">
                Authorized gameplay screen, front-camera &amp; back-camera recordings. Strictly admin-restricted with full audit logging.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={loadingStats}
            onClick={() => void loadVaultStats()}
            className="ag-btn sm ghost"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStats ? 'animate-spin' : ''}`} />
            <span>Refresh Vault</span>
          </button>
        </div>

        {/* Storage Meter */}
        <div className="rounded-xl border border-[#1a2c54] bg-[#081024] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-200">
              Secure Cloud Vault Usage:{' '}
              <span className="font-mono text-[#38bdf8]">{formatBytes(usedBytes)}</span> /{' '}
              <span className="font-mono text-slate-400">{formatBytes(maxQuotaBytes)}</span>
            </span>
            <span className="text-[11px] font-mono text-[#94a3b8]">
              {usagePct}% used · {vaultStats?.totalFiles ?? counts.Saved} vault files
              {vaultStats?.pendingChunkSessions
                ? ` · ${vaultStats.pendingChunkSessions} chunked upload(s) in progress`
                : ''}
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                usagePct >= 85 ? 'bg-rose-500' : usagePct >= 65 ? 'bg-amber-400' : 'bg-[#1ea1ff]'
              }`}
              style={{ width: `${Math.max(2, usagePct)}%` }}
            />
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
            <div className="rounded-lg bg-[#0d1936] border border-[#1d315c] px-2.5 py-1.5 flex items-center justify-between gap-1">
              <span className="text-sky-300 font-bold flex items-center gap-1">
                <Monitor className="w-3 h-3" /> Screen
              </span>
              <span className="font-mono text-slate-200">{counts.screen}</span>
            </div>
            <div className="rounded-lg bg-[#0d1936] border border-[#1d315c] px-2.5 py-1.5 flex items-center justify-between gap-1">
              <span className="text-violet-300 font-bold flex items-center gap-1">
                <Camera className="w-3 h-3" /> Front Cam
              </span>
              <span className="font-mono text-slate-200">{counts.front_camera}</span>
            </div>
            <div className="rounded-lg bg-[#0d1936] border border-[#1d315c] px-2.5 py-1.5 flex items-center justify-between gap-1">
              <span className="text-cyan-300 font-bold flex items-center gap-1">
                <Video className="w-3 h-3" /> Back Cam
              </span>
              <span className="font-mono text-slate-200">{counts.back_camera}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Status KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">Saved</p>
          <p className="text-2xl font-black text-emerald-400 mt-1 tabular-nums">{counts.Saved}</p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">Recording</p>
          <p className="text-2xl font-black text-red-400 mt-1 tabular-nums">{counts.Recording}</p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">Uploading</p>
          <p className="text-2xl font-black text-sky-400 mt-1 tabular-nums">{counts.Uploading}</p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">Stopped</p>
          <p className="text-2xl font-black text-amber-300 mt-1 tabular-nums">{counts.Stopped}</p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">Failed</p>
          <p className="text-2xl font-black text-rose-400 mt-1 tabular-nums">{counts.Failed}</p>
        </div>
      </div>

      {/* Authorized Monitoring-Enabled Users List */}
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowEnabledUsers((prev) => !prev)}
            className="flex items-center gap-2 text-left"
          >
            <Users className="w-4 h-4 text-[#38bdf8]" />
            <span className="text-sm font-extrabold text-white">
              Monitoring-Enabled Players ({monitoringUsers.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setShowEnabledUsers((prev) => !prev)}
            className="text-xs font-bold text-[#38bdf8] hover:underline"
          >
            {showEnabledUsers ? 'Hide List' : 'Show List'}
          </button>
        </div>

        {showEnabledUsers ? (
          monitoringUsers.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-60 overflow-y-auto pr-1">
              {monitoringUsers.map((u) => (
                <div
                  key={u.uid}
                  className="rounded-xl border border-[#1d315c] bg-[#081024] p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-extrabold text-white truncate">
                        {u.username}
                      </span>
                      {u.sessionActive ? (
                        <span className="px-1.5 py-0.5 rounded bg-red-600/90 text-[9px] font-black uppercase text-white">
                          LIVE
                        </span>
                      ) : u.sharingEnabled ? (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[9px] font-bold text-emerald-300">
                          Consent Enabled
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[10.5px] font-mono text-[#7d8db0] truncate mt-0.5">
                      UID: {u.uid} · {u.recordingsCount} clip(s)
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSearchQuery(u.uid)}
                      className="px-2.5 py-1 rounded-lg border border-[#243d73] bg-[#0d1936] hover:border-[#38bdf8] text-[10.5px] font-bold text-sky-300"
                    >
                      Filter
                    </button>
                    {onInspectUser && u.profile ? (
                      <button
                        type="button"
                        onClick={() => onInspectUser(u.profile!)}
                        className="p-1.5 rounded-lg border border-[#243d73] bg-[#0d1936] hover:border-[#38bdf8] text-slate-300"
                        title="Inspect Player Profile"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#7d8db0]">
              No players have enabled screen sharing or camera recording yet.
            </p>
          )
        ) : null}
      </div>

      {/* Search & Filter Toolbar */}
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-extrabold uppercase tracking-wider text-slate-200">
            Saved &amp; Active Recordings
          </p>
          <div className="flex items-center gap-2">
            {searchQuery || dateFilter || typeFilter !== 'all' || statusFilter !== 'all' ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setDateFilter('');
                  setTypeFilter('all');
                  setStatusFilter('all');
                }}
                className="text-[11px] font-bold text-sky-300 hover:underline"
              >
                Reset Filters
              </button>
            ) : null}
            <span className="text-xs font-mono text-[#7d8db0]">
              {filteredRecordings.length} / {recordings.length} shown
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#7d8db0] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className="ag-input pl-9 text-xs"
              style={{ marginTop: 0 }}
              placeholder="Search UID, username, email, match..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <input
            type="date"
            className="ag-input text-xs font-mono"
            style={{ marginTop: 0 }}
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
          />
          <select
            className="ag-input text-xs"
            style={{ marginTop: 0 }}
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
          >
            <option value="all">All Recording Types ({recordings.length})</option>
            <option value="screen">Gameplay Screen ({counts.screen})</option>
            <option value="front_camera">Front Camera ({counts.front_camera})</option>
            <option value="back_camera">Back Camera ({counts.back_camera})</option>
          </select>
          <select
            className="ag-input text-xs"
            style={{ marginTop: 0 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          >
            <option value="all">All Upload Statuses ({recordings.length})</option>
            <option value="Saved">Saved ({counts.Saved})</option>
            <option value="Recording">Recording ({counts.Recording})</option>
            <option value="Uploading">Uploading ({counts.Uploading})</option>
            <option value="Stopped">Stopped ({counts.Stopped})</option>
            <option value="Failed">Failed ({counts.Failed})</option>
          </select>
        </div>
      </div>

      {/* Recordings List */}
      <div className="space-y-2.5">
        {filteredRecordings.length > 0 ? (
          filteredRecordings.map((r) => {
            const canStream = Boolean(r.storagePath && r.status === 'Saved');
            const recType = normalizeRecType(r);
            const recTypeLabel = getRecordingTypeLabel(recType);
            const startLabel = r.startedAtMs ? new Date(r.startedAtMs).toLocaleString('en-IN') : '—';
            const endLabel = r.endedAtMs ? new Date(r.endedAtMs).toLocaleTimeString('en-IN') : null;
            const chunkInfo =
              r.chunksTotal && r.chunksTotal > 0
                ? `${r.chunksUploaded ?? 0}/${r.chunksTotal} chunks`
                : null;

            return (
              <div
                key={r.id}
                className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-extrabold text-white">{r.username}</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-extrabold uppercase inline-flex items-center gap-1 ${recordingTypeBadgeClass(
                        recType
                      )}`}
                    >
                      {recType === 'front_camera' ? (
                        <Camera className="w-3 h-3" />
                      ) : recType === 'back_camera' ? (
                        <Video className="w-3 h-3" />
                      ) : (
                        <Monitor className="w-3 h-3" />
                      )}
                      {recTypeLabel}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-extrabold uppercase inline-flex items-center gap-1 ${statusBadgeClass(
                        r.status
                      )}`}
                    >
                      {r.status === 'Saved' ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : r.status === 'Uploading' ? (
                        <UploadCloud className="w-3 h-3" />
                      ) : r.status === 'Failed' ? (
                        <ShieldAlert className="w-3 h-3" />
                      ) : (
                        <Clock className="w-3 h-3" />
                      )}
                      {r.status}
                      {r.status === 'Uploading' && chunkInfo ? ` (${chunkInfo})` : ''}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-800/90 text-[10px] font-semibold text-slate-300">
                      {formatCaptureSource(r.captureSource)}
                    </span>
                    {r.matchTitle ? (
                      <span className="px-2 py-0.5 rounded bg-[#152447] text-[10px] font-bold text-sky-300">
                        {r.matchTitle}
                      </span>
                    ) : null}
                    {r.roomId ? (
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300">
                        Room: {r.roomId}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs font-mono text-[#94a3b8] truncate">
                    UID: {r.userId} · {r.userEmail} {r.matchId ? `· Match: ${r.matchId}` : ''}
                  </p>
                  <p className="text-[11px] font-mono text-[#cbd5e1]">
                    Start: {startLabel}
                    {endLabel ? ` → End: ${endLabel}` : ''} · Duration:{' '}
                    {formatDuration(r.durationSec ?? 0)} · Size: {formatBytes(r.sizeBytes ?? 0)}
                    {chunkInfo ? ` · ${chunkInfo}` : ''}
                  </p>
                  {r.errorNote ? (
                    <p className="text-[11px] text-amber-300 font-mono">{r.errorNote}</p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!canStream}
                    onClick={() => void handleOpenPlayer(r)}
                    className="ag-btn sm"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Play &amp; Review</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canStream || downloadingId === r.id}
                    onClick={() => void handleDownload(r)}
                    className="ag-btn sm ghost"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{downloadingId === r.id ? 'Downloading...' : 'Download'}</span>
                  </button>
                  {canDelete ? (
                    <button
                      type="button"
                      onClick={() => handleDelete(r)}
                      className="ag-btn sm bad"
                      title="Delete Recording (Permission Required)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })
        ) : (
          <div className="ag-card text-center py-8 text-xs text-[#7d8db0]">
            No recordings in User Monitoring Storage match the current search or filters.
          </div>
        )}
      </div>

      {/* Secure Authenticated Video Review Modal */}
      {playerModal ? (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) closePreview();
          }}
        >
          <div className="w-full max-w-3xl rounded-2xl border border-[#22396e] bg-[#0b142b] p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-extrabold text-white truncate">
                    {playerModal.rec.username} ·{' '}
                    {getRecordingTypeLabel(normalizeRecType(playerModal.rec))}
                  </h3>
                  {playerModal.rec.matchTitle ? (
                    <span className="px-2 py-0.5 rounded bg-[#152447] text-[10px] font-bold text-sky-300">
                      {playerModal.rec.matchTitle}
                    </span>
                  ) : null}
                </div>
                <p className="text-[11px] font-mono text-[#94a3b8] truncate">
                  UID: {playerModal.rec.userId} ·{' '}
                  {new Date(playerModal.rec.startedAtMs).toLocaleString('en-IN')} ·{' '}
                  {formatDuration(playerModal.rec.durationSec ?? 0)} ·{' '}
                  {formatBytes(playerModal.rec.sizeBytes ?? 0)}
                </p>
              </div>
              <button
                type="button"
                onClick={closePreview}
                className="w-8 h-8 rounded-lg bg-[#111f42] text-slate-300 flex items-center justify-center shrink-0"
                aria-label="Close recording player"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl overflow-hidden bg-black border border-[#1d315c] min-h-[260px] flex items-center justify-center">
              {playerModal.loading ? (
                <p className="text-xs text-[#94a3b8]">
                  Loading authenticated stream from User Monitoring Storage...
                </p>
              ) : playerModal.error ? (
                <p className="text-xs text-rose-300 px-4 text-center">{playerModal.error}</p>
              ) : playerModal.blobUrl ? (
                <video
                  ref={videoElRef}
                  src={playerModal.blobUrl}
                  controls
                  autoPlay
                  playsInline
                  onPlay={() =>
                    setPlayerModal((prev) => (prev ? { ...prev, isPlaying: true } : prev))
                  }
                  onPause={() =>
                    setPlayerModal((prev) => (prev ? { ...prev, isPlaying: false } : prev))
                  }
                  className="w-full max-h-[68vh] bg-black"
                />
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7d8db0]">
              <span className="font-mono">
                {playerModal.rec.userEmail} · Source:{' '}
                {formatCaptureSource(playerModal.rec.captureSource)}
              </span>
              <div className="flex flex-wrap gap-2">
                {playerModal.blobUrl ? (
                  <button type="button" onClick={togglePlayPause} className="ag-btn sm">
                    {playerModal.isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Play</span>
                      </>
                    )}
                  </button>
                ) : null}
                {playerModal.rec.status === 'Saved' ? (
                  <button
                    type="button"
                    onClick={() => void handleDownload(playerModal.rec)}
                    className="ag-btn sm ghost"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Secure Download</span>
                  </button>
                ) : null}
                {canDelete ? (
                  <button
                    type="button"
                    onClick={() => handleDelete(playerModal.rec)}
                    className="ag-btn sm bad"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

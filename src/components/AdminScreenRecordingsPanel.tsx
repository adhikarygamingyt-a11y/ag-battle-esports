import {
  CheckCircle2,
  Clock,
  Download,
  Film,
  Play,
  Search,
  ShieldAlert,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { auth } from '../firebase';
import {
  AdminActorMeta,
  deleteScreenRecordingRecord,
  logRecordingAdminAction,
} from '../services/adminManagementService';
import { fetchRecordingMediaBlob } from '../services/screenRecordingService';
import { ScreenRecordingRecord, ScreenRecordingStatus } from '../types/ag';

interface AdminScreenRecordingsPanelProps {
  recordings: ScreenRecordingRecord[];
  canDelete: boolean;
  actor: AdminActorMeta;
  requestReauth: (label: string, onConfirmed: () => Promise<void>) => void;
  showToast: (msg: string) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

function statusBadgeClass(status: ScreenRecordingStatus): string {
  if (status === 'Saved') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  if (status === 'Recording') return 'bg-red-500/15 text-red-300 border-red-500/40';
  if (status === 'Uploading') return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
  if (status === 'Failed') return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
  return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
}

export function AdminScreenRecordingsPanel({
  recordings,
  canDelete,
  actor,
  requestReauth,
  showToast,
}: AdminScreenRecordingsPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ScreenRecordingStatus>('all');
  const [dateFilter, setDateFilter] = useState('');

  const [playerModal, setPlayerModal] = useState<{
    rec: ScreenRecordingRecord;
    blobUrl: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (playerModal?.blobUrl) {
        URL.revokeObjectURL(playerModal.blobUrl);
      }
    };
  }, [playerModal?.blobUrl]);

  const counts = useMemo(() => {
    const res = { Recording: 0, Uploading: 0, Saved: 0, Failed: 0, Stopped: 0 };
    recordings.forEach((r) => {
      if (r.status in res) {
        res[r.status] += 1;
      }
    });
    return res;
  }, [recordings]);

  const filteredRecordings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recordings.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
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
        ].some((f) => String(f || '').toLowerCase().includes(q));
        if (!matched) return false;
      }
      return true;
    });
  }, [recordings, statusFilter, dateFilter, searchQuery]);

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
    setPlayerModal({ rec, blobUrl: null, loading: true, error: null });
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Admin session expired. Sign in again.');
      const blob = await fetchRecordingMediaBlob(rec, idToken);
      const blobUrl = URL.createObjectURL(blob);
      setPlayerModal({ rec, blobUrl, loading: false, error: null });
      void logRecordingAdminAction(rec, 'Played Recording', actor);
    } catch (err) {
      setPlayerModal({
        rec,
        blobUrl: null,
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to stream recording securely.',
      });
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
      const safeName = `${(rec.username || rec.userId).replace(/[^a-zA-Z0-9_-]/g, '_')}_${rec.id}.${ext}`;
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
    requestReauth(`Delete screen recording ${rec.id} (${rec.username})`, async () => {
      await deleteScreenRecordingRecord(rec, actor);
      if (playerModal?.rec.id === rec.id) closePreview();
      showToast('Screen recording permanently deleted & audited.');
    });
  };

  return (
    <main className="space-y-4">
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

      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Film className="w-5 h-5 text-[#38bdf8]" />
            <div>
              <h2 className="text-base font-extrabold text-white">Screen Recording History</h2>
              <p className="text-xs text-[#94a3b8]">
                Authorized fair-play screen captures linked to player UID, Match ID &amp; Room ID. All reviews, downloads, and deletions are audit-logged.
              </p>
            </div>
          </div>
          <span className="text-xs font-mono text-[#7d8db0]">
            {filteredRecordings.length} / {recordings.length} shown
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#7d8db0] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className="ag-input pl-9 text-xs"
              style={{ marginTop: 0 }}
              placeholder="Search UID, email, username, match ID, room ID..."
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
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          >
            <option value="all">All Statuses ({recordings.length})</option>
            <option value="Saved">Saved ({counts.Saved})</option>
            <option value="Recording">Recording ({counts.Recording})</option>
            <option value="Uploading">Uploading ({counts.Uploading})</option>
            <option value="Stopped">Stopped ({counts.Stopped})</option>
            <option value="Failed">Failed ({counts.Failed})</option>
          </select>
        </div>
      </div>

      <div className="space-y-2.5">
        {filteredRecordings.length > 0 ? (
          filteredRecordings.map((r) => {
            const canStream = Boolean(r.storagePath && r.status === 'Saved');
            return (
              <div
                key={r.id}
                className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-extrabold text-white">{r.username}</span>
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
                    {r.userEmail} · UID: {r.userId} {r.matchId ? `· Match ID: ${r.matchId}` : ''}
                  </p>
                  <p className="text-[11px] font-mono text-[#cbd5e1]">
                    Started: {new Date(r.startedAtMs).toLocaleString('en-IN')} · Duration:{' '}
                    {formatDuration(r.durationSec ?? 0)} · Size: {formatBytes(r.sizeBytes ?? 0)} · Vault:{' '}
                    {r.storageProvider === 'firebase_storage' ? 'Firebase Storage' : r.storageProvider === 'server_vault' ? 'Encrypted Server Vault' : 'Pending'}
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
            No screen recordings match the current search or filters.
          </div>
        )}
      </div>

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
                <h3 className="text-sm font-extrabold text-white truncate">
                  {playerModal.rec.username} · {playerModal.rec.matchTitle || 'Fair-Play Screen Capture'}
                </h3>
                <p className="text-[11px] font-mono text-[#94a3b8] truncate">
                  {playerModal.rec.id} · {formatDuration(playerModal.rec.durationSec ?? 0)} ·{' '}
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
                <p className="text-xs text-[#94a3b8]">Decrypting &amp; buffering recording...</p>
              ) : playerModal.error ? (
                <p className="text-xs text-rose-300 px-4 text-center">{playerModal.error}</p>
              ) : playerModal.blobUrl ? (
                <video
                  src={playerModal.blobUrl}
                  controls
                  autoPlay
                  playsInline
                  className="w-full max-h-[68vh] bg-black"
                />
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7d8db0]">
              <span className="font-mono">
                User: {playerModal.rec.userEmail} ({playerModal.rec.userId})
              </span>
              <div className="flex gap-2">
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

import { User } from 'firebase/auth';
import {
  Camera,
  LayoutGrid,
  List,
  Mail,
  Maximize2,
  Monitor,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  User as UserIcon,
  Video,
  VideoOff,
  WifiOff,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdminViewerPeerState,
  CameraAdminViewerClient,
  CameraSessionSummary,
  fetchAdminCameraSessions,
} from '../services/cameraStreamService';
import { AdminSafeUser, CameraFacingType, CameraSharingStatus } from '../types/ag';
import { formatRelativeTimeAgo } from '../utils/imageUtils';

interface AdminCameraPreviewPanelProps {
  fbUser: User;
  players: AdminSafeUser[];
  onInspectUser: (user: AdminSafeUser) => void;
  showToast: (msg: string) => void;
}

type StatusFilter = 'all' | CameraSharingStatus;

interface MergedCameraRow {
  uid: string;
  username: string;
  fullName: string;
  email: string;
  sharingStatus: CameraSharingStatus;
  cameraType: CameraFacingType | null;
  streamConnectionStatus: 'Connected' | 'Connecting' | 'Disconnected';
  isLiveStreamAvailable: boolean;
  lastConnectedAtMs: number;
  playerRecord?: AdminSafeUser;
}

const ONLINE_WINDOW_MS = 120_000;

function formatTimestampMs(ms?: number | null): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return 'Never connected';
  return new Date(ms).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getCameraStatusStyle(status: CameraSharingStatus): string {
  switch (status) {
    case 'Sharing Active':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
    case 'Permission Denied':
      return 'bg-red-500/15 text-red-300 border-red-500/40';
    case 'Device Offline':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    case 'Stream Disconnected':
      return 'bg-orange-500/15 text-orange-300 border-orange-500/40';
    default:
      return 'bg-slate-700/40 text-slate-300 border-slate-600/50';
  }
}

function LiveStreamVideo({
  stream,
  className,
}: {
  stream: MediaStream;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={className}
    />
  );
}

export function AdminCameraPreviewPanel({
  fbUser,
  players,
  onInspectUser,
  showToast,
}: AdminCameraPreviewPanelProps) {
  const [sessionsMap, setSessionsMap] = useState<Record<string, CameraSessionSummary>>({});
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [peerStates, setPeerStates] = useState<Record<string, AdminViewerPeerState>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [showAllPlayers, setShowAllPlayers] = useState(false);
  const [expandedUid, setExpandedUid] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [refreshing, setRefreshing] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const viewerClientRef = useRef<CameraAdminViewerClient | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const syncInitialHttpSessions = useCallback(
    async (manual = false) => {
      setRefreshing(true);
      try {
        const token = await fbUser.getIdToken();
        const data = await fetchAdminCameraSessions(token);
        setSessionsMap((prev) => {
          const next = { ...prev };
          data.sessions.forEach((s) => {
            next[s.uid] = s;
          });
          return next;
        });
        setViewerError(null);
      } catch (err) {
        if (manual) {
          const msg = err instanceof Error ? err.message : 'Unable to refresh camera sessions';
          setViewerError(msg);
          showToast(msg);
        }
      } finally {
        setRefreshing(false);
      }
    },
    [fbUser, showToast]
  );

  // Authenticated Admin WebRTC Viewer Connection
  useEffect(() => {
    let cancelled = false;
    const client = new CameraAdminViewerClient({
      onInitialSessions: (list) => {
        if (cancelled) return;
        const map: Record<string, CameraSessionSummary> = {};
        list.forEach((s) => {
          map[s.uid] = s;
        });
        setSessionsMap(map);
        setViewerError(null);
      },
      onSessionUpdate: (session) => {
        if (cancelled) return;
        setSessionsMap((prev) => ({
          ...prev,
          [session.uid]: session,
        }));
      },
      onRemoteStream: (uid, stream) => {
        if (cancelled) return;
        setRemoteStreams((prev) => {
          const next = { ...prev };
          if (stream) {
            next[uid] = stream;
          } else {
            delete next[uid];
          }
          return next;
        });
      },
      onPeerStateChange: (uid, state) => {
        if (cancelled) return;
        setPeerStates((prev) => ({
          ...prev,
          [uid]: state,
        }));
      },
      onConnectionError: (msg) => {
        if (!cancelled) {
          setViewerError(msg);
        }
      },
    });

    viewerClientRef.current = client;
    void client.connect((forceRefresh) => fbUser.getIdToken(Boolean(forceRefresh))).catch(() => {});
    void syncInitialHttpSessions();

    return () => {
      cancelled = true;
      client.disconnect();
      viewerClientRef.current = null;
      setRemoteStreams({});
      setPeerStates({});
    };
  }, [fbUser, syncInitialHttpSessions]);

  // Automatically watch active live publishers & unwatch inactive ones
  useEffect(() => {
    const client = viewerClientRef.current;
    if (!client) return;
    Object.values(sessionsMap).forEach((s) => {
      if (s.active && s.sharingStatus === 'Sharing Active') {
        client.watch(s.uid);
      } else {
        client.unwatch(s.uid);
      }
    });
  }, [sessionsMap]);

  const mergedRows = useMemo<MergedCameraRow[]>(() => {
    const playerByUid = new Map<string, AdminSafeUser>();
    players.forEach((p) => playerByUid.set(p.uid, p));

    const uids = new Set<string>(Object.keys(sessionsMap));
    players.forEach((p) => {
      const hasCameraHistory = Boolean(
        p.cameraSharingEnabled ||
          p.cameraSessionActive ||
          p.cameraSharingStatus ||
          p.cameraConsentGranted ||
          p.cameraLastConnectedAtMs ||
          p.cameraLastActiveAtMs
      );
      if (showAllPlayers || hasCameraHistory) {
        uids.add(p.uid);
      }
    });

    const rows: MergedCameraRow[] = [];
    uids.forEach((uid) => {
      const liveSession = sessionsMap[uid];
      const player = playerByUid.get(uid);
      const isPlayerOnline = Boolean(
        player &&
          player.sessionStatus === 'online' &&
          player.lastSeenMs &&
          nowMs - player.lastSeenMs <= ONLINE_WINDOW_MS
      );

      let sharingStatus: CameraSharingStatus = 'Sharing Stopped';
      if (liveSession) {
        sharingStatus = liveSession.sharingStatus;
      } else if (player?.cameraSharingStatus) {
        sharingStatus = player.cameraSharingStatus;
      } else if (player?.cameraSessionActive) {
        sharingStatus = 'Stream Disconnected';
      } else {
        sharingStatus = 'Sharing Stopped';
      }

      // Never claim live active if user device went offline or signaling server does not hold an active stream
      if (sharingStatus === 'Sharing Active' && !liveSession?.active) {
        sharingStatus = isPlayerOnline ? 'Stream Disconnected' : 'Device Offline';
      } else if (
        sharingStatus === 'Sharing Stopped' &&
        player?.cameraSharingEnabled &&
        player &&
        !isPlayerOnline &&
        !liveSession?.active
      ) {
        sharingStatus = 'Device Offline';
      }

      const peerState = peerStates[uid];
      const streamObj = remoteStreams[uid];
      const isLiveStreamAvailable = Boolean(
        liveSession?.active &&
          sharingStatus === 'Sharing Active' &&
          streamObj &&
          streamObj.getVideoTracks().some((t) => t.readyState === 'live')
      );

      const streamConnectionStatus: 'Connected' | 'Connecting' | 'Disconnected' =
        isLiveStreamAvailable
          ? 'Connected'
          : liveSession?.active && sharingStatus === 'Sharing Active'
          ? peerState === 'connecting'
            ? 'Connecting'
            : liveSession.connectionStatus
          : 'Disconnected';

      const lastConnectedAtMs = Math.max(
        liveSession?.lastConnectedAtMs || 0,
        player?.cameraLastConnectedAtMs || 0,
        player?.cameraLastActiveAtMs || 0
      );

      rows.push({
        uid,
        username:
          liveSession?.username ||
          player?.username ||
          player?.ign ||
          player?.name ||
          'Player',
        fullName: player?.name || liveSession?.username || 'Player',
        email: player?.email || '',
        sharingStatus,
        cameraType: liveSession?.cameraType || player?.cameraType || null,
        streamConnectionStatus,
        isLiveStreamAvailable,
        lastConnectedAtMs,
        playerRecord: player,
      });
    });

    const rank: Record<CameraSharingStatus, number> = {
      'Sharing Active': 0,
      'Stream Disconnected': 1,
      'Device Offline': 2,
      'Permission Denied': 3,
      'Sharing Stopped': 4,
    };

    return rows.sort((a, b) => {
      const rDiff = rank[a.sharingStatus] - rank[b.sharingStatus];
      if (rDiff !== 0) return rDiff;
      return b.lastConnectedAtMs - a.lastConnectedAtMs;
    });
  }, [sessionsMap, players, showAllPlayers, peerStates, remoteStreams, nowMs]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mergedRows.filter((row) => {
      if (statusFilter !== 'all' && row.sharingStatus !== statusFilter) return false;
      if (q) {
        const hit = [row.uid, row.username, row.fullName, row.email]
          .filter(Boolean)
          .some((v) => v.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [mergedRows, searchQuery, statusFilter]);

  const stats = useMemo(() => {
    let active = 0;
    let offline = 0;
    let denied = 0;
    let disconnected = 0;
    mergedRows.forEach((r) => {
      if (r.sharingStatus === 'Sharing Active') active += 1;
      else if (r.sharingStatus === 'Device Offline') offline += 1;
      else if (r.sharingStatus === 'Permission Denied') denied += 1;
      else if (r.sharingStatus === 'Stream Disconnected') disconnected += 1;
    });
    return {
      total: mergedRows.length,
      active,
      offline,
      denied,
      disconnected,
    };
  }, [mergedRows]);

  const expandedRow = useMemo(
    () => mergedRows.find((r) => r.uid === expandedUid) || null,
    [mergedRows, expandedUid]
  );

  const filterChips: StatusFilter[] = [
    'all',
    'Sharing Active',
    'Sharing Stopped',
    'Device Offline',
    'Permission Denied',
    'Stream Disconnected',
  ];

  return (
    <main className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">
            Live Sharing Active
          </p>
          <p className="text-2xl font-extrabold text-emerald-400 mt-1 tabular-nums">
            {stats.active}
          </p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">
            Tracked Camera Users
          </p>
          <p className="text-2xl font-extrabold text-white mt-1 tabular-nums">
            {stats.total}
          </p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">
            Offline / Disconnected
          </p>
          <p className="text-2xl font-extrabold text-amber-400 mt-1 tabular-nums">
            {stats.offline + stats.disconnected}
          </p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">
            Permission Denied
          </p>
          <p className="text-2xl font-extrabold text-red-400 mt-1 tabular-nums">
            {stats.denied}
          </p>
        </div>
      </div>

      {/* Controls & Privacy Guarantee */}
      <div className="ag-card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="ag-h2 mb-0 flex items-center gap-2">
              <Camera className="w-4 h-4 text-[#38bdf8]" />
              <span>Camera &amp; Screen Preview (Fair-Play Sharing)</span>
            </h2>
            <p className="text-xs text-[#94a3b8] mt-1 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>
                Encrypted peer-to-peer previews only appear when a user explicitly enables and starts camera or screen sharing. No footage is recorded or stored.
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#1f3363] bg-[#081024] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`h-7 px-2.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                  viewMode === 'list' ? 'bg-[#2563eb] text-white' : 'text-[#94a3b8] hover:text-white'
                }`}
                title="Line-by-line list view"
              >
                <List className="w-3.5 h-3.5" />
                <span>List</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`h-7 px-2.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                  viewMode === 'grid' ? 'bg-[#2563eb] text-white' : 'text-[#94a3b8] hover:text-white'
                }`}
                title="Grid card view"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Cards</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowAllPlayers((prev) => !prev)}
              className="ag-btn sm ghost"
            >
              {showAllPlayers ? 'Camera Users Only' : 'Show All Players'}
            </button>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void syncInitialHttpSessions(true)}
              className="ag-btn sm"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {viewerError ? (
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
            {viewerError}
          </div>
        ) : null}

        <div className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#7d8db0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              className="ag-input pl-9 mb-0"
              placeholder="Search by Username, User ID, Name, or Email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-1.5 items-center">
            {filterChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setStatusFilter(chip)}
                className={`px-2.5 h-8 rounded-lg text-[11px] font-bold border transition-colors ${
                  statusFilter === chip
                    ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                    : 'bg-[#081024] border-[#1f3363] text-[#94a3b8] hover:text-white'
                }`}
              >
                {chip === 'all' ? 'All' : chip}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Line-by-line List View or Cards Grid */}
      {filteredRows.length > 0 ? (
        viewMode === 'list' ? (
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b142b] overflow-hidden divide-y divide-[#182952] shadow-lg">
            {filteredRows.map((row) => {
              const stream = remoteStreams[row.uid];
              const showVideo = row.isLiveStreamAvailable && stream;

              return (
                <div
                  key={row.uid}
                  className="p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center gap-3.5 hover:bg-[#0f1c3b]/70 transition-colors"
                >
                  {/* Small Live Thumbnail */}
                  <button
                    type="button"
                    onClick={() => setExpandedUid(row.uid)}
                    className="relative w-full md:w-44 aspect-video rounded-xl bg-[#050a18] border border-[#182952] overflow-hidden shrink-0 group text-left"
                    title={showVideo ? 'Click for enlarged live preview' : 'Click to view camera details'}
                  >
                    {showVideo ? (
                      <>
                        <LiveStreamVideo
                          stream={stream}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded bg-red-600/95 text-[9.5px] font-black uppercase tracking-wider text-white flex items-center gap-1 shadow">
                          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                          <span>LIVE</span>
                        </span>
                        <span className="absolute bottom-1.5 right-1.5 w-6 h-6 rounded-md bg-black/75 border border-white/15 text-white flex items-center justify-center opacity-90 group-hover:opacity-100">
                          <Maximize2 className="w-3 h-3" />
                        </span>
                      </>
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center px-2 text-center gap-1">
                        {row.sharingStatus === 'Device Offline' ? (
                          <WifiOff className="w-5 h-5 text-amber-400" />
                        ) : row.sharingStatus === 'Sharing Active' ? (
                          <Video className="w-5 h-5 text-sky-400" />
                        ) : (
                          <VideoOff className="w-5 h-5 text-slate-500" />
                        )}
                        <span className="text-[10.5px] font-bold text-slate-300">
                          {row.sharingStatus}
                        </span>
                      </div>
                    )}
                  </button>

                  {/* User Email, Name, UID & Camera Details */}
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-extrabold text-white truncate">
                        {row.username}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-extrabold whitespace-nowrap ${getCameraStatusStyle(
                          row.sharingStatus
                        )}`}
                      >
                        {row.sharingStatus}
                      </span>
                      <span
                        className={`text-[11px] font-bold ${
                          row.streamConnectionStatus === 'Connected'
                            ? 'text-emerald-400'
                            : row.streamConnectionStatus === 'Connecting'
                            ? 'text-sky-400'
                            : 'text-slate-400'
                        }`}
                      >
                        · {row.streamConnectionStatus}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[#38bdf8] break-all">
                        <Mail className="w-3.5 h-3.5 shrink-0" />
                        <span>{row.email || 'Email unavailable'}</span>
                      </span>
                      <span className="font-mono text-[11px] text-[#7d8db0]">
                        ID: {row.uid}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#94a3b8]">
                      <span className="inline-flex items-center gap-1">
                        {row.cameraType === 'screen' ? (
                          <Monitor className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Smartphone className="w-3 h-3 text-[#38bdf8]" />
                        )}
                        <span>
                          Source:{' '}
                          <strong className="text-slate-200">
                            {row.cameraType === 'screen'
                              ? 'Screen Share (Fair-Play)'
                              : row.cameraType === 'back'
                              ? 'Back Camera'
                              : row.cameraType === 'front'
                              ? 'Front Camera'
                              : 'Not Set'}
                          </strong>
                        </span>
                      </span>
                      <span>
                        Last connected:{' '}
                        <span className="font-mono text-slate-200">
                          {row.lastConnectedAtMs
                            ? `${formatRelativeTimeAgo(row.lastConnectedAtMs, nowMs)} (${formatTimestampMs(
                                row.lastConnectedAtMs
                              )})`
                            : 'Never'}
                        </span>
                      </span>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setExpandedUid(row.uid)}
                      className="h-9 px-3 rounded-lg border border-[#243b6e] bg-[#101c3d] hover:bg-[#162754] text-xs font-bold text-white flex items-center gap-1.5"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>{showVideo ? 'Enlarge Preview' : 'Details'}</span>
                    </button>
                    {row.playerRecord ? (
                      <button
                        type="button"
                        onClick={() => onInspectUser(row.playerRecord!)}
                        className="h-9 px-3 rounded-lg border border-[#243b6e] bg-[#081024] hover:bg-[#111e40] text-xs font-bold text-[#38bdf8] flex items-center gap-1.5"
                        title="Open full user profile"
                      >
                        <UserIcon className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Profile</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredRows.map((row) => {
              const stream = remoteStreams[row.uid];
              const showVideo = row.isLiveStreamAvailable && stream;

              return (
                <div
                  key={row.uid}
                  className="rounded-2xl border border-[#1d315c] bg-[#0b142b] overflow-hidden flex flex-col shadow-lg"
                >
                  {/* Small Preview Thumbnail */}
                  <button
                    type="button"
                    onClick={() => setExpandedUid(row.uid)}
                    className="relative aspect-video w-full bg-[#050a18] border-b border-[#182952] overflow-hidden group text-left"
                    title={showVideo ? 'Click for enlarged live preview' : 'Click to view camera details'}
                  >
                    {showVideo ? (
                      <>
                        <LiveStreamVideo
                          stream={stream}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-red-600/95 text-[10px] font-black uppercase tracking-wider text-white flex items-center gap-1.5 shadow">
                          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                          <span>LIVE</span>
                        </span>
                        <span className="absolute bottom-2 right-2 w-7 h-7 rounded-lg bg-black/75 border border-white/15 text-white flex items-center justify-center opacity-90 group-hover:opacity-100">
                          <Maximize2 className="w-3.5 h-3.5" />
                        </span>
                      </>
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center px-3 text-center gap-1.5">
                        {row.sharingStatus === 'Device Offline' ? (
                          <WifiOff className="w-6 h-6 text-amber-400" />
                        ) : row.sharingStatus === 'Sharing Active' ? (
                          <Video className="w-6 h-6 text-sky-400" />
                        ) : (
                          <VideoOff className="w-6 h-6 text-slate-500" />
                        )}
                        <span className="text-[11px] font-bold text-slate-300">
                          {row.sharingStatus === 'Sharing Active'
                            ? 'Connecting WebRTC Preview...'
                            : row.sharingStatus}
                        </span>
                        <span className="text-[10px] text-[#7d8db0]">
                          {row.sharingStatus === 'Sharing Active'
                            ? 'Authorized encrypted stream'
                            : 'No active camera stream'}
                        </span>
                      </div>
                    )}
                  </button>

                  {/* Card Metadata */}
                  <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-sm font-extrabold text-white truncate">
                            {row.username}
                          </h3>
                          <p className="text-[11px] font-mono text-[#38bdf8] truncate">
                            {row.email || 'Email unavailable'}
                          </p>
                          <p className="text-[10.5px] font-mono text-[#7d8db0] truncate">
                            ID: {row.uid}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-extrabold whitespace-nowrap shrink-0 ${getCameraStatusStyle(
                            row.sharingStatus
                          )}`}
                        >
                          {row.sharingStatus}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                        <div className="rounded-lg bg-[#081024] border border-[#182952] px-2.5 py-1.5">
                          <p className="text-[9.5px] uppercase tracking-wider text-[#7d8db0] font-bold">
                            Feed Type
                          </p>
                          <p className="font-bold text-white mt-0.5 flex items-center gap-1">
                            {row.cameraType === 'screen' ? (
                              <Monitor className="w-3 h-3 text-emerald-400 shrink-0" />
                            ) : (
                              <Smartphone className="w-3 h-3 text-[#38bdf8] shrink-0" />
                            )}
                            <span>
                              {row.cameraType === 'screen'
                                ? 'Screen Share'
                                : row.cameraType === 'back'
                                ? 'Back Cam'
                                : row.cameraType === 'front'
                                ? 'Front Cam'
                                : 'Not Set'}
                            </span>
                          </p>
                        </div>
                        <div className="rounded-lg bg-[#081024] border border-[#182952] px-2.5 py-1.5">
                          <p className="text-[9.5px] uppercase tracking-wider text-[#7d8db0] font-bold">
                            Stream Status
                          </p>
                          <p
                            className={`font-bold mt-0.5 ${
                              row.streamConnectionStatus === 'Connected'
                                ? 'text-emerald-400'
                                : row.streamConnectionStatus === 'Connecting'
                                ? 'text-sky-400'
                                : 'text-slate-400'
                            }`}
                          >
                            {row.streamConnectionStatus}
                          </p>
                        </div>
                      </div>

                      <div className="text-[10.5px] text-[#94a3b8] pt-0.5">
                        <span className="text-[#7d8db0] font-semibold">Last connected: </span>
                        <span className="font-mono text-slate-200">
                          {row.lastConnectedAtMs
                            ? `${formatRelativeTimeAgo(row.lastConnectedAtMs, nowMs)} (${formatTimestampMs(
                                row.lastConnectedAtMs
                              )})`
                            : 'Never'}
                        </span>
                      </div>
                    </div>

                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setExpandedUid(row.uid)}
                        className="flex-1 h-8 rounded-lg border border-[#243b6e] bg-[#101c3d] hover:bg-[#162754] text-[11px] font-bold text-white flex items-center justify-center gap-1.5"
                      >
                        <Maximize2 className="w-3 h-3" />
                        <span>{showVideo ? 'Enlarge Preview' : 'View Details'}</span>
                      </button>
                      {row.playerRecord ? (
                        <button
                          type="button"
                          onClick={() => onInspectUser(row.playerRecord!)}
                          className="h-8 px-2.5 rounded-lg border border-[#243b6e] bg-[#081024] hover:bg-[#111e40] text-[11px] font-bold text-[#38bdf8] flex items-center justify-center"
                          title="Open full user profile"
                        >
                          <UserIcon className="w-3.5 h-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        <div className="ag-card text-center py-10 space-y-2">
          <Camera className="w-8 h-8 text-[#475569] mx-auto" />
          <p className="text-sm font-bold text-white">No camera sharing sessions yet</p>
          <p className="text-xs text-[#94a3b8] max-w-md mx-auto">
            Live camera previews appear here only when players explicitly enable camera sharing and start sharing from their Account settings.
          </p>
        </div>
      )}

      {/* Enlarged Live Preview Modal */}
      {expandedRow ? (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setExpandedUid(null);
          }}
        >
          <div className="w-full max-w-2xl rounded-2xl border border-[#22396e] bg-[#0b142b] overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-[#182952] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-white truncate">
                  {expandedRow.username} · Camera Preview
                </h3>
                <p className="text-[11px] font-mono text-[#38bdf8] truncate">
                  {expandedRow.email ? `${expandedRow.email} · ` : ''}User ID: {expandedRow.uid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpandedUid(null)}
                className="w-8 h-8 rounded-lg bg-[#122047] text-slate-300 hover:text-white flex items-center justify-center"
                aria-label="Close enlarged camera preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-black aspect-video w-full relative flex items-center justify-center">
              {expandedRow.isLiveStreamAvailable && remoteStreams[expandedRow.uid] ? (
                <>
                  <LiveStreamVideo
                    stream={remoteStreams[expandedRow.uid]}
                    className="w-full h-full object-contain"
                  />
                  <span className="absolute top-3 left-3 px-2.5 py-1 rounded bg-red-600/95 text-[11px] font-black uppercase tracking-wider text-white flex items-center gap-1.5 shadow">
                    <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                    <span>
                      LIVE ·{' '}
                      {expandedRow.cameraType === 'screen'
                        ? 'Screen Share (Fair-Play)'
                        : expandedRow.cameraType === 'back'
                        ? 'Back Camera'
                        : 'Front Camera'}
                    </span>
                  </span>
                </>
              ) : (
                <div className="text-center p-6 space-y-2">
                  {expandedRow.sharingStatus === 'Device Offline' ? (
                    <WifiOff className="w-10 h-10 text-amber-400 mx-auto" />
                  ) : (
                    <VideoOff className="w-10 h-10 text-slate-500 mx-auto" />
                  )}
                  <p className="text-sm font-bold text-white">{expandedRow.sharingStatus}</p>
                  <p className="text-xs text-[#94a3b8]">
                    {expandedRow.sharingStatus === 'Sharing Active'
                      ? 'Waiting for encrypted WebRTC video track...'
                      : 'User is not currently sharing a live camera or screen stream.'}
                  </p>
                </div>
              )}
            </div>

            <div className="p-4 bg-[#081024] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  Sharing Status
                </p>
                <p className="font-bold text-white mt-0.5">{expandedRow.sharingStatus}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  Feed Type
                </p>
                <p className="font-bold text-white mt-0.5">
                  {expandedRow.cameraType === 'screen'
                    ? 'Screen Share (Fair-Play)'
                    : expandedRow.cameraType === 'back'
                    ? 'Back Camera'
                    : expandedRow.cameraType === 'front'
                    ? 'Front Camera'
                    : 'Not Set'}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  Stream Connection
                </p>
                <p className="font-bold text-white mt-0.5">
                  {expandedRow.streamConnectionStatus}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  Last Connected
                </p>
                <p className="font-mono text-[11px] text-slate-200 mt-0.5">
                  {formatTimestampMs(expandedRow.lastConnectedAtMs)}
                </p>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-[#182952] flex items-center justify-between gap-2 bg-[#0b142b]">
              {expandedRow.playerRecord ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = expandedRow.playerRecord!;
                    setExpandedUid(null);
                    onInspectUser(target);
                  }}
                  className="ag-btn sm ghost"
                >
                  <UserIcon className="w-3.5 h-3.5" />
                  <span>Open User Profile</span>
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setExpandedUid(null)}
                className="ag-btn sm"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

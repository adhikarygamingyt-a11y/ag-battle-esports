import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  User,
} from 'firebase/auth';
import {
  AlertTriangle,
  Bell,
  Camera,
  CheckCircle2,
  Clock,
  Coins,
  Download,
  Edit3,
  EyeOff,
  FileText,
  Lock,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { auth, DEFAULT_LOGO_URL, googleProvider, isOwnerEmail } from '../firebase';
import {
  ADMIN_PERMISSION_GROUPS,
  ADMIN_PERMISSION_LABELS,
  ADMIN_VIEW_OPTIONS,
  AdminActorMeta,
  AdminPermission,
  ALL_ADMIN_PERMISSIONS,
  deleteAppNotification,
  ESPORTS_NOTIFICATION_PRESETS,
  exportAdminLogsCsv,
  exportCoinLedgerCsv,
  JUNIOR_MOD_DEFAULT_RESTRICTED_VIEWS,
  removeAdminGrant,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  ROLE_PERMISSIONS,
  sendTargetedNotification,
  upsertAdminGrant,
} from '../services/adminManagementService';
import { formatAuthError } from '../services/agBattleService';
import {
  deliverLocalOsNotification,
  fetchPushDiagnostics,
  fetchServerPushStats,
  PushDiagnosticsResponse,
  requestPushPermission,
  ServerPushStatsResponse,
  triggerDueScheduledPushes,
} from '../services/pushNotificationService';
import {
  AdminActivityLog,
  AdminGrant,
  AdminLogCategory,
  AdminRole,
  AdminSafeUser,
  AppNotification,
  CoinTransaction,
  LoginActivityLog,
  NotificationCategory,
  PublicSettings,
  SupportTicket,
  Tournament,
  UserActivityEvent,
  UserSessionRecord,
  UserProfile,
} from '../types/ag';
import { formatFirestoreTime, formatRelativeTimeAgo } from '../utils/imageUtils';
import { AdminSupportWorkspace } from './AdminSupportWorkspace';

/* ==================== 1. LOGIN & ACTIVITY TRACKING VIEW ==================== */

export function LoginActivityView({
  loginLogs,
  onReconcileLoginCounts,
  showToast,
}: {
  loginLogs: LoginActivityLog[];
  onReconcileLoginCounts?: () => Promise<{ scanned: number; updated: number }>;
  showToast?: (msg: string) => void;
}) {
  const [dateFilter, setDateFilter] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'failed' | 'suspicious'>('all');
  const [reconciling, setReconciling] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const filtered = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return loginLogs.filter((l) => {
      if (statusFilter === 'success' && l.status !== 'success') return false;
      if (statusFilter === 'failed' && l.status !== 'failed') return false;
      if (statusFilter === 'suspicious' && !l.suspicious) return false;
      if (dateFilter && l.createdAt) {
        const dt = l.createdAt.toDate();
        const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
          dt.getDate()
        ).padStart(2, '0')}`;
        if (iso !== dateFilter) return false;
      }
      if (q) {
        const match = [
          l.userId,
          l.username,
          l.email,
          l.phoneNumber,
          l.ipAddress,
          l.geoCity,
          l.geoCountry,
          l.deviceModel,
          l.browserName,
          l.deviceSignature,
          l.approxRegion,
        ].some((f) => String(f || '').toLowerCase().includes(q));
        if (!match) return false;
      }
      return true;
    });
  }, [loginLogs, statusFilter, dateFilter, userSearch]);

  const handleReconcile = async () => {
    if (!onReconcileLoginCounts) return;
    setReconciling(true);
    try {
      const res = await onReconcileLoginCounts();
      showToast?.(
        res.updated > 0
          ? `Verified ${res.scanned} login logs and fixed ${res.updated} user count(s).`
          : `All user login counts already match ${res.scanned} verified login logs.`
      );
    } finally {
      setReconciling(false);
    }
  };

  return (
    <main className="space-y-4">
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-white">User Login &amp; Device Activity</h2>
            <p className="text-xs text-[#94a3b8]">
              Monitor verified login &amp; logout events, auth method, phone/email, IP/geo, device model, and multi-device alerts.
            </p>
          </div>
          {onReconcileLoginCounts ? (
            <button
              type="button"
              disabled={reconciling}
              onClick={() => void handleReconcile()}
              className="ag-btn sm ghost shrink-0"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{reconciling ? 'Verifying...' : 'Verify & Repair Login Counts'}</span>
            </button>
          ) : null}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#7d8db0] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className="ag-input pl-9 text-xs"
              style={{ marginTop: 0 }}
              placeholder="Filter UID, username, email, phone, IP, city..."
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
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
            <option value="all">All Events ({loginLogs.length})</option>
            <option value="success">Successful Logins</option>
            <option value="failed">Failed / Blocked Attempts</option>
            <option value="suspicious">Suspicious / Multi-Device</option>
          </select>
        </div>
      </div>

      <div className="space-y-2.5">
        {filtered.length > 0 ? (
          filtered.map((l) => (
            <div
              key={l.id}
              className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-extrabold text-white">{l.username}</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                      l.status === 'success'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-red-500/15 text-red-300'
                    }`}
                  >
                    {l.status}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#152447] text-[10px] font-bold uppercase text-sky-300">
                    {l.method}
                  </span>
                  {l.eventType ? (
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] font-bold uppercase text-slate-300">
                      {l.eventType}
                    </span>
                  ) : null}
                  {l.suspicious ? (
                    <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-extrabold inline-flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      Multi-Device / Suspicious
                    </span>
                  ) : null}
                </div>
                <p className="text-xs text-[#94a3b8] font-mono truncate">
                  {l.email} {l.phoneNumber ? `· Phone: ${l.phoneNumber}` : ''} · UID: {l.userId}
                </p>
                <p className="text-[11px] text-[#cbd5e1] font-mono">
                  <Smartphone className="w-3 h-3 inline mr-1 text-[#38bdf8]" />
                  {l.deviceModel || l.deviceType} · {l.osName} · {l.browserName || 'Browser'} · v{l.appVersion}
                </p>
                <p className="text-[11px] text-[#7d8db0] font-mono">
                  IP: {l.ipAddress || '—'} · {[l.geoCity, l.geoState, l.geoCountry].filter(Boolean).join(', ') || l.approxRegion || 'Unknown'} {l.isp ? `· ISP: ${l.isp}` : ''}
                </p>
                {l.note ? <p className="text-[11px] text-[#7d8db0]">{l.note}</p> : null}
              </div>

              <div className="text-right font-mono text-xs shrink-0">
                {l.createdAt?.toMillis ? (
                  <div className="text-[11px] font-bold text-[#38bdf8]">
                    {formatRelativeTimeAgo(l.createdAt.toMillis(), nowMs)}
                  </div>
                ) : null}
                <div className="text-white font-bold">{formatFirestoreTime(l.createdAt)}</div>
                {l.logoutAtMs ? (
                  <div className="text-[11px] text-[#94a3b8] mt-0.5">
                    Logout: {new Date(l.logoutAtMs).toLocaleTimeString('en-IN')}
                  </div>
                ) : null}
                {l.sessionDurationSec !== undefined ? (
                  <div className="text-[11px] text-sky-300 mt-0.5">
                    Duration: {Math.floor(l.sessionDurationSec / 60)}m {l.sessionDurationSec % 60}s
                  </div>
                ) : null}
              </div>
            </div>
          ))
        ) : (
          <div className="ag-card text-center py-8 text-xs text-[#7d8db0]">
            No login activity records match these filters.
          </div>
        )}
      </div>
    </main>
  );
}

/* ==================== 1B. REAL-TIME USER MONITORING & ACTIVITY VIEW ==================== */

export function UserMonitoringView({
  players,
  userSessions,
  userActivityLogs,
  onInspectUser,
  onRevokeSessions,
  onOpenCameraPreview,
}: {
  players: AdminSafeUser[];
  userSessions: UserSessionRecord[];
  userActivityLogs: UserActivityEvent[];
  onInspectUser: (u: AdminSafeUser) => void;
  onRevokeSessions: (u: AdminSafeUser) => Promise<void>;
  onOpenCameraPreview?: () => void;
}) {
  const [search, setSearch] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const stats = useMemo(() => {
    let online = 0;
    let idle = 0;
    let offlineExpired = 0;
    let deactivatedDeleted = 0;
    players.forEach((p) => {
      if (p.accountStatus === 'deactivated' || p.accountStatus === 'deleted') {
        deactivatedDeleted += 1;
        return;
      }
      const fresh = Boolean(p.lastSeenMs && nowMs - p.lastSeenMs <= 90_000);
      if (fresh && p.sessionStatus === 'online') online += 1;
      else if (fresh && p.sessionStatus === 'idle') idle += 1;
      else offlineExpired += 1;
    });
    return { online, idle, offlineExpired, deactivatedDeleted };
  }, [players, nowMs]);

  const q = search.trim().toLowerCase();
  const filteredSessions = useMemo(
    () =>
      userSessions
        .filter((s) =>
          !q
            ? true
            : [s.userId, s.username, s.email, s.phoneNumber, s.ipAddress, s.geoCity, s.deviceModel].some(
                (v) => String(v || '').toLowerCase().includes(q)
              )
        )
        .slice(0, 60),
    [userSessions, q]
  );

  const filteredActivities = useMemo(
    () =>
      userActivityLogs
        .filter((a) =>
          !q
            ? true
            : [a.userId, a.username, a.email, a.title, a.details, a.ipAddress].some((v) =>
                String(v || '').toLowerCase().includes(q)
              )
        )
        .slice(0, 80),
    [userActivityLogs, q]
  );

  return (
    <main className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">Online Now</p>
          <p className="text-2xl font-black text-emerald-400 mt-1 tabular-nums">{stats.online}</p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">Background / Idle</p>
          <p className="text-2xl font-black text-amber-300 mt-1 tabular-nums">{stats.idle}</p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">Offline / Expired</p>
          <p className="text-2xl font-black text-slate-300 mt-1 tabular-nums">{stats.offlineExpired}</p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">Deactivated / Deleted</p>
          <p className="text-2xl font-black text-rose-400 mt-1 tabular-nums">{stats.deactivatedDeleted}</p>
        </div>
      </div>

      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#7d8db0] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            className="ag-input pl-9 text-xs"
            style={{ marginTop: 0 }}
            placeholder="Filter sessions & activity by UID, username, email, phone, IP, city, or event..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {onOpenCameraPreview ? (
          <button
            type="button"
            onClick={onOpenCameraPreview}
            className="ag-btn sm shrink-0"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Open Camera Preview</span>
          </button>
        ) : null}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-white">
            Active &amp; Recent Sessions ({filteredSessions.length})
          </h3>
          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
            {filteredSessions.length > 0 ? (
              filteredSessions.map((s) => {
                const matchedUser = players.find((p) => p.uid === s.userId);
                const fresh = nowMs - s.lastHeartbeatMs <= 90_000;
                const displayState =
                  s.status === 'logged_out' || s.status === 'revoked'
                    ? s.status.toUpperCase()
                    : fresh
                    ? s.status.toUpperCase()
                    : 'EXPIRED';
                return (
                  <div
                    key={s.id}
                    className="rounded-xl border border-[#1a2e5a] bg-[#081024] p-3 flex items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => matchedUser && onInspectUser(matchedUser)}
                          className="font-extrabold text-white hover:text-[#38bdf8] truncate"
                        >
                          {s.username}
                        </button>
                        <span
                          className={`px-2 py-0.5 rounded text-[9.5px] font-extrabold ${
                            displayState === 'ONLINE'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : displayState === 'IDLE'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {displayState}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-[#94a3b8] truncate">
                        {s.deviceModel || s.deviceType} · {s.osName} · {s.browserName}
                      </p>
                      <p className="text-[10.5px] font-mono text-[#7d8db0] truncate">
                        IP: {s.ipAddress || '—'} · {[s.geoCity, s.geoCountry].filter(Boolean).join(', ') || '—'}
                      </p>
                    </div>
                    {matchedUser && (displayState === 'ONLINE' || displayState === 'IDLE') ? (
                      <button
                        type="button"
                        onClick={() => void onRevokeSessions(matchedUser)}
                        className="ag-btn sm bad shrink-0"
                      >
                        Force Logout
                      </button>
                    ) : null}
                  </div>
                );
              })
            ) : (
              <p className="text-xs text-[#7d8db0]">No session telemetry recorded yet.</p>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-white">
            Live User Activity Feed ({filteredActivities.length})
          </h3>
          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
            {filteredActivities.length > 0 ? (
              filteredActivities.map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border border-[#1a2e5a] bg-[#081024] p-3 text-xs space-y-0.5"
                >
                    <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-white truncate">
                      {a.username} · <span className="text-[#38bdf8]">{a.title}</span>
                    </span>
                    <span className="text-[10px] font-mono text-[#7d8db0] shrink-0">
                      {formatRelativeTimeAgo(a.timestampMs, nowMs)} · {new Date(a.timestampMs).toLocaleTimeString('en-IN')}
                    </span>
                  </div>
                  <p className="text-[#cbd5e1]">{a.details}</p>
                </div>
              ))
            ) : (
              <p className="text-xs text-[#7d8db0]">No user activity events recorded yet.</p>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

/* ==================== 2. COIN MANAGEMENT & LEDGER VIEW ==================== */

export function CoinLedgerView({
  players,
  coinTransactions,
  onAdjustCoins,
  showToast,
}: {
  players: AdminSafeUser[];
  coinTransactions: CoinTransaction[];
  onAdjustCoins: (params: {
    targetUser: AdminSafeUser;
    mode: 'add' | 'deduct' | 'set' | 'bonus' | 'compensation' | 'fraud_remove';
    amount: number;
    adjustWinning: boolean;
    reason: string;
  }) => Promise<void>;
  showToast: (msg: string) => void;
}) {
  const [selectedUid, setSelectedUid] = useState('');
  const [mode, setMode] = useState<'add' | 'deduct' | 'set' | 'bonus' | 'compensation' | 'fraud_remove'>(
    'add'
  );
  const [amount, setAmount] = useState('50');
  const [adjustWinning, setAdjustWinning] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [txSearch, setTxSearch] = useState('');

  const selectedPlayer = useMemo(
    () => players.find((p) => p.uid === selectedUid) || null,
    [players, selectedUid]
  );

  const filteredTxs = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    if (!q) return coinTransactions;
    return coinTransactions.filter((t) =>
      [t.id, t.userId, t.username, t.userEmail, t.reason, t.adminEmail, t.type].some((f) =>
        String(f || '').toLowerCase().includes(q)
      )
    );
  }, [coinTransactions, txSearch]);

  const totalHeld = players.reduce((s, p) => s + (p.coins || 0), 0);
  const totalAdded = coinTransactions
    .filter((t) => t.delta > 0)
    .reduce((s, t) => s + t.delta, 0);
  const totalDeducted = coinTransactions
    .filter((t) => t.delta < 0)
    .reduce((s, t) => s + Math.abs(t.delta), 0);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!selectedPlayer) return showToast('Select a player first');
    setBusy(true);
    try {
      await onAdjustCoins({
        targetUser: selectedPlayer,
        mode,
        amount: Math.max(0, Math.floor(Number(amount) || 0)),
        adjustWinning,
        reason,
      });
      setReason('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">
            Total Coins Held
          </p>
          <p className="text-2xl font-black text-[#f5b727] mt-1 font-mono tabular-nums">
            {totalHeld.toLocaleString('en-IN')} 𝐀𝐆
          </p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">
            Ledger Credits Distributed
          </p>
          <p className="text-2xl font-black text-emerald-400 mt-1 font-mono tabular-nums">
            +{totalAdded.toLocaleString('en-IN')} 𝐀𝐆
          </p>
        </div>
        <div className="ag-card">
          <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">
            Ledger Debits &amp; Deductions
          </p>
          <p className="text-2xl font-black text-rose-400 mt-1 font-mono tabular-nums">
            -{totalDeducted.toLocaleString('en-IN')} 𝐀𝐆
          </p>
        </div>
      </div>

      <form onSubmit={handleApply} className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Coins className="w-4 h-4 text-[#f5b727]" />
          <h2 className="text-base font-extrabold text-white">Coin Wallet Adjustment Console</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              Select Player
            </span>
            <select
              className="ag-input"
              value={selectedUid}
              onChange={(e) => setSelectedUid(e.target.value)}
            >
              <option value="">Choose player...</option>
              {players.map((p) => (
                <option key={p.uid} value={p.uid}>
                  {p.ign || p.name} ({p.coins} 𝐀𝐆) · {p.email}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              Transaction Type
            </span>
            <select
              className="ag-input"
              value={mode}
              onChange={(e) => setMode(e.target.value as typeof mode)}
            >
              <option value="add">Add Coins (+)</option>
              <option value="deduct">Deduct Coins (-)</option>
              <option value="set">Set Custom Coin Amount (=)</option>
              <option value="bonus">Bonus Coins (+)</option>
              <option value="compensation">Compensation Coins (+)</option>
              <option value="fraud_remove">Remove Coins (Fraud/Banned) (-)</option>
            </select>
          </div>
          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              {mode === 'set' ? 'New Balance' : 'Coin Amount'}
            </span>
            <input
              type="number"
              min={0}
              className="ag-input font-mono"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
        </div>
        <div>
          <span className="ag-lbl" style={{ marginTop: 0 }}>
            Mandatory Reason / Audit Note
          </span>
          <input
            className="ag-input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason recorded permanently in coin ledger & admin audit log..."
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-[#cbd5e1] cursor-pointer">
            <input
              type="checkbox"
              checked={adjustWinning}
              onChange={(e) => setAdjustWinning(e.target.checked)}
              className="accent-[#38bdf8]"
            />
            <span>Also adjust Game Win Coins (withdrawable)</span>
          </label>
          <button type="submit" disabled={busy} className="ag-btn sm">
            {busy ? 'Executing...' : 'Process Coin Adjustment'}
          </button>
        </div>
      </form>

      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            className="ag-input flex-1 min-w-[220px] text-xs"
            style={{ marginTop: 0 }}
            placeholder="Search Tx ID, player IGN, UID, reason, or admin email..."
            value={txSearch}
            onChange={(e) => setTxSearch(e.target.value)}
          />
          <button
            type="button"
            onClick={() => {
              exportCoinLedgerCsv(filteredTxs);
              showToast('Coin ledger CSV exported');
            }}
            className="h-10 px-3.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-xs font-extrabold text-white inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>Export Ledger CSV</span>
          </button>
        </div>

        <div className="space-y-2">
          {filteredTxs.length > 0 ? (
            filteredTxs.map((tx) => (
              <div
                key={tx.id}
                className="rounded-xl border border-[#1a2b54] bg-[#070e22] p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-extrabold text-white">{tx.username}</span>
                    <span className="px-2 py-0.5 rounded bg-[#152447] text-[10px] font-extrabold uppercase text-sky-300">
                      {tx.type.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono text-[10.5px] text-[#7d8db0]">
                      Tx: {tx.id}
                    </span>
                  </div>
                  <p className="text-[#cbd5e1] mt-1">{tx.reason}</p>
                  <p className="text-[11px] text-[#94a3b8] font-mono">
                    Admin: {tx.adminEmail} ({tx.adminId.slice(0, 8)}...) ·{' '}
                    {formatFirestoreTime(tx.createdAt)}
                  </p>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <span
                    className={`text-sm font-black block ${
                      tx.delta >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {tx.delta >= 0 ? `+${tx.delta}` : tx.delta} 𝐀𝐆
                  </span>
                  <span className="text-[11px] text-[#7d8db0]">
                    {tx.prevBalance} → {tx.newBalance}
                  </span>
                </div>
              </div>
            ))
          ) : (
            <p className="text-xs text-[#7d8db0] py-4 text-center">No coin transactions yet.</p>
          )}
        </div>
      </div>
    </main>
  );
}

/* ==================== 3. SUPPORT TICKETS & CHEAT REPORTS VIEW ==================== */

export function SupportManagementView({
  tickets,
  players = [],
  adminsList = [],
  pubSet,
  actor,
  onInspectUser,
  showToast,
}: {
  tickets: SupportTicket[];
  players?: UserProfile[];
  adminsList?: AdminGrant[];
  pubSet?: PublicSettings;
  actor: AdminActorMeta;
  onInspectUser?: (uid: string) => void;
  showToast: (msg: string) => void;
}) {
  return (
    <AdminSupportWorkspace
      tickets={tickets}
      players={players}
      adminsList={adminsList}
      pubSet={pubSet}
      actor={actor}
      onInspectUser={onInspectUser}
      showToast={showToast}
    />
  );
}

/* ==================== 4. TARGETED PUSH NOTIFICATIONS VIEW ==================== */

export function NotificationsAdminView({
  pubSet,
  players,
  tournaments = [],
  notifications,
  actor,
  canDelete,
  showToast,
}: {
  pubSet: PublicSettings;
  players: AdminSafeUser[];
  tournaments?: Tournament[];
  notifications: AppNotification[];
  actor: AdminActorMeta;
  canDelete: boolean;
  showToast: (msg: string) => void;
}) {
  const [title, setTitle] = useState('Full Map Match Add Time 🚨');
  const [message, setMessage] = useState('2pm Add Match Time ‼️\nJaldi Se Jaldi Active Ho Jao 🚨');
  const [category, setCategory] = useState<NotificationCategory>('tournament');
  const [priority, setPriority] = useState<'normal' | 'urgent'>('normal');
  const [targetType, setTargetType] = useState<'all' | 'group' | 'user' | 'users' | 'tournament'>('all');
  const [targetGroup, setTargetGroup] = useState<'active' | 'verified' | 'participants'>('active');
  const [targetUserId, setTargetUserId] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [targetTournamentId, setTargetTournamentId] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [actionLabel, setActionLabel] = useState('');
  const [actionUrl, setActionUrl] = useState('');
  const [scheduleDatetime, setScheduleDatetime] = useState('');
  const [sending, setSending] = useState(false);
  const [processingScheduled, setProcessingScheduled] = useState(false);
  const [loadingStats, setLoadingStats] = useState(false);
  const [pushStats, setPushStats] = useState<ServerPushStatsResponse | null>(null);
  const [diagnostics, setDiagnostics] = useState<PushDiagnosticsResponse | null>(null);

  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;

  const refreshPushStats = async () => {
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (!token) return;
    setLoadingStats(true);
    try {
      const [stats, diag] = await Promise.all([
        fetchServerPushStats(token),
        fetchPushDiagnostics(token),
      ]);
      if (stats) setPushStats(stats);
      if (diag) setDiagnostics(diag);
    } finally {
      setLoadingStats(false);
    }
  };

  useEffect(() => {
    void refreshPushStats();
  }, [notifications.length]);

  const filteredPlayersForMulti = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    const list = q
      ? players.filter((p) =>
          `${p.ign || ''} ${p.name || ''} ${p.email || ''} ${p.ffuid || ''} ${p.uid || ''}`
            .toLowerCase()
            .includes(q)
        )
      : players;
    return list.slice(0, 60);
  }, [players, userSearch]);

  const toggleSelectedUser = (uid: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid].slice(0, 100)
    );
  };

  const kpis = useMemo(() => {
    const statsList = Object.values(pushStats?.statsById || {});
    let totalSent = 0;
    let totalFailed = 0;
    let scheduledCount = 0;
    statsList.forEach((s) => {
      totalSent += Number(s.sent) || 0;
      totalFailed += Number(s.failed) || 0;
      if (s.scheduled) scheduledCount += 1;
    });
    return {
      totalDispatched: notifications.length,
      fcmDelivered: totalSent,
      totalFailed,
      scheduledCount,
      fcmTokens: pushStats?.fcmTokenCount ?? 0,
      webPushSubs: pushStats?.webPushCount ?? 0,
    };
  }, [pushStats, notifications.length]);

  const deliveryErrors = useMemo(() => {
    const rows: {
      notifId: string;
      title: string;
      atMs: number;
      code: string;
      message: string;
    }[] = [];
    Object.values(pushStats?.statsById || {}).forEach((st) => {
      (st.errors || []).forEach((err) => {
        rows.push({
          notifId: st.notificationId || '',
          title: st.title || 'Push Notification',
          atMs: st.updatedAtMs || 0,
          code: err.code || 'unknown',
          message: err.message || 'Delivery failed',
        });
      });
    });
    return rows.sort((a, b) => b.atMs - a.atMs).slice(0, 20);
  }, [pushStats]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      const scheduledForMs = scheduleDatetime ? new Date(scheduleDatetime).getTime() : undefined;
      if (scheduledForMs && Number.isFinite(scheduledForMs) && scheduledForMs < Date.now() - 60_000) {
        showToast('Choose a future date/time to schedule, or leave blank to send now.');
        return;
      }
      const result = await sendTargetedNotification(
        {
          title,
          message,
          category,
          priority,
          targetType,
          targetGroup: targetType === 'group' ? targetGroup : undefined,
          targetUserId: targetType === 'user' ? targetUserId : undefined,
          targetUserIds: targetType === 'users' ? selectedUserIds : undefined,
          targetTournamentId: targetType === 'tournament' ? targetTournamentId : undefined,
          imageUrl: imageUrl.trim() || undefined,
          actionLabel: actionLabel.trim() || undefined,
          actionUrl: actionUrl.trim() || undefined,
          scheduledForMs: Number.isFinite(scheduledForMs) ? scheduledForMs : undefined,
        },
        actor
      );
      void refreshPushStats();
      if (result.scheduled) {
        showToast(
          `Scheduled push queued (${result.totalTargets ?? 0} device(s) targeted)`
        );
      } else if (typeof result.totalTargets === 'number') {
        showToast(
          result.totalTargets > 0
            ? `Push sent to ${result.sent ?? 0}/${result.totalTargets} device(s)${
                (result.failed || 0) > 0 ? ` · ${result.failed} failed` : ''
              } + inbox`
            : 'Saved to player inbox (0 subscribed push devices yet)'
        );
      } else {
        showToast('Push notification dispatched to players');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not dispatch notification');
    } finally {
      setSending(false);
    }
  };

  const handleProcessDueScheduled = async () => {
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (!token) return;
    setProcessingScheduled(true);
    try {
      const res = await triggerDueScheduledPushes(token);
      if (!res) {
        showToast('Could not check scheduled pushes right now.');
      } else if (res.processed > 0) {
        showToast(`Processed ${res.processed} due scheduled push notification(s)!`);
      } else {
        showToast(`No due scheduled notifications ready (${res.remainingScheduled ?? 0} pending).`);
      }
      await refreshPushStats();
    } finally {
      setProcessingScheduled(false);
    }
  };

  const handleTestOnDevice = async () => {
    const perm = await requestPushPermission();
    if (perm !== 'granted') {
      return showToast('Allow browser notifications to preview the OS notification drawer alert.');
    }
    const res = await deliverLocalOsNotification({
      title: title || pubSet.appName,
      body: message || 'Match update alert',
      icon: logoSrc,
      tag: `ag_test_${Date.now()}`,
      allowForeground: true,
    });
    if (res === 'shown') {
      showToast('OS Notification triggered — check your notification tray!');
    } else {
      showToast('Browser blocked notification preview in this iframe');
    }
  };

  return (
    <main className="space-y-4">
      {/* Firebase Project Mismatch / Diagnostics Warning Banner */}
      {diagnostics && diagnostics.projectMismatch ? (
        <div className="rounded-2xl border border-rose-500/50 bg-rose-950/40 p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="text-xs text-rose-100 space-y-1 min-w-0">
            <p className="font-extrabold text-rose-200">
              Firebase Project Mismatch Detected — Android Push Delivery Affected
            </p>
            <p className="text-rose-100/90 leading-relaxed">
              Web/Backend uses Firebase project{' '}
              <span className="font-mono font-bold text-white">
                {diagnostics.webFirebaseProjectId || 'unknown'}
              </span>{' '}
              (sender{' '}
              <span className="font-mono font-bold text-white">
                {diagnostics.webMessagingSenderId || 'unknown'}
              </span>
              ), while <span className="font-mono">android/app/google-services.json</span> is linked to{' '}
              <span className="font-mono font-bold text-white">
                {diagnostics.androidProjectId || 'unknown'}
              </span>{' '}
              (project number{' '}
              <span className="font-mono font-bold text-white">
                {diagnostics.androidProjectNumber || 'unknown'}
              </span>
              ). Replace <span className="font-mono">android/app/google-services.json</span> with the file downloaded from{' '}
              <span className="font-mono font-bold text-white">{diagnostics.webFirebaseProjectId}</span> and rebuild the APK.
            </p>
          </div>
        </div>
      ) : null}

      {/* Delivery KPI Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3">
          <p className="text-[10.5px] font-bold text-[#94a3b8]">Total Sent</p>
          <p className="text-lg font-black text-white mt-0.5 tabular-nums">{kpis.totalDispatched}</p>
        </div>
        <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3">
          <p className="text-[10.5px] font-bold text-[#94a3b8]">FCM Delivered</p>
          <p className="text-lg font-black text-emerald-400 mt-0.5 tabular-nums">{kpis.fcmDelivered}</p>
        </div>
        <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3">
          <p className="text-[10.5px] font-bold text-[#94a3b8]">Failed Deliveries</p>
          <p className="text-lg font-black text-rose-400 mt-0.5 tabular-nums">{kpis.totalFailed}</p>
        </div>
        <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3">
          <p className="text-[10.5px] font-bold text-[#94a3b8]">Active FCM Tokens</p>
          <p className="text-lg font-black text-sky-400 mt-0.5 tabular-nums">{kpis.fcmTokens}</p>
        </div>
        <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3">
          <p className="text-[10.5px] font-bold text-[#94a3b8]">Web Push Subs</p>
          <p className="text-lg font-black text-indigo-300 mt-0.5 tabular-nums">{kpis.webPushSubs}</p>
        </div>
        <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3">
          <p className="text-[10.5px] font-bold text-[#94a3b8]">Scheduled</p>
          <p className="text-lg font-black text-amber-300 mt-0.5 tabular-nums">{kpis.scheduledCount}</p>
        </div>
      </div>

      {/* Diagnostics Action Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1d315c] bg-[#081024] px-3.5 py-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            {diagnostics?.fcmConfigured ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span>
              FCM Admin SDK:{' '}
              <strong className={diagnostics?.fcmConfigured ? 'text-emerald-300' : 'text-amber-300'}>
                {diagnostics?.fcmConfigured ? 'Configured' : 'Env Required'}
              </strong>
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            {diagnostics?.vapidConfigured ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span>
              Web Push VAPID:{' '}
              <strong className={diagnostics?.vapidConfigured ? 'text-emerald-300' : 'text-amber-300'}>
                {diagnostics?.vapidConfigured ? 'Configured' : 'Env Required'}
              </strong>
            </span>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleProcessDueScheduled()}
            disabled={processingScheduled}
            className="h-8 px-3 rounded-lg bg-[#162752] hover:bg-[#1e346b] border border-[#2a4585] text-[11px] font-bold text-amber-200 inline-flex items-center gap-1.5"
          >
            <Clock className={`w-3.5 h-3.5 ${processingScheduled ? 'animate-spin' : ''}`} />
            <span>{processingScheduled ? 'Processing...' : 'Process Due Scheduled'}</span>
          </button>
          <button
            type="button"
            onClick={() => void refreshPushStats()}
            disabled={loadingStats}
            className="h-8 px-3 rounded-lg bg-[#0e1936] hover:bg-[#172852] border border-[#233b6e] text-[11px] font-bold text-sky-200 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStats ? 'animate-spin' : ''}`} />
            <span>Refresh Stats</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* Composer */}
        <form
          onSubmit={handleSend}
          className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3"
        >
          <div className="flex items-center gap-2">
            <Bell className="w-5 h-5 text-[#f5b727]" />
            <div>
              <h2 className="text-base font-extrabold text-white">Send Push Notification</h2>
              <p className="text-xs text-[#94a3b8]">
                Delivers real OS tray alerts + persistent Notification Center entries across devices
              </p>
            </div>
          </div>

          {/* Quick Esports Templates */}
          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              Quick Esports Templates
            </span>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {ESPORTS_NOTIFICATION_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setTitle(preset.title);
                    setMessage(preset.message);
                    setCategory(preset.category);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[#132248] hover:bg-[#1a2f63] border border-[#243d75] text-[11px] font-bold text-sky-200 transition-colors"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Category
              </span>
              <select
                className="ag-input"
                value={category}
                onChange={(e) => setCategory(e.target.value as NotificationCategory)}
              >
                <option value="tournament">Tournament</option>
                <option value="match_update">Match Update</option>
                <option value="payment">Payment / Wallet</option>
                <option value="coins">AG Coins / Reward</option>
                <option value="announcement">Admin Announcement</option>
                <option value="important">Important Update</option>
                <option value="push">Push Alert</option>
                <option value="reward">Bonus Drop</option>
                <option value="maintenance">Maintenance</option>
                <option value="app_update">App Update</option>
                <option value="personal">Individual Notice</option>
              </select>
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Priority
              </span>
              <select
                className="ag-input"
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'normal' | 'urgent')}
              >
                <option value="normal">Normal</option>
                <option value="urgent">Urgent (High Priority)</option>
              </select>
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Target Audience
              </span>
              <select
                className="ag-input"
                value={targetType}
                onChange={(e) => setTargetType(e.target.value as typeof targetType)}
              >
                <option value="all">All Registered Users</option>
                <option value="users">Selected Users (Multi)</option>
                <option value="user">Single Selected User</option>
                <option value="tournament">Tournament Participants</option>
                <option value="group">Specific User Group</option>
              </select>
            </div>
          </div>

          {targetType === 'group' ? (
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Select Target Group
              </span>
              <select
                className="ag-input"
                value={targetGroup}
                onChange={(e) => setTargetGroup(e.target.value as typeof targetGroup)}
              >
                <option value="active">Active Non-Banned Players</option>
                <option value="verified">Verified Account Holders</option>
                <option value="participants">All Tournament Participants</option>
              </select>
            </div>
          ) : null}

          {targetType === 'tournament' ? (
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Select Tournament (All Registered Players)
              </span>
              <select
                className="ag-input"
                value={targetTournamentId}
                onChange={(e) => setTargetTournamentId(e.target.value)}
              >
                <option value="">Choose tournament...</option>
                {tournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.status} · {t.filledSlots ?? 0}/{t.slots ?? 0} slots)
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {targetType === 'user' ? (
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Select Individual Player
              </span>
              <select
                className="ag-input"
                value={targetUserId}
                onChange={(e) => setTargetUserId(e.target.value)}
              >
                <option value="">Choose player...</option>
                {players.map((p) => (
                  <option key={p.uid} value={p.uid}>
                    {p.ign || p.name} ({p.email})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {targetType === 'users' ? (
            <div className="rounded-xl border border-[#1d315c] bg-[#081024] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-sky-300">
                  Selected Users: {selectedUserIds.length}/100
                </span>
                {selectedUserIds.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setSelectedUserIds([])}
                    className="text-[10.5px] font-bold text-rose-300 hover:underline"
                  >
                    Clear Selection
                  </button>
                ) : null}
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  className="ag-input pl-8 text-xs"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search by IGN, name, email, or FF UID..."
                />
              </div>
              <div className="max-h-40 overflow-y-auto divide-y divide-[#152447] rounded-lg border border-[#18294f]">
                {filteredPlayersForMulti.map((p) => {
                  const checked = selectedUserIds.includes(p.uid);
                  return (
                    <label
                      key={p.uid}
                      className="flex items-center gap-2.5 px-2.5 py-2 text-xs hover:bg-[#102045] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelectedUser(p.uid)}
                        className="accent-[#2563eb]"
                      />
                      <span className="font-bold text-white truncate">
                        {p.ign || p.name}
                      </span>
                      <span className="text-[10.5px] text-slate-400 truncate ml-auto">
                        {p.email}
                      </span>
                    </label>
                  );
                })}
                {filteredPlayersForMulti.length === 0 ? (
                  <p className="text-[11px] text-slate-400 p-2.5">No matching players.</p>
                ) : null}
              </div>
            </div>
          ) : null}

          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              Alert Title
            </span>
            <input
              className="ag-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Full Map Match Add Time 🚨"
            />
          </div>

          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              Alert Message (multi-line supported)
            </span>
            <textarea
              rows={3}
              className="ag-input"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="2pm Add Match Time ‼️&#10;Jaldi Se Jaldi Active Ho Jao 🚨"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Optional Image URL (HTTPS)
              </span>
              <input
                className="ag-input text-xs font-mono"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://.../banner.jpg"
              />
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Optional Schedule Time (future)
              </span>
              <input
                type="datetime-local"
                className="ag-input font-mono text-xs"
                value={scheduleDatetime}
                onChange={(e) => setScheduleDatetime(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Optional CTA Button Label
              </span>
              <input
                className="ag-input text-xs"
                value={actionLabel}
                onChange={(e) => setActionLabel(e.target.value)}
                placeholder="e.g. Open My Contests"
              />
            </div>
            <div>
              <span className="ag-lbl" style={{ marginTop: 0 }}>
                Optional CTA Deep Link / URL
              </span>
              <input
                className="ag-input text-xs font-mono"
                value={actionUrl}
                onChange={(e) => setActionUrl(e.target.value)}
                placeholder="/?dest=contests"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button type="submit" disabled={sending} className="ag-btn flex-1">
              <Send className="w-4 h-4" />
              <span>
                {sending
                  ? 'Sending...'
                  : scheduleDatetime
                  ? 'Schedule Notification'
                  : 'Send Notification to Players'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handleTestOnDevice()}
              className="ag-btn ghost"
            >
              Test OS Alert on My Device
            </button>
          </div>
        </form>

        {/* Live Android OS Notification Drawer Preview + Delivery Error Logs */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-4">
            <div>
              <h3 className="text-sm font-extrabold text-white">
                Live Android Notification Drawer Preview
              </h3>
              <p className="text-xs text-[#94a3b8]">
                How players see this alert in their phone&apos;s shade and lock screen
              </p>
            </div>

            <div className="rounded-2xl bg-gradient-to-b from-slate-700/70 to-slate-800/80 p-4 border border-white/10">
              <div className="rounded-[22px] bg-[#f4f5f7] text-slate-900 p-3.5 shadow-xl flex items-start gap-3">
                <div className="relative shrink-0 mt-0.5">
                  <img
                    src={logoSrc}
                    alt={pubSet.appName}
                    className="w-11 h-11 rounded-xl object-cover border border-slate-200 bg-slate-900"
                  />
                  <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-white text-slate-900 text-[10px] font-black flex items-center justify-center shadow border border-slate-200">
                    1
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[14px] font-extrabold text-slate-950 leading-snug break-words">
                      {priority === 'urgent' ? '🚨 ' : ''}
                      {title || 'Notification Title'}
                    </p>
                    <span className="text-[11px] text-slate-500 shrink-0 mt-0.5">now</span>
                  </div>
                  <p className="text-[12.5px] text-slate-700 whitespace-pre-line leading-snug mt-1 break-words">
                    {message || 'Your notification message preview appears here...'}
                  </p>
                  {imageUrl && /^https:\/\//i.test(imageUrl.trim()) ? (
                    <img
                      src={imageUrl.trim()}
                      alt=""
                      className="mt-2 w-full max-h-32 object-cover rounded-lg border border-slate-200"
                    />
                  ) : null}
                  {actionLabel ? (
                    <span className="inline-block mt-1.5 text-[11px] font-extrabold text-blue-700">
                      {actionLabel} →
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#1d315c] bg-[#081024] p-3 text-[11px] text-[#94a3b8] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-white">Active Reach</p>
                {pushStats ? (
                  <span className="font-mono text-[10.5px] text-emerald-300 font-bold">
                    {pushStats.activeDeviceCount} device(s) · {pushStats.uniqueUsersCount} user(s)
                  </span>
                ) : null}
              </div>
              <p>
                • Never include plaintext Custom Room passwords in notification bodies — players tap through to My Contests to view them securely.
              </p>
            </div>
          </div>

          {/* Delivery Error Logs */}
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5">
            <h3 className="text-sm font-extrabold text-white">
              Recent Delivery Error Logs ({deliveryErrors.length})
            </h3>
            {deliveryErrors.length > 0 ? (
              <div className="max-h-52 overflow-y-auto divide-y divide-[#18294f] rounded-xl border border-[#1a2f5c] bg-[#060d1f]">
                {deliveryErrors.map((err, i) => (
                  <div key={`${err.notifId}_${i}`} className="px-3 py-2 text-[11px] space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white truncate">{err.title}</span>
                      <span className="font-mono text-[10px] text-rose-300 shrink-0">
                        [{err.code}]
                      </span>
                    </div>
                    <p className="text-slate-300 break-words">{err.message}</p>
                    {err.atMs > 0 ? (
                      <p className="text-[10px] font-mono text-slate-500">
                        {new Date(err.atMs).toLocaleString('en-IN')}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">
                No push delivery errors recorded yet.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Sent Notification Feed */}
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
        <h3 className="text-sm font-extrabold text-white">
          Dispatched Notifications ({notifications.length})
        </h3>
        {notifications.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {notifications.map((n) => {
              const stat = pushStats?.statsById?.[n.id];
              return (
                <div
                  key={n.id}
                  className="rounded-xl border border-[#1a2b54] bg-[#070e22] p-3.5 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-[#152447] text-[10px] font-extrabold uppercase text-sky-300">
                          {n.category.replace(/_/g, ' ')}
                        </span>
                        {n.priority === 'urgent' ? (
                          <span className="px-2 py-0.5 rounded bg-rose-500/20 text-[10px] font-extrabold uppercase text-rose-300">
                            Urgent
                          </span>
                        ) : null}
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-[10px] font-bold uppercase text-amber-300">
                          Target:{' '}
                          {n.targetType === 'group'
                            ? n.targetGroup
                            : n.targetType === 'users'
                            ? `${n.targetUserIds?.length || 0} users`
                            : n.targetType === 'tournament'
                            ? 'tournament'
                            : n.targetType}
                        </span>
                        {stat ? (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono ${
                              stat.scheduled
                                ? 'bg-indigo-500/20 text-indigo-300'
                                : stat.sent > 0
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : (stat.failed || 0) > 0
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-slate-700/50 text-slate-300'
                            }`}
                          >
                            {stat.scheduled
                              ? `Scheduled (${stat.totalTargets})`
                              : `Push: ${stat.sent}/${stat.totalTargets}${
                                  (stat.failed || 0) > 0 ? ` · ${stat.failed} fail` : ''
                                }`}
                          </span>
                        ) : null}
                      </div>
                      <h4 className="text-sm font-extrabold text-white mt-1 truncate">{n.title}</h4>
                    </div>
                    {canDelete ? (
                      <button
                        type="button"
                        onClick={() =>
                          void deleteAppNotification(n, actor).then(() =>
                            showToast('Notification deleted')
                          )
                        }
                        className="text-red-400 hover:text-red-300 p-1"
                        aria-label="Delete notification"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    ) : null}
                  </div>
                  <p className="text-xs text-[#cbd5e1] whitespace-pre-line">{n.message}</p>
                  <p className="text-[10.5px] text-[#7d8db0] font-mono">
                    By {n.sentByEmail} · {formatFirestoreTime(n.createdAt)}
                    {n.scheduledForMs ? ` · Scheduled: ${new Date(n.scheduledForMs).toLocaleString()}` : ''}
                  </p>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-[#7d8db0]">No push notifications dispatched yet.</p>
        )}
      </div>
    </main>
  );
}

/* ==================== 5. RBAC ADMIN ROLES VIEW ==================== */

export function AdminRolesView({
  admins,
  players,
  actor,
  requestReauth,
  showToast,
}: {
  admins: AdminGrant[];
  players: AdminSafeUser[];
  actor: AdminActorMeta;
  requestReauth: (label: string, onConfirmed: () => Promise<void>) => void;
  showToast: (msg: string) => void;
}) {
  const [uidInput, setUidInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<AdminRole>('junior_moderator');
  const [useCustomPerms, setUseCustomPerms] = useState(true);
  const [selectedPerms, setSelectedPerms] = useState<AdminPermission[]>(
    ROLE_PERMISSIONS.junior_moderator
  );
  const [restrictedViews, setRestrictedViews] = useState<string[]>(
    JUNIOR_MOD_DEFAULT_RESTRICTED_VIEWS
  );

  const loadGrantIntoForm = (grant: AdminGrant) => {
    const r = grant.role || 'admin';
    setUidInput(grant.id);
    setEmailInput(grant.email);
    setDisplayName(grant.displayName || '');
    setRole(r);
    if (Array.isArray(grant.customPermissions) && grant.customPermissions.length > 0) {
      setUseCustomPerms(true);
      setSelectedPerms(grant.customPermissions as AdminPermission[]);
    } else {
      setUseCustomPerms(false);
      setSelectedPerms(ROLE_PERMISSIONS[r] || []);
    }
    setRestrictedViews(
      Array.isArray(grant.restrictedViews)
        ? grant.restrictedViews
        : r === 'junior_moderator'
        ? JUNIOR_MOD_DEFAULT_RESTRICTED_VIEWS
        : []
    );
  };

  const handlePickPlayer = (uid: string) => {
    setUidInput(uid);
    const p = players.find((x) => x.uid === uid);
    if (p) {
      setEmailInput(p.email);
      setDisplayName(p.name || p.ign);
    }
    const existingAdmin = admins.find((a) => a.id === uid);
    if (existingAdmin) {
      loadGrantIntoForm(existingAdmin);
    }
  };

  const togglePerm = (perm: AdminPermission) => {
    setSelectedPerms((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const toggleRestrictedView = (viewId: string) => {
    setRestrictedViews((prev) =>
      prev.includes(viewId) ? prev.filter((v) => v !== viewId) : [...prev, viewId]
    );
  };

  const applyJuniorPreset = (preset: 'support_mod' | 'match_observer' | 'default_junior') => {
    setRole('junior_moderator');
    setUseCustomPerms(true);
    if (preset === 'support_mod') {
      setSelectedPerms(['dashboard', 'live_metrics', 'users_view', 'support', 'logs']);
      setRestrictedViews([
        'tour',
        'results',
        'pay',
        'coins',
        'camera',
        'recordings',
        'monitor',
        'logins',
        'push',
        'ann',
        'ban',
        'rbac',
        'admob',
        'set',
      ]);
    } else if (preset === 'match_observer') {
      setSelectedPerms(['dashboard', 'live_metrics', 'users_view', 'tournaments_view', 'logs']);
      setRestrictedViews([
        'pay',
        'coins',
        'support',
        'camera',
        'recordings',
        'monitor',
        'logins',
        'push',
        'ann',
        'ban',
        'rbac',
        'admob',
        'set',
      ]);
    } else {
      setSelectedPerms(ROLE_PERMISSIONS.junior_moderator);
      setRestrictedViews(JUNIOR_MOD_DEFAULT_RESTRICTED_VIEWS);
    }
  };

  const handleSaveAdmin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!uidInput.trim() || !emailInput.trim()) {
      return showToast('Provide a Firebase User UID and verified email');
    }
    requestReauth(`Assign ${ROLE_LABELS[role]} role to ${emailInput}`, async () => {
      await upsertAdminGrant(
        {
          uid: uidInput,
          email: emailInput,
          role,
          displayName,
          active: true,
          customPermissions: useCustomPerms ? selectedPerms : undefined,
          restrictedViews: role === 'owner' ? [] : restrictedViews,
        },
        actor
      );
      setUidInput('');
      setEmailInput('');
      setDisplayName('');
      setRole('junior_moderator');
      setUseCustomPerms(true);
      setSelectedPerms(ROLE_PERMISSIONS.junior_moderator);
      setRestrictedViews(JUNIOR_MOD_DEFAULT_RESTRICTED_VIEWS);
      showToast('Administrator role & restricted views updated');
    });
  };

  return (
    <main className="space-y-4">
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-[#f5b727]" />
          <div>
            <h2 className="text-base font-extrabold text-white">
              Admin Roles, Permissions &amp; Restricted Views (RBAC)
            </h2>
            <p className="text-xs text-[#94a3b8]">
              Owner &amp; Super Admin controls. Assign scoped roles, granular permissions, and explicit view restrictions for junior moderators.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {(Object.keys(ROLE_LABELS) as AdminRole[]).map((r) => (
            <div key={r} className="rounded-xl border border-[#1a2b54] bg-[#070e22] p-3">
              <p className="text-xs font-extrabold text-[#38bdf8]">{ROLE_LABELS[r]}</p>
              <p className="text-[11px] text-[#94a3b8] mt-1">{ROLE_DESCRIPTIONS[r]}</p>
            </div>
          ))}
        </div>
      </div>

      <form onSubmit={handleSaveAdmin} className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#38bdf8]" />
            <h3 className="text-sm font-extrabold text-white">Grant or Update Admin / Junior Moderator</h3>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => applyJuniorPreset('default_junior')}
              className="px-2.5 py-1 rounded-lg border border-[#22396e] bg-[#070e22] hover:border-[#38bdf8] text-[11px] font-bold text-sky-300"
            >
              Junior Mod Default
            </button>
            <button
              type="button"
              onClick={() => applyJuniorPreset('support_mod')}
              className="px-2.5 py-1 rounded-lg border border-[#22396e] bg-[#070e22] hover:border-[#38bdf8] text-[11px] font-bold text-emerald-300"
            >
              Support Ticket Mod
            </button>
            <button
              type="button"
              onClick={() => applyJuniorPreset('match_observer')}
              className="px-2.5 py-1 rounded-lg border border-[#22396e] bg-[#070e22] hover:border-[#38bdf8] text-[11px] font-bold text-amber-300"
            >
              Match Observer (Read-Only)
            </button>
          </div>
        </div>

        <div>
          <span className="ag-lbl" style={{ marginTop: 0 }}>
            Quick Fill from Registered Accounts (optional)
          </span>
          <select
            className="ag-input"
            value={uidInput}
            onChange={(e) => handlePickPlayer(e.target.value)}
          >
            <option value="">Select user or enter UID manually below...</option>
            {players.map((p) => (
              <option key={p.uid} value={p.uid}>
                {p.name} ({p.email}) · {p.uid}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              Firebase User UID
            </span>
            <input
              className="ag-input font-mono text-xs"
              value={uidInput}
              onChange={(e) => setUidInput(e.target.value)}
              placeholder="Firebase Auth UID"
            />
          </div>
          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              Verified Email Address
            </span>
            <input
              type="email"
              className="ag-input font-mono text-xs"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="staff@gmail.com"
            />
          </div>
          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              Display Name
            </span>
            <input
              className="ag-input text-xs"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Moderator Name"
            />
          </div>
          <div>
            <span className="ag-lbl" style={{ marginTop: 0 }}>
              Assigned Role
            </span>
            <select
              className="ag-input"
              value={role}
              onChange={(e) => {
                const nextRole = e.target.value as AdminRole;
                setRole(nextRole);
                setSelectedPerms(ROLE_PERMISSIONS[nextRole] || []);
                if (nextRole === 'junior_moderator') {
                  setUseCustomPerms(true);
                  setRestrictedViews((prev) =>
                    prev.length > 0 ? prev : JUNIOR_MOD_DEFAULT_RESTRICTED_VIEWS
                  );
                } else if (nextRole === 'owner' || nextRole === 'super_admin') {
                  setUseCustomPerms(false);
                  setRestrictedViews([]);
                } else {
                  setUseCustomPerms(false);
                }
              }}
            >
              {(Object.keys(ROLE_LABELS) as AdminRole[])
                .filter((r) => r !== 'owner' || (isOwnerEmail(actor.email) && isOwnerEmail(emailInput)))
                .map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
            </select>
          </div>
        </div>

        {/* Grouped Granular Permissions */}
        <div className="rounded-xl border border-[#1a2b54] bg-[#070e22] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs font-bold text-[#cbd5e1] cursor-pointer">
              <input
                type="checkbox"
                checked={useCustomPerms}
                disabled={role === 'owner'}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setUseCustomPerms(enabled);
                  if (enabled && selectedPerms.length === 0) {
                    setSelectedPerms(ROLE_PERMISSIONS[role] || []);
                  }
                }}
                className="accent-[#38bdf8]"
              />
              <span>Customize granular permissions ({selectedPerms.length} selected)</span>
            </label>
            {useCustomPerms && role !== 'owner' ? (
              <div className="flex gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSelectedPerms(ROLE_PERMISSIONS[role] || [])}
                  className="text-sky-300 font-bold hover:underline"
                >
                  Reset to Role Default
                </button>
              </div>
            ) : null}
          </div>

          {useCustomPerms && role !== 'owner' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {ADMIN_PERMISSION_GROUPS.map((group) => {
                const visiblePerms = group.permissions.filter(
                  (perm) => perm !== 'rbac' || actor.role === 'owner' || role === 'super_admin'
                );
                if (visiblePerms.length === 0) return null;
                return (
                  <div
                    key={group.label}
                    className="rounded-lg border border-[#1a2b54] bg-[#0b1530] p-2.5 space-y-1.5"
                  >
                    <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#38bdf8]">
                      {group.label}
                    </p>
                    <div className="space-y-1">
                      {visiblePerms.map((perm) => (
                        <label
                          key={perm}
                          className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer py-0.5"
                        >
                          <input
                            type="checkbox"
                            checked={selectedPerms.includes(perm)}
                            onChange={() => togglePerm(perm)}
                            className="accent-[#38bdf8]"
                          />
                          <span>{ADMIN_PERMISSION_LABELS[perm]}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Restricted Views (Blocked Admin Tabs) */}
        {role !== 'owner' ? (
          <div className="rounded-xl border border-rose-500/25 bg-[#070e22] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <EyeOff className="w-4 h-4 text-rose-400" />
                <div>
                  <p className="text-xs font-extrabold text-white">
                    Restricted Views ({restrictedViews.length} blocked)
                  </p>
                  <p className="text-[11px] text-[#94a3b8]">
                    Checked views are completely hidden and blocked from navigation &amp; dashboard widgets for this user.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setRestrictedViews(JUNIOR_MOD_DEFAULT_RESTRICTED_VIEWS)}
                  className="text-amber-300 font-bold hover:underline"
                >
                  Block Sensitive Defaults
                </button>
                <span className="text-[#475569]">·</span>
                <button
                  type="button"
                  onClick={() => setRestrictedViews([])}
                  className="text-sky-300 font-bold hover:underline"
                >
                  Clear All
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
              {ADMIN_VIEW_OPTIONS.map((v) => {
                const blocked = restrictedViews.includes(v.id);
                return (
                  <label
                    key={v.id}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] cursor-pointer transition-colors ${
                      blocked
                        ? 'border-rose-500/45 bg-rose-500/10 text-rose-200'
                        : 'border-[#1d315c] bg-[#0b1530] text-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={blocked}
                        onChange={() => toggleRestrictedView(v.id)}
                        className="accent-rose-500"
                      />
                      <span className="truncate">{v.label}</span>
                    </span>
                    {v.sensitive ? (
                      <span className="text-[9px] font-extrabold uppercase text-amber-300 shrink-0">
                        Sens.
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}

        <button type="submit" className="ag-btn sm">
          Save Role &amp; View Restrictions
        </button>
      </form>

      <div className="space-y-2.5">
        {admins.map((a) => {
          const isProtectedOwner = a.role === 'owner' || isOwnerEmail(a.email);
          const canManageThisAdmin =
            a.id !== actor.uid &&
            !isProtectedOwner &&
            (actor.role === 'owner' || a.role !== 'super_admin');
          const restrictedList = Array.isArray(a.restrictedViews) ? a.restrictedViews : [];
          const customList = Array.isArray(a.customPermissions) ? a.customPermissions : [];

          return (
            <div
              key={a.id}
              className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-extrabold text-white">
                    {a.displayName || a.email}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-sky-500/15 text-[#38bdf8] text-[10px] font-extrabold uppercase">
                    {ROLE_LABELS[a.role || 'admin']}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      a.active !== false
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-red-500/15 text-red-300'
                    }`}
                  >
                    {a.active !== false ? 'Active' : 'Disabled'}
                  </span>
                  {customList.length > 0 ? (
                    <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 text-[10px] font-bold">
                      {customList.length} custom perms
                    </span>
                  ) : null}
                  {restrictedList.length > 0 ? (
                    <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-bold">
                      {restrictedList.length} restricted views
                    </span>
                  ) : null}
                </div>
                <p className="text-xs text-[#94a3b8] font-mono">
                  {a.email} · UID: {a.id}
                </p>
                {restrictedList.length > 0 ? (
                  <p className="text-[11px] text-rose-300/90">
                    Hidden tabs:{' '}
                    {restrictedList
                      .map((id) => ADMIN_VIEW_OPTIONS.find((v) => v.id === id)?.label || id)
                      .join(', ')}
                  </p>
                ) : null}
              </div>

              {canManageThisAdmin ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      loadGrantIntoForm(a);
                      showToast(`Loaded ${a.displayName || a.email} into role & view editor`);
                    }}
                    className="ag-btn sm inline-flex items-center gap-1"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit Access
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      requestReauth(`Remove admin ${a.email}`, async () => {
                        await removeAdminGrant(a, actor);
                        showToast('Administrator access revoked');
                      })
                    }
                    className="ag-btn sm bad"
                  >
                    Revoke Access
                  </button>
                </div>
              ) : (
                <span className="text-[11px] font-bold text-[#f5b727]">
                  {isProtectedOwner ? 'Owner · Protected' : 'Protected'}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </main>
  );
}

/* ==================== 6. IMMUTABLE ADMIN ACTIVITY LOGS VIEW ==================== */

export function AdminActivityLogsView({
  logs,
  showToast,
}: {
  logs: AdminActivityLog[];
  showToast: (msg: string) => void;
}) {
  const [category, setCategory] = useState<'all' | AdminLogCategory>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (category !== 'all' && l.category !== category) return false;
      if (q) {
        return [l.action, l.targetLabel, l.targetId, l.details, l.adminEmail].some((f) =>
          String(f || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [logs, category, search]);

  return (
    <main className="space-y-4">
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#38bdf8]" />
            <div>
              <h2 className="text-base font-extrabold text-white">Immutable Admin Activity Logs</h2>
              <p className="text-xs text-[#94a3b8]">
                Every user edit, coin adjustment, ban, tournament update, payment review &amp; RBAC change is audited.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              exportAdminLogsCsv(filtered);
              showToast('Audit log CSV exported');
            }}
            className="h-10 px-3.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-xs font-extrabold text-white inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>Export Audit CSV</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            className="ag-input flex-1 min-w-[220px] text-xs"
            style={{ marginTop: 0 }}
            placeholder="Search action, target, details, or admin email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="ag-input text-xs"
            style={{ marginTop: 0, width: 'auto' }}
            value={category}
            onChange={(e) => setCategory(e.target.value as typeof category)}
          >
            <option value="all">All Categories ({logs.length})</option>
            <option value="user">User Updates</option>
            <option value="coin">Coin Adjustments</option>
            <option value="ban">Bans &amp; Suspensions</option>
            <option value="tournament">Tournaments</option>
            <option value="payment">Payments &amp; Refunds</option>
            <option value="recordings">Screen Recordings</option>
            <option value="security">Security &amp; Login Audits</option>
            <option value="support">Support Tickets</option>
            <option value="notification">Push Notifications</option>
            <option value="rbac">Admin Roles</option>
            <option value="settings">App Settings</option>
          </select>
        </div>
      </div>

      <div className="space-y-2">
        {filtered.length > 0 ? (
          filtered.map((l) => (
            <div
              key={l.id}
              className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3.5 flex flex-wrap items-start justify-between gap-2 text-xs"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded bg-[#152447] text-[10px] font-extrabold uppercase text-sky-300">
                    {l.category}
                  </span>
                  <span className="font-extrabold text-white">{l.action}</span>
                  <span className="text-[#94a3b8]">→ {l.targetLabel}</span>
                </div>
                <p className="text-[#cbd5e1]">{l.details}</p>
                <p className="text-[10.5px] text-[#7d8db0] font-mono">
                  Actor: {l.adminEmail} ({ROLE_LABELS[l.adminRole] || l.adminRole})
                </p>
              </div>
              <span className="text-[11px] font-mono text-[#7d8db0] shrink-0">
                {formatFirestoreTime(l.createdAt)}
              </span>
            </div>
          ))
        ) : (
          <div className="ag-card text-center py-8 text-xs text-[#7d8db0]">
            No admin activity logs recorded yet.
          </div>
        )}
      </div>
    </main>
  );
}

/* ==================== 7. RE-AUTH MODAL & IDLE LOCK SCREEN ==================== */

export function ReauthModal({
  open,
  actionLabel,
  fbUser,
  onClose,
  onConfirmed,
  showToast,
}: {
  open: boolean;
  actionLabel: string;
  fbUser: User;
  onClose: () => void;
  onConfirmed: () => Promise<void>;
  showToast: (msg: string) => void;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setPassword('');
  }, [open]);

  if (!open) return null;

  const hasPasswordProvider = fbUser.providerData.some((p) => p.providerId === 'password');

  const handleVerifyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fbUser.email || !password) return showToast('Enter your password');
    setBusy(true);
    try {
      const cred = EmailAuthProvider.credential(fbUser.email, password);
      await reauthenticateWithCredential(fbUser, cred);
      await onConfirmed();
      onClose();
    } catch (err) {
      showToast(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyGoogle = async () => {
    setBusy(true);
    try {
      if (auth.currentUser) {
        await reauthenticateWithPopup(auth.currentUser, googleProvider);
      }
      await onConfirmed();
      onClose();
    } catch (err) {
      showToast(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-[#0b142b] p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </span>
          <div>
            <h3 className="text-sm font-extrabold text-white">Security Re-Authentication</h3>
            <p className="text-xs text-[#94a3b8]">Confirm your identity before continuing:</p>
          </div>
        </div>

        <div className="rounded-xl bg-[#070e22] border border-[#1d315c] p-3 text-xs font-bold text-[#facc15]">
          {actionLabel}
        </div>

        {hasPasswordProvider ? (
          <form onSubmit={handleVerifyPassword} className="space-y-3">
            <input
              type="password"
              className="ag-input"
              style={{ marginTop: 0 }}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Confirm administrator password"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="ag-btn sm ghost">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="ag-btn sm">
                {busy ? 'Verifying...' : 'Confirm & Execute'}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-[#cbd5e1]">
              Re-verify your Google administrator session ({fbUser.email}) to authorize this critical action.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="ag-btn sm ghost">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleVerifyGoogle()}
                className="ag-btn sm"
              >
                {busy ? 'Verifying...' : 'Verify with Google'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function IdleLockScreen({
  email,
  timeoutMinutes,
  onUnlock,
  onLogout,
}: {
  email: string;
  timeoutMinutes: number;
  onUnlock: () => void;
  onLogout: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[70] bg-[#050914]/95 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#22396e] bg-[#0b1530] p-6 text-center space-y-4 shadow-2xl">
        <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-400 mx-auto flex items-center justify-center">
          <Lock className="w-7 h-7" />
        </div>
        <div>
          <h2 className="text-lg font-black text-white">Admin Session Locked</h2>
          <p className="text-xs text-[#94a3b8] mt-1">
            Automatically locked after {timeoutMinutes} minutes of inactivity to protect{' '}
            <span className="font-mono text-sky-300">{email}</span>.
          </p>
        </div>
        <div className="flex gap-2.5">
          <button type="button" onClick={onLogout} className="ag-btn ghost flex-1">
            Sign Out
          </button>
          <button type="button" onClick={onUnlock} className="ag-btn flex-1">
            <Clock className="w-4 h-4" />
            <span>Resume Session</span>
          </button>
        </div>
      </div>
    </div>
  );
}

import { collection, getDocs, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  BadgeCheck,
  Coins,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { db, isOwnerEmail } from '../firebase';
import {
  AdminActivityLog,
  AdminSafeUser,
  BanHistoryLog,
  CoinTransaction,
  CoinTxType,
  LoginActivityLog,
  PaymentRequest,
  RewardLog,
  SupportTicket,
  Tournament,
  TournamentSlot,
  UserActivityEvent,
  UserSessionRecord,
  WithdrawalRequest,
} from '../types/ag';
import { formatFirestoreTime, formatRelativeTimeAgo } from '../utils/imageUtils';
import { formatAccountStatusBadge } from './AdminUsersPanel';

export type UserDetailTab =
  | 'overview'
  | 'account'
  | 'sessions'
  | 'logins'
  | 'activity'
  | 'wallet'
  | 'coin_tx'
  | 'tournaments'
  | 'payments'
  | 'rewards'
  | 'support'
  | 'bans'
  | 'recovery'
  | 'admin_activity';

interface AdminUserDetailModalProps {
  user: AdminSafeUser;
  initialTab?: UserDetailTab;
  loginLogs: LoginActivityLog[];
  userSessions?: UserSessionRecord[];
  userActivityLogs?: UserActivityEvent[];
  coinTransactions: CoinTransaction[];
  tournaments: Tournament[];
  slotsByTournament: Record<string, TournamentSlot[]>;
  payments: PaymentRequest[];
  withdrawals: WithdrawalRequest[];
  supportTickets: SupportTicket[];
  banLogs: BanHistoryLog[];
  adminLogs: AdminActivityLog[];
  canModerate: boolean;
  canManageCoins: boolean;
  actorEmail?: string;
  onClose: () => void;
  onAdjustCoins: (params: {
    targetUser: AdminSafeUser;
    mode: 'add' | 'deduct' | 'set' | 'bonus' | 'compensation' | 'fraud_remove';
    amount: number;
    adjustWinning: boolean;
    reason: string;
  }) => Promise<void>;
  onModerateUser: (params: {
    targetUser: AdminSafeUser;
    action: 'ban' | 'suspend' | 'restrict' | 'unban' | 'deactivate' | 'delete' | 'restore';
    durationHours?: number;
    reason: string;
    revokeSessions: boolean;
  }) => Promise<void>;
  onRevokeSessions?: (user: AdminSafeUser) => Promise<void>;
  onPasswordReset?: (
    user: AdminSafeUser,
    action: 'send_reset_email' | 'force_reset_next_login' | 'clear_force_reset'
  ) => Promise<void>;
  onToggleVerified: (user: AdminSafeUser, verified: boolean) => Promise<void>;
  onToggleSuspicious: (
    user: AdminSafeUser,
    suspicious: boolean,
    reason: string
  ) => Promise<void>;
}

const ONLINE_WINDOW_MS = 90_000;

function formatMs(ms?: number): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminUserDetailModal({
  user,
  initialTab = 'overview',
  loginLogs,
  userSessions = [],
  userActivityLogs = [],
  coinTransactions,
  tournaments,
  slotsByTournament,
  payments,
  withdrawals,
  supportTickets,
  banLogs,
  adminLogs,
  canModerate,
  canManageCoins,
  actorEmail,
  onClose,
  onAdjustCoins,
  onModerateUser,
  onRevokeSessions,
  onPasswordReset,
  onToggleVerified,
  onToggleSuspicious,
}: AdminUserDetailModalProps) {
  const [tab, setTab] = useState<UserDetailTab>(initialTab);
  const [rewardLogs, setRewardLogs] = useState<RewardLog[]>([]);
  const [loadingRewards, setLoadingRewards] = useState(false);

  // Coin adjustment form state
  const [coinMode, setCoinMode] = useState<
    'add' | 'deduct' | 'set' | 'bonus' | 'compensation' | 'fraud_remove'
  >('add');
  const [coinAmount, setCoinAmount] = useState('50');
  const [adjustWinning, setAdjustWinning] = useState(false);
  const [coinReason, setCoinReason] = useState('');
  const [busyCoins, setBusyCoins] = useState(false);

  // Moderation form state
  const [modAction, setModAction] = useState<
    'ban' | 'suspend' | 'restrict' | 'unban' | 'deactivate' | 'delete' | 'restore'
  >(user.banned ? 'unban' : 'suspend');
  const [durationHours, setDurationHours] = useState('24');
  const [modReason, setModReason] = useState('');
  const [revokeSessions, setRevokeSessions] = useState(true);
  const [confirmModStep, setConfirmModStep] = useState(false);
  const [busyMod, setBusyMod] = useState(false);
  const [busySecurity, setBusySecurity] = useState(false);

  // Suspicious flag note
  const [susNote, setSusNote] = useState(user.suspiciousReason || 'Suspicious account review');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, user.uid]);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingRewards(true);
    getDocs(query(collection(db, 'users', user.uid, 'rewardLogs'), where('userId', '==', user.uid)))
      .then((snap) => {
        if (!active) return;
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<RewardLog, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setRewardLogs(list);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingRewards(false);
      });
    return () => {
      active = false;
    };
  }, [user.uid]);

  const userLogins = useMemo(
    () => loginLogs.filter((l) => l.userId === user.uid),
    [loginLogs, user.uid]
  );
  const userCoinTxs = useMemo(
    () => coinTransactions.filter((c) => c.userId === user.uid),
    [coinTransactions, user.uid]
  );
  const userTournaments = useMemo(() => {
    const rows: { tournament: Tournament; slot: TournamentSlot }[] = [];
    tournaments.forEach((t) => {
      const slots = slotsByTournament[t.id] || [];
      slots.forEach((s) => {
        if (s.userId === user.uid) rows.push({ tournament: t, slot: s });
      });
    });
    return rows;
  }, [tournaments, slotsByTournament, user.uid]);

  const userPayments = useMemo(
    () => payments.filter((p) => p.userId === user.uid),
    [payments, user.uid]
  );
  const userWithdrawals = useMemo(
    () => withdrawals.filter((w) => w.userId === user.uid),
    [withdrawals, user.uid]
  );
  const userTickets = useMemo(
    () => supportTickets.filter((s) => s.userId === user.uid),
    [supportTickets, user.uid]
  );
  const userBans = useMemo(
    () => banLogs.filter((b) => b.userId === user.uid),
    [banLogs, user.uid]
  );
  const userAdminLogs = useMemo(
    () => adminLogs.filter((a) => a.targetId === user.uid),
    [adminLogs, user.uid]
  );

  const thisUserSessions = useMemo(
    () => userSessions.filter((s) => s.userId === user.uid),
    [userSessions, user.uid]
  );
  const thisUserActivities = useMemo(
    () => userActivityLogs.filter((a) => a.userId === user.uid),
    [userActivityLogs, user.uid]
  );

  const loginFreq = useMemo(() => {
    const d = new Date(nowMs);
    d.setHours(0, 0, 0, 0);
    const todayStartMs = d.getTime();
    const weekStartMs = nowMs - 7 * 86_400_000;
    let today = 0;
    let last7d = 0;
    let totalSuccess = 0;
    userLogins.forEach((l) => {
      const isSuccessLogin =
        l.status === 'success' && (!l.eventType || l.eventType === 'login');
      if (!isSuccessLogin) return;
      totalSuccess += 1;
      const ms = l.createdAt?.toMillis?.() || 0;
      if (ms >= todayStartMs) today += 1;
      if (ms >= weekStartMs) last7d += 1;
    });
    return {
      today,
      last7d,
      allTime: Math.max(user.loginCount || 0, totalSuccess),
    };
  }, [userLogins, user.loginCount, nowMs]);

  const statusBadge = formatAccountStatusBadge(user);
  const online =
    !user.banned &&
    user.accountStatus !== 'deactivated' &&
    user.accountStatus !== 'deleted' &&
    (user.sessionStatus === 'online' || !user.sessionStatus) &&
    Boolean(user.lastSeenMs && nowMs - user.lastSeenMs <= ONLINE_WINDOW_MS);
  const winningCoins = Math.min(user.coins, Math.max(0, Number(user.winningCoins) || 0));
  const isProtectedOwner = isOwnerEmail(user.email);
  const canModerateTarget = canModerate && !isProtectedOwner;
  const canEditTargetCoins = canManageCoins && (!isProtectedOwner || isOwnerEmail(actorEmail));

  const tabs: { id: UserDetailTab; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'account', label: 'Account Details' },
    { id: 'sessions', label: `Sessions & Devices (${thisUserSessions.length})` },
    { id: 'logins', label: `Login History (${userLogins.length})` },
    { id: 'activity', label: `Activity Timeline (${thisUserActivities.length})` },
    { id: 'wallet', label: 'Coin Wallet' },
    { id: 'coin_tx', label: `Coin Ledger (${userCoinTxs.length})` },
    { id: 'tournaments', label: `Tournaments (${userTournaments.length})` },
    { id: 'payments', label: `Payments (${userPayments.length + userWithdrawals.length})` },
    { id: 'rewards', label: `Rewards (${rewardLogs.length})` },
    { id: 'support', label: `Support (${userTickets.length})` },
    { id: 'bans', label: `Moderation (${userBans.length})` },
    { id: 'recovery', label: 'Security & Recovery' },
    { id: 'admin_activity', label: `Admin Activity (${userAdminLogs.length})` },
  ];

  const handleCoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyCoins) return;
    setBusyCoins(true);
    try {
      await onAdjustCoins({
        targetUser: user,
        mode: coinMode,
        amount: Math.max(0, Math.floor(Number(coinAmount) || 0)),
        adjustWinning,
        reason: coinReason,
      });
      setCoinReason('');
    } finally {
      setBusyCoins(false);
    }
  };

  const handleModerateSubmit = async () => {
    setBusyMod(true);
    try {
      await onModerateUser({
        targetUser: user,
        action: modAction,
        durationHours: modAction === 'suspend' ? Number(durationHours) || 24 : undefined,
        reason: modReason,
        revokeSessions,
      });
      setConfirmModStep(false);
      setModReason('');
    } finally {
      setBusyMod(false);
    }
  };

  const txTypeLabel = (t: CoinTxType) => t.replace(/_/g, ' ').toUpperCase();

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[92vh] rounded-2xl border border-[#22396e] bg-[#080f22] text-white flex flex-col overflow-hidden shadow-2xl">
        {/* Top Modal Header */}
        <div className="p-4 sm:p-5 border-b border-[#18274d] flex items-start justify-between gap-3 shrink-0 bg-[#0b1530]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-full bg-[#152447] border border-[#2d4a8a] flex items-center justify-center text-base font-black text-sky-300 shrink-0 overflow-hidden">
              {user.photoUrl?.trim() ? (
                <img
                  src={user.photoUrl.trim()}
                  alt={user.ign}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                (user.ign || user.name || 'P').slice(0, 2).toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-white truncate">
                  {user.ign || user.name}
                </h2>
                {user.verified ? <BadgeCheck className="w-4 h-4 text-[#38bdf8]" /> : null}
                {isProtectedOwner ? (
                  <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/20 text-[#f5b727] border border-amber-500/40">
                    Owner · Protected
                  </span>
                ) : null}
                <span
                  className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded border ${statusBadge.classes}`}
                >
                  {statusBadge.label}
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                    online
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {online ? 'ONLINE NOW' : 'OFFLINE'}
                </span>
              </div>
              <p className="text-xs text-[#94a3b8] font-mono truncate mt-0.5">
                {user.email} · UID: {user.uid}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-[#111f42] hover:bg-[#1a2f61] text-slate-300 flex items-center justify-center shrink-0"
            aria-label="Close user inspection"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 11-Tab Navigation Bar */}
        <div className="px-4 py-2.5 border-b border-[#18274d] bg-[#091229] flex gap-1.5 overflow-x-auto shrink-0">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap border transition-colors ${
                tab === item.id
                  ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                  : 'bg-[#0b1530] border-[#1d315c] text-[#94a3b8] hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Scrollable Content Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {/* Privacy Callout */}
          <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] px-3.5 py-2.5 flex items-center gap-2 text-[11px] text-[#94a3b8]">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              Security Policy: Account credentials, passwords, payment PINs, and private Gmail messages are never stored in plain text or accessible to admins.
            </span>
          </div>

          {/* 1. OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="ag-stat">
                  <b className="text-[#38bdf8]">{user.coins} 𝐀𝐆</b>
                  <small>Current Balance</small>
                </div>
                <div className="ag-stat">
                  <b className="text-[#facc15]">{winningCoins} 𝐀𝐆</b>
                  <small>Win Coins</small>
                </div>
                <div className="ag-stat">
                  <b>{user.matchesPlayed || userTournaments.length}</b>
                  <small>Matches Joined</small>
                </div>
                <div className="ag-stat">
                  <b>{user.tournamentsWon || 0}</b>
                  <small>Tournaments Won</small>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
                  <h3 className="text-sm font-extrabold text-white">Trust &amp; Verification</h3>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-white">Verified Account Badge</p>
                      <p className="text-[11px] text-[#94a3b8]">
                        Marks player as KYC / identity verified
                      </p>
                    </div>
                    {canModerateTarget ? (
                      <button
                        type="button"
                        onClick={() => void onToggleVerified(user, !user.verified)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                          user.verified
                            ? 'bg-sky-500/15 border-sky-400 text-sky-300'
                            : 'bg-[#081024] border-[#1d315c] text-[#cbd5e1]'
                        }`}
                      >
                        {user.verified ? 'Verified ✓' : 'Verify User'}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5">
                  <h3 className="text-sm font-extrabold text-white">Security &amp; Suspicious Flag</h3>
                  <input
                    className="ag-input text-xs"
                    style={{ marginTop: 0 }}
                    value={susNote}
                    onChange={(e) => setSusNote(e.target.value)}
                    placeholder="Reason for suspicious flag..."
                  />
                  {canModerateTarget ? (
                    <button
                      type="button"
                      onClick={() =>
                        void onToggleSuspicious(user, !user.suspiciousFlag, susNote)
                      }
                      className={`ag-btn sm ${user.suspiciousFlag ? 'ok' : 'bad'}`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>
                        {user.suspiciousFlag ? 'Clear Suspicious Flag' : 'Mark Account Suspicious'}
                      </span>
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          )}

          {/* 2. ACCOUNT DETAILS */}
          {tab === 'account' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                { k: 'User ID (UID)', v: user.uid },
                { k: 'Full Name', v: user.name || '—' },
                { k: 'Username', v: user.username ? `@${user.username}` : '—' },
                { k: 'Registered Phone', v: user.registeredPhone || user.mobile || 'Not provided' },
                { k: 'Gmail / Email', v: user.email },
                { k: 'Auth Method', v: (user.authMethod || 'email').toUpperCase() },
                { k: 'Free Fire IGN', v: user.ign || '—' },
                { k: 'Free Fire UID', v: user.ffuid || 'Not added' },
                {
                  k: 'Account Created',
                  v: user.createdAt?.toMillis
                    ? `${formatFirestoreTime(user.createdAt)} (${formatRelativeTimeAgo(user.createdAt.toMillis(), nowMs)})`
                    : formatFirestoreTime(user.createdAt),
                },
                { k: 'Account Status', v: statusBadge.label },
                { k: 'Session Status', v: online ? 'ONLINE NOW' : (user.sessionStatus || 'offline').toUpperCase() },
                {
                  k: 'Last Active Time',
                  v: (user.lastActiveAtMs || user.lastSeenMs)
                    ? `${formatRelativeTimeAgo(user.lastActiveAtMs || user.lastSeenMs, nowMs)} · ${formatMs(user.lastActiveAtMs || user.lastSeenMs)}`
                    : '—',
                },
                {
                  k: 'Last Login Time',
                  v: user.lastLoginAtMs
                    ? `${formatRelativeTimeAgo(user.lastLoginAtMs, nowMs)} · ${formatMs(user.lastLoginAtMs)}`
                    : '—',
                },
                {
                  k: 'Last Logout Time',
                  v: user.lastLogoutAtMs
                    ? `${formatRelativeTimeAgo(user.lastLogoutAtMs, nowMs)} · ${formatMs(user.lastLogoutAtMs)}`
                    : '—',
                },
                {
                  k: 'Current Session Duration',
                  v:
                    online && user.currentSessionStartMs
                      ? `${Math.max(0, Math.round((nowMs - user.currentSessionStartMs) / 60000))}m`
                      : '—',
                },
                { k: 'Total Logins', v: String(user.loginCount || 0) },
                { k: 'IP Address', v: user.ipAddress || 'Unavailable' },
                {
                  k: 'Approx Geo (Country/State/City)',
                  v: [user.geoCity, user.geoState, user.geoCountry].filter(Boolean).join(', ') || user.approxRegion || '—',
                },
                { k: 'Internet Service Provider (ISP)', v: user.isp || 'Unavailable' },
                {
                  k: 'Device Model / OS / Browser',
                  v: `${user.deviceModel || user.deviceType || '—'} · ${user.osName || '—'} · ${user.browserName || '—'}`,
                },
                { k: 'App Version', v: user.appVersion || '—' },
                { k: 'Device Signature', v: user.deviceSignature || '—' },
                {
                  k: 'Live Fair-Play Sharing',
                  v: `${user.cameraSharingStatus || (user.cameraSessionActive ? 'Sharing Active' : 'Sharing Stopped')}${
                    user.cameraType
                      ? ` · ${
                          user.cameraType === 'screen'
                            ? 'Screen Share (Fair-Play)'
                            : user.cameraType === 'back'
                            ? 'Back Camera'
                            : 'Front Camera'
                        }`
                      : ''
                  }${
                    user.cameraLastConnectedAtMs || user.cameraLastActiveAtMs
                      ? ` · Last: ${formatMs(user.cameraLastConnectedAtMs || user.cameraLastActiveAtMs)}`
                      : ''
                  }`,
                },
                { k: 'Verification Status', v: user.verified ? 'Verified' : 'Unverified' },
                { k: 'Matches Played', v: String(user.matchesPlayed || userTournaments.length) },
                { k: 'Tournaments Won', v: String(user.tournamentsWon || 0) },
                { k: 'Total Coins Earned', v: `${user.totalCoinsEarned || 0} 𝐀𝐆` },
                { k: 'Total Coins Spent', v: `${user.totalCoinsSpent || 0} 𝐀𝐆` },
                { k: 'Referral Code / Referred By', v: `${user.refCode} / ${user.refBy || 'None'}` },
              ].map((item) => (
                <div
                  key={item.k}
                  className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3"
                >
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                    {item.k}
                  </p>
                  <p className="text-xs font-mono font-bold text-white break-all mt-1">
                    {item.v}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* 2B. SESSIONS & DEVICES */}
          {tab === 'sessions' && (
            <div className="space-y-3">
              {canModerateTarget && onRevokeSessions ? (
                <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold text-white">Real-Time Session Control</p>
                    <p className="text-[11px] text-[#94a3b8]">
                      Force signs out all active sessions on AG BATTLE immediately via session revocation timestamp.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busySecurity}
                    onClick={async () => {
                      setBusySecurity(true);
                      try {
                        await onRevokeSessions(user);
                      } finally {
                        setBusySecurity(false);
                      }
                    }}
                    className="ag-btn sm bad"
                  >
                    Revoke All Sessions
                  </button>
                </div>
              ) : null}
              {thisUserSessions.length > 0 ? (
                thisUserSessions.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-[#152447] text-[10px] font-extrabold uppercase text-sky-300">
                          {s.status}
                        </span>
                        <span className="font-bold text-white uppercase">{s.method}</span>
                        <span className="text-[11px] font-mono text-[#7d8db0]">ID: {s.id}</span>
                      </div>
                      <p className="text-[11px] font-mono text-[#cbd5e1]">
                        {s.deviceModel || s.deviceType} · {s.osName} · {s.browserName || 'Browser'} · v{s.appVersion}
                      </p>
                      <p className="text-[11px] font-mono text-[#94a3b8]">
                        IP: {s.ipAddress || '—'} · {[s.geoCity, s.geoState, s.geoCountry].filter(Boolean).join(', ') || '—'} · ISP: {s.isp || '—'}
                      </p>
                    </div>
                    <div className="text-right font-mono text-[11px] text-[#7d8db0]">
                      <div>Started: {formatMs(s.startedAtMs)}</div>
                      <div>Heartbeat: {formatMs(s.lastHeartbeatMs)}</div>
                      {s.endedAtMs ? <div>Ended: {formatMs(s.endedAtMs)}</div> : null}
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7d8db0]">No recorded session documents yet for this player.</p>
              )}
            </div>
          )}

          {/* 3. LOGIN HISTORY */}
          {tab === 'logins' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="ag-stat">
                  <b className="text-[#38bdf8]">{loginFreq.today}</b>
                  <small>Logins Today</small>
                </div>
                <div className="ag-stat">
                  <b className="text-emerald-400">{loginFreq.last7d}</b>
                  <small>Last 7 Days</small>
                </div>
                <div className="ag-stat">
                  <b className="text-white">{loginFreq.allTime}</b>
                  <small>All-Time Logins</small>
                </div>
                <div className="ag-stat">
                  <b className="text-amber-300 text-sm">
                    {user.lastLoginAtMs ? formatRelativeTimeAgo(user.lastLoginAtMs, nowMs) : 'Never'}
                  </b>
                  <small>{user.lastLoginAtMs ? formatMs(user.lastLoginAtMs) : 'Last Login'}</small>
                </div>
              </div>

              {userLogins.length > 0 ? (
                userLogins.map((l) => (
                  <div
                    key={l.id}
                    className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                            l.status === 'success'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-red-500/15 text-red-300'
                          }`}
                        >
                          {l.status}
                        </span>
                        <span className="font-bold text-white uppercase">{l.method}</span>
                        {l.eventType ? (
                          <span className="px-2 py-0.5 rounded bg-[#152447] text-[10px] font-bold uppercase text-sky-300">
                            {l.eventType}
                          </span>
                        ) : null}
                        {l.suspicious ? (
                          <span className="text-[10px] font-extrabold text-amber-300">
                            · SUSPICIOUS
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-[#94a3b8] mt-1 font-mono">
                        Email: {l.email} {l.phoneNumber ? `· Phone: ${l.phoneNumber}` : ''}
                      </p>
                      <p className="text-[11px] text-[#cbd5e1] mt-0.5 font-mono">
                        {l.deviceModel || l.deviceType} · {l.osName} · {l.browserName || 'Browser'} · v{l.appVersion}
                      </p>
                      <p className="text-[11px] text-[#7d8db0] mt-0.5 font-mono">
                        IP: {l.ipAddress || '—'} · {[l.geoCity, l.geoState, l.geoCountry].filter(Boolean).join(', ') || l.approxRegion || '—'} {l.isp ? `· ISP: ${l.isp}` : ''}
                      </p>
                      {l.note ? <p className="text-[11px] text-[#cbd5e1] mt-0.5">{l.note}</p> : null}
                    </div>
                    <div className="text-right font-mono text-[11px] text-[#7d8db0]">
                      {l.createdAt?.toMillis ? (
                        <div className="text-[#38bdf8] font-bold">
                          {formatRelativeTimeAgo(l.createdAt.toMillis(), nowMs)}
                        </div>
                      ) : null}
                      <div>{formatFirestoreTime(l.createdAt)}</div>
                      {l.logoutAtMs ? <div>Logout: {formatMs(l.logoutAtMs)}</div> : null}
                      {l.sessionDurationSec !== undefined ? (
                        <div className="text-sky-300">{l.sessionDurationSec}s session</div>
                      ) : null}
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7d8db0]">No login activity recorded yet for this player.</p>
              )}
            </div>
          )}

          {/* 3B. USER ACTIVITY TIMELINE */}
          {tab === 'activity' && (
            <div className="space-y-2.5">
              {thisUserActivities.length > 0 ? (
                thisUserActivities.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#152447] text-[10px] font-extrabold uppercase text-sky-300">
                          {ev.eventType.replace(/_/g, ' ')}
                        </span>
                        <span className="font-bold text-white">{ev.title}</span>
                      </div>
                      <p className="text-[#cbd5e1]">{ev.details}</p>
                      {(ev.ipAddress || ev.geoLocation || ev.deviceInfo) ? (
                        <p className="text-[10.5px] font-mono text-[#7d8db0]">
                          {[ev.deviceInfo, ev.ipAddress, ev.geoLocation].filter(Boolean).join(' · ')}
                        </p>
                      ) : null}
                    </div>
                    <span className="text-[11px] font-mono text-[#7d8db0] shrink-0">
                      {formatMs(ev.timestampMs)}
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7d8db0]">No detailed activity events recorded yet for this user.</p>
              )}
            </div>
          )}

          {/* 4. COIN WALLET & ADJUSTMENT */}
          {tab === 'wallet' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="ag-stat">
                  <b className="text-[#38bdf8]">{user.coins}</b>
                  <small>Total Coins</small>
                </div>
                <div className="ag-stat">
                  <b className="text-[#facc15]">{winningCoins}</b>
                  <small>Winning Coins</small>
                </div>
                <div className="ag-stat">
                  <b className="text-emerald-400">{user.totalCoinsEarned || 0}</b>
                  <small>Total Earned</small>
                </div>
                <div className="ag-stat">
                  <b className="text-rose-400">{user.totalCoinsSpent || 0}</b>
                  <small>Total Spent</small>
                </div>
              </div>

              {canEditTargetCoins ? (
                <form
                  onSubmit={handleCoinSubmit}
                  className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3"
                >
                  <div className="flex items-center gap-2">
                    <Coins className="w-4 h-4 text-[#f5b727]" />
                    <h3 className="text-sm font-extrabold text-white">
                      Secure Coin Balance Adjustment
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <span className="ag-lbl" style={{ marginTop: 0 }}>
                        Adjustment Type
                      </span>
                      <select
                        className="ag-input"
                        value={coinMode}
                        onChange={(e) => setCoinMode(e.target.value as typeof coinMode)}
                      >
                        <option value="add">Add Coins (+)</option>
                        <option value="deduct">Deduct Coins (-)</option>
                        <option value="set">Set Exact Custom Amount (=)</option>
                        <option value="bonus">Give Bonus Coins (+)</option>
                        <option value="compensation">Give Compensation Coins (+)</option>
                        <option value="fraud_remove">Remove Fraud / Banned Coins (-)</option>
                      </select>
                    </div>
                    <div>
                      <span className="ag-lbl" style={{ marginTop: 0 }}>
                        {coinMode === 'set' ? 'Target Total Balance' : 'Coin Amount'}
                      </span>
                      <input
                        type="number"
                        min={0}
                        className="ag-input font-mono"
                        value={coinAmount}
                        onChange={(e) => setCoinAmount(e.target.value)}
                      />
                    </div>
                  </div>
                  <div>
                    <span className="ag-lbl" style={{ marginTop: 0 }}>
                      Mandatory Transaction Reason / Audit Note
                    </span>
                    <input
                      className="ag-input"
                      value={coinReason}
                      onChange={(e) => setCoinReason(e.target.value)}
                      placeholder="e.g. Manual match compensation or fraud reversal"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[#cbd5e1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={adjustWinning}
                      onChange={(e) => setAdjustWinning(e.target.checked)}
                      className="accent-[#38bdf8]"
                    />
                    <span>Also update Game Win Coins (withdrawable balance)</span>
                  </label>
                  <button type="submit" disabled={busyCoins} className="ag-btn">
                    {busyCoins ? 'Applying Transaction...' : 'Apply Coin Transaction'}
                  </button>
                </form>
              ) : (
                <p className="text-xs text-[#94a3b8]">
                  Your role does not have permission to modify player coin balances.
                </p>
              )}
            </div>
          )}

          {/* 5. COIN LEDGER */}
          {tab === 'coin_tx' && (
            <div className="space-y-2.5">
              {userCoinTxs.length > 0 ? (
                userCoinTxs.map((tx) => (
                  <div
                    key={tx.id}
                    className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-[#152447] text-sky-300">
                          {txTypeLabel(tx.type)}
                        </span>
                        <span className="font-mono text-[11px] text-[#7d8db0]">
                          ID: {tx.id.slice(0, 10)}
                        </span>
                      </div>
                      <p className="text-white font-semibold mt-1">{tx.reason}</p>
                      <p className="text-[11px] text-[#94a3b8] font-mono">
                        By {tx.adminEmail} · {formatFirestoreTime(tx.createdAt)}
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
                <p className="text-xs text-[#7d8db0]">No admin coin ledger entries for this user yet.</p>
              )}
            </div>
          )}

          {/* 6. TOURNAMENT HISTORY */}
          {tab === 'tournaments' && (
            <div className="space-y-2.5">
              {userTournaments.length > 0 ? (
                userTournaments.map(({ tournament: t, slot: s }) => (
                  <div
                    key={`${t.id}_${s.id}`}
                    className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-extrabold text-white">
                        {t.title} ({t.mode})
                      </p>
                      <p className="text-[11px] text-[#94a3b8] font-mono mt-0.5">
                        Slot #{s.slot} · Paid {s.feePaid} 𝐀𝐆 · Status: {t.status.toUpperCase()}
                        {s.approvalStatus ? ` · Reg: ${s.approvalStatus.toUpperCase()}` : ''}
                      </p>
                    </div>
                    {t.winnerUid === user.uid ? (
                      <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 font-extrabold">
                        WINNER (+{t.prize} 𝐀𝐆)
                      </span>
                    ) : null}
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7d8db0]">No tournament registrations found for this player.</p>
              )}
            </div>
          )}

          {/* 7. PAYMENT HISTORY */}
          {tab === 'payments' && (
            <div className="space-y-2.5">
              {userPayments.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-bold text-white">
                      UPI Deposit · Rs. {p.amount}
                    </p>
                    <p className="text-[11px] text-[#94a3b8] font-mono">
                      Tx: {p.id} · UTR: {p.utr} · {formatFirestoreTime(p.createdAt)}
                    </p>
                  </div>
                  <span className="uppercase font-extrabold text-[11px] text-[#38bdf8]">
                    {p.status}
                  </span>
                </div>
              ))}
              {userWithdrawals.map((w) => (
                <div
                  key={w.id}
                  className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-bold text-white">
                      {w.method === 'google_play' ? 'Redeem Withdrawal' : 'UPI Withdrawal'} · Rs.{' '}
                      {w.amountRs} ({w.coinsRequested} 𝐀𝐆)
                    </p>
                    <p className="text-[11px] text-[#94a3b8] font-mono">
                      Target: {w.payoutTarget || w.upiId} · {formatFirestoreTime(w.createdAt)}
                    </p>
                  </div>
                  <span className="uppercase font-extrabold text-[11px] text-amber-300">
                    {w.status}
                  </span>
                </div>
              ))}
              {userPayments.length === 0 && userWithdrawals.length === 0 ? (
                <p className="text-xs text-[#7d8db0]">No payment or withdrawal records yet.</p>
              ) : null}
            </div>
          )}

          {/* 8. REWARDS */}
          {tab === 'rewards' && (
            <div className="space-y-2.5">
              {loadingRewards ? (
                <p className="text-xs text-[#7d8db0]">Loading reward logs...</p>
              ) : rewardLogs.length > 0 ? (
                rewardLogs.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-white">{r.label}</p>
                      <p className="text-[11px] text-[#94a3b8] font-mono">
                        {r.type} · {formatFirestoreTime(r.createdAt)}
                      </p>
                    </div>
                    <span className="font-mono font-extrabold text-emerald-400">
                      +{r.amount} 𝐀𝐆
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7d8db0]">No daily task / spin / ad reward logs yet.</p>
              )}
            </div>
          )}

          {/* 9. SUPPORT TICKETS */}
          {tab === 'support' && (
            <div className="space-y-2.5">
              {userTickets.length > 0 ? (
                userTickets.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{t.subject}</span>
                      <span className="uppercase text-[10px] font-extrabold text-[#38bdf8]">
                        {t.status}
                      </span>
                    </div>
                    <p className="text-[#cbd5e1]">{t.description}</p>
                    {t.replyText ? (
                      <p className="text-[11px] text-emerald-300 pt-1">
                        Admin Reply: {t.replyText}
                      </p>
                    ) : null}
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7d8db0]">No support tickets or reports submitted by this user.</p>
              )}
            </div>
          )}

          {/* 10. BAN & MODERATION */}
          {tab === 'bans' && (
            <div className="space-y-4">
              {isProtectedOwner ? (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-950/20 p-4 text-xs font-bold text-amber-200">
                  Protected Owner account ({user.email}). No admin or super admin can ban, suspend, restrict, deactivate, or delete the Owner.
                </div>
              ) : null}
              {canModerateTarget ? (
                <div className="rounded-2xl border border-red-500/30 bg-[#0b1530] p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-red-400" />
                    <h3 className="text-sm font-extrabold text-white">
                      Account Moderation &amp; Session Control
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <span className="ag-lbl" style={{ marginTop: 0 }}>
                        Action
                      </span>
                      <select
                        className="ag-input"
                        value={modAction}
                        onChange={(e) => {
                          setModAction(e.target.value as typeof modAction);
                          setConfirmModStep(false);
                        }}
                      >
                        <option value="suspend">Temporarily Suspend</option>
                        <option value="ban">Permanently Ban</option>
                        <option value="restrict">Restrict Tournament Access</option>
                        <option value="deactivate">Deactivate Account</option>
                        <option value="delete">Soft-Delete Account</option>
                        <option value="restore">Restore Deactivated / Deleted Account</option>
                        <option value="unban">Unban / Restore Active Status</option>
                      </select>
                    </div>
                    {modAction === 'suspend' ? (
                      <div>
                        <span className="ag-lbl" style={{ marginTop: 0 }}>
                          Suspension Duration (Hours)
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={87600}
                          className="ag-input font-mono"
                          value={durationHours}
                          onChange={(e) => setDurationHours(e.target.value)}
                        />
                      </div>
                    ) : null}
                  </div>

                  <div>
                    <span className="ag-lbl" style={{ marginTop: 0 }}>
                      Moderation Reason (Recorded in Audit Log)
                    </span>
                    <input
                      className="ag-input"
                      value={modReason}
                      onChange={(e) => setModReason(e.target.value)}
                      placeholder="e.g. Multiple FF UID accounts or hacking report verified"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-xs text-[#cbd5e1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={revokeSessions}
                      onChange={(e) => setRevokeSessions(e.target.checked)}
                      className="accent-red-500"
                    />
                    <span>Immediately revoke active app sessions on this account</span>
                  </label>

                  {!confirmModStep ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (modReason.trim().length < 2) return;
                        setConfirmModStep(true);
                      }}
                      className={`ag-btn sm ${modAction === 'unban' ? 'ok' : 'bad'}`}
                    >
                      Continue to Confirmation
                    </button>
                  ) : (
                    <div className="rounded-xl border border-red-500/50 bg-red-950/35 p-3 space-y-2.5">
                      <p className="text-xs font-bold text-red-200">
                        Confirm {modAction.toUpperCase()} for {user.ign || user.email}? Reason:{' '}
                        {modReason}
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmModStep(false)}
                          className="ag-btn sm ghost"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busyMod}
                          onClick={() => void handleModerateSubmit()}
                          className={`ag-btn sm ${modAction === 'unban' ? 'ok' : 'bad'}`}
                        >
                          {busyMod ? 'Applying...' : `Confirm ${modAction.toUpperCase()}`}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : null}

              <div className="space-y-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#94a3b8]">
                  Ban &amp; Restriction History ({userBans.length})
                </h4>
                {userBans.length > 0 ? (
                  userBans.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-extrabold uppercase text-red-300">
                          {b.action}
                        </span>{' '}
                        {b.durationHours ? `(${b.durationHours}h)` : ''}
                        <p className="text-[#cbd5e1] mt-0.5">{b.reason}</p>
                        <p className="text-[11px] text-[#94a3b8] font-mono">
                          By {b.adminEmail} · {formatFirestoreTime(b.createdAt)}
                        </p>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-[#7d8db0]">Clean record — no prior bans or suspensions.</p>
                )}
              </div>
            </div>
          )}

          {/* 10B. SECURITY & PASSWORD RECOVERY */}
          {tab === 'recovery' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-white">Authentication &amp; Recovery Controls</h3>
                <p className="text-xs text-[#94a3b8] leading-relaxed">
                  Auth Method: <strong className="text-white uppercase">{user.authMethod || 'email'}</strong> · Passwords are managed securely via Firebase Auth hashes and are never visible in plaintext.
                </p>
                <div className="flex flex-wrap gap-2">
                  {onPasswordReset && canModerateTarget ? (
                    <>
                      <button
                        type="button"
                        disabled={busySecurity}
                        onClick={async () => {
                          setBusySecurity(true);
                          try {
                            await onPasswordReset(user, 'send_reset_email');
                          } finally {
                            setBusySecurity(false);
                          }
                        }}
                        className="ag-btn sm"
                      >
                        Send Password Reset Email
                      </button>
                      <button
                        type="button"
                        disabled={busySecurity}
                        onClick={async () => {
                          setBusySecurity(true);
                          try {
                            await onPasswordReset(
                              user,
                              user.forcePasswordReset ? 'clear_force_reset' : 'force_reset_next_login'
                            );
                          } finally {
                            setBusySecurity(false);
                          }
                        }}
                        className={`ag-btn sm ${user.forcePasswordReset ? 'ok' : 'ghost'}`}
                      >
                        {user.forcePasswordReset
                          ? 'Clear Forced Password Reset'
                          : 'Force Password Reset on Next Login'}
                      </button>
                    </>
                  ) : null}
                  {onRevokeSessions && canModerateTarget ? (
                    <button
                      type="button"
                      disabled={busySecurity}
                      onClick={async () => {
                        setBusySecurity(true);
                        try {
                          await onRevokeSessions(user);
                        } finally {
                          setBusySecurity(false);
                        }
                      }}
                      className="ag-btn sm bad"
                    >
                      Revoke All Active Sessions
                    </button>
                  ) : null}
                </div>
                {user.passwordResetRequestedAtMs ? (
                  <p className="text-[11px] font-mono text-sky-300">
                    Last password reset triggered: {formatMs(user.passwordResetRequestedAtMs)}
                  </p>
                ) : null}
              </div>
            </div>
          )}

          {/* 11. ADMIN ACTIVITY FOR THIS USER */}
          {tab === 'admin_activity' && (
            <div className="space-y-2.5">
              {userAdminLogs.length > 0 ? (
                userAdminLogs.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-[#38bdf8]">{a.action}</span>
                      <span className="text-[10px] font-mono text-[#7d8db0]">
                        {formatFirestoreTime(a.createdAt)}
                      </span>
                    </div>
                    <p className="text-[#cbd5e1]">{a.details}</p>
                    <p className="text-[11px] font-mono text-[#94a3b8]">
                      {a.adminEmail} ({a.adminRole})
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#7d8db0]">No admin audit entries recorded for this player.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Coins,
  Cpu,
  Database,
  Gamepad2,
  HardDrive,
  Image as ImageIcon,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  TrendingUp,
  Trophy,
  UserPlus,
  Users,
  Video,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { doc, getDocFromServer } from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { auth, db } from '../firebase';
import { getTodayKey } from '../services/agBattleService';
import {
  AdminSafeUser,
  CoinTransaction,
  LoginActivityLog,
  PaymentRequest,
  PublicSettings,
  ScreenRecordingRecord,
  Tournament,
  UserSessionRecord,
  WithdrawalRequest,
} from '../types/ag';
import { resolveApiUrl, safeParseJsonResponse } from '../utils/capacitorBridge';
import { useAppPreferences } from '../utils/i18n';
import { formatFirestoreTime } from '../utils/imageUtils';
import { AgCoinIcon } from './AgCoinIcon';

export type AdminTab =
  | 'dash'
  | 'tour'
  | 'results'
  | 'pay'
  | 'users'
  | 'monitor'
  | 'logins'
  | 'camera'
  | 'recordings'
  | 'coins'
  | 'support'
  | 'push'
  | 'ann'
  | 'ban'
  | 'rbac'
  | 'logs'
  | 'admob'
  | 'set';

type ActivityFilter = 'all' | 'users' | 'payments' | 'matches';

interface SystemHealthSnapshot {
  ok: boolean;
  status: 'healthy' | 'degraded' | 'offline';
  timestampMs: number;
  uptimeSec: number;
  nodeVersion: string;
  apiLatencyMs: number;
  firestore: {
    ok: boolean;
    latencyMs: number;
  };
  memory: {
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
  };
  realtime: {
    cameraPublishersCount: number;
    cameraViewersCount: number;
    wsClientsCount: number;
  };
  push: {
    subscriptionsCount: number;
    uniqueUsersCount: number;
    scheduledJobsCount: number;
  };
  storage: {
    recordingFiles: number;
    recordingBytes: number;
    maxQuotaBytes: number;
    usedPct: number;
    pendingChunkSessions: number;
  };
}

interface AdminDashboardProps {
  pubSet: PublicSettings;
  players: AdminSafeUser[];
  nonAdminPlayers: AdminSafeUser[];
  tournaments: Tournament[];
  payments: PaymentRequest[];
  pendingPayments: PaymentRequest[];
  withdrawals?: WithdrawalRequest[];
  coinTransactions?: CoinTransaction[];
  loginLogs?: LoginActivityLog[];
  userSessions?: UserSessionRecord[];
  screenRecordings?: ScreenRecordingRecord[];
  pendingSupportCount?: number;
  totalRevenue: number;
  coinsInCirc: number;
  totalSlotsBooked: number;
  canLiveMetrics?: boolean;
  canAccessTab?: (tab: AdminTab) => boolean;
  onPaymentAction: (p: PaymentRequest, ok: boolean) => void;
  onNavigateTab?: (tab: AdminTab) => void;
}

const ONLINE_WINDOW_MS = 120_000;
const IDLE_WINDOW_MS = 600_000;
const REFRESH_INTERVAL_OPTIONS = [
  { label: '5s', ms: 5_000 },
  { label: '10s', ms: 10_000 },
  { label: '30s', ms: 30_000 },
  { label: '60s', ms: 60_000 },
  { label: 'Paused', ms: 0 },
] as const;

function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatUptimeDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

function formatRelativeSeconds(fromMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - fromMs) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

export function AdminDashboard({
  pubSet,
  nonAdminPlayers,
  tournaments,
  payments,
  pendingPayments,
  withdrawals = [],
  coinTransactions = [],
  loginLogs = [],
  userSessions = [],
  screenRecordings = [],
  pendingSupportCount = 0,
  totalRevenue,
  coinsInCirc,
  totalSlotsBooked,
  canLiveMetrics = true,
  canAccessTab,
  onPaymentAction,
  onNavigateTab,
}: AdminDashboardProps) {
  const { resolvedTheme } = useAppPreferences();
  const todayKey = getTodayKey();
  const todayIsoPrefix = useMemo(() => toDayKey(new Date()), []);
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');
  const [analyticsRange, setAnalyticsRange] = useState<'7d' | '14d' | '30d' | 'all'>('30d');
  const [previewProof, setPreviewProof] = useState<PaymentRequest | null>(null);

  const allowTab = (tab: AdminTab): boolean => (canAccessTab ? canAccessTab(tab) : true);
  const navigateIfAllowed = (tab: AdminTab) => {
    if (allowTab(tab)) {
      onNavigateTab?.(tab);
    }
  };

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [refreshIntervalMs, setRefreshIntervalMs] = useState<number>(10_000);
  const [healthLoading, setHealthLoading] = useState(false);
  const [lastRefreshedMs, setLastRefreshedMs] = useState<number>(() => Date.now());
  const [countdownSec, setCountdownSec] = useState<number>(10);
  const [healthSnap, setHealthSnap] = useState<SystemHealthSnapshot | null>(null);
  const [healthError, setHealthError] = useState<string>('');
  const probeInFlightRef = useRef(false);

  const runLiveHealthProbe = useCallback(async () => {
    if (!canLiveMetrics || probeInFlightRef.current) return;
    probeInFlightRef.current = true;
    setHealthLoading(true);
    const tickStart = Date.now();
    setNowMs(tickStart);

    try {
      const token = await auth.currentUser?.getIdToken().catch(() => null);
      const fsPromise = (async () => {
        const fsT0 = performance.now();
        try {
          await getDocFromServer(doc(db, 'settings', 'public'));
          return { ok: true, latencyMs: Math.max(1, Math.round(performance.now() - fsT0)) };
        } catch {
          return { ok: false, latencyMs: Math.max(1, Math.round(performance.now() - fsT0)) };
        }
      })();

      const apiPromise = (async () => {
        if (!token) {
          return { ok: false, latencyMs: 0, payload: null as SystemHealthSnapshot | null, err: 'Not signed in' };
        }
        const apiT0 = performance.now();
        try {
          const res = await fetch(resolveApiUrl('/api/admin/system-health'), {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store',
          });
          const latencyMs = Math.max(1, Math.round(performance.now() - apiT0));
          const data = await safeParseJsonResponse<
            Omit<SystemHealthSnapshot, 'apiLatencyMs'> & { error?: string }
          >(res);
          if (!res.ok) {
            return {
              ok: false,
              latencyMs,
              payload: null as SystemHealthSnapshot | null,
              err: data?.error || `HTTP ${res.status}`,
            };
          }
          if (!data) {
            return {
              ok: false,
              latencyMs,
              payload: null as SystemHealthSnapshot | null,
              err: 'API returned HTML instead of JSON',
            };
          }
          return {
            ok: true,
            latencyMs,
            payload: { ...data, apiLatencyMs: latencyMs },
            err: '',
          };
        } catch (err) {
          return {
            ok: false,
            latencyMs: Math.max(1, Math.round(performance.now() - apiT0)),
            payload: null as SystemHealthSnapshot | null,
            err: err instanceof Error ? err.message : 'Network error',
          };
        }
      })();

      const [fsRes, apiRes] = await Promise.all([fsPromise, apiPromise]);
      const completedMs = Date.now();
      setNowMs(completedMs);
      setLastRefreshedMs(completedMs);

      if (apiRes.ok && apiRes.payload) {
        const effectiveFirestoreOk = fsRes.ok && apiRes.payload.firestore.ok;
        const effectiveFirestoreLatency = fsRes.ok
          ? fsRes.latencyMs
          : apiRes.payload.firestore.latencyMs;
        const isDegraded =
          !effectiveFirestoreOk ||
          apiRes.payload.status === 'degraded' ||
          apiRes.payload.apiLatencyMs > 2500;
        setHealthSnap({
          ...apiRes.payload,
          status: isDegraded ? 'degraded' : 'healthy',
          firestore: {
            ok: effectiveFirestoreOk,
            latencyMs: effectiveFirestoreLatency,
          },
        });
        setHealthError('');
      } else if (fsRes.ok) {
        // Firestore live connection is healthy even if static preview lacks Node API route
        setHealthError('');
        setHealthSnap((prev) => ({
          ok: true,
          status: 'healthy',
          timestampMs: completedMs,
          uptimeSec: prev?.uptimeSec || Math.round(performance.now() / 1000),
          nodeVersion: prev?.nodeVersion || 'Vercel/Client',
          apiLatencyMs: apiRes.latencyMs,
          firestore: fsRes,
          memory: prev?.memory || { rssMb: 0, heapUsedMb: 0, heapTotalMb: 0 },
          realtime: prev?.realtime || { cameraPublishersCount: 0, cameraViewersCount: 0, wsClientsCount: 0 },
          push: prev?.push || { subscriptionsCount: 0, uniqueUsersCount: 0, scheduledJobsCount: 0 },
          storage: prev?.storage || {
            recordingFiles: 0,
            recordingBytes: 0,
            maxQuotaBytes: 0,
            usedPct: 0,
            pendingChunkSessions: 0,
          },
        }));
      } else {
        setHealthError(apiRes.err || 'Firestore and health endpoint unreachable');
        setHealthSnap((prev) => ({
          ok: false,
          status: 'offline',
          timestampMs: completedMs,
          uptimeSec: prev?.uptimeSec || 0,
          nodeVersion: prev?.nodeVersion || '-',
          apiLatencyMs: apiRes.latencyMs,
          firestore: fsRes,
          memory: prev?.memory || { rssMb: 0, heapUsedMb: 0, heapTotalMb: 0 },
          realtime: prev?.realtime || { cameraPublishersCount: 0, cameraViewersCount: 0, wsClientsCount: 0 },
          push: prev?.push || { subscriptionsCount: 0, uniqueUsersCount: 0, scheduledJobsCount: 0 },
          storage: prev?.storage || {
            recordingFiles: 0,
            recordingBytes: 0,
            maxQuotaBytes: 0,
            usedPct: 0,
            pendingChunkSessions: 0,
          },
        }));
      }
    } finally {
      probeInFlightRef.current = false;
      setHealthLoading(false);
    }
  }, [canLiveMetrics]);

  useEffect(() => {
    if (!canLiveMetrics) {
      const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
      return () => window.clearInterval(t);
    }
    void runLiveHealthProbe();
    if (refreshIntervalMs <= 0) {
      setCountdownSec(0);
      return;
    }
    let remaining = Math.round(refreshIntervalMs / 1000);
    setCountdownSec(remaining);
    const ticker = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        remaining = Math.round(refreshIntervalMs / 1000);
        void runLiveHealthProbe();
      }
      setCountdownSec(remaining);
    }, 1000);
    return () => window.clearInterval(ticker);
  }, [canLiveMetrics, refreshIntervalMs, runLiveHealthProbe]);

  const totalUsersCount = nonAdminPlayers.length;

  const bannedOrSuspendedCount = useMemo(
    () =>
      nonAdminPlayers.filter(
        (p) => p.banned || p.accountStatus === 'banned' || p.accountStatus === 'suspended'
      ).length,
    [nonAdminPlayers]
  );

  const activeNonBannedCount = Math.max(0, totalUsersCount - bannedOrSuspendedCount);

  const onlineUsersCount = useMemo(() => {
    const ids = new Set<string>();
    nonAdminPlayers.forEach((p) => {
      if (
        !p.banned &&
        p.accountStatus !== 'deactivated' &&
        p.accountStatus !== 'deleted' &&
        p.lastSeenMs &&
        nowMs - p.lastSeenMs <= ONLINE_WINDOW_MS
      ) {
        ids.add(p.uid);
      }
    });
    userSessions.forEach((s) => {
      const hb = s.lastHeartbeatMs || s.startedAtMs || 0;
      if (s.status === 'online' && hb && nowMs - hb <= ONLINE_WINDOW_MS) {
        ids.add(s.userId);
      }
    });
    return ids.size;
  }, [nonAdminPlayers, userSessions, nowMs]);

  const offlineUsersCount = Math.max(0, totalUsersCount - onlineUsersCount);

  const successfulLoginsTodayCount = useMemo(
    () =>
      loginLogs.filter((l) => {
        if (l.status !== 'success') return false;
        if (l.eventType && l.eventType !== 'login') return false;
        return Boolean(l.createdAt && toDayKey(l.createdAt.toDate()) === todayIsoPrefix);
      }).length,
    [loginLogs, todayIsoPrefix]
  );

  const newUsersTodayCount = useMemo(
    () =>
      nonAdminPlayers.filter((p) => {
        if (!p.createdAt) return false;
        return toDayKey(p.createdAt.toDate()) === todayIsoPrefix;
      }).length,
    [nonAdminPlayers, todayIsoPrefix]
  );

  const activeTodayCount = useMemo(() => {
    const ids = new Set<string>();
    nonAdminPlayers.forEach((p) => {
      if (
        !p.banned &&
        ((p.lastLoginAtMs && toDayKey(new Date(p.lastLoginAtMs)) === todayIsoPrefix) ||
          (p.lastSeenMs && toDayKey(new Date(p.lastSeenMs)) === todayIsoPrefix) ||
          p.lastDailyLoginDate === todayKey ||
          p.lastCheckInDate === todayKey ||
          p.lastAdDate === todayKey ||
          p.lastSpinDate === todayKey)
      ) {
        ids.add(p.uid);
      }
    });
    userSessions.forEach((s) => {
      const ms = s.lastHeartbeatMs || s.startedAtMs || 0;
      if (ms && toDayKey(new Date(ms)) === todayIsoPrefix) {
        ids.add(s.userId);
      }
    });
    return ids.size;
  }, [nonAdminPlayers, userSessions, todayIsoPrefix, todayKey]);

  const totalCoinsDistributed = useMemo(() => {
    const ledgerInflow = coinTransactions
      .filter((t) => t.delta > 0)
      .reduce((sum, t) => sum + t.delta, 0);
    const profileEarned = nonAdminPlayers.reduce(
      (sum, p) => sum + (Number(p.totalCoinsEarned) || 0),
      0
    );
    return Math.max(ledgerInflow, profileEarned);
  }, [coinTransactions, nonAdminPlayers]);

  const totalCoinsDeducted = useMemo(() => {
    const ledgerOutflow = coinTransactions
      .filter((t) => t.delta < 0)
      .reduce((sum, t) => sum + Math.abs(t.delta), 0);
    const profileSpent = nonAdminPlayers.reduce(
      (sum, p) => sum + (Number(p.totalCoinsSpent) || 0),
      0
    );
    return Math.max(ledgerOutflow, profileSpent);
  }, [coinTransactions, nonAdminPlayers]);

  const upcomingTournamentsCount = useMemo(
    () => tournaments.filter((t) => t.status === 'upcoming' || t.status === 'open').length,
    [tournaments]
  );

  const ongoingTournamentsCount = useMemo(
    () => tournaments.filter((t) => t.status === 'ongoing').length,
    [tournaments]
  );

  const completedTournamentsCount = useMemo(
    () => tournaments.filter((t) => t.status === 'done').length,
    [tournaments]
  );

  const totalSlotCapacity = useMemo(
    () => tournaments.reduce((sum, t) => sum + (t.slots || 0), 0),
    [tournaments]
  );

  const approvedPaymentCount = useMemo(
    () => payments.filter((p) => p.status === 'approved').length,
    [payments]
  );

  const pendingWithdrawalsCount = useMemo(
    () => withdrawals.filter((w) => w.status === 'pending').length,
    [withdrawals]
  );

  const idleUsersCount = useMemo(() => {
    const onlineIds = new Set<string>();
    const idleIds = new Set<string>();
    nonAdminPlayers.forEach((p) => {
      if (!p.banned && p.accountStatus !== 'deactivated' && p.accountStatus !== 'deleted' && p.lastSeenMs) {
        const age = nowMs - p.lastSeenMs;
        if (age <= ONLINE_WINDOW_MS) onlineIds.add(p.uid);
        else if (age <= IDLE_WINDOW_MS) idleIds.add(p.uid);
      }
    });
    userSessions.forEach((s) => {
      const hb = s.lastHeartbeatMs || s.startedAtMs || 0;
      if (!hb) return;
      const age = nowMs - hb;
      if (s.status === 'online' && age <= ONLINE_WINDOW_MS) {
        onlineIds.add(s.userId);
        idleIds.delete(s.userId);
      } else if ((s.status === 'online' || s.status === 'idle') && age <= IDLE_WINDOW_MS) {
        if (!onlineIds.has(s.userId)) idleIds.add(s.userId);
      }
    });
    return idleIds.size;
  }, [nonAdminPlayers, userSessions, nowMs]);

  const liveStreamingPlayersCount = useMemo(
    () =>
      nonAdminPlayers.filter(
        (p) =>
          Boolean(p.cameraSessionActive) ||
          p.cameraSharingStatus === 'Sharing Active'
      ).length,
    [nonAdminPlayers]
  );

  const activeUploadsCount = useMemo(
    () =>
      screenRecordings.filter(
        (r) => r.status === 'Recording' || r.status === 'Uploading'
      ).length,
    [screenRecordings]
  );

  const liveActiveSessionsList = useMemo(() => {
    const sessionRows = userSessions
      .filter(
        (s) =>
          (s.status === 'online' || s.status === 'idle') &&
          nowMs - (s.lastHeartbeatMs || s.startedAtMs || 0) <= IDLE_WINDOW_MS
      )
      .sort((a, b) => (b.lastHeartbeatMs || 0) - (a.lastHeartbeatMs || 0))
      .slice(0, 4)
      .map((s) => ({
        id: s.id,
        label: s.username || s.email.split('@')[0],
        meta: `${s.deviceType || 'Device'} · ${s.osName || 'OS'}`,
        online: nowMs - (s.lastHeartbeatMs || 0) <= ONLINE_WINDOW_MS && s.status === 'online',
        seenMs: s.lastHeartbeatMs || s.startedAtMs || nowMs,
      }));
    if (sessionRows.length > 0) return sessionRows;

    return nonAdminPlayers
      .filter((p) => p.lastSeenMs && nowMs - p.lastSeenMs <= IDLE_WINDOW_MS && !p.banned)
      .sort((a, b) => (b.lastSeenMs || 0) - (a.lastSeenMs || 0))
      .slice(0, 4)
      .map((p) => ({
        id: p.uid,
        label: p.ign || p.name || p.email.split('@')[0],
        meta: `${p.deviceType || p.authMethod || 'Player'} · ${p.osName || 'App'}`,
        online: Boolean(p.lastSeenMs && nowMs - p.lastSeenMs <= ONLINE_WINDOW_MS),
        seenMs: p.lastSeenMs || nowMs,
      }));
  }, [userSessions, nonAdminPlayers, nowMs]);

  const recentMatchesFeed = useMemo(() => {
    return [...tournaments]
      .filter((t) => t.status !== 'cancelled')
      .sort((a, b) => {
        const rank = (s: string) =>
          s === 'ongoing' ? 4 : s === 'open' ? 3 : s === 'upcoming' ? 2 : 1;
        const rDiff = rank(b.status) - rank(a.status);
        if (rDiff !== 0) return rDiff;
        const bMs = b.updatedAt?.toMillis() || b.createdAt?.toMillis() || 0;
        const aMs = a.updatedAt?.toMillis() || a.createdAt?.toMillis() || 0;
        return bMs - aMs;
      })
      .slice(0, 4);
  }, [tournaments]);

  // 7-day trend across signups, deposits, login activity, and coin transactions
  const sevenDayStats = useMemo(() => {
    const days: {
      key: string;
      label: string;
      depositsRs: number;
      newUsers: number;
      loginsSuccess: number;
      loginsSuspicious: number;
      coinsAdded: number;
      coinsDeducted: number;
    }[] = [];
    const now = new Date();
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = toDayKey(d);
      const label = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      days.push({
        key,
        label,
        depositsRs: 0,
        newUsers: 0,
        loginsSuccess: 0,
        loginsSuspicious: 0,
        coinsAdded: 0,
        coinsDeducted: 0,
      });
    }
    const dayMap = new Map(days.map((d) => [d.key, d]));

    payments.forEach((p) => {
      if (p.status !== 'approved' || !p.createdAt) return;
      const row = dayMap.get(toDayKey(p.createdAt.toDate()));
      if (row) row.depositsRs += p.amount;
    });

    nonAdminPlayers.forEach((u) => {
      if (!u.createdAt) return;
      const row = dayMap.get(toDayKey(u.createdAt.toDate()));
      if (row) row.newUsers += 1;
    });

    loginLogs.forEach((l) => {
      if (!l.createdAt) return;
      const row = dayMap.get(toDayKey(l.createdAt.toDate()));
      if (!row) return;
      if (l.suspicious || l.status === 'failed') {
        row.loginsSuspicious += 1;
      } else {
        row.loginsSuccess += 1;
      }
    });

    coinTransactions.forEach((tx) => {
      if (!tx.createdAt) return;
      const row = dayMap.get(toDayKey(tx.createdAt.toDate()));
      if (!row) return;
      if (tx.delta >= 0) row.coinsAdded += tx.delta;
      else row.coinsDeducted += Math.abs(tx.delta);
    });

    return days;
  }, [payments, nonAdminPlayers, loginLogs, coinTransactions]);

  // Mode occupancy chart from live tournaments
  const modeChartData = useMemo(() => {
    const grouped: Record<string, { mode: string; booked: number; open: number }> = {};
    tournaments.forEach((t) => {
      const k = t.mode;
      if (!grouped[k]) {
        grouped[k] = { mode: k, booked: 0, open: 0 };
      }
      grouped[k].booked += t.filledSlots || 0;
      grouped[k].open += Math.max(0, (t.slots || 0) - (t.filledSlots || 0));
    });
    return Object.values(grouped).slice(0, 7);
  }, [tournaments]);

  const activityLogs = useMemo(() => {
    const userLogs = nonAdminPlayers.map((u) => ({
      id: `usr_${u.uid}`,
      category: 'users' as const,
      kind: u.banned ? 'User Banned' : 'User Joined',
      title: `${u.ign || u.name} (${u.email})`,
      subtitle: `${u.ffuid ? `FF UID: ${u.ffuid}` : 'UID not added'} · Ref: ${u.refCode}`,
      status: u.banned ? ('rejected' as const) : ('approved' as const),
      amountLabel: `${u.coins} 𝐀𝐆`,
      ms: u.createdAt?.toMillis() || 0,
      timeLabel: formatFirestoreTime(u.createdAt),
    }));

    const paymentLogs = payments.map((p) => ({
      id: `pay_${p.id}`,
      category: 'payments' as const,
      kind: p.status === 'refunded' ? 'Payment Refund' : 'UPI Top-Up',
      title: `${p.userIgn} · Rs. ${p.amount}`,
      subtitle: `UTR: ${p.utr}${p.processedBy ? ` · by ${p.processedBy}` : ''}`,
      status: p.status === 'refunded' ? ('rejected' as const) : p.status,
      amountLabel: p.status === 'refunded' ? `-Rs. ${p.amount}` : `+Rs. ${p.amount}`,
      ms: p.createdAt?.toMillis() || 0,
      timeLabel: formatFirestoreTime(p.createdAt),
    }));

    const payoutLogs = tournaments
      .filter((t) => t.status === 'done' && t.winnerIgn)
      .map((t) => ({
        id: `win_${t.id}`,
        category: 'matches' as const,
        kind: 'Prize Payout',
        title: `${t.winnerIgn} won ${t.title}`,
        subtitle: `Mode: ${t.mode} · ${t.filledSlots}/${t.slots} slots`,
        status: 'approved' as const,
        amountLabel: `${t.prize} 𝐀𝐆`,
        ms: t.updatedAt?.toMillis() || t.createdAt?.toMillis() || 0,
        timeLabel: formatFirestoreTime(t.updatedAt || t.createdAt),
      }));

    const createdMatchLogs = tournaments.map((t) => ({
      id: `trn_${t.id}`,
      category: 'matches' as const,
      kind: 'Tournament',
      title: `${t.title} (${t.mode})`,
      subtitle: `Status: ${t.status.toUpperCase()} · ${t.filledSlots}/${t.slots} slots · ${t.time}`,
      status: t.status === 'open' || t.status === 'done' ? ('approved' as const) : ('pending' as const),
      amountLabel: `${t.prize} 𝐀𝐆 prize`,
      ms: t.createdAt?.toMillis() || 0,
      timeLabel: formatFirestoreTime(t.createdAt),
    }));

    const withdrawalLogs = withdrawals.map((w) => {
      const target = w.payoutTarget || w.upiId || '-';
      return {
        id: `wd_${w.id}`,
        category: 'payments' as const,
        kind: w.method === 'google_play' ? 'Redeem Code' : 'UPI Withdraw',
        title: `${w.userIgn} · ${w.coinsRequested} 𝐀𝐆 (Rs. ${w.amountRs})`,
        subtitle: `${w.method === 'google_play' ? `Email: ${target}` : `UPI: ${target}`}${
          w.processedBy ? ` · by ${w.processedBy}` : ''
        }`,
        status: w.status,
        amountLabel: `-${w.coinsRequested} 𝐀𝐆`,
        ms: w.createdAt?.toMillis() || 0,
        timeLabel: formatFirestoreTime(w.createdAt),
      };
    });

    const merged = [
      ...(allowTab('users') ? userLogs : []),
      ...(allowTab('pay') ? [...paymentLogs, ...withdrawalLogs] : []),
      ...(allowTab('tour') || allowTab('results') ? [...payoutLogs, ...createdMatchLogs] : []),
    ].sort((a, b) => b.ms - a.ms);

    return merged
      .filter((item) => activityFilter === 'all' || item.category === activityFilter)
      .slice(0, 12);
  }, [nonAdminPlayers, payments, withdrawals, tournaments, activityFilter, canAccessTab]);

  const occupancyPct =
    totalSlotCapacity > 0 ? Math.round((totalSlotsBooked / totalSlotCapacity) * 100) : 0;

  const analyticsOverview = useMemo(() => {
    const days = analyticsRange === '7d' ? 7 : analyticsRange === '14d' ? 14 : analyticsRange === '30d' ? 30 : 0;
    const cutoffMs = days > 0 ? nowMs - days * 86_400_000 : 0;
    const dayMs = 86_400_000;

    let dau = 0;
    let wau = 0;
    let mau = 0;
    let newUsersInRange = 0;
    let bannedUsers = 0;
    const versionCounts: Record<string, number> = {};

    nonAdminPlayers.forEach((u) => {
      const lastMs = u.lastActiveAtMs || u.lastSeenMs || u.lastLoginAtMs || 0;
      if (lastMs > 0) {
        if (nowMs - lastMs <= dayMs) dau += 1;
        if (nowMs - lastMs <= 7 * dayMs) wau += 1;
        if (nowMs - lastMs <= 30 * dayMs) mau += 1;
      }
      const createdMs = u.createdAt?.toMillis?.() || 0;
      if (!cutoffMs || createdMs >= cutoffMs) newUsersInRange += 1;
      if (u.banned) bannedUsers += 1;
      const ver = (u.appVersion || 'Unknown').trim() || 'Unknown';
      versionCounts[ver] = (versionCounts[ver] || 0) + 1;
    });

    const appVersions = Object.entries(versionCounts)
      .map(([version, count]) => ({ version: version.slice(0, 14), count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const tStats = {
      total: tournaments.length,
      ongoing: tournaments.filter((t) => t.status === 'ongoing').length,
      upcoming: tournaments.filter((t) => t.status === 'open' || t.status === 'upcoming').length,
      completed: tournaments.filter((t) => t.status === 'done').length,
      cancelled: tournaments.filter((t) => t.status === 'cancelled').length,
    };

    const rangeTxs = coinTransactions.filter((tx) => {
      if (!cutoffMs) return true;
      const ms = tx.createdAt?.toMillis?.() || 0;
      return ms >= cutoffMs;
    });
    const adminAdjustTxs = rangeTxs.filter((tx) =>
      ['add', 'bonus', 'compensation', 'set', 'deduct', 'fraud_remove'].includes(tx.type)
    );
    const adminNetCoins = adminAdjustTxs.reduce((acc, tx) => acc + (tx.delta || 0), 0);
    const txSpent = rangeTxs.reduce((acc, tx) => acc + (tx.delta < 0 ? Math.abs(tx.delta) : 0), 0);
    const pendingDepositCoins = pendingPayments.reduce(
      (acc, p) => acc + Math.round((p.amount || 0) * (pubSet.coinRate || 1)),
      0
    );

    const rangeLogins = loginLogs.filter((l) => {
      if (!cutoffMs) return true;
      const ms = l.createdAt?.toMillis?.() || 0;
      return ms >= cutoffMs;
    });
    const loginSuccess = rangeLogins.filter((l) => l.status !== 'failed' && !l.suspicious).length;
    const loginFailed = rangeLogins.filter((l) => l.status === 'failed' || l.suspicious).length;

    return {
      dau,
      wau,
      mau,
      newUsersInRange,
      bannedUsers,
      appVersions,
      tStats,
      adminAdjustCount: adminAdjustTxs.length,
      adminNetCoins,
      txSpent,
      pendingDepositCoins,
      loginSuccess,
      loginFailed,
    };
  }, [analyticsRange, nowMs, nonAdminPlayers, tournaments, coinTransactions, pendingPayments, loginLogs, pubSet.coinRate]);

  const chartGridStroke = resolvedTheme === 'light' ? '#e2e8f0' : '#1b2e59';
  const chartTickFill = resolvedTheme === 'light' ? '#475569' : '#94a3b8';
  const chartTooltipStyle =
    resolvedTheme === 'light'
      ? { backgroundColor: '#ffffff', border: '1px solid #cbd5e1', color: '#0f172a', borderRadius: 12, fontSize: 12 }
      : { backgroundColor: '#0b1530', border: '1px solid #243d75', color: '#f8fafc', borderRadius: 12, fontSize: 12 };

  return (
    <main className="space-y-5">
      {/* Analytics Overview with Date Range Filter */}
      <section
        aria-label="Platform analytics overview"
        className="rounded-2xl border border-slate-200 dark:border-[#1d315c] bg-white dark:bg-[#0b142b] p-4 sm:p-5 space-y-4 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#2563eb] dark:text-[#38bdf8]" />
              <span>Analytics Overview</span>
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-[#8ea6cf]">
              Real-time metrics calculated from live Firestore records
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#070f24] border border-slate-200 dark:border-[#1d315c]">
            {(
              [
                { id: '7d', label: '7D' },
                { id: '14d', label: '14D' },
                { id: '30d', label: '30D' },
                { id: 'all', label: 'All' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setAnalyticsRange(opt.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                  analyticsRange === opt.id
                    ? 'bg-[#2563eb] text-white'
                    : 'text-slate-600 dark:text-[#94a3b8] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {/* User Analytics */}
          <div className="rounded-xl border border-slate-200 dark:border-[#1c2f59] bg-slate-50 dark:bg-[#081024] p-3 space-y-1.5">
            <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-sky-600 dark:text-sky-400">
              Users
            </p>
            <p className="text-xl font-black text-slate-900 dark:text-white tabular-nums">
              {nonAdminPlayers.length}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-[#9cb2d8] tabular-nums">
              DAU {analyticsOverview.dau} · WAU {analyticsOverview.wau} · MAU {analyticsOverview.mau}
            </p>
            <p className="text-[10.5px] text-slate-500 dark:text-[#7f96bf]">
              +{analyticsOverview.newUsersInRange} new · {analyticsOverview.bannedUsers} banned
            </p>
          </div>

          {/* Tournament Analytics */}
          <div className="rounded-xl border border-slate-200 dark:border-[#1c2f59] bg-slate-50 dark:bg-[#081024] p-3 space-y-1.5">
            <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              Tournaments
            </p>
            <p className="text-xl font-black text-slate-900 dark:text-white tabular-nums">
              {analyticsOverview.tStats.total}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-[#9cb2d8] tabular-nums">
              Live {analyticsOverview.tStats.ongoing} · Open {analyticsOverview.tStats.upcoming} · Done {analyticsOverview.tStats.completed}
            </p>
            <p className="text-[10.5px] text-slate-500 dark:text-[#7f96bf]">
              {totalSlotsBooked} players joined · {analyticsOverview.tStats.cancelled} cancelled
            </p>
          </div>

          {/* Wallet Analytics */}
          <div className="rounded-xl border border-slate-200 dark:border-[#1c2f59] bg-slate-50 dark:bg-[#081024] p-3 space-y-1.5">
            <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              AG Wallet Flow
            </p>
            <p className="text-xl font-black text-slate-900 dark:text-white tabular-nums">
              {coinsInCirc.toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-[#9cb2d8] tabular-nums">
              Spent {analyticsOverview.txSpent.toLocaleString()} · Pending {analyticsOverview.pendingDepositCoins.toLocaleString()}
            </p>
            <p className="text-[10.5px] text-slate-500 dark:text-[#7f96bf]">
              Admin adj: {analyticsOverview.adminAdjustCount} ({analyticsOverview.adminNetCoins >= 0 ? '+' : ''}{analyticsOverview.adminNetCoins})
            </p>
          </div>

          {/* App & Login Health */}
          <div className="rounded-xl border border-slate-200 dark:border-[#1c2f59] bg-slate-50 dark:bg-[#081024] p-3 space-y-1.5">
            <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
              App Logins
            </p>
            <p className="text-xl font-black text-slate-900 dark:text-white tabular-nums">
              {analyticsOverview.loginSuccess}
            </p>
            <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums">
              Successful logins ({analyticsRange.toUpperCase()})
            </p>
            <p className="text-[10.5px] text-rose-600 dark:text-rose-400 tabular-nums">
              {analyticsOverview.loginFailed} failed / flagged
            </p>
          </div>
        </div>

        {/* App Version Distribution Chart */}
        {analyticsOverview.appVersions.length > 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-[#1c2f59] bg-slate-50 dark:bg-[#081024] p-3.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-[#9cb2d8] mb-2">
              App Version Distribution
            </p>
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analyticsOverview.appVersions}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} />
                  <XAxis dataKey="version" tick={{ fill: chartTickFill, fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fill: chartTickFill, fontSize: 11 }} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Bar dataKey="count" name="Users" fill="#2563eb" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : null}
      </section>

      {/* Real-Time Operations & System Health Section */}
      {canLiveMetrics ? (
        <section
          aria-label="Real-time metrics and system health"
          className="rounded-2xl border border-[#1d315c] bg-[#0b142b] p-4 sm:p-5 space-y-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  healthSnap?.status === 'offline'
                    ? 'bg-red-500/15 text-red-400'
                    : healthSnap?.status === 'degraded'
                    ? 'bg-amber-500/15 text-amber-400'
                    : 'bg-emerald-500/15 text-emerald-400'
                }`}
              >
                <Activity className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight">
                    Real-Time Operations &amp; System Health
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md border ${
                      refreshIntervalMs > 0
                        ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                        : 'bg-amber-500/10 border-amber-500/35 text-amber-300'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        refreshIntervalMs > 0 ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                      }`}
                    />
                    {refreshIntervalMs > 0 ? 'AUTO-REFRESH' : 'PAUSED'}
                  </span>
                </div>
                <p className="text-[11px] text-[#94a3b8] mt-0.5 tabular-nums">
                  Last synced {new Date(lastRefreshedMs).toLocaleTimeString('en-IN')}
                  {refreshIntervalMs > 0 ? ` · Next update in ${countdownSec}s` : ' · Manual refresh active'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#94a3b8] bg-[#081024] border border-[#1d315c] rounded-lg px-2.5 py-1.5">
                <span>Interval</span>
                <select
                  aria-label="Auto-refresh interval"
                  value={refreshIntervalMs}
                  onChange={(e) => setRefreshIntervalMs(Number(e.target.value))}
                  className="bg-transparent text-white font-bold focus:outline-none cursor-pointer"
                >
                  {REFRESH_INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.label} value={opt.ms} className="bg-[#0b142b] text-white">
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => void runLiveHealthProbe()}
                disabled={healthLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#22396e] bg-[#111f42] hover:border-[#38bdf8] text-xs font-bold text-white transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#38bdf8] ${healthLoading ? 'animate-spin' : ''}`} />
                Refresh Now
              </button>
            </div>
          </div>

          {healthError ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 flex items-center justify-between gap-2">
              <span>Backend health probe warning: {healthError}</span>
              <span className="font-mono text-[11px] tabular-nums">
                Firestore: {healthSnap?.firestore.ok ? `${healthSnap.firestore.latencyMs} ms` : 'Unavailable'}
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-3.5">
            {/* Column 1: Active User Counts & Live Sessions */}
            <div className="rounded-xl border border-[#1a2b52] bg-[#0d1730] p-3.5 flex flex-col justify-between gap-3">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-emerald-400" />
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-200">
                      Active Users
                    </h3>
                  </div>
                  {allowTab('monitor') ? (
                    <button
                      type="button"
                      onClick={() => navigateIfAllowed('monitor')}
                      className="text-[11px] font-bold text-[#38bdf8] hover:underline"
                    >
                      Sessions
                    </button>
                  ) : null}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-[#081024] border border-[#18274a] p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#94a3b8]">Online</p>
                    <p className="text-lg font-black text-emerald-400 font-mono tabular-nums mt-0.5">
                      {onlineUsersCount}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#081024] border border-[#18274a] p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#94a3b8]">Idle</p>
                    <p className="text-lg font-black text-amber-300 font-mono tabular-nums mt-0.5">
                      {idleUsersCount}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#081024] border border-[#18274a] p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#94a3b8]">Today</p>
                    <p className="text-lg font-black text-sky-300 font-mono tabular-nums mt-0.5">
                      {activeTodayCount}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-[#94a3b8] px-0.5 tabular-nums">
                  <span>
                    <strong className="text-slate-200">{totalUsersCount}</strong> total ·{' '}
                    <strong className="text-rose-400">{bannedOrSuspendedCount}</strong> banned
                  </span>
                  <span className="inline-flex items-center gap-1 text-cyan-300 font-semibold">
                    <Video className="w-3.5 h-3.5" />
                    {liveStreamingPlayersCount + (healthSnap?.realtime.cameraPublishersCount || 0)} live cams
                    {activeUploadsCount > 0 ? ` · ${activeUploadsCount} rec` : ''}
                  </span>
                </div>
              </div>

              <div className="border-t border-[#18274a] pt-2.5 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  Live Heartbeats
                </p>
                {liveActiveSessionsList.length > 0 ? (
                  liveActiveSessionsList.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded-lg bg-[#081024]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            s.online ? 'bg-emerald-400' : 'bg-amber-400'
                          }`}
                        />
                        <span className="font-semibold text-white truncate">{s.label}</span>
                        <span className="text-[10.5px] text-[#7d8db0] truncate hidden sm:inline">
                          {s.meta}
                        </span>
                      </div>
                      <span className="text-[10.5px] font-mono text-[#94a3b8] shrink-0 tabular-nums">
                        {formatRelativeSeconds(s.seenMs, nowMs)}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-[11px] text-[#7d8db0] py-2">
                    No active player heartbeats in the last 10 minutes.
                  </p>
                )}
              </div>
            </div>

            {/* Column 2: Recent Match Activity */}
            <div className="rounded-xl border border-[#1a2b52] bg-[#0d1730] p-3.5 flex flex-col justify-between gap-3">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Gamepad2 className="w-4 h-4 text-[#38bdf8]" />
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-200">
                      Recent Match Activity
                    </h3>
                  </div>
                  {allowTab('tour') ? (
                    <button
                      type="button"
                      onClick={() => navigateIfAllowed('tour')}
                      className="text-[11px] font-bold text-[#38bdf8] hover:underline"
                    >
                      Tournaments
                    </button>
                  ) : null}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-[#081024] border border-[#18274a] p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#94a3b8]">Ongoing</p>
                    <p className="text-lg font-black text-emerald-400 font-mono tabular-nums mt-0.5">
                      {ongoingTournamentsCount}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#081024] border border-[#18274a] p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#94a3b8]">Open/Next</p>
                    <p className="text-lg font-black text-[#38bdf8] font-mono tabular-nums mt-0.5">
                      {upcomingTournamentsCount}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#081024] border border-[#18274a] p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#94a3b8]">Fill Rate</p>
                    <p className="text-lg font-black text-[#f5b727] font-mono tabular-nums mt-0.5">
                      {occupancyPct}%
                    </p>
                  </div>
                </div>
              </div>

              <div className="border-t border-[#18274a] pt-2.5 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
                  Active &amp; Recent Matches
                </p>
                {recentMatchesFeed.length > 0 ? (
                  recentMatchesFeed.map((t) => {
                    const fillRatio = t.slots > 0 ? Math.min(100, Math.round((t.filledSlots / t.slots) * 100)) : 0;
                    const targetTab: AdminTab = t.status === 'done' ? 'results' : 'tour';
                    return (
                      <button
                        key={t.id}
                        type="button"
                        disabled={!allowTab(targetTab)}
                        onClick={() => navigateIfAllowed(targetTab)}
                        className="w-full text-left rounded-lg bg-[#081024] hover:bg-[#0f1c3a] disabled:hover:bg-[#081024] px-2.5 py-1.5 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-white truncate">{t.title}</span>
                          <span
                            className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded shrink-0 ${
                              t.status === 'ongoing'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : t.status === 'open'
                                ? 'bg-sky-500/15 text-sky-300'
                                : t.status === 'done'
                                ? 'bg-purple-500/15 text-purple-300'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {t.status}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-[10.5px] text-[#94a3b8]">
                          <span className="truncate">
                            {t.mode} · {t.winnerIgn ? `Winner: ${t.winnerIgn}` : t.time}
                          </span>
                          <span className="font-mono tabular-nums shrink-0">
                            {t.filledSlots}/{t.slots} ({fillRatio}%)
                          </span>
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <p className="text-[11px] text-[#7d8db0] py-2">No tournaments created yet.</p>
                )}
              </div>
            </div>

            {/* Column 3: System Health Indicators */}
            <div className="rounded-xl border border-[#1a2b52] bg-[#0d1730] p-3.5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Server className="w-4 h-4 text-sky-300" />
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-200">
                    System Health
                  </h3>
                </div>
                <span
                  className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md ${
                    healthSnap?.status === 'offline'
                      ? 'bg-red-500/15 text-red-300'
                      : healthSnap?.status === 'degraded'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  {healthSnap ? healthSnap.status.toUpperCase() : 'PROBING'}
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between rounded-lg bg-[#081024] px-2.5 py-2">
                  <span className="inline-flex items-center gap-1.5 text-[#94a3b8]">
                    <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                    Backend API
                  </span>
                  <span className="font-mono font-bold text-white tabular-nums">
                    {healthSnap ? `${healthSnap.apiLatencyMs} ms · Up ${formatUptimeDuration(healthSnap.uptimeSec)}` : '...'}
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-lg bg-[#081024] px-2.5 py-2">
                  <span className="inline-flex items-center gap-1.5 text-[#94a3b8]">
                    <Database className="w-3.5 h-3.5 text-[#38bdf8]" />
                    Cloud Firestore
                  </span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      healthSnap?.firestore.ok === false ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {healthSnap
                      ? healthSnap.firestore.ok
                        ? `OK · ${healthSnap.firestore.latencyMs} ms`
                        : 'Error'
                      : '...'}
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-lg bg-[#081024] px-2.5 py-2">
                  <span className="inline-flex items-center gap-1.5 text-[#94a3b8]">
                    <Cpu className="w-3.5 h-3.5 text-indigo-300" />
                    Node Memory
                  </span>
                  <span className="font-mono font-bold text-slate-200 tabular-nums">
                    {healthSnap
                      ? `${healthSnap.memory.heapUsedMb} / ${healthSnap.memory.rssMb} MB`
                      : '...'}
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-lg bg-[#081024] px-2.5 py-2">
                  <span className="inline-flex items-center gap-1.5 text-[#94a3b8]">
                    <HardDrive className="w-3.5 h-3.5 text-amber-300" />
                    Vault &amp; Realtime
                  </span>
                  <span className="font-mono font-bold text-slate-200 tabular-nums">
                    {healthSnap
                      ? `${healthSnap.storage.recordingFiles} clips (${healthSnap.storage.usedPct}%) · ${healthSnap.realtime.wsClientsCount} WS · ${healthSnap.push.subscriptionsCount} push`
                      : '...'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#18274a] pt-2 text-[11px]">
                <span className={pubSet.maintenance ? 'text-amber-300 font-bold' : 'text-emerald-400 font-semibold'}>
                  Maintenance: {pubSet.maintenance ? 'ON' : 'OFF'}
                </span>
                <span className={pubSet.registration ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-bold'}>
                  Signup: {pubSet.registration ? 'OPEN' : 'PAUSED'}
                </span>
                <span className={pubSet.admobEnabled ? 'text-sky-300 font-semibold' : 'text-[#7d8db0]'}>
                  AdMob: {pubSet.admobEnabled ? 'ON' : 'OFF'}
                </span>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {/* Comprehensive KPI Summary Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => navigateIfAllowed('users')}
          disabled={!allowTab('users')}
          className="text-left rounded-2xl border border-[#1d315c] bg-[#0d1730] hover:border-[#38bdf8]/60 disabled:cursor-default disabled:hover:border-[#1d315c] p-4 transition-colors shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-sky-500/15 text-[#38bdf8] flex items-center justify-center">
                <Users className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Registered Users
              </span>
            </div>
            <span className="text-[11px] font-bold text-emerald-400 tabular-nums whitespace-nowrap">
              +{newUsersTodayCount} today
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-white font-mono tabular-nums">
              {totalUsersCount}
            </span>
            <span className="text-[11px] text-[#94a3b8] tabular-nums">
              {activeNonBannedCount} active · {bannedOrSuspendedCount} banned
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateIfAllowed('logins')}
          disabled={!allowTab('logins')}
          className="text-left rounded-2xl border border-[#1d315c] bg-[#0d1730] hover:border-emerald-400/60 disabled:cursor-default disabled:hover:border-[#1d315c] p-4 transition-colors shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                <Radio className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Live Online Now
              </span>
            </div>
            <span className="text-[11px] font-bold text-sky-300 tabular-nums whitespace-nowrap">
              {activeTodayCount} active today
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-emerald-400 font-mono tabular-nums">
              {onlineUsersCount}
            </span>
            <span className="text-[11px] text-[#94a3b8] tabular-nums">
              {offlineUsersCount} offline · {successfulLoginsTodayCount} logins today
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateIfAllowed('coins')}
          disabled={!allowTab('coins')}
          className="text-left rounded-2xl border border-[#1d315c] bg-[#0d1730] hover:border-[#f5b727]/60 disabled:cursor-default disabled:hover:border-[#1d315c] p-4 transition-colors shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-[#f5b727]/15 flex items-center justify-center">
                <AgCoinIcon size="sm" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Coins Held
              </span>
            </div>
            <span className="text-[11px] font-bold text-[#f5b727] tabular-nums whitespace-nowrap">
              Wallet Pool
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-[#f5b727] font-mono tabular-nums">
              {coinsInCirc.toLocaleString('en-IN')}
            </span>
            <span className="text-[11px] text-[#94a3b8] tabular-nums">
              All non-admin players
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateIfAllowed('coins')}
          disabled={!allowTab('coins')}
          className="text-left rounded-2xl border border-[#1d315c] bg-[#0d1730] hover:border-sky-400/60 disabled:cursor-default disabled:hover:border-[#1d315c] p-4 transition-colors shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-300 flex items-center justify-center">
                <Coins className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Coin Flow
              </span>
            </div>
            <span className="text-[11px] font-bold text-rose-400 tabular-nums whitespace-nowrap">
              -{totalCoinsDeducted.toLocaleString('en-IN')} spent
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-emerald-400 font-mono tabular-nums">
              +{totalCoinsDistributed.toLocaleString('en-IN')}
            </span>
            <span className="text-[11px] text-[#94a3b8]">Distributed total</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateIfAllowed('tour')}
          disabled={!allowTab('tour')}
          className="text-left rounded-2xl border border-[#1d315c] bg-[#0d1730] hover:border-[#38bdf8]/60 disabled:cursor-default disabled:hover:border-[#1d315c] p-4 transition-colors shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-300 flex items-center justify-center">
                <Gamepad2 className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Tournaments
              </span>
            </div>
            <span className="text-[11px] font-bold text-sky-300 tabular-nums whitespace-nowrap">
              {ongoingTournamentsCount} ongoing
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-white font-mono tabular-nums">
              {tournaments.length}
            </span>
            <span className="text-[11px] text-[#94a3b8] tabular-nums">
              {upcomingTournamentsCount} upcoming · {completedTournamentsCount} done
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateIfAllowed('tour')}
          disabled={!allowTab('tour')}
          className="text-left rounded-2xl border border-[#1d315c] bg-[#0d1730] hover:border-cyan-400/60 disabled:cursor-default disabled:hover:border-[#1d315c] p-4 transition-colors shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-cyan-500/15 text-cyan-300 flex items-center justify-center">
                <Activity className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Registrations
              </span>
            </div>
            <span className="text-[11px] font-bold text-cyan-300 tabular-nums whitespace-nowrap">
              {occupancyPct}% filled
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-white font-mono tabular-nums">
              {totalSlotsBooked}
            </span>
            <span className="text-[11px] text-[#94a3b8] tabular-nums">
              of {totalSlotCapacity} total slots
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateIfAllowed('pay')}
          disabled={!allowTab('pay')}
          className="text-left rounded-2xl border border-[#1d315c] bg-[#0d1730] hover:border-emerald-400/60 disabled:cursor-default disabled:hover:border-[#1d315c] p-4 transition-colors shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                <TrendingUp className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Successful Payments
              </span>
            </div>
            <span className="text-[11px] font-bold text-emerald-400 tabular-nums whitespace-nowrap">
              {approvedPaymentCount} verified
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-white font-mono tabular-nums">
              {allowTab('pay') ? `Rs. ${totalRevenue.toLocaleString('en-IN')}` : 'Restricted'}
            </span>
            <span className="text-[11px] text-[#94a3b8]">Approved deposits</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            navigateIfAllowed(pendingPayments.length > 0 && allowTab('pay') ? 'pay' : 'support')
          }
          disabled={!allowTab('pay') && !allowTab('support')}
          className="text-left rounded-2xl border border-[#1d315c] bg-[#0d1730] hover:border-amber-400/60 disabled:cursor-default disabled:hover:border-[#1d315c] p-4 transition-colors shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
                <Clock className="w-4 h-4" />
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Pending Queue
              </span>
            </div>
            <span
              className={`text-[11px] font-bold whitespace-nowrap ${
                pendingPayments.length + pendingWithdrawalsCount + pendingSupportCount > 0
                  ? 'text-amber-300'
                  : 'text-emerald-400'
              }`}
            >
              {pendingPayments.length + pendingWithdrawalsCount + pendingSupportCount > 0
                ? 'Needs Action'
                : 'All Clear'}
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-white font-mono tabular-nums">
              {pendingPayments.length + pendingWithdrawalsCount}
            </span>
            <span className="text-[11px] text-[#94a3b8] tabular-nums">
              {pendingPayments.length} pay · {pendingWithdrawalsCount} wd · {pendingSupportCount} tickets
            </span>
          </div>
        </button>
      </section>

      {pubSet.maintenance ? (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 font-medium">
          Maintenance mode is ON. Players cannot enter tournaments until disabled in A-Z Customize.
        </div>
      ) : null}

      {/* Interactive Recharts Analytics: 4 Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="ag-card">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="ag-h2" style={{ marginBottom: 2 }}>
                7-Day Registrations &amp; Revenue
              </h2>
              <p className="text-xs text-[#7d8db0]">
                Daily new player signups &amp; approved deposits (Rs.)
              </p>
            </div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 whitespace-nowrap">
              Real-Time
            </span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={sevenDayStats} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.45} />
                    <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="usrGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22c55e" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#22c55e" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#18243f" />
                <XAxis dataKey="label" stroke="#7d8db0" fontSize={11} />
                <YAxis stroke="#7d8db0" fontSize={11} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b142b',
                    borderColor: '#22345c',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f1f5f9',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="depositsRs"
                  name="Revenue (Rs.)"
                  stroke="#38bdf8"
                  strokeWidth={2}
                  fill="url(#revGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="newUsers"
                  name="New Players"
                  stroke="#22c55e"
                  strokeWidth={2}
                  fill="url(#usrGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ag-card">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="ag-h2" style={{ marginBottom: 2 }}>
                7-Day Login Activity
              </h2>
              <p className="text-xs text-[#7d8db0]">
                Normal logins vs multi-device/suspicious alerts
              </p>
            </div>
            {allowTab('logins') ? (
              <button
                type="button"
                onClick={() => navigateIfAllowed('logins')}
                className="text-[11px] font-bold text-[#38bdf8] hover:underline"
              >
                View Logs
              </button>
            ) : null}
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sevenDayStats} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#18243f" />
                <XAxis dataKey="label" stroke="#7d8db0" fontSize={11} />
                <YAxis stroke="#7d8db0" fontSize={11} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b142b',
                    borderColor: '#22345c',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f1f5f9',
                  }}
                />
                <Bar dataKey="loginsSuccess" name="Normal Logins" stackId="l" fill="#22c55e" />
                <Bar
                  dataKey="loginsSuspicious"
                  name="Suspicious / Multi-Device"
                  stackId="l"
                  fill="#f59e0b"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ag-card">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="ag-h2" style={{ marginBottom: 2 }}>
                7-Day Coin Transactions
              </h2>
              <p className="text-xs text-[#7d8db0]">
                Coins distributed vs deducted in ledger
              </p>
            </div>
            {allowTab('coins') ? (
              <button
                type="button"
                onClick={() => navigateIfAllowed('coins')}
                className="text-[11px] font-bold text-[#38bdf8] hover:underline"
              >
                Coin Ledger
              </button>
            ) : null}
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sevenDayStats} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#18243f" />
                <XAxis dataKey="label" stroke="#7d8db0" fontSize={11} />
                <YAxis stroke="#7d8db0" fontSize={11} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b142b',
                    borderColor: '#22345c',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f1f5f9',
                  }}
                />
                <Bar dataKey="coinsAdded" name="Coins Added" fill="#f5b727" radius={[4, 4, 0, 0]} />
                <Bar dataKey="coinsDeducted" name="Coins Deducted" fill="#ef4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="ag-card">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="ag-h2" style={{ marginBottom: 2 }}>
                Tournament Participation by Mode
              </h2>
              <p className="text-xs text-[#7d8db0]">Booked vs open slots across game modes</p>
            </div>
            {allowTab('tour') ? (
              <button
                type="button"
                onClick={() => navigateIfAllowed('tour')}
                className="text-[11px] font-bold text-[#38bdf8] hover:underline"
              >
                Manage Matches
              </button>
            ) : null}
          </div>
          <div className="h-52 w-full">
            {modeChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={modeChartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#18243f" />
                  <XAxis dataKey="mode" stroke="#7d8db0" fontSize={10} />
                  <YAxis stroke="#7d8db0" fontSize={11} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0b142b',
                      borderColor: '#22345c',
                      borderRadius: '10px',
                      fontSize: '12px',
                      color: '#f1f5f9',
                    }}
                  />
                  <Bar dataKey="booked" name="Booked Slots" stackId="a" fill="#1ea1ff" />
                  <Bar dataKey="open" name="Open Slots" stackId="a" fill="#1e2d54" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#7d8db0]">
                Create tournaments to inspect participation analytics.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Pending Payments Queue (Finance Permission Required) */}
      {allowTab('pay') ? (
        <div>
          <h2 className="ag-h2">Pending payments ({pendingPayments.length})</h2>
          <div className="ag-cols">
            {pendingPayments.length > 0 ? (
              pendingPayments.map((p) => (
                <div key={p.id} className="ag-card">
                  <div className="flex items-center justify-between gap-2">
                    <b className="font-mono text-base tabular-nums">Rs. {p.amount}</b>
                    <span className="text-[11px] uppercase font-bold tracking-wider text-[#f59e0b]">
                      {p.status}
                    </span>
                  </div>
                  <div className="text-[12.5px] text-[#7d8db0] mt-1">
                    {p.userIgn} · {p.userEmail}
                    <br />
                    <span className="font-mono">
                      Tx: {p.id.slice(0, 8)} · UTR: {p.utr} · {formatFirestoreTime(p.createdAt)}
                    </span>
                  </div>
                  {p.screenshotUrl ? (
                    <button
                      type="button"
                      onClick={() => setPreviewProof(p)}
                      className="mt-2.5 w-full rounded-xl overflow-hidden border border-[#22396e] bg-[#060c1d] hover:border-[#38bdf8] transition-colors text-left"
                    >
                      <img
                        src={p.screenshotUrl}
                        alt={`Payment proof for ${p.utr}`}
                        className="w-full h-36 object-cover"
                      />
                      <div className="px-2.5 py-1.5 flex items-center justify-between text-[11px] font-bold text-[#38bdf8] bg-[#091229]">
                        <span className="inline-flex items-center gap-1">
                          <ImageIcon className="w-3.5 h-3.5" />
                          Payment Screenshot
                        </span>
                        <span>Tap to zoom</span>
                      </div>
                    </button>
                  ) : (
                    <p className="text-[11px] text-[#64748b] italic mt-2">
                      No screenshot attached
                    </p>
                  )}
                  <div className="flex gap-2 mt-3">
                    <button
                      type="button"
                      className="ag-btn sm ok"
                      onClick={() => onPaymentAction(p, true)}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className="ag-btn sm bad"
                      onClick={() => onPaymentAction(p, false)}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-[13px] text-[#7d8db0]">Nothing to approve right now.</p>
            )}
          </div>
        </div>
      ) : null}

      {/* Recent Activity Logs */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="ag-h2" style={{ marginBottom: 2 }}>
              Recent Activity Feed
            </h2>
            <p className="text-xs text-[#7d8db0]">
              Player signups, UPI requests, and tournament events ({activityLogs.length} shown)
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter activity logs">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'users', label: 'Users' },
                { id: 'payments', label: 'Payments' },
                { id: 'matches', label: 'Matches' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={activityFilter === f.id}
                onClick={() => setActivityFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  activityFilter === f.id
                    ? 'bg-[#1ea1ff] border-[#1ea1ff] text-white'
                    : 'bg-[#0d1730] border-[#1d315c] text-[#94a3b8] hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {activityLogs.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activityLogs.map((log) => (
              <div
                key={log.id}
                className="rounded-2xl border border-[#1d315c] bg-[#0d1730] p-4 flex items-start justify-between gap-3 shadow-sm"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      log.category === 'users'
                        ? log.status === 'rejected'
                          ? 'bg-red-500/15 text-red-400'
                          : 'bg-sky-500/15 text-[#38bdf8]'
                        : log.category === 'matches'
                        ? 'bg-purple-500/15 text-purple-300'
                        : log.status === 'approved'
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : log.status === 'rejected'
                        ? 'bg-red-500/15 text-red-400'
                        : 'bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    {log.category === 'users' ? (
                      log.status === 'rejected' ? (
                        <ShieldAlert className="w-4 h-4" />
                      ) : (
                        <UserPlus className="w-4 h-4" />
                      )
                    ) : log.kind === 'Prize Payout' ? (
                      <Trophy className="w-4 h-4" />
                    ) : log.category === 'matches' ? (
                      <Gamepad2 className="w-4 h-4" />
                    ) : log.status === 'approved' ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : log.status === 'rejected' ? (
                      <XCircle className="w-4 h-4" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-[#152447] text-sky-300">
                        {log.kind}
                      </span>
                      <span className="text-[10.5px] text-[#7d8db0]">{log.timeLabel}</span>
                    </div>
                    <p className="text-sm font-bold text-white truncate mt-1">{log.title}</p>
                    <p className="text-[11px] text-[#94a3b8] truncate font-mono mt-0.5">
                      {log.subtitle}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs font-extrabold text-[#38bdf8] tabular-nums">
                    {log.amountLabel}
                  </p>
                  <p
                    className={`text-[10px] font-bold uppercase tracking-wider mt-1 ${
                      log.status === 'approved'
                        ? 'text-emerald-400'
                        : log.status === 'rejected'
                        ? 'text-red-400'
                        : 'text-amber-400'
                    }`}
                  >
                    {log.status}
                  </p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-[#1d315c] bg-[#0d1730] p-6 text-center text-xs text-[#7d8db0]">
            No activity logs recorded for this filter yet.
          </div>
        )}
      </section>

      {/* Top Arena Leaderboard Snapshot (Live Firestore Player Records) */}
      <section className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-[#facc15]" />
            <h2 className="text-sm font-extrabold text-white">Top Arena Leaderboard</h2>
          </div>
          {allowTab('users') ? (
            <button
              type="button"
              onClick={() => navigateIfAllowed('users')}
              className="text-xs font-bold text-[#38bdf8] hover:underline"
            >
              View All Players
            </button>
          ) : null}
        </div>
        {nonAdminPlayers.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {[...nonAdminPlayers]
              .sort(
                (a, b) =>
                  (Number(b.rewardsEarned) || 0) - (Number(a.rewardsEarned) || 0) ||
                  (Number(b.totalKills) || 0) - (Number(a.totalKills) || 0)
              )
              .slice(0, 5)
              .map((p, idx) => (
                <div
                  key={p.uid}
                  className="rounded-xl border border-[#1d315c] bg-[#081024] p-3 flex items-center gap-2.5 min-w-0"
                >
                  <span
                    className={`w-7 h-7 rounded-full text-xs font-black flex items-center justify-center shrink-0 ${
                      idx === 0
                        ? 'bg-[#facc15] text-slate-950'
                        : idx === 1
                        ? 'bg-slate-300 text-slate-900'
                        : idx === 2
                        ? 'bg-amber-700 text-white'
                        : 'bg-[#152447] text-sky-300'
                    }`}
                  >
                    #{idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-extrabold text-white truncate">{p.ign || p.name}</p>
                    <p className="text-[10.5px] text-[#facc15] font-bold tabular-nums">
                      {Number(p.rewardsEarned) || 0} AG · {Number(p.totalKills) || 0} kills
                    </p>
                  </div>
                </div>
              ))}
          </div>
        ) : (
          <p className="text-xs text-[#7d8db0]">No player rankings recorded yet.</p>
        )}
      </section>

      {previewProof?.screenshotUrl ? (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewProof(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-[#22396e] bg-[#0b142b] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white truncate">
                  Rs. {previewProof.amount} · {previewProof.userIgn}
                </h3>
                <p className="text-[11px] text-[#94a3b8] font-mono truncate">
                  UTR: {previewProof.utr}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewProof(null)}
                className="w-8 h-8 rounded-lg bg-[#111f42] text-slate-300 flex items-center justify-center shrink-0"
                aria-label="Close screenshot"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-[#040917] border border-[#1d315c] max-h-[70vh] flex items-center justify-center">
              <img
                src={previewProof.screenshotUrl}
                alt={`Payment screenshot ${previewProof.utr}`}
                className="max-h-[70vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

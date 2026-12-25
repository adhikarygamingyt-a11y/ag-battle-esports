import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User,
} from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Activity,
  ArrowLeft,
  Award,
  Ban,
  Bell,
  Camera,
  Coins,
  Contrast,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  Film,
  Headphones,
  Image as ImageIcon,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Megaphone,
  MonitorSmartphone,
  Moon,
  Radio,
  Send,
  Shield,
  ShieldAlert,
  Sliders,
  Sun,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppPreferences } from '../utils/i18n';
import { AdminAdMobPanel } from '../components/AdminAdMobPanel';
import { AdminBannerManager } from '../components/AdminBannerManager';
import { AdminCameraPreviewPanel } from '../components/AdminCameraPreviewPanel';
import { AdminCustomizer } from '../components/AdminCustomizer';
import { AdminDashboard, AdminTab } from '../components/AdminDashboard';
import { AdminScreenRecordingsPanel } from '../components/AdminScreenRecordingsPanel';
import {
  AdminActivityLogsView,
  AdminRolesView,
  CoinLedgerView,
  IdleLockScreen,
  LoginActivityView,
  NotificationsAdminView,
  ReauthModal,
  SupportManagementView,
  UserMonitoringView,
} from '../components/AdminSecurityOpsTabs';
import { AdminUserDetailModal, UserDetailTab } from '../components/AdminUserDetailModal';
import { AdminUsersPanel } from '../components/AdminUsersPanel';
import { BrandHeader } from '../components/BrandHeader';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { RedeemCodePhoto, UpiMethodPhoto } from '../components/PaymentMethodArtwork';
import {
  ToastBar,
  ToastState,
  ToastTone,
  getToastDurationMs,
  inferToastTone,
  normalizeToastMessage,
} from '../components/ToastBar';
import { auth, db, googleProvider } from '../firebase';
import {
  AdminActorMeta,
  adminAdjustUserCoins,
  adminCancelTournamentWithRefunds,
  adminClearForcePasswordReset,
  adminInitiatePasswordReset,
  adminModerateUser,
  adminRevokeUserSessions,
  adminToggleUserVerified,
  adminUpdateSlotApproval,
  adminUpdateSuspiciousFlag,
  canAccessAdminTab,
  dispatchAdminPushQuietly,
  exportTransactionsCsv,
  hasAdminPermission,
  loadMyAdminGrant,
  reconcileUserLoginCounts,
  refundApprovedPayment,
  ROLE_LABELS,
  sanitizeUserForAdmin,
  sendTargetedNotification,
  writeAdminActivityLog,
} from '../services/adminManagementService';
import { isEmbeddedIframe } from '../services/cameraStreamService';
import {
  DEFAULT_OFFICIAL_ANNOUNCEMENT_BODY,
  DEFAULT_OFFICIAL_ANNOUNCEMENT_TITLE,
  DEFAULT_PAYMENT_SETTINGS,
  DEFAULT_PUBLIC_SETTINGS,
  createAnnouncementItem,
  createTournament,
  deleteAnnouncementItem,
  deleteTournamentWithRefunds,
  ensureAdminRecord,
  formatAuthError,
  getSlotTeamPosition,
  isAdminEmail,
  loginPlayerWithEmail,
  payTournamentWinner,
  processPaymentRequest,
  processWithdrawalRequest,
  publishTournamentRoom,
  resolvePublicSettings,
  saveAppSettings,
  saveTournamentImage,
  seedInitialAdminData,
  updateTournamentDetails,
} from '../services/agBattleService';
import { normalizeTicketStatus } from '../services/supportService';
import { createSmartInboxAndPushAlerts } from '../services/pushNotificationService';
import {
  AdminActivityLog,
  AdminGrant,
  AdminSafeUser,
  AnnouncementItem,
  AppNotification,
  BanHistoryLog,
  CoinTransaction,
  LoginActivityLog,
  ModeBanner,
  PaymentRequest,
  PaymentSettings,
  PublicSettings,
  ScreenRecordingRecord,
  SupportTicket,
  TOURNAMENT_MODES,
  Tournament,
  TournamentCredentials,
  TournamentMatchType,
  TournamentMode,
  TournamentSlot,
  TournamentStatus,
  TournamentVersion,
  UserActivityEvent,
  UserProfile,
  UserSessionRecord,
  WithdrawalRequest,
} from '../types/ag';
import { formatFirestoreTime, modeToBannerId, readCroppedImage } from '../utils/imageUtils';

type PayFilter = 'pending' | 'approved' | 'rejected' | 'refunded' | 'all';

interface AdminAppProps {
  onOpenPlayer?: () => void;
}

export default function AdminApp({ onOpenPlayer }: AdminAppProps = {}) {
  const [authReady, setAuthReady] = useState(false);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [adminGrant, setAdminGrant] = useState<AdminGrant | null>(null);
  const [checkingGrant, setCheckingGrant] = useState(false);
  const [busyAuth, setBusyAuth] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const [pubSet, setPubSet] = useState<PublicSettings>(DEFAULT_PUBLIC_SETTINGS);
  const [paySet, setPaySet] = useState<PaymentSettings>(DEFAULT_PAYMENT_SETTINGS);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [players, setPlayers] = useState<AdminSafeUser[]>([]);
  const [payments, setPayments] = useState<PaymentRequest[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [modeBannersRaw, setModeBannersRaw] = useState<Record<string, ModeBanner>>({});
  const [modeMatchBanners, setModeMatchBanners] = useState<Record<string, string>>({});

  const [loginLogs, setLoginLogs] = useState<LoginActivityLog[]>([]);
  const [userSessions, setUserSessions] = useState<UserSessionRecord[]>([]);
  const [userActivityLogs, setUserActivityLogs] = useState<UserActivityEvent[]>([]);
  const [coinTransactions, setCoinTransactions] = useState<CoinTransaction[]>([]);
  const [banLogs, setBanLogs] = useState<BanHistoryLog[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [adminLogs, setAdminLogs] = useState<AdminActivityLog[]>([]);
  const [adminsList, setAdminsList] = useState<AdminGrant[]>([]);
  const [screenRecordings, setScreenRecordings] = useState<ScreenRecordingRecord[]>([]);

  const [slotsByTournament, setSlotsByTournament] = useState<Record<string, TournamentSlot[]>>({});
  const [credsByTournament, setCredsByTournament] = useState<Record<string, TournamentCredentials>>({});

  const [atab, setAtab] = useState<AdminTab>('dash');
  const [paySubTab, setPaySubTab] = useState<'deposits' | 'withdrawals'>('deposits');
  const [payFilter, setPayFilter] = useState<PayFilter>('pending');
  const [adminEmailInput, setAdminEmailInput] = useState<string>('');
  const [adminPassInput, setAdminPassInput] = useState('');
  const [adminAuthError, setAdminAuthError] = useState<string | null>(null);
  const [toastState, setToastState] = useState<ToastState | null>(null);
  const toastSeqRef = useRef(0);
  const [previewPayment, setPreviewPayment] = useState<PaymentRequest | null>(null);

  // User inspector, Re-auth, Idle lock, and Refund modal state
  const [inspectedUserState, setInspectedUserState] = useState<{
    uid: string;
    tab: UserDetailTab;
  } | null>(null);
  const [reauthPending, setReauthPending] = useState<{
    label: string;
    run: () => Promise<void>;
  } | null>(null);
  const [idleLocked, setIdleLocked] = useState(false);
  const idleTimerRef = useRef<number | null>(null);
  const [refundTarget, setRefundTarget] = useState<PaymentRequest | null>(null);
  const [refundReason, setRefundReason] = useState('');

  // New announcement form
  const [annTitle, setAnnTitle] = useState('');
  const [annCategory, setAnnCategory] = useState('ANNOUNCEMENT');
  const [annBody, setAnnBody] = useState('');
  const [busyAnn, setBusyAnn] = useState(false);

  // New tournament form
  const [newTitle, setNewTitle] = useState('');
  const [newMode, setNewMode] = useState<TournamentMode>('Full Map');
  const [newMap, setNewMap] = useState('Bermuda');
  const [newTime, setNewTime] = useState('Today 8:00 PM');
  const [newFee, setNewFee] = useState('20');
  const [newPrize, setNewPrize] = useState('300');
  const [newPerKill, setNewPerKill] = useState('10');
  const [newMatchType, setNewMatchType] = useState<TournamentMatchType>('Duo');
  const [newVersion, setNewVersion] = useState<TournamentVersion>('TPP');
  const [newSlots, setNewSlots] = useState('48');
  const [newInitialStatus, setNewInitialStatus] = useState<'open' | 'upcoming'>('open');
  const [newRules, setNewRules] = useState('');
  const [newCardImage, setNewCardImage] = useState('');
  const [newBanner, setNewBanner] = useState('');

  // Room drafts & edit drafts
  const [roomDrafts, setRoomDrafts] = useState<Record<string, { room: string; rpass: string }>>({});
  const [editDrafts, setEditDrafts] = useState<
    Record<
      string,
      {
        title: string;
        mode: TournamentMode;
        map: string;
        time: string;
        fee: string;
        prize: string;
        perKill: string;
        matchType: TournamentMatchType;
        version: TournamentVersion;
        slots: string;
        status: TournamentStatus;
      }
    >
  >({});

  // Modals (no window.prompt / window.confirm)
  const [winnerTarget, setWinnerTarget] = useState<Tournament | null>(null);
  const [winnerEmailOrUid, setWinnerEmailOrUid] = useState('');
  const [winnerKills, setWinnerKills] = useState('0');
  const [deleteTarget, setDeleteTarget] = useState<Tournament | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Tournament | null>(null);
  const [cancelReason, setCancelReason] = useState('Tournament cancelled by organizer');
  const [redeemCodeDrafts, setRedeemCodeDrafts] = useState<Record<string, string>>({});

  // Settings form drafts
  const [setDraft, setSetDraft] = useState<PublicSettings>(DEFAULT_PUBLIC_SETTINGS);
  const [upiDraft, setUpiDraft] = useState(DEFAULT_PAYMENT_SETTINGS.upi);

  const dismissToast = useCallback(() => {
    setToastState(null);
  }, []);

  const showToast = useCallback((msg: string, tone?: ToastTone, durationMs?: number) => {
    const cleanMsg = normalizeToastMessage(msg);
    if (!cleanMsg) return;
    const resolvedTone: ToastTone = tone ?? inferToastTone(cleanMsg);
    const resolvedDuration = getToastDurationMs(resolvedTone, durationMs);
    toastSeqRef.current += 1;
    setToastState({
      id: toastSeqRef.current,
      message: cleanMsg,
      tone: resolvedTone,
      durationMs: resolvedDuration,
    });
  }, []);

  useEffect(() => {
    if (!toastState) return undefined;
    const timer = window.setTimeout(() => {
      setToastState((current) => (current?.id === toastState.id ? null : current));
    }, toastState.durationMs);
    return () => window.clearTimeout(timer);
  }, [toastState]);

  useEffect(() => {
    document.title = `${pubSet.appName || 'AG BATTLE'} Admin`;
  }, [pubSet.appName]);

  const authorizedAdmin = Boolean(fbUser && fbUser.emailVerified && adminGrant);

  const actorMeta = useMemo<AdminActorMeta>(
    () => ({
      uid: fbUser?.uid || 'admin',
      email: fbUser?.email || '',
      role: adminGrant?.role || (isAdminEmail(fbUser?.email) ? 'owner' : 'admin'),
    }),
    [fbUser?.uid, fbUser?.email, adminGrant?.role]
  );

  const requestReauth = useCallback((label: string, run: () => Promise<void>) => {
    setReauthPending({ label, run });
  }, []);

  // Idle Session Auto-Lock (minutes configurable in Settings)
  useEffect(() => {
    if (!authorizedAdmin || idleLocked) return undefined;
    const timeoutMin = Math.max(5, Math.min(240, Number(pubSet.adminIdleTimeoutMinutes) || 30));
    const timeoutMs = timeoutMin * 60 * 1000;

    const resetTimer = () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(() => setIdleLocked(true), timeoutMs);
    };

    resetTimer();
    const events = ['mousemove', 'keydown', 'click', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [authorizedAdmin, idleLocked, pubSet.adminIdleTimeoutMinutes]);

  // Public settings listener for branding on login gate
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'public'),
      (snap) => {
        if (snap.exists()) {
          const data = resolvePublicSettings(snap.data() as PublicSettings);
          setPubSet(data);
          setSetDraft(data);
        }
      },
      (err) => {
        console.warn('Public settings listener:', err);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    void getRedirectResult(auth).catch((err) => {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/account-exists-with-different-credential' ||
        code === 'auth/unauthorized-domain' ||
        code === 'auth/operation-not-allowed' ||
        code === 'auth/user-disabled' ||
        code === 'auth/network-request-failed'
      ) {
        setAdminAuthError(formatAuthError(err, { isAdminContext: true }));
      }
    });

    const unsub = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);
      setAuthReady(true);
      setIdleLocked(false);
      if (user) {
        setAdminAuthError(null);
      }
      if (!user || !user.emailVerified) {
        setAdminGrant(null);
        return;
      }
      setCheckingGrant(true);
      try {
        await user.getIdToken(true).catch(() => {});
        const grant = await loadMyAdminGrant(user.uid, user.email);
        setAdminGrant(grant);
        if (isAdminEmail(user.email)) {
          setSeeding(true);
          try {
            await ensureAdminRecord(user);
            await seedInitialAdminData();
          } catch (err) {
            console.error(err);
            showToast(err instanceof Error ? err.message : 'Database initialization failed');
          } finally {
            setSeeding(false);
          }
        }
      } finally {
        setCheckingGrant(false);
      }
    });
    return () => unsub();
  }, [showToast]);

  // Admin Firestore listeners
  useEffect(() => {
    if (!authReady || !authorizedAdmin) return undefined;

    let notifiedFailure = false;
    const onListenerError = (label: string, error: unknown) => {
      console.warn(`Admin listener warning (${label}):`, error);
      if (!notifiedFailure) {
        notifiedFailure = true;
        showToast(`Some admin data (${label}) could not sync. Verify permissions or refresh.`);
      }
    };

    const canUsers = hasAdminPermission(adminGrant, 'users_view');
    const canLogins = hasAdminPermission(adminGrant, 'logins_view');
    const canSessions = hasAdminPermission(adminGrant, 'sessions_view');
    const canCoins = hasAdminPermission(adminGrant, 'coins');
    const canFinance = hasAdminPermission(adminGrant, 'finance');
    const canTours = hasAdminPermission(adminGrant, 'tournaments_view');
    const canSupport = hasAdminPermission(adminGrant, 'support');
    const canNotifs = hasAdminPermission(adminGrant, 'notifications');
    const canAnnouncements = hasAdminPermission(adminGrant, 'announcements');
    const canLogs = hasAdminPermission(adminGrant, 'logs');
    const canRbac = hasAdminPermission(adminGrant, 'rbac');
    const canSettings = hasAdminPermission(adminGrant, 'settings');
    const canViewRecordings = hasAdminPermission(adminGrant, 'recordings_view');

    const unsubPaySet =
      canFinance || canSettings
        ? onSnapshot(
            doc(db, 'settings', 'payment'),
            (snap) => {
              if (snap.exists()) {
                const d = snap.data() as PaymentSettings;
                setPaySet(d);
                setUpiDraft(d.upi);
              }
            },
            (error) => onListenerError('payment settings', error)
          )
        : () => {};

    const unsubBanners = canTours
      ? onSnapshot(
          query(collection(db, 'modeBanners'), where('mode', 'in', [...TOURNAMENT_MODES])),
          (snap) => {
            const rawMap: Record<string, ModeBanner> = {};
            const matchMap: Record<string, string> = {};
            snap.docs.forEach((d) => {
              const data = { id: d.id, ...(d.data() as Omit<ModeBanner, 'id'>) };
              if (data.mode) {
                rawMap[data.mode] = data;
                rawMap[d.id] = data;
                const mUrl = (data.match_banner_url ?? '').trim();
                if (mUrl) {
                  matchMap[data.mode] = mUrl;
                  matchMap[d.id] = mUrl;
                }
              }
            });
            setModeBannersRaw(rawMap);
            setModeMatchBanners(matchMap);
          },
          (error) => onListenerError('mode banners', error)
        )
      : () => {};

    const unsubUsers = canUsers
      ? onSnapshot(
          query(collection(db, 'users'), limit(500)),
          (snap) => {
            const list = snap.docs
              .map((d) => sanitizeUserForAdmin(d.data() as UserProfile))
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setPlayers(list);
          },
          (error) => onListenerError('users', error)
        )
      : () => {};

    const unsubPayments = canFinance
      ? onSnapshot(
          query(collection(db, 'payments'), orderBy('createdAt', 'desc'), limit(300)),
          (snap) => {
            setPayments(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRequest, 'id'>) }))
            );
          },
          (error) => onListenerError('payments', error)
        )
      : () => {};

    const unsubWithdrawals = canFinance
      ? onSnapshot(
          query(collection(db, 'withdrawals'), orderBy('createdAt', 'desc'), limit(300)),
          (snap) => {
            setWithdrawals(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WithdrawalRequest, 'id'>) }))
            );
          },
          (error) => onListenerError('withdrawals', error)
        )
      : () => {};

    const unsubAnnouncements =
      canAnnouncements || canNotifs
        ? onSnapshot(
            query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(100)),
            (snap) => {
              setAnnouncements(
                snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AnnouncementItem, 'id'>) }))
              );
            },
            (error) => onListenerError('announcements', error)
          )
        : () => {};

    const unsubTournaments =
      canTours || canFinance
        ? onSnapshot(
            query(
              collection(db, 'tournaments'),
              where('status', 'in', ['upcoming', 'open', 'ongoing', 'closed', 'done', 'cancelled']),
              limit(150)
            ),
            (snap) => {
              const list = snap.docs
                .map((d) => ({
                  id: d.id,
                  ...(d.data() as Omit<Tournament, 'id'>),
                }))
                .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
              setTournaments(list);
            },
            (error) => onListenerError('tournaments', error)
          )
        : () => {};

    const unsubLoginLogs = canLogins
      ? onSnapshot(
          query(collection(db, 'loginLogs'), orderBy('createdAt', 'desc'), limit(300)),
          (snap) => {
            setLoginLogs(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LoginActivityLog, 'id'>) }))
            );
          },
          (error) => onListenerError('login logs', error)
        )
      : () => {};

    const unsubCoinTxs =
      canCoins || canUsers
        ? onSnapshot(
            query(collection(db, 'coinTransactions'), orderBy('createdAt', 'desc'), limit(300)),
            (snap) => {
              setCoinTransactions(
                snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CoinTransaction, 'id'>) }))
              );
            },
            (error) => onListenerError('coin transactions', error)
          )
        : () => {};

    const unsubBanLogs = canUsers
      ? onSnapshot(
          query(collection(db, 'banLogs'), orderBy('createdAt', 'desc'), limit(250)),
          (snap) => {
            setBanLogs(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BanHistoryLog, 'id'>) }))
            );
          },
          (error) => onListenerError('ban logs', error)
        )
      : () => {};

    const unsubTickets =
      canSupport || canUsers
        ? onSnapshot(
            query(collection(db, 'supportTickets'), orderBy('createdAt', 'desc'), limit(250)),
            (snap) => {
              setSupportTickets(
                snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicket, 'id'>) }))
              );
            },
            (error) => onListenerError('support tickets', error)
          )
        : () => {};

    const unsubNotifs = canNotifs
      ? onSnapshot(
          query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(200)),
          (snap) => {
            setNotifications(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) }))
            );
          },
          (error) => onListenerError('notifications', error)
        )
      : () => {};

    const unsubAdminLogs = canLogs
      ? onSnapshot(
          query(collection(db, 'adminLogs'), orderBy('createdAt', 'desc'), limit(300)),
          (snap) => {
            setAdminLogs(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminActivityLog, 'id'>) }))
            );
          },
          (error) => onListenerError('admin logs', error)
        )
      : () => {};

    const unsubAdmins = canRbac
      ? onSnapshot(
          query(collection(db, 'admins'), limit(100)),
          (snap) => {
            setAdminsList(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminGrant, 'id'>) }))
            );
          },
          (error) => onListenerError('admin roles', error)
        )
      : () => {};

    const unsubSessions =
      canSessions || canUsers
        ? onSnapshot(
            query(collection(db, 'userSessions'), orderBy('startedAtMs', 'desc'), limit(300)),
            (snap) => {
              setUserSessions(
                snap.docs.map((d) => ({
                  id: d.id,
                  ...(d.data() as Omit<UserSessionRecord, 'id'>),
                }))
              );
            },
            (error) => onListenerError('user sessions', error)
          )
        : () => {};

    const unsubUserActivity =
      canSessions || canUsers
        ? onSnapshot(
            query(collection(db, 'userActivityLogs'), orderBy('timestampMs', 'desc'), limit(300)),
            (snap) => {
              setUserActivityLogs(
                snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<UserActivityEvent, 'id'>) }))
              );
            },
            (error) => onListenerError('activity logs', error)
          )
        : () => {};

    const unsubScreenRecordings = canViewRecordings
      ? onSnapshot(
          query(collection(db, 'screenRecordings'), orderBy('startedAtMs', 'desc'), limit(150)),
          (snap) => {
            setScreenRecordings(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<ScreenRecordingRecord, 'id'>),
              }))
            );
          },
          (error) => onListenerError('screen recordings', error)
        )
      : () => {};

    return () => {
      unsubPaySet();
      unsubBanners();
      unsubUsers();
      unsubPayments();
      unsubWithdrawals();
      unsubAnnouncements();
      unsubTournaments();
      unsubLoginLogs();
      unsubCoinTxs();
      unsubBanLogs();
      unsubTickets();
      unsubNotifs();
      unsubAdminLogs();
      unsubAdmins();
      unsubSessions();
      unsubUserActivity();
      unsubScreenRecordings();
    };
  }, [authReady, authorizedAdmin, adminGrant, showToast]);

  // Listen to each tournament's slots & private credentials for admin management
  useEffect(() => {
    if (!authorizedAdmin || tournaments.length === 0) return undefined;
    const canManageTours = hasAdminPermission(adminGrant, 'tournaments');
    const unsubs: (() => void)[] = [];
    tournaments.forEach((t) => {
      const u1 = onSnapshot(
        query(
          collection(db, 'tournaments', t.id, 'slots'),
          where('tournamentId', '==', t.id),
          limit(100)
        ),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<TournamentSlot, 'id'>) }))
            .sort((a, b) => a.slot - b.slot);
          setSlotsByTournament((prev) => ({ ...prev, [t.id]: list }));
        },
        (error) => console.warn(`Admin slots listener warning (${t.id}):`, error)
      );
      unsubs.push(u1);
      if (canManageTours) {
        const u2 = onSnapshot(
          doc(db, 'tournaments', t.id, 'private', 'credentials'),
          (snap) => {
            if (snap.exists()) {
              const c = snap.data() as TournamentCredentials;
              setCredsByTournament((prev) => ({ ...prev, [t.id]: c }));
              setRoomDrafts((prev) =>
                prev[t.id] ? prev : { ...prev, [t.id]: { room: c.room, rpass: c.rpass } }
              );
            }
          },
          (error) => console.warn(`Admin credentials listener warning (${t.id}):`, error)
        );
        unsubs.push(u2);
      }
    });

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authorizedAdmin, adminGrant, tournaments]);

  const handleGoogleSignIn = async () => {
    setAdminAuthError(null);
    setBusyAuth(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment') &&
        !isEmbeddedIframe()
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          setAdminAuthError(
            formatAuthError(redirectErr, { isAdminContext: true, providerLabel: 'Google' })
          );
          return;
        }
      }
      setAdminAuthError(formatAuthError(err, { isAdminContext: true, providerLabel: 'Google' }));
    } finally {
      setBusyAuth(false);
    }
  };

  const handleAdminEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminAuthError(null);
    if (!adminEmailInput.trim() || !adminPassInput) {
      return setAdminAuthError('Enter admin Gmail and password');
    }
    setBusyAuth(true);
    try {
      await loginPlayerWithEmail(adminEmailInput, adminPassInput);
    } catch (err) {
      setAdminAuthError(
        formatAuthError(err, { isAdminContext: true, providerLabel: 'Email/password' })
      );
    } finally {
      setBusyAuth(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
  };

  const bannerOf = (t: Tournament) =>
    t.match_banner_url?.trim() ||
    t.banner?.trim() ||
    modeMatchBanners[t.mode] ||
    modeMatchBanners[modeToBannerId(t.mode)] ||
    '';

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newFee || !newPrize) {
      return showToast('Fill title, entry fee, and prize');
    }
    try {
      await createTournament({
        title: newTitle,
        mode: newMode,
        map: newMap,
        time: newTime,
        fee: Number(newFee) || 0,
        prize: Number(newPrize) || 0,
        perKill: Number(newPerKill) || 0,
        matchType: newMatchType,
        version: newVersion,
        slots: Number(newSlots) || 48,
        rules: newRules,
        banner: newBanner,
        card_image_url: newCardImage || undefined,
        match_banner_url: newBanner || undefined,
        status: newInitialStatus,
      });
      await writeAdminActivityLog(
        {
          action: 'Created Tournament',
          category: 'tournament',
          targetType: 'tournament',
          targetId: newTitle.slice(0, 48),
          targetLabel: newTitle,
          details: `${newMode} (${newMatchType}) · Fee ${newFee} · Prize ${newPrize} · Status ${newInitialStatus}`,
        },
        actorMeta
      );
      if (newInitialStatus === 'open' || newInitialStatus === 'upcoming') {
        const slugId = `tour_new_${newTitle.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32)}_${Date.now()}`;
        void createSmartInboxAndPushAlerts({
          notificationId: slugId,
          title: `New Tournament: ${newTitle.trim()} 🎮`,
          message: `${newMode} (${newMatchType}) · Map: ${newMap.trim() || 'Bermuda'} · Prize ${newPrize} AG · Entry ${newFee} AG. Join now!`,
          category: 'tournament',
          priority: 'normal',
          targetType: 'all',
          actionLabel: 'View Tournaments',
          actionUrl: '/?dest=home',
          url: '/?dest=home',
        });
      }
      setNewTitle('');
      setNewRules('');
      setNewCardImage('');
      setNewBanner('');
      showToast('Tournament created');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create tournament');
    }
  };

  const handleSaveTournamentEdit = async (t: Tournament) => {
    const draft = editDrafts[t.id];
    if (!draft) return;
    const slotsNum = Math.min(100, Math.max(2, Number(draft.slots) || t.slots));
    const maxBooked = (slotsByTournament[t.id] || []).reduce((m, s) => Math.max(m, s.slot), 0);
    if (slotsNum < maxBooked) {
      return showToast(`Slots cannot be less than highest booked slot (${maxBooked})`);
    }
    try {
      await updateTournamentDetails(t.id, {
        title: draft.title,
        mode: draft.mode,
        map: draft.map,
        time: draft.time,
        fee: Number(draft.fee) || 0,
        prize: Number(draft.prize) || 0,
        perKill: Number(draft.perKill) || 0,
        matchType: draft.matchType,
        version: draft.version,
        slots: slotsNum,
        status: draft.status,
        banner: t.banner,
      });
      await writeAdminActivityLog(
        {
          action: 'Updated Tournament',
          category: 'tournament',
          targetType: 'tournament',
          targetId: t.id,
          targetLabel: draft.title,
          details: `Status: ${draft.status} · Entry ${draft.fee} · Prize ${draft.prize} · Slots ${slotsNum}`,
        },
        actorMeta
      );
      if (t.status !== 'ongoing' && draft.status === 'ongoing') {
        const participantIds = Array.from(
          new Set((slotsByTournament[t.id] || []).map((s) => s.userId).filter(Boolean))
        );
        void createSmartInboxAndPushAlerts({
          notificationId: `tour_live_${t.id}`,
          title: `${draft.title} is LIVE Now 🔥`,
          message: `Match has started! Open AG BATTLE right now to check Room Details & Fair-Play screen sharing.`,
          category: 'match_update',
          priority: 'urgent',
          targetType: participantIds.length > 0 ? 'users' : 'all',
          targetUserIds: participantIds.length > 0 ? participantIds : undefined,
          targetTournamentId: t.id,
          actionLabel: 'Open My Contests',
          actionUrl: '/?dest=contests',
          url: '/?dest=contests',
        });
      }
      showToast('Tournament updated');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update tournament');
    }
  };

  const handlePublishRoom = async (t: Tournament) => {
    const draft = roomDrafts[t.id] || credsByTournament[t.id] || { room: '', rpass: '' };
    try {
      await publishTournamentRoom(t.id, draft.room, draft.rpass);
      await writeAdminActivityLog(
        {
          action: 'Published Room Credentials',
          category: 'tournament',
          targetType: 'tournament',
          targetId: t.id,
          targetLabel: t.title,
          details: `Updated custom Room ID (${draft.room || 'empty'})`,
        },
        actorMeta
      );
      if (draft.room.trim()) {
        const participantIds = Array.from(
          new Set((slotsByTournament[t.id] || []).map((s) => s.userId).filter(Boolean))
        );
        if (participantIds.length > 0) {
          // SECURITY: Never include plaintext room password in push notification payload
          void createSmartInboxAndPushAlerts({
            notificationId: `room_live_${t.id}_${draft.room.trim().replace(/[^a-zA-Z0-9_-]/g, '')}`,
            title: `Room ID & Password Live 🔑`,
            message: `${t.title} custom room credentials are now live inside My Contests! Open the app to view & join 10 mins before start.`,
            category: 'match_update',
            priority: 'urgent',
            targetType: 'users',
            targetUserIds: participantIds,
            targetTournamentId: t.id,
            actionLabel: 'Open My Contests',
            actionUrl: '/?dest=contests',
            url: '/?dest=contests',
          });
        }
      }
      showToast('Room details published');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to publish room');
    }
  };

  const handleConfirmPayWinner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!winnerTarget) return;
    const key = winnerEmailOrUid.trim().toLowerCase();
    const matched = players.find(
      (p) => p.uid.toLowerCase() === key || p.email.toLowerCase() === key || p.ign.toLowerCase() === key
    );
    if (!matched) {
      return showToast('Player not found by email, IGN, or UID');
    }
    const kills = Math.max(0, parseInt(winnerKills, 10) || 0);
    const totalCoins = winnerTarget.prize + kills * (winnerTarget.perKill || 0);
    try {
      await payTournamentWinner(winnerTarget, matched as UserProfile, kills);
      await writeAdminActivityLog(
        {
          action: 'Paid Tournament Winner',
          category: 'tournament',
          targetType: 'tournament',
          targetId: winnerTarget.id,
          targetLabel: `${winnerTarget.title} → ${matched.ign}`,
          details: `Rewarded ${totalCoins} 𝐀𝐆 (${kills} kills)`,
        },
        actorMeta
      );
      void createSmartInboxAndPushAlerts({
        notificationId: `win_${winnerTarget.id}_${matched.uid}`,
        title: `Tournament Prize Won 🏆`,
        message: `Congrats ${matched.ign}! You received ${totalCoins} AG prize coins for ${winnerTarget.title} (${kills} kills).`,
        category: 'coins',
        priority: 'normal',
        targetType: 'user',
        targetUserId: matched.uid,
        targetTournamentId: winnerTarget.id,
        actionLabel: 'View Wallet',
        actionUrl: '/?dest=wallet',
        url: '/?dest=wallet',
      });
      showToast(`${totalCoins} coins sent to ${matched.ign}`);
      setWinnerTarget(null);
      setWinnerEmailOrUid('');
      setWinnerKills('0');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to pay winner');
    }
  };

  const handleConfirmDeleteTournament = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    requestReauth(`Delete tournament "${target.title}" and refund all booked slots`, async () => {
      await deleteTournamentWithRefunds(target);
      await writeAdminActivityLog(
        {
          action: 'Deleted Tournament',
          category: 'tournament',
          targetType: 'tournament',
          targetId: target.id,
          targetLabel: target.title,
          details: 'Tournament deleted and booked entry fees refunded',
        },
        actorMeta
      );
      showToast('Tournament deleted and entry fees refunded');
      setDeleteTarget(null);
    });
  };

  const handleConfirmCancelTournament = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    const target = cancelTarget;
    const reason = cancelReason.trim() || 'Cancelled by organizer';
    requestReauth(`Cancel tournament "${target.title}" and refund all slots`, async () => {
      const participantIds = Array.from(
        new Set((slotsByTournament[target.id] || []).map((s) => s.userId).filter(Boolean))
      );
      await adminCancelTournamentWithRefunds(target, reason, actorMeta);
      if (participantIds.length > 0) {
        void createSmartInboxAndPushAlerts({
          notificationId: `tour_cancel_${target.id}`,
          title: `Match Cancelled & Refunded · ${target.title}`,
          message: `Reason: ${reason}. Any booked entry fee has been refunded to your AG BATTLE Wallet.`,
          category: 'match_update',
          priority: 'urgent',
          targetType: 'users',
          targetUserIds: participantIds,
          targetTournamentId: target.id,
          actionLabel: 'Check Wallet',
          actionUrl: '/?dest=wallet',
          url: '/?dest=wallet',
        });
      }
      showToast('Tournament marked cancelled & entry fees refunded');
      setCancelTarget(null);
    });
  };

  const handlePaymentAction = async (p: PaymentRequest, ok: boolean) => {
    try {
      await processPaymentRequest(p, ok, pubSet.coinRate, actorMeta.email || 'Administrator');
      await writeAdminActivityLog(
        {
          action: ok ? 'Approved Deposit' : 'Rejected Deposit',
          category: 'payment',
          targetType: 'payment',
          targetId: p.id,
          targetLabel: `Rs. ${p.amount} (${p.userIgn})`,
          details: `UTR ${p.utr} ${ok ? 'approved & credited' : 'rejected'}`,
        },
        actorMeta
      );
      const creditedCoins = Math.round(p.amount * (pubSet.coinRate || 1));
      void createSmartInboxAndPushAlerts({
        notificationId: `pay_${p.id}_${ok ? 'approved' : 'rejected'}`,
        title: ok ? `Deposit Approved ✅` : `Deposit Rejected ❌`,
        message: ok
          ? `Your Rs. ${p.amount} deposit (UTR ${p.utr}) was approved and ${creditedCoins} AG coins were added to your wallet.`
          : `Your Rs. ${p.amount} deposit request (UTR ${p.utr}) was rejected. Open Wallet to check details.`,
        category: 'payment',
        priority: 'normal',
        targetType: 'user',
        targetUserId: p.userId,
        actionLabel: 'Open Wallet',
        actionUrl: '/?dest=wallet',
        url: '/?dest=wallet',
      });
      showToast(ok ? 'Approved. Coins added to player' : 'Payment rejected');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update payment');
    }
  };

  const handleConfirmRefundPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget) return;
    const target = refundTarget;
    const reason = refundReason.trim() || 'Refund issued by administrator';
    requestReauth(`Refund Rs. ${target.amount} (UTR ${target.utr}) and reverse coins`, async () => {
      await refundApprovedPayment(target, reason, pubSet.coinRate, actorMeta);
      void createSmartInboxAndPushAlerts({
        notificationId: `pay_${target.id}_refunded`,
        title: `Payment Refunded · Rs. ${target.amount}`,
        message: `Your payment (UTR ${target.utr}) has been marked refunded. Reason: ${reason}.`,
        category: 'payment',
        priority: 'urgent',
        targetType: 'user',
        targetUserId: target.userId,
        actionLabel: 'Open Wallet',
        actionUrl: '/?dest=wallet',
        url: '/?dest=wallet',
      });
      showToast('Payment marked refunded & coins reversed');
      setRefundTarget(null);
      setRefundReason('');
    });
  };

  const handleWithdrawalAction = async (w: WithdrawalRequest, ok: boolean) => {
    const code = (redeemCodeDrafts[w.id] || '').trim();
    if (ok && w.method === 'google_play' && !code) {
      return showToast('Enter the Google Play Redeem Code before approving');
    }
    try {
      await processWithdrawalRequest(w, ok, actorMeta.email || 'Administrator', code);
      await writeAdminActivityLog(
        {
          action: ok ? 'Approved Withdrawal' : 'Rejected Withdrawal',
          category: 'payment',
          targetType: 'withdrawal',
          targetId: w.id,
          targetLabel: `Rs. ${w.amountRs} (${w.userIgn})`,
          details: `${w.method === 'google_play' ? 'Google Play' : 'UPI'} ${ok ? 'approved' : 'rejected & refunded'}`,
        },
        actorMeta
      );
      void createSmartInboxAndPushAlerts({
        notificationId: `wd_${w.id}_${ok ? 'approved' : 'rejected'}`,
        title: ok
          ? w.method === 'google_play'
            ? `Redeem Code Delivered 🎁`
            : `UPI Payout Approved 💸`
          : `Withdrawal Rejected & Refunded`,
        message: ok
          ? w.method === 'google_play'
            ? `Your Rs. ${w.amountRs} Google Play Redeem Code is ready in your AG BATTLE Wallet!`
            : `Your Rs. ${w.amountRs} UPI withdrawal has been approved and processed.`
          : `Your Rs. ${w.amountRs} withdrawal was rejected and ${w.coinsRequested} AG coins were refunded to your wallet.`,
        category: 'payment',
        priority: 'normal',
        targetType: 'user',
        targetUserId: w.userId,
        actionLabel: 'Open Wallet',
        actionUrl: '/?dest=wallet',
        url: '/?dest=wallet',
      });
      showToast(
        ok
          ? w.method === 'google_play'
            ? 'Approved & Redeem Code delivered to player'
            : 'UPI withdrawal marked approved'
          : 'Withdrawal rejected & Game Win 𝐀𝐆 coins refunded'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update withdrawal');
    }
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annBody.trim()) {
      return showToast('Enter announcement title and message');
    }
    const cleanTitle = annTitle.trim();
    const cleanBody = annBody.trim();
    setBusyAnn(true);
    try {
      await createAnnouncementItem({
        title: cleanTitle,
        category: annCategory,
        body: cleanBody,
      });
      await writeAdminActivityLog(
        {
          action: 'Published Announcement',
          category: 'notification',
          targetType: 'announcement',
          targetId: cleanTitle.slice(0, 48),
          targetLabel: cleanTitle,
          details: `[${annCategory}] ${cleanBody.slice(0, 120)}`,
        },
        actorMeta
      );
      void dispatchAdminPushQuietly({
        title: cleanTitle.slice(0, 120),
        message: cleanBody.slice(0, 500),
        category: 'push',
        targetType: 'all',
        url: '/?dest=announcements',
      });
      setAnnTitle('');
      setAnnBody('');
      showToast('Announcement published & push dispatched');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to publish announcement');
    } finally {
      setBusyAnn(false);
    }
  };

  const handleAdminCoinAdjust = async (params: {
    targetUser: AdminSafeUser;
    mode: 'add' | 'deduct' | 'set' | 'bonus' | 'compensation' | 'fraud_remove';
    amount: number;
    adjustWinning: boolean;
    reason: string;
  }) => {
    const needsReauth =
      params.mode === 'set' || params.mode === 'fraud_remove' || Math.abs(params.amount) >= 500;
    const execute = async () => {
      await adminAdjustUserCoins({
        ...params,
        actor: actorMeta,
      });
      if (params.mode !== 'fraud_remove') {
        void createSmartInboxAndPushAlerts({
          notificationId: `coins_${params.targetUser.uid}_${params.mode}_${Math.abs(Math.round(params.amount))}_${Date.now()}`,
          title:
            params.mode === 'deduct'
              ? `AG Coins Adjusted (${params.amount})`
              : `AG Coins Credited by Admin 🪙`,
          message: `${params.mode === 'set' ? 'Balance set to' : params.mode === 'deduct' ? 'Deducted' : 'Added'} ${params.amount} AG Coins (${params.adjustWinning ? 'Winning' : 'Main'} Wallet). Reason: ${params.reason || 'Admin adjustment'}.`,
          category: 'coins',
          priority: 'normal',
          targetType: 'user',
          targetUserId: params.targetUser.uid,
          actionLabel: 'Open Wallet',
          actionUrl: '/?dest=wallet',
          url: '/?dest=wallet',
        });
      }
      showToast(`Coins updated for ${params.targetUser.ign}`);
    };
    if (needsReauth) {
      requestReauth(
        `${params.mode.toUpperCase()} ${params.amount} coins on ${params.targetUser.ign}`,
        execute
      );
      return;
    }
    await execute();
  };

  const handleAdminModerate = async (params: {
    targetUser: AdminSafeUser;
    action: 'ban' | 'suspend' | 'restrict' | 'unban' | 'deactivate' | 'delete' | 'restore';
    durationHours?: number;
    reason: string;
    revokeSessions: boolean;
  }) => {
    const needsReauth =
      params.action === 'ban' ||
      params.action === 'delete' ||
      params.action === 'deactivate' ||
      (params.action === 'suspend' && (params.durationHours || 0) >= 24);
    const execute = async () => {
      await adminModerateUser({
        ...params,
        actor: actorMeta,
      });
      showToast(`${params.targetUser.ign} marked ${params.action}`);
    };
    if (needsReauth) {
      requestReauth(`${params.action.toUpperCase()} account ${params.targetUser.ign}`, execute);
      return;
    }
    await execute();
  };

  const handleRevokeSessions = async (targetUser: AdminSafeUser) => {
    requestReauth(`Force sign out active sessions for ${targetUser.ign}`, async () => {
      await adminRevokeUserSessions(targetUser, 'Revoked from Admin Panel', actorMeta);
      showToast(`Active sessions revoked for ${targetUser.ign}`);
    });
  };

  const handlePasswordReset = async (
    targetUser: AdminSafeUser,
    action: 'send_reset_email' | 'force_reset_next_login' | 'clear_force_reset'
  ) => {
    if (action === 'clear_force_reset') {
      await adminClearForcePasswordReset(targetUser, actorMeta);
      showToast(`Cleared forced password reset for ${targetUser.ign}`);
      return;
    }
    requestReauth(
      action === 'send_reset_email'
        ? `Send Firebase password reset email to ${targetUser.email}`
        : `Require password update on next login for ${targetUser.ign}`,
      async () => {
        await adminInitiatePasswordReset({
          targetUser,
          sendResetEmail: action === 'send_reset_email',
          forceChangeOnNextLogin: action === 'force_reset_next_login',
          revokeSessions: true,
          reason:
            action === 'send_reset_email'
              ? 'Admin dispatched Firebase password reset email'
              : 'Admin required password update on next login',
          actor: actorMeta,
        });
        showToast(
          action === 'send_reset_email'
            ? `Password reset email sent to ${targetUser.email}`
            : `Password update required for ${targetUser.ign} on next sign-in`
        );
      }
    );
  };

  const handleSaveAllSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setDraft.appName.trim()) return showToast('App name is required');
    if (!/^[\w.\-]+@[\w.\-]+$/.test(upiDraft.trim())) return showToast('Invalid UPI ID');
    if (
      setDraft.coinRate <= 0 ||
      (setDraft.withdrawCoinRate !== undefined && setDraft.withdrawCoinRate < 1) ||
      setDraft.minTopup < 1
    ) {
      return showToast('Check number fields');
    }
    try {
      await saveAppSettings(setDraft, { upi: upiDraft.trim() });
      await writeAdminActivityLog(
        {
          action: 'Updated App Settings',
          category: 'settings',
          targetType: 'settings',
          targetId: 'public_payment',
          targetLabel: setDraft.appName,
          details: `Saved A-Z configuration (v${setDraft.appVersion || '2.4.0'}, UPI ${upiDraft.trim()})`,
        },
        actorMeta
      );
      showToast('Settings saved');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings');
    }
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      settings: { public: pubSet, payment: paySet },
      tournaments,
      players, // AdminSafeUser[] — mobile stripped
      payments,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ag-battle-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    void writeAdminActivityLog(
      {
        action: 'Exported JSON Backup',
        category: 'settings',
        targetType: 'backup',
        targetId: 'json_export',
        targetLabel: 'Full App Backup',
        details: `Exported ${players.length} sanitized players, ${tournaments.length} tournaments, ${payments.length} payments`,
      },
      actorMeta
    );
    showToast('Backup downloaded');
  };

  const completedTournaments = useMemo(
    () => tournaments.filter((t) => t.status === 'done'),
    [tournaments]
  );

  const nonAdminPlayers = useMemo(
    () => players.filter((p) => !isAdminEmail(p.email)),
    [players]
  );

  const pendingPayments = useMemo(
    () => payments.filter((p) => p.status === 'pending'),
    [payments]
  );

  const pendingWithdrawals = useMemo(
    () => withdrawals.filter((w) => w.status === 'pending'),
    [withdrawals]
  );

  const pendingSupportCount = useMemo(
    () =>
      supportTickets.filter(
        (t) => normalizeTicketStatus(t.status) === 'open' || (t.unreadAdminCount || 0) > 0
      ).length,
    [supportTickets]
  );

  const duplicateUtrSet = useMemo(() => {
    const counts = new Map<string, number>();
    payments.forEach((p) => {
      const k = (p.utr || '').trim().toLowerCase();
      if (k) counts.set(k, (counts.get(k) || 0) + 1);
    });
    const dups = new Set<string>();
    counts.forEach((c, k) => {
      if (c > 1) dups.add(k);
    });
    return dups;
  }, [payments]);

  const joinedUserIds = useMemo(() => {
    const set = new Set<string>();
    Object.values(slotsByTournament).forEach((list) => {
      list.forEach((s) => set.add(s.userId));
    });
    return set;
  }, [slotsByTournament]);

  const filteredPayments = useMemo(
    () => payments.filter((p) => payFilter === 'all' || p.status === payFilter),
    [payments, payFilter]
  );

  const filteredWithdrawals = useMemo(
    () => withdrawals.filter((w) => payFilter === 'all' || w.status === payFilter),
    [withdrawals, payFilter]
  );

  const inspectedUser = useMemo(() => {
    if (!inspectedUserState) return null;
    return players.find((p) => p.uid === inspectedUserState.uid) || null;
  }, [inspectedUserState, players]);

  const totalRevenue = useMemo(
    () => payments.filter((p) => p.status === 'approved').reduce((sum, p) => sum + p.amount, 0),
    [payments]
  );
  const coinsInCirc = useMemo(
    () => nonAdminPlayers.reduce((sum, p) => sum + p.coins, 0),
    [nonAdminPlayers]
  );
  const totalSlotsBooked = useMemo(
    () => tournaments.reduce((sum, t) => sum + t.filledSlots, 0),
    [tournaments]
  );

  const pendingTotalCount = pendingPayments.length + pendingWithdrawals.length;
  const activeCameraUsersCount = useMemo(
    () =>
      nonAdminPlayers.filter(
        (p) => p.cameraSessionActive && p.cameraSharingStatus === 'Sharing Active'
      ).length,
    [nonAdminPlayers]
  );

  const activeRecordingsCount = useMemo(
    () => screenRecordings.filter((r) => r.status === 'Recording').length,
    [screenRecordings]
  );

  const navItems = useMemo(() => {
    const allNavItems: {
      id: AdminTab;
      label: string;
      icon: React.ReactNode;
      badge?: number;
      perm: Parameters<typeof hasAdminPermission>[1];
    }[] = [
      { id: 'dash', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4 shrink-0" />, perm: 'dashboard' },
      { id: 'users', label: 'User Management', icon: <Users className="w-4 h-4 shrink-0" />, perm: 'users_view' },
      { id: 'monitor', label: 'User Monitoring', icon: <Radio className="w-4 h-4 shrink-0" />, perm: 'sessions_view' },
      { id: 'logins', label: 'Login Activity', icon: <Activity className="w-4 h-4 shrink-0" />, perm: 'logins_view' },
      {
        id: 'camera',
        label: 'Camera & Screen',
        icon: <Camera className="w-4 h-4 shrink-0" />,
        badge: activeCameraUsersCount,
        perm: 'screen_share_view',
      },
      {
        id: 'recordings',
        label: 'User Monitoring Storage',
        icon: <Film className="w-4 h-4 shrink-0" />,
        badge: activeRecordingsCount || screenRecordings.length,
        perm: 'recordings_view',
      },
      { id: 'coins', label: 'Coin Ledger', icon: <Coins className="w-4 h-4 shrink-0" />, perm: 'coins' },
      { id: 'tour', label: 'Tournaments', icon: <Trophy className="w-4 h-4 shrink-0" />, perm: 'tournaments_view' },
      {
        id: 'results',
        label: 'Results',
        icon: <Award className="w-4 h-4 shrink-0" />,
        badge: completedTournaments.length,
        perm: 'tournaments_view',
      },
      {
        id: 'pay',
        label: 'Payments',
        icon: <CreditCard className="w-4 h-4 shrink-0" />,
        badge: pendingTotalCount,
        perm: 'finance',
      },
      {
        id: 'support',
        label: 'Support & Reports',
        icon: <Headphones className="w-4 h-4 shrink-0" />,
        badge: pendingSupportCount,
        perm: 'support',
      },
      { id: 'push', label: 'Push Alerts', icon: <Bell className="w-4 h-4 shrink-0" />, perm: 'notifications' },
      { id: 'ann', label: 'Announcements', icon: <Megaphone className="w-4 h-4 shrink-0" />, perm: 'announcements' },
      { id: 'ban', label: 'Banners & Images', icon: <ImageIcon className="w-4 h-4 shrink-0" />, perm: 'tournaments' },
      { id: 'rbac', label: 'Admin Roles', icon: <Shield className="w-4 h-4 shrink-0" />, perm: 'rbac' },
      { id: 'logs', label: 'Activity Logs', icon: <FileText className="w-4 h-4 shrink-0" />, perm: 'logs' },
      { id: 'admob', label: 'Google AdMob', icon: <Megaphone className="w-4 h-4 shrink-0" />, perm: 'admob' },
      { id: 'set', label: 'A-Z Customize', icon: <Sliders className="w-4 h-4 shrink-0" />, perm: 'settings' },
    ];

    return allNavItems.filter(
      (item) => canAccessAdminTab(adminGrant, item.id) && hasAdminPermission(adminGrant, item.perm)
    );
  }, [
    adminGrant,
    activeCameraUsersCount,
    activeRecordingsCount,
    screenRecordings.length,
    completedTournaments.length,
    pendingTotalCount,
    pendingSupportCount,
  ]);

  const canEditTournaments = hasAdminPermission(adminGrant, 'tournaments');
  const activeNavTitle = navItems.find((n) => n.id === atab)?.label || 'Restricted Console';

  useEffect(() => {
    if (!authorizedAdmin || navItems.length === 0) return;
    if (!canAccessAdminTab(adminGrant, atab) || !navItems.some((n) => n.id === atab)) {
      setAtab(navItems[0].id);
    }
  }, [authorizedAdmin, adminGrant, atab, navItems]);

  if (!authReady || checkingGrant || seeding) {
    return (
      <div className="ag-app-shell overflow-y-auto ag-safe-top ag-safe-bottom">
        <div className="ag-wrap" style={{ paddingTop: 64, textAlign: 'center' }}>
          <BrandHeader
            appName={pubSet.appName}
            logoUrl={pubSet.logoUrl}
            subtitle="ADMIN PANEL"
            size="lg"
          />
          <p className="mt-6 text-xs uppercase tracking-widest text-[#7d8db0]">
            {seeding ? 'Initializing Firebase database...' : 'Checking admin session...'}
          </p>
        </div>
      </div>
    );
  }

  // Admin Login / Unauthorized Gate
  if (!fbUser || !authorizedAdmin) {
    return (
      <div className="ag-app-shell overflow-y-auto ag-safe-top ag-safe-bottom">
      <div className="ag-wrap">
        <div className="pt-8 pb-5 text-center">
          <BrandHeader
            appName={pubSet.appName}
            logoUrl={pubSet.logoUrl}
            subtitle="ADMIN PANEL"
            size="lg"
          />
          <p className="text-[13px] text-[#7d8db0] mt-3">
            Separate Admin Console · Restricted Access
          </p>
        </div>

        <div className="ag-card">
          <h2 className="ag-h2">Admin Sign In</h2>

          {fbUser && !authorizedAdmin ? (
            <div className="space-y-3">
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-950/50 border border-red-800/70 text-[13px] text-red-200">
                <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Access Restricted</p>
                  <p className="text-xs text-red-300 mt-1">
                    Signed in as <span className="font-mono">{fbUser.email}</span>. This account
                    does not have administrator permissions.
                  </p>
                </div>
              </div>
              <button type="button" className="ag-btn ghost" onClick={handleLogout}>
                Switch Google Account
              </button>
            </div>
          ) : (
            <>
              <p className="text-[13px] text-[#7d8db0] mb-3">
                Sign in with an authorized administrator account to manage tournaments, room IDs,
                players, and payouts.
              </p>
              {adminAuthError ? (
                <div className="mb-3 rounded-xl border border-red-800/70 bg-red-950/60 px-3.5 py-2.5 text-xs text-red-100 space-y-2">
                  <p className="leading-relaxed">{adminAuthError}</p>
                  <button
                    type="button"
                    disabled={busyAuth}
                    onClick={handleGoogleSignIn}
                    className="w-full h-10 rounded-xl bg-white hover:bg-slate-100 text-xs font-extrabold text-slate-900 transition-colors"
                  >
                    {busyAuth ? 'Connecting to Google...' : 'Continue with Google'}
                  </button>
                </div>
              ) : null}
              <GoogleSignInButton
                label="Sign in with Google"
                loading={busyAuth}
                onClick={handleGoogleSignIn}
              />

              <div className="flex items-center gap-3 my-4">
                <div className="h-px flex-1 bg-[#1b2d56]" />
                <span className="text-[11px] font-bold text-[#7d8db0] tracking-widest">OR</span>
                <div className="h-px flex-1 bg-[#1b2d56]" />
              </div>

              <form onSubmit={handleAdminEmailSignIn} className="space-y-2.5">
                <div className="flex items-center rounded-xl border border-[#20396e] bg-[#0b1630] px-3 h-11">
                  <Mail className="w-4 h-4 text-[#7c8eb2] mr-2.5 shrink-0" aria-hidden="true" />
                  <input
                    type="email"
                    value={adminEmailInput}
                    onChange={(e) => setAdminEmailInput(e.target.value)}
                    placeholder="Administrator email"
                    className="w-full bg-transparent text-xs text-white outline-none"
                  />
                </div>
                <div className="flex items-center rounded-xl border border-[#20396e] bg-[#0b1630] px-3 h-11">
                  <Lock className="w-4 h-4 text-[#d6a336] mr-2.5 shrink-0" aria-hidden="true" />
                  <input
                    type="password"
                    value={adminPassInput}
                    onChange={(e) => setAdminPassInput(e.target.value)}
                    placeholder="Admin password"
                    className="w-full bg-transparent text-xs text-white outline-none"
                  />
                </div>
                <button type="submit" disabled={busyAuth} className="ag-btn ghost">
                  {busyAuth ? 'Signing in...' : 'Sign in with Email'}
                </button>
              </form>
            </>
          )}

          {onOpenPlayer ? (
            <button type="button" className="ag-btn ghost mt-3" onClick={onOpenPlayer}>
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Back to Player App</span>
            </button>
          ) : null}
        </div>

        <ToastBar
          message={toastState?.message ?? null}
          tone={toastState?.tone}
          toastKey={toastState?.id}
          onDismiss={dismissToast}
        />
      </div>
      </div>
    );
  }

  return (
    <div className="ag-app-shell bg-[#f4f7fb] dark:bg-[#050914] text-slate-900 dark:text-[#e9eefb] relative z-10 transition-colors">
      {/* Top SaaS Console Header */}
      <header className="shrink-0 z-30 ag-safe-top bg-white/95 dark:bg-[#080e20]/95 backdrop-blur-md border-b border-slate-200 dark:border-[#18264a] transition-colors">
        <div className="max-w-[1440px] mx-auto h-16 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <BrandHeader
              appName={pubSet.appName}
              logoUrl={pubSet.logoUrl}
              subtitle="ADMIN CONSOLE"
            />
            <span className="hidden md:inline-block h-5 w-px bg-slate-200 dark:bg-[#1f315e]" />
            <span className="hidden md:inline-block text-xs font-extrabold uppercase tracking-widest text-[#2563eb] dark:text-[#38bdf8] whitespace-nowrap">
              {activeNavTitle}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <AdminThemeCycleButton onNotify={(msg) => showToast(msg, 'info')} />
            <button
              type="button"
              onClick={() => setIdleLocked(true)}
              className="hidden sm:inline-flex h-9 px-3 rounded-lg border border-slate-300 dark:border-[#22345c] bg-slate-100 dark:bg-[#0b1530] hover:bg-slate-200 dark:hover:bg-[#122046] text-xs font-bold text-amber-700 dark:text-amber-300 items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              title="Lock Admin Session"
            >
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Lock</span>
            </button>
            {onOpenPlayer ? (
              <button
                type="button"
                aria-label="Open App"
                className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-slate-300 dark:border-[#22345c] bg-slate-100 dark:bg-[#0b1530] hover:bg-slate-200 dark:hover:bg-[#122046] text-[11px] sm:text-xs font-bold text-slate-800 dark:text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                onClick={onOpenPlayer}
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Open App</span>
                <span className="sm:hidden">App</span>
              </button>
            ) : (
              <a
                aria-label="Open App"
                className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-[#22345c] bg-[#0b1530] hover:bg-[#122046] text-[11px] sm:text-xs font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                href="/"
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Open App</span>
                <span className="sm:hidden">App</span>
              </a>
            )}
            <button
              type="button"
              aria-label="Logout"
              className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-[#22345c] bg-[#0b1530] hover:border-red-500/50 hover:text-red-300 text-[11px] sm:text-xs font-bold text-slate-300 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              onClick={handleLogout}
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Logout</span>
              <span className="sm:hidden">Exit</span>
            </button>
          </div>
        </div>
      </header>

      <div className="ag-app-scroll ag-safe-bottom">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-4 lg:px-6 py-4 sm:py-5 lg:flex lg:gap-6 items-start min-w-0">
        {/* Desktop Left Sidebar */}
        <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 sticky top-4 rounded-2xl border border-[#1a2b54] bg-[#091127] p-3 space-y-1 shadow-lg">
          <p className="px-3 pt-1 pb-2 text-[10px] font-extrabold tracking-[0.2em] text-[#7d8db0] uppercase">
            Management
          </p>
          {navItems.map((item) => {
            const active = atab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setAtab(item.id)}
                className={`w-full h-9.5 px-3 rounded-xl flex items-center justify-between gap-2 text-xs font-bold whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#2563eb] text-white shadow-sm'
                    : 'text-[#cbd5e1] hover:bg-[#101c3d] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge && item.badge > 0 ? (
                  <span
                    className={`min-w-[20px] h-5 px-1.5 rounded-md text-[10px] font-extrabold flex items-center justify-center tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}

          <div className="pt-3 mt-3 border-t border-[#18274d] px-2.5 pb-1 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
              {ROLE_LABELS[actorMeta.role]}
            </p>
            <p className="text-[11px] font-mono text-[#38bdf8] truncate">
              {fbUser.email}
            </p>
            {adminGrant?.restrictedViews?.length ? (
              <p className="text-[10px] font-semibold text-amber-300">
                Scoped Access · {adminGrant.restrictedViews.length} views restricted
              </p>
            ) : null}
          </div>
        </aside>

        {/* Main Workspace Column */}
        <div className="flex-1 min-w-0">
          {/* Mobile Horizontal Nav Strip */}
          <div className="ag-tabs lg:hidden" role="tablist" aria-label="Admin sections">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={atab === item.id}
                className={atab === item.id ? 'on' : ''}
                onClick={() => setAtab(item.id)}
              >
                {item.label}
                {item.badge && item.badge > 0 ? ` (${item.badge})` : ''}
              </button>
            ))}
          </div>

          {navItems.length === 0 ? (
            <div className="rounded-2xl border border-amber-500/35 bg-[#0b142b] p-6 text-center space-y-2">
              <p className="text-base font-extrabold text-white">No Admin Views Permitted</p>
              <p className="text-xs text-[#94a3b8]">
                Your moderator role currently has all views restricted. Ask a Super Admin or the Owner to update your permissions.
              </p>
            </div>
          ) : null}

          {/* DASHBOARD TAB */}
        {atab === 'dash' && canAccessAdminTab(adminGrant, 'dash') && (
          <AdminDashboard
            pubSet={pubSet}
            players={players}
            nonAdminPlayers={nonAdminPlayers}
            tournaments={tournaments}
            payments={payments}
            pendingPayments={pendingPayments}
            withdrawals={withdrawals}
            coinTransactions={coinTransactions}
            loginLogs={loginLogs}
            userSessions={userSessions}
            screenRecordings={screenRecordings}
            pendingSupportCount={pendingSupportCount}
            totalRevenue={totalRevenue}
            coinsInCirc={coinsInCirc}
            totalSlotsBooked={totalSlotsBooked}
            canLiveMetrics={hasAdminPermission(adminGrant, 'live_metrics')}
            canAccessTab={(tab) => canAccessAdminTab(adminGrant, tab)}
            onPaymentAction={handlePaymentAction}
            onNavigateTab={(tab) => {
              if (canAccessAdminTab(adminGrant, tab)) setAtab(tab);
            }}
          />
        )}

        {/* TOURNAMENTS TAB */}
        {atab === 'tour' && canAccessAdminTab(adminGrant, 'tour') && (
          <main>
            {!canEditTournaments ? (
              <div className="mb-4 rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs font-semibold text-sky-200">
                Read-Only Tournament View: You can inspect active matches and participant rosters, while tournament creation, room credentials, and payouts require write permissions.
              </div>
            ) : (
            <form onSubmit={handleCreateTournament} className="ag-card max-w-[540px]">
              <h2 className="ag-h2">New tournament</h2>
              <input
                className="ag-input"
                placeholder="Title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
              />
              <select
                className="ag-input"
                value={newMode}
                onChange={(e) => setNewMode(e.target.value as TournamentMode)}
              >
                {TOURNAMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                className="ag-input"
                placeholder="Map (Bermuda, Purgatory...)"
                value={newMap}
                onChange={(e) => setNewMap(e.target.value)}
              />
              <input
                className="ag-input"
                placeholder="Time (Today 8 PM)"
                value={newTime}
                onChange={(e) => setNewTime(e.target.value)}
              />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <input
                  type="number"
                  className="ag-input font-mono"
                  placeholder="Entry fee"
                  value={newFee}
                  onChange={(e) => setNewFee(e.target.value)}
                />
                <input
                  type="number"
                  className="ag-input font-mono"
                  placeholder="Prize"
                  value={newPrize}
                  onChange={(e) => setNewPrize(e.target.value)}
                />
                <input
                  type="number"
                  className="ag-input font-mono"
                  placeholder="Per kill"
                  value={newPerKill}
                  onChange={(e) => setNewPerKill(e.target.value)}
                />
                <input
                  type="number"
                  className="ag-input font-mono"
                  placeholder="Slots"
                  value={newSlots}
                  onChange={(e) => setNewSlots(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <select
                  className="ag-input"
                  value={newMatchType}
                  onChange={(e) => setNewMatchType(e.target.value as TournamentMatchType)}
                >
                  <option value="Solo">Solo</option>
                  <option value="Duo">Duo</option>
                  <option value="Squad">Squad</option>
                </select>
                <select
                  className="ag-input"
                  value={newVersion}
                  onChange={(e) => setNewVersion(e.target.value as TournamentVersion)}
                >
                  <option value="TPP">TPP</option>
                  <option value="FPP">FPP</option>
                </select>
                <select
                  className="ag-input"
                  value={newInitialStatus}
                  onChange={(e) => setNewInitialStatus(e.target.value as 'open' | 'upcoming')}
                >
                  <option value="open">Registration Open</option>
                  <option value="upcoming">Upcoming</option>
                </select>
              </div>
              <input
                className="ag-input"
                placeholder="Match rules note (optional)"
                value={newRules}
                onChange={(e) => setNewRules(e.target.value)}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Outer Card Image (Home Screen, optional)
                  </span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    className="ag-input text-xs"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        const cropped = await readCroppedImage(file, 520, 520);
                        setNewCardImage(cropped);
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Invalid card image');
                      }
                    }}
                  />
                  {newCardImage ? (
                    <img
                      src={newCardImage}
                      alt="Card preview"
                      className="w-16 h-16 rounded-lg object-cover border border-[#22345c] mt-1.5"
                    />
                  ) : null}
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Inner Match Banner (Details Screen, optional)
                  </span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    className="ag-input text-xs"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        const cropped = await readCroppedImage(file, 960, 420);
                        setNewBanner(cropped);
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Invalid match banner');
                      }
                    }}
                  />
                  {newBanner ? (
                    <img
                      src={newBanner}
                      alt="Match banner preview"
                      className="w-full h-14 rounded-lg object-cover border border-[#22345c] mt-1.5"
                    />
                  ) : null}
                </div>
              </div>
              <button type="submit" className="ag-btn mt-2">
                Create tournament
              </button>
            </form>
            )}

            <h2 className="ag-h2 mt-5">All tournaments</h2>
            <div className="ag-cols">
              {tournaments.map((t) => {
                const creds = credsByTournament[t.id] || { room: '', rpass: '' };
                const rDraft = roomDrafts[t.id] || creds;
                const slotsList = slotsByTournament[t.id] || [];
                const eDraft = editDrafts[t.id] || {
                  title: t.title,
                  mode: t.mode,
                  map: t.map,
                  time: t.time,
                  fee: String(t.fee),
                  prize: String(t.prize),
                  perKill: String(t.perKill ?? 0),
                  matchType: t.matchType || 'Squad',
                  version: t.version || 'TPP',
                  slots: String(t.slots),
                  status: t.status,
                };
                const bImg = bannerOf(t);

                return (
                  <div key={t.id} className="ag-card" style={{ padding: 10 }}>
                    <div
                      className="ag-bn"
                      style={{
                        height: 100,
                        ...(bImg ? { backgroundImage: `url('${bImg}')` } : {}),
                      }}
                    >
                      <span className={`ag-badge ${t.status === 'open' ? '' : 'warn'}`}>
                        {t.status.toUpperCase()}
                      </span>
                      <div className="ag-bn-in">
                        <span className="ag-bn-mode">{t.mode}</span>
                      </div>
                    </div>

                    <div className="px-1 pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[15px] font-bold truncate">{t.title}</h3>
                        <span className="text-xs text-[#7d8db0] font-mono tabular-nums shrink-0">
                          {t.filledSlots}/{t.slots} slots
                        </span>
                      </div>
                      {t.winnerIgn ? (
                        <p className="text-xs text-[#22c55e] mt-1 font-semibold">
                          Winner paid: {t.winnerIgn} ({t.prize} coins)
                        </p>
                      ) : null}

                      {canEditTournaments ? (
                        <>
                          <span className="ag-lbl">Room ID</span>
                          <input
                            className="ag-input font-mono"
                            value={rDraft.room}
                            onChange={(e) =>
                              setRoomDrafts((prev) => ({
                                ...prev,
                                [t.id]: { ...rDraft, room: e.target.value },
                              }))
                            }
                            placeholder="Enter Room ID"
                          />

                          <span className="ag-lbl">Room password</span>
                          <input
                            className="ag-input font-mono"
                            value={rDraft.rpass}
                            onChange={(e) =>
                              setRoomDrafts((prev) => ({
                                ...prev,
                                [t.id]: { ...rDraft, rpass: e.target.value },
                              }))
                            }
                            placeholder="Enter Passkey"
                          />

                          <div className="flex flex-wrap gap-2 mt-2.5">
                            <button
                              type="button"
                              className="ag-btn sm"
                              onClick={() => handlePublishRoom(t)}
                            >
                              Publish room
                            </button>
                            <button
                              type="button"
                              className="ag-btn sm ok"
                              onClick={() => {
                                setWinnerTarget(t);
                                setWinnerEmailOrUid(slotsList[0]?.userId || '');
                                setWinnerKills('0');
                              }}
                            >
                              Pay winner
                            </button>
                            <button
                              type="button"
                              className="ag-btn sm ghost"
                              onClick={() => {
                                void sendTargetedNotification(
                                  {
                                    title: `${t.title} Update 🚨`,
                                    message: `${t.mode} (${t.time}) · Prize ${t.prize} 𝐀𝐆!\nOpen AG BATTLE & get ready for the match!`,
                                    category: 'tournament',
                                    targetType: 'all',
                                    url: '/?dest=contests',
                                  },
                                  actorMeta
                                ).then((res) =>
                                  showToast(
                                    res.totalTargets
                                      ? `Match alert sent (${res.sent ?? 0}/${res.totalTargets} device(s))`
                                      : 'Match alert dispatched to players!'
                                  )
                                );
                              }}
                            >
                              <Send className="w-3 h-3" />
                              Notify Players
                            </button>
                            {t.status !== 'cancelled' && t.status !== 'done' ? (
                              <button
                                type="button"
                                className="ag-btn sm ghost"
                                onClick={() => {
                                  setCancelTarget(t);
                                  setCancelReason('Cancelled by organizer');
                                }}
                              >
                                <Ban className="w-3 h-3" />
                                Cancel &amp; Refund
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="ag-btn sm bad"
                              onClick={() => setDeleteTarget(t)}
                            >
                              Delete
                            </button>
                          </div>

                          <details className="mt-3">
                            <summary className="cursor-pointer text-[11px] uppercase tracking-widest font-bold text-[#38bdf8]">
                              Edit details
                            </summary>
                        <div className="pt-2">
                          <span className="ag-lbl">Title</span>
                          <input
                            className="ag-input"
                            value={eDraft.title}
                            onChange={(e) =>
                              setEditDrafts((prev) => ({
                                ...prev,
                                [t.id]: { ...eDraft, title: e.target.value },
                              }))
                            }
                          />
                          <span className="ag-lbl">Mode</span>
                          <select
                            className="ag-input"
                            value={eDraft.mode}
                            onChange={(e) =>
                              setEditDrafts((prev) => ({
                                ...prev,
                                [t.id]: { ...eDraft, mode: e.target.value as TournamentMode },
                              }))
                            }
                          >
                            {TOURNAMENT_MODES.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                          <span className="ag-lbl">Map</span>
                          <input
                            className="ag-input"
                            value={eDraft.map}
                            onChange={(e) =>
                              setEditDrafts((prev) => ({
                                ...prev,
                                [t.id]: { ...eDraft, map: e.target.value },
                              }))
                            }
                          />
                          <span className="ag-lbl">Time</span>
                          <input
                            className="ag-input"
                            value={eDraft.time}
                            onChange={(e) =>
                              setEditDrafts((prev) => ({
                                ...prev,
                                [t.id]: { ...eDraft, time: e.target.value },
                              }))
                            }
                          />
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <div>
                              <span className="ag-lbl">Entry</span>
                              <input
                                type="number"
                                className="ag-input font-mono"
                                value={eDraft.fee}
                                onChange={(e) =>
                                  setEditDrafts((prev) => ({
                                    ...prev,
                                    [t.id]: { ...eDraft, fee: e.target.value },
                                  }))
                                }
                              />
                            </div>
                            <div>
                              <span className="ag-lbl">Prize</span>
                              <input
                                type="number"
                                className="ag-input font-mono"
                                value={eDraft.prize}
                                onChange={(e) =>
                                  setEditDrafts((prev) => ({
                                    ...prev,
                                    [t.id]: { ...eDraft, prize: e.target.value },
                                  }))
                                }
                              />
                            </div>
                            <div>
                              <span className="ag-lbl">Per Kill</span>
                              <input
                                type="number"
                                className="ag-input font-mono"
                                value={eDraft.perKill}
                                onChange={(e) =>
                                  setEditDrafts((prev) => ({
                                    ...prev,
                                    [t.id]: { ...eDraft, perKill: e.target.value },
                                  }))
                                }
                              />
                            </div>
                            <div>
                              <span className="ag-lbl">Slots</span>
                              <input
                                type="number"
                                className="ag-input font-mono"
                                value={eDraft.slots}
                                onChange={(e) =>
                                  setEditDrafts((prev) => ({
                                    ...prev,
                                    [t.id]: { ...eDraft, slots: e.target.value },
                                  }))
                                }
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <span className="ag-lbl">Type</span>
                              <select
                                className="ag-input"
                                value={eDraft.matchType}
                                onChange={(e) =>
                                  setEditDrafts((prev) => ({
                                    ...prev,
                                    [t.id]: {
                                      ...eDraft,
                                      matchType: e.target.value as TournamentMatchType,
                                    },
                                  }))
                                }
                              >
                                <option value="Solo">Solo</option>
                                <option value="Duo">Duo</option>
                                <option value="Squad">Squad</option>
                              </select>
                            </div>
                            <div>
                              <span className="ag-lbl">Version</span>
                              <select
                                className="ag-input"
                                value={eDraft.version}
                                onChange={(e) =>
                                  setEditDrafts((prev) => ({
                                    ...prev,
                                    [t.id]: {
                                      ...eDraft,
                                      version: e.target.value as TournamentVersion,
                                    },
                                  }))
                                }
                              >
                                <option value="TPP">TPP</option>
                                <option value="FPP">FPP</option>
                              </select>
                            </div>
                          </div>
                          <span className="ag-lbl">Status</span>
                          <select
                            className="ag-input"
                            value={eDraft.status}
                            onChange={(e) =>
                              setEditDrafts((prev) => ({
                                ...prev,
                                [t.id]: { ...eDraft, status: e.target.value as TournamentStatus },
                              }))
                            }
                          >
                            <option value="upcoming">Upcoming</option>
                            <option value="open">Registration Open</option>
                            <option value="closed">Registration Closed</option>
                            <option value="ongoing">Live (Ongoing Match)</option>
                            <option value="done">Completed (Results)</option>
                            <option value="cancelled">Cancelled</option>
                          </select>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-1">
                            <div>
                              <span className="ag-lbl">Outer Card Image (Home Screen)</span>
                              <input
                                type="file"
                                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                className="ag-input text-xs"
                                onChange={async (e) => {
                                  const file = e.target.files?.[0];
                                  if (!file) return;
                                  try {
                                    const img = await readCroppedImage(file, 520, 520);
                                    await saveTournamentImage(t.id, 'card', img);
                                    showToast('Outer Card Image updated');
                                  } catch (err) {
                                    showToast(err instanceof Error ? err.message : 'Invalid image');
                                  }
                                }}
                              />
                              {t.card_image_url ? (
                                <button
                                  type="button"
                                  className="ag-btn sm ghost mt-1"
                                  onClick={async () => {
                                    await saveTournamentImage(t.id, 'card', '');
                                    showToast('Outer Card Image restored to default');
                                  }}
                                >
                                  Restore default card
                                </button>
                              ) : null}
                            </div>
                            <div>
                              <span className="ag-lbl">Inner Match Banner (Details Screen)</span>
                              <input
                                type="file"
                                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                className="ag-input text-xs"
                                onChange={async (e) => {
                                  const file = e.target.files?.[0];
                                  if (!file) return;
                                  try {
                                    const img = await readCroppedImage(file, 960, 420);
                                    await saveTournamentImage(t.id, 'match', img);
                                    showToast('Inner Match Banner updated');
                                  } catch (err) {
                                    showToast(err instanceof Error ? err.message : 'Invalid banner');
                                  }
                                }}
                              />
                              {t.match_banner_url || t.banner ? (
                                <button
                                  type="button"
                                  className="ag-btn sm ghost mt-1"
                                  onClick={async () => {
                                    await saveTournamentImage(t.id, 'match', '');
                                    showToast('Inner Match Banner restored to default');
                                  }}
                                >
                                  Restore default banner
                                </button>
                              ) : null}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="ag-btn"
                            onClick={() => handleSaveTournamentEdit(t)}
                          >
                            Save changes
                          </button>
                        </div>
                      </details>
                        </>
                      ) : (
                        <p className="text-[11px] text-[#7d8db0] mt-2">
                          {t.map} · {t.time} · Prize Pool {t.prize} 𝐀𝐆
                        </p>
                      )}

                      <details className="mt-3">
                        <summary className="cursor-pointer text-[11px] uppercase tracking-widest font-bold text-[#38bdf8]">
                          Slot list ({slotsList.length})
                        </summary>
                        <table className="w-full border-collapse text-xs mt-2">
                          <thead>
                            <tr className="border-b border-[#18243f] text-[10px] uppercase tracking-wider text-[#7d8db0]">
                              <th className="py-1.5 px-1 text-left">Slot</th>
                              <th className="py-1.5 px-1 text-left">Team / Pos</th>
                              <th className="py-1.5 px-1 text-left">Player</th>
                              <th className="py-1.5 px-1 text-left">UID</th>
                              <th className="py-1.5 px-1 text-right" />
                            </tr>
                          </thead>
                          <tbody>
                            {slotsList.length > 0 ? (
                              slotsList.map((s) => {
                                const tp = getSlotTeamPosition(s.slot, t.matchType);
                                return (
                                <tr key={s.id} className="border-b border-[#18243f]">
                                  <td className="py-1.5 px-1 font-mono">#{s.slot}</td>
                                  <td className="py-1.5 px-1">
                                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/30 text-[10px] font-bold text-sky-300 whitespace-nowrap">
                                      Team {tp.team} · {tp.position}
                                    </span>
                                  </td>
                                  <td className="py-1.5 px-1">
                                    <span>{s.ign}</span>
                                    <span
                                      className={`ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                        s.approvalStatus === 'pending'
                                          ? 'bg-amber-500/20 text-amber-300'
                                          : 'bg-emerald-500/15 text-emerald-300'
                                      }`}
                                    >
                                      {s.approvalStatus || 'approved'}
                                    </span>
                                  </td>
                                  <td className="py-1.5 px-1 font-mono">{s.ffuid}</td>
                                  <td className="py-1.5 px-1 text-right space-x-1">
                                    {canEditTournaments ? (
                                      <>
                                        {s.approvalStatus !== 'approved' ? (
                                          <button
                                            type="button"
                                            className="ag-btn sm ok"
                                            onClick={async () => {
                                              await adminUpdateSlotApproval(t, s, 'approved', actorMeta);
                                              showToast(`Approved slot #${s.slot} (${s.ign})`);
                                            }}
                                          >
                                            Approve
                                          </button>
                                        ) : null}
                                        <button
                                          type="button"
                                          className="ag-btn sm bad"
                                          onClick={async () => {
                                            await adminUpdateSlotApproval(t, s, 'rejected', actorMeta);
                                            showToast(`Rejected & refunded ${s.ign} (${s.feePaid} coins)`);
                                          }}
                                        >
                                          Reject
                                        </button>
                                      </>
                                    ) : null}
                                  </td>
                                </tr>
                                );
                              })
                            ) : (
                              <tr>
                                <td colSpan={5} className="py-2 text-[#7d8db0]">
                                  No players yet
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </details>
                    </div>
                  </div>
                );
              })}
            </div>
          </main>
        )}

        {/* COMPLETED TOURNAMENT RESULTS TAB */}
        {atab === 'results' && canAccessAdminTab(adminGrant, 'results') && (
          <main className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="ag-card">
                <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">
                  Completed Matches
                </p>
                <p className="text-2xl font-extrabold text-white mt-1 tabular-nums">
                  {completedTournaments.length}
                </p>
              </div>
              <div className="ag-card">
                <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">
                  Total Prize Money Distributed
                </p>
                <p className="text-2xl font-extrabold text-emerald-400 mt-1 tabular-nums">
                  {completedTournaments
                    .reduce((sum, t) => sum + (Number(t.prize) || 0), 0)
                    .toLocaleString('en-IN')}{' '}
                  𝐀𝐆
                </p>
              </div>
              <div className="ag-card">
                <p className="text-[11px] uppercase tracking-wider text-[#7d8db0] font-bold">
                  Total Participants
                </p>
                <p className="text-2xl font-extrabold text-[#38bdf8] mt-1 tabular-nums">
                  {completedTournaments.reduce(
                    (sum, t) => sum + (Number(t.filledSlots) || 0),
                    0
                  )}
                </p>
              </div>
            </div>

            {completedTournaments.length > 0 ? (
              <div className="ag-cols">
                {completedTournaments.map((t) => {
                  const slotsList = slotsByTournament[t.id] || [];
                  const winnerProfile = players.find((p) => p.uid === t.winnerUid);
                  const topParticipants = [...slotsList]
                    .map((s) => ({
                      slot: s,
                      player: players.find((p) => p.uid === s.userId),
                      isWinner: s.userId === t.winnerUid,
                    }))
                    .sort((a, b) => {
                      if (a.isWinner !== b.isWinner) return a.isWinner ? -1 : 1;
                      return (b.player?.rewardsEarned || 0) - (a.player?.rewardsEarned || 0);
                    })
                    .slice(0, 5);

                  return (
                    <div key={`res_${t.id}`} className="ag-card space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400">
                            Completed · {t.mode}
                          </span>
                          <h3 className="text-base font-extrabold text-white mt-0.5">
                            {t.title}
                          </h3>
                          <p className="text-xs text-[#7d8db0]">
                            {t.map} · {t.time} · {t.filledSlots}/{t.slots} Players
                          </p>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs font-extrabold text-emerald-400 tabular-nums shrink-0">
                          {Number(t.prize || 0).toLocaleString('en-IN')} 𝐀𝐆 Prize
                        </span>
                      </div>

                      <div className="rounded-xl border border-[#203668] bg-[#081129] p-3">
                        <p className="text-[10px] uppercase tracking-wider font-bold text-[#7d8db0]">
                          Match Champion &amp; Payout
                        </p>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <div className="min-w-0">
                            <p className="text-sm font-extrabold text-[#facc15] truncate">
                              {t.winnerIgn || winnerProfile?.ign || 'Winner Pending'}
                            </p>
                            <p className="text-[11px] text-[#7d8db0] font-mono truncate">
                              {winnerProfile?.email || 'No winner assigned yet'}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-xs font-extrabold text-emerald-400 tabular-nums">
                              +{t.prize} 𝐀𝐆 Pool
                            </p>
                            {t.perKill ? (
                              <p className="text-[10.5px] text-[#38bdf8] tabular-nums">
                                +{t.perKill} 𝐀𝐆 / kill
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div>
                        <p className="text-[10px] uppercase tracking-wider font-bold text-[#7d8db0] mb-1.5">
                          Top Players ({slotsList.length} joined)
                        </p>
                        {topParticipants.length > 0 ? (
                          <div className="space-y-1.5">
                            {topParticipants.map(({ slot, player, isWinner }, idx) => (
                              <div
                                key={slot.id}
                                className="flex items-center justify-between gap-2 rounded-lg bg-[#070e22] border border-[#192b56] px-2.5 py-1.5 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-extrabold shrink-0 ${
                                      isWinner || idx === 0
                                        ? 'bg-amber-500/20 text-[#facc15]'
                                        : 'bg-[#122046] text-[#94a3b8]'
                                    }`}
                                  >
                                    #{idx + 1}
                                  </span>
                                  <span className="font-bold text-white truncate">{slot.ign}</span>
                                  {isWinner ? (
                                    <span className="text-[10px] font-extrabold text-emerald-400">
                                      WINNER
                                    </span>
                                  ) : null}
                                </div>
                                <span className="font-mono text-[11px] text-[#7d8db0] shrink-0">
                                  Slot {slot.slot} · {player?.totalKills || 0} Kills
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-[#64748b]">No slot records for this match.</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="ag-card">
                <p className="text-[13px] text-[#7d8db0]">
                  No completed tournaments yet. Use &ldquo;Pay winner&rdquo; or mark a tournament
                  as Completed to view detailed results here.
                </p>
              </div>
            )}
          </main>
        )}

        {/* PAYMENTS & WITHDRAWALS TAB */}
        {atab === 'pay' && canAccessAdminTab(adminGrant, 'pay') && (
          <main className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={`ag-btn sm ${paySubTab === 'deposits' ? '' : 'ghost'}`}
                  onClick={() => setPaySubTab('deposits')}
                >
                  UPI Deposits{pendingPayments.length ? ` (${pendingPayments.length})` : ''}
                </button>
                <button
                  type="button"
                  className={`ag-btn sm ${paySubTab === 'withdrawals' ? '' : 'ghost'}`}
                  onClick={() => setPaySubTab('withdrawals')}
                >
                  Withdrawals{pendingWithdrawals.length ? ` (${pendingWithdrawals.length})` : ''}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  exportTransactionsCsv(filteredPayments);
                  showToast('Payments report exported to CSV');
                }}
                className="h-9 px-3 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-xs font-extrabold text-white inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Payments CSV ({filteredPayments.length})</span>
              </button>
            </div>

            <div className="ag-tabs">
              {(['pending', 'approved', 'rejected', 'refunded', 'all'] as PayFilter[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={payFilter === k ? 'on' : ''}
                  onClick={() => setPayFilter(k)}
                >
                  {k}
                </button>
              ))}
            </div>

            {paySubTab === 'deposits' ? (
              <div className="ag-cols">
                {filteredPayments.length > 0 ? (
                  filteredPayments.map((p) => {
                    const isDupUtr = duplicateUtrSet.has((p.utr || '').trim().toLowerCase());
                    return (
                      <div key={p.id} className="ag-card">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <b className="font-mono text-base tabular-nums">Rs. {p.amount}</b>
                            {isDupUtr ? (
                              <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 text-[10px] font-extrabold uppercase">
                                Duplicate UTR
                              </span>
                            ) : null}
                          </div>
                          <span
                            className={`text-[11px] uppercase font-bold tracking-wider ${
                              p.status === 'approved'
                                ? 'text-[#22c55e]'
                                : p.status === 'rejected'
                                ? 'text-[#ef4444]'
                                : p.status === 'refunded'
                                ? 'text-sky-400'
                                : 'text-[#f59e0b]'
                            }`}
                          >
                            {p.status}
                          </span>
                        </div>
                        <div className="text-[12.5px] text-[#7d8db0] mt-1">
                          {p.userIgn} · {p.userEmail}
                          <br />
                          <span className="font-mono text-[11px]">Tx ID: {p.id}</span>
                          <br />
                          <span className="font-mono">
                            UTR: {p.utr} · {formatFirestoreTime(p.createdAt)}
                          </span>
                          {p.refundReason ? (
                            <p className="text-[11px] text-sky-300 mt-0.5">
                              Refund reason: {p.refundReason}
                            </p>
                          ) : null}
                        </div>
                        {p.screenshotUrl ? (
                          <button
                            type="button"
                            onClick={() => setPreviewPayment(p)}
                            className="mt-2.5 w-full rounded-xl overflow-hidden border border-[#22396e] bg-[#060c1d] hover:border-[#38bdf8] transition-colors text-left"
                          >
                            <img
                              src={p.screenshotUrl}
                              alt={`Payment screenshot for ${p.utr}`}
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
                        {p.status === 'pending' ? (
                          <div className="flex gap-2 mt-3">
                            <button
                              type="button"
                              className="ag-btn sm ok"
                              onClick={() => handlePaymentAction(p, true)}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="ag-btn sm bad"
                              onClick={() => handlePaymentAction(p, false)}
                            >
                              Reject
                            </button>
                          </div>
                        ) : p.status === 'approved' ? (
                          <div className="flex gap-2 mt-3">
                            <button
                              type="button"
                              className="ag-btn sm ghost"
                              onClick={() => {
                                setRefundTarget(p);
                                setRefundReason('');
                              }}
                            >
                              Issue Refund &amp; Reverse Coins
                            </button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                ) : (
                  <p className="text-[13px] text-[#7d8db0]">No UPI deposits here.</p>
                )}
              </div>
            ) : (
              <div className="ag-cols">
                {filteredWithdrawals.length > 0 ? (
                  filteredWithdrawals.map((w) => {
                    const isPlay = w.method === 'google_play';
                    const target = w.payoutTarget || w.upiId || '-';
                    return (
                      <div key={w.id} className="ag-card">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {isPlay ? (
                              <RedeemCodePhoto src={pubSet.redeemLogoUrl} size="xs" />
                            ) : (
                              <UpiMethodPhoto src={pubSet.upiLogoUrl} size="xs" />
                            )}
                            <div className="min-w-0">
                              <span
                                className={`text-[10px] font-extrabold uppercase tracking-wider block ${
                                  isPlay ? 'text-emerald-400' : 'text-[#38bdf8]'
                                }`}
                              >
                                {isPlay ? 'Google Play Redeem' : 'UPI Payout'}
                              </span>
                              <b className="font-mono text-sm tabular-nums truncate block">
                                Rs. {w.amountRs} ({w.coinsRequested} 𝐀𝐆)
                              </b>
                            </div>
                          </div>
                          <span
                            className={`text-[11px] uppercase font-bold tracking-wider shrink-0 ${
                              w.status === 'approved'
                                ? 'text-[#22c55e]'
                                : w.status === 'rejected'
                                ? 'text-[#ef4444]'
                                : 'text-[#f59e0b]'
                            }`}
                          >
                            {w.status}
                          </span>
                        </div>
                        <div className="text-[12.5px] text-[#7d8db0] mt-1">
                          {w.userIgn} · {w.userEmail}
                          <br />
                          <span className="font-mono text-[#38bdf8]">
                            {isPlay ? `Email: ${target}` : `UPI: ${target}`}
                          </span>{' '}
                          · <span className="font-mono">{formatFirestoreTime(w.createdAt)}</span>
                        </div>
                        {w.redeemCode ? (
                          <div className="text-xs font-mono text-[#22c55e] mt-1.5">
                            Redeem Code: <b>{w.redeemCode}</b>
                          </div>
                        ) : null}
                        {w.status === 'pending' ? (
                          <div className="mt-3 space-y-2">
                            {isPlay ? (
                              <input
                                type="text"
                                className="ag-input font-mono text-xs"
                                value={redeemCodeDrafts[w.id] || ''}
                                onChange={(e) =>
                                  setRedeemCodeDrafts((prev) => ({
                                    ...prev,
                                    [w.id]: e.target.value,
                                  }))
                                }
                                placeholder="Enter Google Play Redeem Code (e.g. ABCD-1234-...)"
                              />
                            ) : null}
                            <div className="flex gap-2">
                              <button
                                type="button"
                                className="ag-btn sm ok"
                                onClick={() => handleWithdrawalAction(w, true)}
                              >
                                {isPlay ? 'Send Code & Approve' : 'Approve Payout'}
                              </button>
                              <button
                                type="button"
                                className="ag-btn sm bad"
                                onClick={() => handleWithdrawalAction(w, false)}
                              >
                                Reject &amp; Refund
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                ) : (
                  <p className="text-[13px] text-[#7d8db0]">No withdrawal requests here.</p>
                )}
              </div>
            )}
          </main>
        )}

        {/* COMPLETE USER MANAGEMENT TAB */}
        {atab === 'users' && canAccessAdminTab(adminGrant, 'users') && (
          <AdminUsersPanel
            players={players}
            joinedUserIds={joinedUserIds}
            canModerate={hasAdminPermission(adminGrant, 'users_moderate')}
            canManageCoins={hasAdminPermission(adminGrant, 'coins')}
            actorEmail={actorMeta.email}
            onInspectUser={(u, initialTab = 'overview') =>
              setInspectedUserState({ uid: u.uid, tab: initialTab })
            }
            showToast={showToast}
          />
        )}

        {/* REAL-TIME USER MONITORING & ACTIVITY TAB */}
        {atab === 'monitor' && canAccessAdminTab(adminGrant, 'monitor') && (
          <UserMonitoringView
            players={players}
            userSessions={userSessions}
            userActivityLogs={userActivityLogs}
            onInspectUser={(u) => setInspectedUserState({ uid: u.uid, tab: 'sessions' })}
            onRevokeSessions={handleRevokeSessions}
            onOpenCameraPreview={
              canAccessAdminTab(adminGrant, 'camera')
                ? () => setAtab('camera')
                : undefined
            }
          />
        )}

        {/* LOGIN & DEVICE ACTIVITY TAB */}
        {atab === 'logins' && canAccessAdminTab(adminGrant, 'logins') && (
          <LoginActivityView
            loginLogs={loginLogs}
            onReconcileLoginCounts={() => reconcileUserLoginCounts(players, actorMeta)}
            showToast={showToast}
          />
        )}

        {/* VOLUNTARY LIVE CAMERA PREVIEW TAB */}
        {atab === 'camera' && canAccessAdminTab(adminGrant, 'camera') && (
          <AdminCameraPreviewPanel
            fbUser={fbUser}
            players={players}
            onInspectUser={(u) => setInspectedUserState({ uid: u.uid, tab: 'overview' })}
            showToast={showToast}
          />
        )}

        {/* USER MONITORING STORAGE TAB */}
        {atab === 'recordings' && canAccessAdminTab(adminGrant, 'recordings') && (
          <AdminScreenRecordingsPanel
            recordings={screenRecordings}
            players={players}
            canDelete={hasAdminPermission(adminGrant, 'recordings_delete')}
            actor={actorMeta}
            onInspectUser={(u) => setInspectedUserState({ uid: u.uid, tab: 'overview' })}
            requestReauth={requestReauth}
            showToast={showToast}
          />
        )}

        {/* COIN MANAGEMENT & LEDGER TAB */}
        {atab === 'coins' && canAccessAdminTab(adminGrant, 'coins') && (
          <CoinLedgerView
            players={players}
            coinTransactions={coinTransactions}
            onAdjustCoins={handleAdminCoinAdjust}
            showToast={showToast}
          />
        )}

        {/* SUPPORT TICKETS & CHEAT REPORTS TAB */}
        {atab === 'support' && canAccessAdminTab(adminGrant, 'support') && (
          <SupportManagementView
            tickets={supportTickets}
            players={players}
            adminsList={adminsList}
            pubSet={pubSet}
            actor={actorMeta}
            onInspectUser={(uid) => setInspectedUserState({ uid, tab: 'overview' })}
            showToast={showToast}
          />
        )}

        {/* TARGETED PUSH NOTIFICATIONS TAB */}
        {atab === 'push' && canAccessAdminTab(adminGrant, 'push') && (
          <NotificationsAdminView
            pubSet={pubSet}
            players={players}
            tournaments={tournaments}
            notifications={notifications}
            actor={actorMeta}
            canDelete={
              hasAdminPermission(adminGrant, 'support') ||
              hasAdminPermission(adminGrant, 'settings')
            }
            showToast={showToast}
          />
        )}

        {/* RBAC ADMIN ROLES TAB */}
        {atab === 'rbac' && canAccessAdminTab(adminGrant, 'rbac') && (
          <AdminRolesView
            admins={adminsList}
            players={players}
            actor={actorMeta}
            requestReauth={requestReauth}
            showToast={showToast}
          />
        )}

        {/* IMMUTABLE ADMIN ACTIVITY LOGS TAB */}
        {atab === 'logs' && canAccessAdminTab(adminGrant, 'logs') && (
          <AdminActivityLogsView logs={adminLogs} showToast={showToast} />
        )}

        {/* ANNOUNCEMENTS TAB */}
        {atab === 'ann' && canAccessAdminTab(adminGrant, 'ann') && (
          <main className="space-y-4">
            <form onSubmit={handleCreateAnnouncement} className="ag-card max-w-[600px]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="ag-h2">Publish Announcement</h2>
                <button
                  type="button"
                  onClick={() => {
                    setAnnTitle(DEFAULT_OFFICIAL_ANNOUNCEMENT_TITLE);
                    setAnnCategory('ANNOUNCEMENT');
                    setAnnBody(DEFAULT_OFFICIAL_ANNOUNCEMENT_BODY);
                  }}
                  className="text-[11px] font-bold text-[#38bdf8] hover:underline"
                >
                  Load Official 𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄 Rules
                </button>
              </div>
              <span className="ag-lbl">Title</span>
              <input
                className="ag-input"
                placeholder="e.g. 𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄 OFFICIAL RULES"
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
              />
              <span className="ag-lbl">Category label</span>
              <input
                className="ag-input uppercase"
                placeholder="ANNOUNCEMENT"
                value={annCategory}
                onChange={(e) => setAnnCategory(e.target.value.toUpperCase())}
              />
              <span className="ag-lbl">Announcement message</span>
              <textarea
                rows={7}
                className="ag-input"
                placeholder="Write announcement rules, updates, or notice for players..."
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
              />
              <button type="submit" disabled={busyAnn} className="ag-btn">
                {busyAnn ? 'Publishing...' : 'Publish Announcement'}
              </button>
            </form>

            <h2 className="ag-h2">Published Announcements ({announcements.length})</h2>
            <div className="ag-cols">
              {announcements.length > 0 ? (
                announcements.map((a) => (
                  <div key={a.id} className="ag-card space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-[10px] font-extrabold tracking-widest text-[#38bdf8] uppercase">
                          {a.category || 'ANNOUNCEMENT'} · {formatFirestoreTime(a.createdAt)}
                        </span>
                        <h3 className="text-sm font-extrabold text-white truncate">{a.title}</h3>
                      </div>
                      <button
                        type="button"
                        className="ag-btn sm bad shrink-0"
                        onClick={async () => {
                          await deleteAnnouncementItem(a.id);
                          showToast('Announcement deleted');
                        }}
                      >
                        Delete
                      </button>
                    </div>
                    <p className="text-xs text-[#94a3b8] whitespace-pre-line line-clamp-4">
                      {a.body}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-[13px] text-[#7d8db0]">No announcements published yet.</p>
              )}
            </div>
          </main>
        )}

        {/* BANNERS & TOURNAMENT IMAGES TAB */}
        {atab === 'ban' && canAccessAdminTab(adminGrant, 'ban') && (
          <AdminBannerManager
            setDraft={setDraft}
            setSetDraft={setSetDraft}
            upiDraft={upiDraft}
            paySet={paySet}
            modeBannersRaw={modeBannersRaw}
            tournaments={tournaments}
            showToast={showToast}
          />
        )}

        {/* GOOGLE ADMOB ADVERTISING CONTROL TAB */}
        {atab === 'admob' && canAccessAdminTab(adminGrant, 'admob') && (
          <main>
            <AdminAdMobPanel
              setDraft={setDraft}
              setSetDraft={setSetDraft}
              onSaveAll={handleSaveAllSettings}
              showToast={showToast}
            />
          </main>
        )}

        {/* SETTINGS / A-TO-Z CUSTOMIZER TAB */}
        {atab === 'set' && canAccessAdminTab(adminGrant, 'set') && (
          <main>
            <AdminCustomizer
              setDraft={setDraft}
              setSetDraft={setSetDraft}
              upiDraft={upiDraft}
              setUpiDraft={setUpiDraft}
              paySet={paySet}
              onSaveAll={handleSaveAllSettings}
              onExportJson={handleExportJson}
              showToast={showToast}
            />
          </main>
        )}
        </div>
      </div>

      {/* Pay Winner Modal */}
      {winnerTarget ? (
        <div
          className="fixed inset-0 z-40 bg-black/80 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setWinnerTarget(null);
          }}
        >
          <form
            onSubmit={handleConfirmPayWinner}
            className="bg-[#0a0f1b] border border-[#22345c] rounded-xl w-full max-w-md p-5"
          >
            <h3 className="text-base font-bold">Pay Winner · {winnerTarget.title}</h3>
            <p className="text-xs text-[#7d8db0] mt-1 mb-3">
              Credits <b className="text-[#38bdf8]">{winnerTarget.prize} coins</b> and marks
              tournament completed.
            </p>
            {(slotsByTournament[winnerTarget.id] || []).length > 0 ? (
              <>
                <span className="ag-lbl">Pick from booked slots</span>
                <select
                  className="ag-input"
                  value={winnerEmailOrUid}
                  onChange={(e) => setWinnerEmailOrUid(e.target.value)}
                >
                  <option value="">Select player...</option>
                  {(slotsByTournament[winnerTarget.id] || []).map((s) => (
                    <option key={s.id} value={s.userId}>
                      Slot {s.slot} · {s.ign} ({s.ffuid})
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            <span className="ag-lbl">Or enter player Email / IGN / UID</span>
            <input
              className="ag-input"
              value={winnerEmailOrUid}
              onChange={(e) => setWinnerEmailOrUid(e.target.value)}
              placeholder="player@gmail.com or IGN"
            />
            <span className="ag-lbl">
              Winner kills ({winnerTarget.perKill || 0} coins/kill bonus)
            </span>
            <input
              type="number"
              min="0"
              className="ag-input font-mono"
              value={winnerKills}
              onChange={(e) => setWinnerKills(e.target.value)}
              placeholder="0"
            />
            <div className="flex justify-end gap-2 mt-3">
              <button
                type="button"
                className="ag-btn sm ghost"
                onClick={() => setWinnerTarget(null)}
              >
                Cancel
              </button>
              <button type="submit" className="ag-btn sm ok">
                Send{' '}
                {winnerTarget.prize +
                  Math.max(0, parseInt(winnerKills, 10) || 0) * (winnerTarget.perKill || 0)}{' '}
                coins
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Delete Tournament Confirmation Modal */}
      {deleteTarget ? (
        <div
          className="fixed inset-0 z-40 bg-black/80 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteTarget(null);
          }}
        >
          <div className="bg-[#0a0f1b] border border-[#22345c] rounded-xl w-full max-w-md p-5">
            <h3 className="text-base font-bold">Delete Tournament?</h3>
            <p className="text-xs text-[#7d8db0] mt-1 mb-4">
              Deleting <b>{deleteTarget.title}</b> will refund entry fees to all booked players.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="ag-btn sm ghost"
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="ag-btn sm bad"
                onClick={handleConfirmDeleteTournament}
              >
                Delete & Refund
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Cancel Tournament & Refund Slots Modal */}
      {cancelTarget ? (
        <div
          className="fixed inset-0 z-40 bg-black/80 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCancelTarget(null);
          }}
        >
          <form
            onSubmit={handleConfirmCancelTournament}
            className="bg-[#0a0f1b] border border-[#22345c] rounded-xl w-full max-w-md p-5 space-y-3"
          >
            <h3 className="text-base font-bold">Cancel &amp; Refund · {cancelTarget.title}</h3>
            <p className="text-xs text-[#7d8db0]">
              Marks tournament <b className="text-amber-300">Cancelled</b> and refunds entry fees for all booked players.
            </p>
            <input
              className="ag-input"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Cancellation reason"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="ag-btn sm ghost"
                onClick={() => setCancelTarget(null)}
              >
                Close
              </button>
              <button type="submit" className="ag-btn sm bad">
                Cancel Tournament &amp; Refund
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Refund Approved Payment Modal */}
      {refundTarget ? (
        <div
          className="fixed inset-0 z-40 bg-black/80 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRefundTarget(null);
          }}
        >
          <form
            onSubmit={handleConfirmRefundPayment}
            className="bg-[#0a0f1b] border border-[#22345c] rounded-xl w-full max-w-md p-5 space-y-3"
          >
            <h3 className="text-base font-bold">
              Issue Refund · Rs. {refundTarget.amount} ({refundTarget.userIgn})
            </h3>
            <p className="text-xs text-[#7d8db0] font-mono">
              UTR: {refundTarget.utr} · Tx: {refundTarget.id}
            </p>
            <input
              className="ag-input"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="Refund reason (e.g. Duplicate UPI, chargeback, request)"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="ag-btn sm ghost"
                onClick={() => setRefundTarget(null)}
              >
                Cancel
              </button>
              <button type="submit" className="ag-btn sm bad">
                Confirm Refund
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Full 14-Tab User Detail Inspector Modal */}
      {inspectedUser ? (
        <AdminUserDetailModal
          user={inspectedUser}
          initialTab={inspectedUserState?.tab || 'overview'}
          loginLogs={loginLogs}
          userSessions={userSessions}
          userActivityLogs={userActivityLogs}
          coinTransactions={coinTransactions}
          tournaments={tournaments}
          slotsByTournament={slotsByTournament}
          payments={payments}
          withdrawals={withdrawals}
          supportTickets={supportTickets}
          banLogs={banLogs}
          adminLogs={adminLogs}
          canModerate={hasAdminPermission(adminGrant, 'users_moderate')}
          canManageCoins={hasAdminPermission(adminGrant, 'coins')}
          actorEmail={actorMeta.email}
          onClose={() => setInspectedUserState(null)}
          onAdjustCoins={handleAdminCoinAdjust}
          onModerateUser={handleAdminModerate}
          onRevokeSessions={handleRevokeSessions}
          onPasswordReset={handlePasswordReset}
          onToggleVerified={async (u, verified) => {
            await adminToggleUserVerified(u, verified, actorMeta);
            showToast(verified ? `${u.ign} verified` : `${u.ign} unverified`);
          }}
          onToggleSuspicious={async (u, suspicious, reason) => {
            await adminUpdateSuspiciousFlag(u, suspicious, reason, actorMeta);
            showToast(suspicious ? `Flagged ${u.ign}` : `Cleared flag for ${u.ign}`);
          }}
        />
      ) : null}

      {previewPayment?.screenshotUrl ? (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewPayment(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-[#22396e] bg-[#0b142b] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white truncate">
                  Rs. {previewPayment.amount} · {previewPayment.userIgn}
                </h3>
                <p className="text-[11px] text-[#94a3b8] font-mono truncate">
                  UTR: {previewPayment.utr}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPayment(null)}
                className="w-8 h-8 rounded-lg bg-[#111f42] text-slate-300 flex items-center justify-center shrink-0"
                aria-label="Close screenshot"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-[#040917] border border-[#1d315c] max-h-[70vh] flex items-center justify-center">
              <img
                src={previewPayment.screenshotUrl}
                alt={`Payment proof ${previewPayment.utr}`}
                className="max-h-[70vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      ) : null}

      {fbUser ? (
        <ReauthModal
          open={Boolean(reauthPending)}
          actionLabel={reauthPending?.label || ''}
          fbUser={fbUser}
          onClose={() => setReauthPending(null)}
          onConfirmed={async () => {
            if (reauthPending) {
              await reauthPending.run();
            }
          }}
          showToast={showToast}
        />
      ) : null}

      {idleLocked ? (
        <IdleLockScreen
          email={fbUser.email || ''}
          timeoutMinutes={Math.max(5, Number(pubSet.adminIdleTimeoutMinutes) || 30)}
          onUnlock={() => setIdleLocked(false)}
          onLogout={handleLogout}
        />
      ) : null}

      <ToastBar
        message={toastState?.message ?? null}
        tone={toastState?.tone}
        toastKey={toastState?.id}
        onDismiss={dismissToast}
      />
      </div>
    </div>
  );
}

const ADMIN_THEME_ORDER = ['light', 'dark', 'system', 'amoled'] as const;

function AdminThemeCycleButton({ onNotify }: { onNotify?: (msg: string) => void }) {
  const { themeMode, setThemeMode } = useAppPreferences();

  const handleCycle = () => {
    const idx = ADMIN_THEME_ORDER.indexOf(themeMode);
    const next = ADMIN_THEME_ORDER[(idx + 1) % ADMIN_THEME_ORDER.length];
    setThemeMode(next);
    const labels: Record<typeof next, string> = {
      light: 'Theme: Light',
      dark: 'Theme: Dark',
      system: 'Theme: System Default',
      amoled: 'Theme: AMOLED Black',
    };
    onNotify?.(labels[next]);
  };

  const Icon =
    themeMode === 'light'
      ? Sun
      : themeMode === 'amoled'
      ? Contrast
      : themeMode === 'system'
      ? MonitorSmartphone
      : Moon;

  return (
    <button
      type="button"
      onClick={handleCycle}
      title={`Theme: ${themeMode} (click to switch)`}
      aria-label="Switch theme mode"
      className="h-8 sm:h-9 px-2.5 rounded-lg border border-slate-300 dark:border-[#22345c] bg-slate-100 dark:bg-[#0b1530] hover:bg-slate-200 dark:hover:bg-[#122046] text-[11px] sm:text-xs font-bold text-slate-800 dark:text-[#cfe0ff] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span className="hidden md:inline capitalize">{themeMode}</span>
    </button>
  );
}


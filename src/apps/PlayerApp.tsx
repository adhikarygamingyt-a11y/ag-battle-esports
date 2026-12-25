import {
  AuthCredential,
  FacebookAuthProvider,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  OAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User,
  UserCredential,
} from 'firebase/auth';
import {
  collection,
  doc,
  DocumentData,
  getDoc,
  getDocFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  QueryDocumentSnapshot,
  where,
} from 'firebase/firestore';
import {
  Bell,
  BellRing,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  ChevronRight,
  Gamepad2,
  Gift,
  IndianRupee,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MODE_CARD_CONFIG } from '../assets/modeArtwork';
import { AccountSubView, AccountViews } from '../components/AccountViews';
import { AdMobBannerSlot, AdMobNativeCard } from '../components/AdMobPlacements';
import { AnimatedAgCoinBalance } from '../components/AgCoinAnimatedBalance';
import { AgCoinIcon } from '../components/AgCoinIcon';
import { AuthPortal } from '../components/AuthPortal';
import { BrandHeader } from '../components/BrandHeader';
import { FloatingCameraPreviewBar } from '../components/CameraConsentModal';
import { EarnSubView, EarnViews } from '../components/EarnViews';
import { ForceUpdateOverlay } from '../components/ForceUpdateOverlay';
import { usePlayerCameraSharing } from '../hooks/usePlayerCameraSharing';
import {
  HeadsUpKind,
} from '../components/HeadsUpNotificationBanner';
import { HomeBannerCarousel } from '../components/HomeBannerCarousel';
import { JoinMatchFlowModal } from '../components/JoinMatchFlowModal';
import { LoginSplashAnimation } from '../components/LoginSplashAnimation';
import { MaintenanceScreen } from '../components/MaintenanceScreen';
import { MatchBrowser, MatchFilterTab } from '../components/MatchBrowser';
import { MatchDetailSection, MatchDetailView } from '../components/MatchDetailView';
import { ActivityFeedItem, NotificationActivitySheet } from '../components/NotificationActivitySheet';
import { OfflineIndicator, PWAInstallButton } from '../components/PWAInstallButton';
import { ToastBar } from '../components/ToastBar';
import { WatchJoinAdModal } from '../components/WatchJoinAdModal';
import {
  app,
  auth,
  db,
  DEFAULT_LOGO_URL,
  discordProvider,
  facebookProvider,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import { loadMyAdminGrant } from '../services/adminManagementService';
import { isEmbeddedIframe } from '../services/cameraStreamService';
import {
  cacheProfileLocally,
  changePlayerPassword,
  clearCachedProfileLocally,
  confirmForcedPasswordResetViaEmail,
  createLoginEventId,
  DEFAULT_PAYMENT_SETTINGS,
  DEFAULT_PUBLIC_SETTINGS,
  DEFAULT_TOURNAMENT_RULES,
  ensureUserProfile,
  expireUserCoinsIfDue,
  fetchTournamentCredentials,
  formatAuthError,
  getTodayKey,
  isAdminEmail,
  loginPlayerWithEmail,
  markDailyMissionActivityDone,
  parseHiddenModes,
  readCachedProfileLocally,
  recordBlockedLoginAttempt,
  recordLoginSuccess,
  recordLogoutEvent,
  recordUserActivity,
  registerPlayerWithEmail,
  resolvePublicSettings,
  restoreExistingSession,
  updateOnlinePresence,
} from '../services/agBattleService';
import {
  clearInboxHistory,
  deleteInboxNotification,
  deliverLocalOsNotification,
  ensureDevicePushSubscribed,
  extractTicketIdFromPushInput,
  fetchInboxNotificationsPage,
  fetchUserNotificationStates,
  getDefaultPushDestinationUrl,
  getNotificationPermission,
  getNotificationPermissionAsync,
  hasDeliveredNotification,
  hasDismissedPushPrompt,
  hasInitializedNotificationBaseline,
  initFcmForegroundIfConfigured,
  isNotificationRelevantToUser,
  isPushSupported,
  loadReadNotificationIds,
  loadStoredActivityAlerts,
  markAllInboxNotificationsRead,
  markInboxNotificationRead,
  markNotificationBaselineInitialized,
  markNotificationDelivered,
  markPushPromptDismissed,
  openAppNotificationSettings,
  requestPushPermission,
  resolvePushDestination,
  saveReadNotificationIds,
  saveStoredActivityAlerts,
  scheduleBackgroundTestPush,
  StoredActivityAlert,
  syncRawPushSubscription,
  unsubscribeDevicePush,
} from '../services/pushNotificationService';
import {
  AnnouncementItem,
  AppNotification,
  CoinTransaction,
  InboxNotificationItem,
  LeaderboardEntry,
  ModeBanner,
  PaymentRequest,
  PaymentSettings,
  PublicSettings,
  ReferralClaim,
  RewardLog,
  SupportTicket,
  TOURNAMENT_MODES,
  Tournament,
  TournamentCredentials,
  TournamentRegistration,
  TournamentSlot,
  UserProfile,
  WithdrawalRequest,
} from '../types/ag';
import {
  ensureAdMobReady,
  notifyNaturalScreenTransition,
  recordSmartAdUserActivity,
  setSmartAutoAdAppActive,
  showAppOpenIfEligible,
  showInterstitialIfEligible,
  tickSmartAutoAdTimer,
} from '../utils/admobBridge';
import { ApkNavigateDetail, initApkConnectorBridge } from '../utils/apkConnector';
import { ApkUpdateEvaluation, checkForApkUpdate } from '../utils/appUpdateBridge';
import {
  clearPendingCapacitorAuth,
  initCapacitorNativeBridge,
  isCapacitorNative,
  NativeAuthCallbackPayload,
  NativeAuthProvider,
  openCapacitorAuthBridge,
  readPendingCapacitorAuth,
  resolveApiUrl,
  syncCapacitorFcmToken,
} from '../utils/capacitorBridge';
import { modeToBannerId } from '../utils/imageUtils';

type BottomTab = 'earn' | 'home' | 'account';

interface PlayerAppProps {
  onOpenAdmin?: () => void;
}

export default function PlayerApp({ onOpenAdmin }: PlayerAppProps = {}) {
  const [introDone, setIntroDone] = useState(false);
  const [enteringArena, setEnteringArena] = useState(false);
  const wasSignedOutRef = useRef(true);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const sessionStartRef = useRef(Date.now());
  const sessionIdRef = useRef<string | undefined>(undefined);
  const pendingExplicitLoginEventIdRef = useRef<string | null>(null);
  const processedLoginEventsRef = useRef<Set<string>>(new Set());
  const restoredSessionUidRef = useRef<string | null>(null);
  const explicitLogoutRef = useRef(false);
  const inFlightSyncRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [canAccessAdmin, setCanAccessAdmin] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [regBlocked, setRegBlocked] = useState(false);

  const [capRelay] = useState<{ provider: NativeAuthProvider; state: string } | null>(() => {
    if (typeof window === 'undefined' || isCapacitorNative()) return null;
    try {
      const params = new URLSearchParams(window.location.search);
      const qProvider = params.get('capAuth');
      const qState = params.get('capState') || '';
      if (qProvider === 'google' || qProvider === 'facebook' || qProvider === 'discord') {
        const relay = { provider: qProvider as NativeAuthProvider, state: qState };
        try {
          sessionStorage.setItem('ag_cap_web_relay_v1', JSON.stringify(relay));
        } catch {
          // Ignore storage error
        }
        return relay;
      }
      const saved = sessionStorage.getItem('ag_cap_web_relay_v1');
      if (saved) {
        const parsed = JSON.parse(saved) as { provider?: NativeAuthProvider; state?: string };
        if (
          parsed?.provider === 'google' ||
          parsed?.provider === 'facebook' ||
          parsed?.provider === 'discord'
        ) {
          return { provider: parsed.provider, state: parsed.state || '' };
        }
      }
    } catch {
      // Ignore parse error
    }
    return null;
  });
  const [capRelayStatus, setCapRelayStatus] = useState<'ready' | 'authenticating' | 'returning'>('ready');
  const [capRelayError, setCapRelayError] = useState<string | null>(null);
  const [capRelayCallbackUrl, setCapRelayCallbackUrl] = useState<string | null>(null);
  const fbUserRef = useRef<User | null>(null);
  fbUserRef.current = fbUser;
  const profileRef = useRef<UserProfile | null>(null);
  profileRef.current = profile;

  const [pubSet, setPubSet] = useState<PublicSettings>(DEFAULT_PUBLIC_SETTINGS);
  const [paySet, setPaySet] = useState<PaymentSettings>(DEFAULT_PAYMENT_SETTINGS);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [modeCardBanners, setModeCardBanners] = useState<Record<string, string>>({});
  const [modeMatchBanners, setModeMatchBanners] = useState<Record<string, string>>({});
  const [myPayments, setMyPayments] = useState<PaymentRequest[]>([]);
  const [myWithdrawals, setMyWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [sharedNotifications, setSharedNotifications] = useState<AppNotification[]>([]);
  const [personalNotifications, setPersonalNotifications] = useState<AppNotification[]>([]);
  const [mySupportTickets, setMySupportTickets] = useState<SupportTicket[]>([]);
  const [myRegistrations, setMyRegistrations] = useState<Record<string, TournamentRegistration>>({});
  const [myCredentials, setMyCredentials] = useState<Record<string, TournamentCredentials | null>>({});
  const [referralClaims, setReferralClaims] = useState<ReferralClaim[]>([]);
  const [rewardLogs, setRewardLogs] = useState<RewardLog[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  // Push & In-App Mobile Heads-Up Notification State
  const [pushPermission, setPushPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );
  const [pushBannerDismissed, setPushBannerDismissed] = useState(false);
  const handledInitialDestRef = useRef(false);
  const [activitySheetOpen, setActivitySheetOpen] = useState(false);
  const [readNotifIds, setReadNotifIds] = useState<Set<string>>(() => new Set());
  const [deletedNotifIds, setDeletedNotifIds] = useState<Set<string>>(() => new Set());
  const [inboxItems, setInboxItems] = useState<InboxNotificationItem[]>([]);
  const [inboxCursor, setInboxCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [inboxHasMore, setInboxHasMore] = useState(false);
  const [inboxLoadingMore, setInboxLoadingMore] = useState(false);
  const [liveActivityAlerts, setLiveActivityAlerts] = useState<StoredActivityAlert[]>([]);
  const [myCoinTxs, setMyCoinTxs] = useState<CoinTransaction[]>([]);
  const [notifClockMs, setNotifClockMs] = useState(() => Date.now());

  const paymentsStatusRef = useRef<Map<string, string> | null>(null);
  const withdrawalsStatusRef = useRef<Map<string, string> | null>(null);
  const ticketsStateRef = useRef<Map<
    string,
    { status: string; replyText: string; lastMessageAtMs: number }
  > | null>(null);
  const announcementsIdsRef = useRef<Set<string> | null>(null);
  const coinTxIdsRef = useRef<Set<string> | null>(null);
  const credsSnapshotRef = useRef<Record<string, string>>({});
  const tournamentsRef = useRef<Tournament[]>([]);
  tournamentsRef.current = tournaments;

  // Navigation state
  const [bottomTab, setBottomTab] = useState<BottomTab>('home');
  const [earnSubView, setEarnSubView] = useState<EarnSubView>('hub');
  const [accountSubView, setAccountSubView] = useState<AccountSubView>('menu');
  const [initialSupportTicketId, setInitialSupportTicketId] = useState<string>('');
  const [matchView, setMatchView] = useState<{
    open: boolean;
    mode: string;
    title: string;
    onlyMine?: boolean;
    tab: MatchFilterTab;
  }>({ open: false, mode: 'All', title: 'ALL MATCHES', tab: 'upcoming' });

  // Auth Portal form state
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [busyAuth, setBusyAuth] = useState(false);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [mobile, setMobile] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPass, setAuthPass] = useState('');
  const [regRefCode, setRegRefCode] = useState('');

  // Modals
  const [rulesModalOpen, setRulesModalOpen] = useState(false);

  // Slot picker, Match Detail & Watch & Join modal state
  const [slotModalTournament, setSlotModalTournament] = useState<Tournament | null>(null);
  const [detailTournament, setDetailTournament] = useState<Tournament | null>(null);
  const [detailInitialSection, setDetailInitialSection] =
    useState<MatchDetailSection>('view_match');
  const [watchJoinModalTournament, setWatchJoinModalTournament] = useState<Tournament | null>(null);
  const [joinViaAdVerified, setJoinViaAdVerified] = useState<boolean>(false);
  const [takenSlots, setTakenSlots] = useState<TournamentSlot[]>([]);

  // Forced Password Reset modal state
  const [resetCurPass, setResetCurPass] = useState('');
  const [resetNewPass, setResetNewPass] = useState('');
  const [resetConfPass, setResetConfPass] = useState('');
  const [busyResetPass, setBusyResetPass] = useState(false);

  // Native Android APK Auto-Update & Force Update state
  const [apkUpdateEval, setApkUpdateEval] = useState<ApkUpdateEvaluation | null>(null);
  const [dismissedOptionalVersionCode, setDismissedOptionalVersionCode] = useState<number | null>(null);

  const showToast = useCallback((msg: string) => {
    let cleanMsg = msg;
    if (typeof msg === 'string' && msg.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed.error) {
          cleanMsg = parsed.error;
        }
      } catch {
        // Keep plain text
      }
    }
    setToastMsg(cleanMsg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return undefined;
    const t = setTimeout(() => setToastMsg(null), 2800);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const cameraControl = usePlayerCameraSharing(fbUser, profile, showToast);

  useEffect(() => {
    document.title = pubSet.appName || 'AG BATTLE';
  }, [pubSet.appName]);

  useEffect(() => {
    const color = pubSet.accentColor?.trim();
    if (color && /^#[0-9a-fA-F]{6}$/.test(color)) {
      document.documentElement.style.setProperty('--blue', color);
    }
    return () => {
      document.documentElement.style.removeProperty('--blue');
    };
  }, [pubSet.accentColor]);

  // Listen to public settings and reconcile against server to avoid stale offline maintenance cache
  useEffect(() => {
    let cancelled = false;
    const pubRef = doc(db, 'settings', 'public');
    const unsub = onSnapshot(
      pubRef,
      (snap) => {
        if (!cancelled && snap.exists()) {
          setPubSet(resolvePublicSettings(snap.data() as PublicSettings));
        }
      },
      (err) => {
        console.warn('Public settings listener:', err);
      }
    );
    if (typeof navigator === 'undefined' || navigator.onLine) {
      void getDocFromServer(pubRef)
        .then((snap) => {
          if (!cancelled && snap.exists()) {
            setPubSet(resolvePublicSettings(snap.data() as PublicSettings));
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const pubSetRef = useRef(pubSet);
  pubSetRef.current = pubSet;

  const refreshNativeApkUpdateStatus = useCallback(async (bypassCache = false) => {
    if (!isCapacitorNative()) return;
    try {
      const evaluation = await checkForApkUpdate(pubSetRef.current, bypassCache);
      setApkUpdateEval(evaluation);
    } catch {
      // Non-blocking when offline
    }
  }, []);

  useEffect(() => {
    if (!isCapacitorNative()) return undefined;
    let cancelled = false;
    const runCheck = (bypassCache: boolean) => {
      void checkForApkUpdate(pubSetRef.current, bypassCache)
        .then((evaluation) => {
          if (!cancelled) setApkUpdateEval(evaluation);
        })
        .catch(() => {});
    };

    runCheck(false);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        runCheck(true);
      }
    };
    const onOnline = () => runCheck(true);
    const onFocus = () => runCheck(true);

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onFocus);
    };
  }, [
    pubSet.appVersion,
    pubSet.latestVersionCode,
    pubSet.minSupportedVersion,
    pubSet.minSupportedVersionCode,
    pubSet.apkDownloadUrl,
    pubSet.forceUpdate,
    pubSet.updateAvailable,
    pubSet.releaseNotes,
    pubSet.releaseDate,
    pubSet.updateTitle,
    pubSet.updateDescription,
    pubSet.apkGithubRepo,
  ]);

  const syncSignedInUser = useCallback(
    async (user: User, explicitLoginEventId?: string) => {
      const eventId = explicitLoginEventId || pendingExplicitLoginEventIdRef.current || undefined;
      if (eventId && pendingExplicitLoginEventIdRef.current === eventId) {
        pendingExplicitLoginEventIdRef.current = null;
      }

      if (inFlightSyncRef.current && inFlightSyncRef.current.uid === user.uid) {
        await inFlightSyncRef.current.promise;
        if (eventId && !processedLoginEventsRef.current.has(eventId)) {
          processedLoginEventsRef.current.add(eventId);
          const cachedProf = readCachedProfileLocally(user.uid);
          if (cachedProf) {
            const sid = await recordLoginSuccess(user, cachedProf, eventId, pubSet.appVersion || '2.4.0');
            sessionIdRef.current = sid;
          }
        }
        return;
      }

      const task = (async () => {
        setRegBlocked(false);
        setAuthError(null);
        setLoadingProfile(true);
        try {
          let pubData = DEFAULT_PUBLIC_SETTINGS;
          try {
            const pubSnap = await getDoc(doc(db, 'settings', 'public'));
            if (pubSnap.exists()) {
              pubData = resolvePublicSettings(pubSnap.data() as PublicSettings);
            }
          } catch {
            pubData = DEFAULT_PUBLIC_SETTINGS;
          }
          const regOpen = pubData.registration !== false;
          const ensured = await ensureUserProfile(
            user,
            regOpen,
            pubData.refUser ?? 10,
            pubData.refRef ?? 10
          );
          if (!ensured) {
            setRegBlocked(true);
            setProfile(null);
            setCanAccessAdmin(false);
          } else {
            cacheProfileLocally(ensured);
            setProfile(ensured);
            if (user.emailVerified) {
              void loadMyAdminGrant(user.uid, user.email).then((grant) =>
                setCanAccessAdmin(Boolean(grant) || isAdminEmail(user.email))
              );
            } else {
              setCanAccessAdmin(false);
            }

            const isBlockedAccount =
              ensured.banned ||
              ensured.accountStatus === 'banned' ||
              ensured.accountStatus === 'deactivated' ||
              ensured.accountStatus === 'deleted' ||
              Boolean(
                ensured.accountStatus === 'suspended' &&
                  ensured.banUntilMs &&
                  ensured.banUntilMs > Date.now()
              );

            if (eventId && !processedLoginEventsRef.current.has(eventId)) {
              processedLoginEventsRef.current.add(eventId);
              restoredSessionUidRef.current = user.uid;
              sessionStartRef.current = Date.now();
              if (isBlockedAccount) {
                void recordBlockedLoginAttempt(
                  user,
                  ensured,
                  `Account status: ${ensured.accountStatus || 'banned'}${ensured.banReason ? ` (${ensured.banReason})` : ''}`,
                  pubData.appVersion || '2.4.0'
                );
              } else {
                const sid = await recordLoginSuccess(
                  user,
                  ensured,
                  eventId,
                  pubData.appVersion || '2.4.0'
                );
                sessionIdRef.current = sid;
              }
            } else if (!isBlockedAccount && restoredSessionUidRef.current !== user.uid) {
              restoredSessionUidRef.current = user.uid;
              sessionStartRef.current = ensured.currentSessionStartMs || Date.now();
              const sid = await restoreExistingSession(user, ensured, pubData.appVersion || '2.4.0');
              sessionIdRef.current = sid;
            }
          }
        } catch (err) {
          let msg = err instanceof Error ? err.message : 'Could not load player profile.';
          try {
            const parsed = JSON.parse(msg) as { error?: string; path?: string };
            if (parsed.error) {
              msg = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
            }
          } catch {
            // Keep plain message
          }

          const isOfflineOrNetwork =
            (typeof navigator !== 'undefined' && !navigator.onLine) ||
            msg.toLowerCase().includes('offline') ||
            msg.toLowerCase().includes('unavailable') ||
            msg.toLowerCase().includes('network');

          const cached = readCachedProfileLocally(user.uid);
          if (isOfflineOrNetwork && cached) {
            setProfile(cached);
            setAuthError(null);
            return;
          }

          if (msg.toLowerCase().includes('client is offline')) {
            msg =
              'Unable to reach server while offline. Please check your internet connection and tap Retry.';
          }
          setAuthError(msg);
        } finally {
          setLoadingProfile(false);
        }
      })();

      inFlightSyncRef.current = { uid: user.uid, promise: task };
      try {
        await task;
      } finally {
        if (inFlightSyncRef.current?.promise === task) {
          inFlightSyncRef.current = null;
        }
      }
    },
    [pubSet.appVersion, showToast]
  );

  const completeCapRelayWithResult = useCallback(
    (provider: NativeAuthProvider, res: UserCredential, stateValue: string) => {
      let idToken = '';
      let accessToken = '';
      if (provider === 'google') {
        const cred = GoogleAuthProvider.credentialFromResult(res);
        idToken = cred?.idToken || '';
        accessToken = cred?.accessToken || '';
      } else if (provider === 'facebook') {
        const cred = FacebookAuthProvider.credentialFromResult(res);
        accessToken = cred?.accessToken || '';
      } else {
        const cred = OAuthProvider.credentialFromResult(res);
        idToken = cred?.idToken || '';
        accessToken = cred?.accessToken || '';
      }

      if (!idToken && !accessToken) {
        setCapRelayStatus('ready');
        setCapRelayError('Sign-in token was not returned. Please tap the button below to try again.');
        return;
      }

      try {
        sessionStorage.removeItem('ag_cap_web_relay_v1');
      } catch {
        // Ignore
      }

      const callback = new URL('agbattle://auth');
      callback.searchParams.set('provider', provider);
      if (stateValue) callback.searchParams.set('state', stateValue);
      if (idToken) callback.searchParams.set('idToken', idToken);
      if (accessToken) callback.searchParams.set('accessToken', accessToken);
      const deepLink = callback.toString();

      setCapRelayCallbackUrl(deepLink);
      setCapRelayStatus('returning');
      if (typeof window !== 'undefined') {
        window.location.href = deepLink;
      }
    },
    []
  );

  useEffect(() => {
    void getRedirectResult(auth)
      .then((res) => {
        if (res?.user) {
          if (capRelay) {
            completeCapRelayWithResult(capRelay.provider, res, capRelay.state);
            return;
          }
          const eventId = createLoginEventId('redirect');
          pendingExplicitLoginEventIdRef.current = eventId;
          void syncSignedInUser(res.user, eventId);
        }
      })
      .catch((err) => {
        if (capRelay) {
          setCapRelayStatus('ready');
          setCapRelayError(formatAuthError(err));
          return;
        }
        const code = (err as { code?: string })?.code || '';
        const actionableRedirectCodes = new Set([
          'auth/account-exists-with-different-credential',
          'auth/unauthorized-domain',
          'auth/operation-not-allowed',
          'auth/user-disabled',
          'auth/network-request-failed',
          'auth/invalid-oauth-provider',
          'auth/invalid-provider-id',
        ]);
        if (actionableRedirectCodes.has(code)) {
          setAuthError(formatAuthError(err));
        }
      });

    const unsub = onAuthStateChanged(auth, (user) => {
      setFbUser(user);
      setAuthReady(true);
      if (user) {
        explicitLogoutRef.current = false;
        void syncSignedInUser(user);
      } else {
        wasSignedOutRef.current = true;
        pendingExplicitLoginEventIdRef.current = null;
        restoredSessionUidRef.current = null;
        sessionIdRef.current = undefined;
        setCanAccessAdmin(false);
        setEnteringArena(false);
        setProfile(null);
        setRegBlocked(false);
        setAuthError(null);
      }
    });
    return () => unsub();
  }, [syncSignedInUser]);

  useEffect(() => {
    if (!fbUser) {
      wasSignedOutRef.current = true;
      return;
    }
    if (profile && wasSignedOutRef.current) {
      wasSignedOutRef.current = false;
      if (introDone) {
        setEnteringArena(true);
      }
    }
  }, [fbUser, profile, introDone]);

  const hasProfile = Boolean(profile);

  // Authenticated Firestore listeners
  useEffect(() => {
    if (!authReady || !fbUser || !hasProfile) return undefined;

    const unsubUser = onSnapshot(
      doc(db, 'users', fbUser.uid),
      (snap) => {
        if (snap.exists()) {
          const nextProfile = snap.data() as UserProfile;
          if (
            nextProfile.sessionRevokedAtMs &&
            nextProfile.sessionRevokedAtMs > sessionStartRef.current
          ) {
            clearCachedProfileLocally(fbUser.uid);
            showToast('Your session was revoked by an administrator.');
            void signOut(auth);
            return;
          }
          cacheProfileLocally(nextProfile);
          setProfile(nextProfile);
        }
      },
      (error) => {
        const msg = error instanceof Error ? error.message.toLowerCase() : '';
        if ((typeof navigator !== 'undefined' && !navigator.onLine) || msg.includes('offline')) {
          console.warn('Offline mode active; preserving existing session.');
          return;
        }
        handleFirestoreError(error, OperationType.GET, `users/${fbUser.uid}`);
      }
    );

    const unsubPaySet = onSnapshot(
      doc(db, 'settings', 'payment'),
      (snap) => {
        if (snap.exists()) {
          setPaySet(snap.data() as PaymentSettings);
        }
      },
      (error) => handleFirestoreError(error, OperationType.GET, 'settings/payment')
    );

    const unsubBanners = onSnapshot(
      query(collection(db, 'modeBanners'), where('mode', 'in', [...TOURNAMENT_MODES])),
      (snap) => {
        const cardMap: Record<string, string> = {};
        const matchMap: Record<string, string> = {};
        snap.docs.forEach((d) => {
          const data = d.data() as ModeBanner;
          if (!data.mode) return;
          const cardUrl = (data.card_image_url ?? data.imageUrl ?? '').trim();
          const matchUrl = (data.match_banner_url ?? '').trim();
          if (cardUrl) cardMap[data.mode] = cardUrl;
          if (matchUrl) matchMap[data.mode] = matchUrl;
        });
        setModeCardBanners(cardMap);
        setModeMatchBanners(matchMap);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'modeBanners')
    );

    const unsubTournaments = onSnapshot(
      query(
        collection(db, 'tournaments'),
        where('status', 'in', ['upcoming', 'open', 'ongoing', 'closed', 'done', 'cancelled']),
        limit(100)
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
      (error) => handleFirestoreError(error, OperationType.LIST, 'tournaments')
    );

    const unsubPayments = onSnapshot(
      query(collection(db, 'payments'), where('userId', '==', fbUser.uid), limit(50)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRequest, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setMyPayments(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'payments')
    );

    const unsubClaims = onSnapshot(
      query(collection(db, 'referralClaims'), where('ownerUid', '==', fbUser.uid), limit(100)),
      (snap) => {
        setReferralClaims(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReferralClaim, 'id'>) }))
        );
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'referralClaims')
    );

    const unsubRewardLogs = onSnapshot(
      query(collection(db, 'users', fbUser.uid, 'rewardLogs'), where('userId', '==', fbUser.uid), limit(100)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<RewardLog, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setRewardLogs(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, `users/${fbUser.uid}/rewardLogs`)
    );

    const unsubLeaderboard = onSnapshot(
      query(
        collection(db, 'leaderboard'),
        where('rewardsEarned', '>=', 0),
        orderBy('rewardsEarned', 'desc'),
        limit(100)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as LeaderboardEntry)
          .sort(
            (a, b) =>
              b.rewardsEarned - a.rewardsEarned ||
              b.totalKills - a.totalKills ||
              b.matchesPlayed - a.matchesPlayed
          )
          .slice(0, 50);
        setLeaderboard(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'leaderboard')
    );

    const unsubWithdrawals = onSnapshot(
      query(collection(db, 'withdrawals'), where('userId', '==', fbUser.uid), limit(50)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<WithdrawalRequest, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setMyWithdrawals(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'withdrawals')
    );

    const unsubAnnouncements = onSnapshot(
      query(collection(db, 'announcements'), where('active', '==', true), limit(50)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AnnouncementItem, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setAnnouncements(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'announcements')
    );

    const unsubSharedNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('targetType', 'in', ['all', 'group']), limit(100)),
      (snap) => {
        setSharedNotifications(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) }))
        );
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'notifications')
    );

    const unsubPersonalNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('targetUserId', '==', fbUser.uid), limit(50)),
      (snap) => {
        setPersonalNotifications(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) }))
        );
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'notifications')
    );

    const unsubSupportTickets = onSnapshot(
      query(collection(db, 'supportTickets'), where('userId', '==', fbUser.uid), limit(50)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicket, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setMySupportTickets(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'supportTickets')
    );

    const unsubCoinTxs = onSnapshot(
      query(collection(db, 'coinTransactions'), where('userId', '==', fbUser.uid), limit(50)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CoinTransaction, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setMyCoinTxs(list);
      },
      (err) => {
        console.warn('Coin transactions listener:', err);
      }
    );

    const presenceInterval = window.setInterval(() => {
      const visible = typeof document === 'undefined' ? true : document.visibilityState === 'visible';
      void updateOnlinePresence(fbUser.uid, sessionIdRef.current, visible);
    }, 30_000);

    const onVisibilityChange = () => {
      const visible = document.visibilityState === 'visible';
      void updateOnlinePresence(fbUser.uid, sessionIdRef.current, visible);
      if (visible) {
        void expireUserCoinsIfDue(fbUser.uid);
      }
    };
    const onPageHide = () => {
      void updateOnlinePresence(fbUser.uid, sessionIdRef.current, false);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.clearInterval(presenceInterval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      unsubUser();
      unsubPaySet();
      unsubBanners();
      unsubTournaments();
      unsubPayments();
      unsubWithdrawals();
      unsubAnnouncements();
      unsubClaims();
      unsubRewardLogs();
      unsubLeaderboard();
      unsubSharedNotifs();
      unsubPersonalNotifs();
      unsubSupportTickets();
      unsubCoinTxs();
    };
  }, [authReady, fbUser, hasProfile, showToast]);

  // Silent 24-hour AG Coins automatic reset (zero visible UI timer or countdown)
  useEffect(() => {
    const uid = fbUser?.uid;
    const expiresAtMs = Number(profile?.coinExpiresAtMs) || 0;
    if (!uid || expiresAtMs <= 0) return undefined;

    const delayMs = expiresAtMs + 1000 - Date.now();
    if (delayMs <= 0) {
      void expireUserCoinsIfDue(uid);
      return undefined;
    }

    const timerId = window.setTimeout(() => {
      void expireUserCoinsIfDue(uid);
    }, delayMs);

    return () => window.clearTimeout(timerId);
  }, [fbUser?.uid, profile?.coinExpiresAtMs]);

  const refreshMyRegistrations = useCallback(async () => {
    if (!fbUser || tournaments.length === 0) {
      setMyRegistrations({});
      return;
    }
    const nextRegs: Record<string, TournamentRegistration> = {};
    const nextCreds: Record<string, TournamentCredentials | null> = {};

    await Promise.all(
      tournaments.map(async (t) => {
        try {
          const regSnap = await getDoc(doc(db, 'tournaments', t.id, 'registrations', fbUser.uid));
          if (regSnap.exists()) {
            nextRegs[t.id] = {
              id: regSnap.id,
              ...(regSnap.data() as Omit<TournamentRegistration, 'id'>),
            };
            const creds = await fetchTournamentCredentials(t.id);
            nextCreds[t.id] = creds;
          }
        } catch {
          // Ignore individual reg fetch error
        }
      })
    );

    setMyRegistrations(nextRegs);
    setMyCredentials(nextCreds);
  }, [fbUser, tournaments]);

  useEffect(() => {
    void refreshMyRegistrations();
  }, [refreshMyRegistrations]);

  // Listen to taken slots when slot modal is open
  useEffect(() => {
    if (!slotModalTournament || !fbUser) {
      setTakenSlots([]);
      return undefined;
    }
    const unsub = onSnapshot(
      query(
        collection(db, 'tournaments', slotModalTournament.id, 'slots'),
        where('tournamentId', '==', slotModalTournament.id)
      ),
      (snap) => {
        setTakenSlots(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TournamentSlot, 'id'>) }))
        );
      },
      (error) =>
        handleFirestoreError(error, OperationType.LIST, `tournaments/${slotModalTournament.id}/slots`)
    );
    return () => unsub();
  }, [slotModalTournament, fbUser]);

  const handleEmailRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!pubSet.registration) {
      return setAuthError('New player registrations are closed');
    }
    if (
      !firstName.trim() ||
      !mobile.trim() ||
      !/^\S+@\S+\.\S+$/.test(authEmail.trim()) ||
      authPass.length < 6
    ) {
      const msg = 'Fill First Name, Phone Number, valid Email Address, and 6+ char Password';
      setAuthError(msg);
      return;
    }
    setBusyAuth(true);
    const loginEventId = createLoginEventId('reg');
    pendingExplicitLoginEventIdRef.current = loginEventId;
    try {
      const user = await registerPlayerWithEmail(
        {
          firstName,
          lastName,
          mobile,
          email: authEmail,
          password: authPass,
          refCode: regRefCode,
        },
        pubSet.registration
      );
      await user.getIdToken(true).catch(() => {});
      await syncSignedInUser(user, loginEventId);
      showToast(`Welcome to ${pubSet.appName}!`);
    } catch (err) {
      pendingExplicitLoginEventIdRef.current = null;
      const msg = formatAuthError(err, {
        isAdminContext: isAdminEmail(authEmail),
        providerLabel: 'Email/password',
      });
      setAuthError(msg);
    } finally {
      setBusyAuth(false);
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!/^\S+@\S+\.\S+$/.test(authEmail.trim()) || !authPass) {
      const msg = 'Enter your registered email address and password';
      setAuthError(msg);
      return;
    }
    setBusyAuth(true);
    const loginEventId = createLoginEventId('email');
    pendingExplicitLoginEventIdRef.current = loginEventId;
    try {
      const user = await loginPlayerWithEmail(authEmail, authPass);
      await user.getIdToken(true).catch(() => {});
      await syncSignedInUser(user, loginEventId);
    } catch (err) {
      pendingExplicitLoginEventIdRef.current = null;
      const msg = formatAuthError(err, {
        isAdminContext: isAdminEmail(authEmail),
        providerLabel: 'Email/password',
      });
      setAuthError(msg);
    } finally {
      setBusyAuth(false);
    }
  };

  const triggerCapRelayLogin = async () => {
    if (!capRelay) return;
    setCapRelayError(null);
    setCapRelayStatus('authenticating');
    const providerObj =
      capRelay.provider === 'facebook'
        ? facebookProvider
        : capRelay.provider === 'discord'
        ? discordProvider
        : googleProvider;
    const providerLabel =
      capRelay.provider === 'facebook'
        ? 'Facebook'
        : capRelay.provider === 'discord'
        ? 'Discord'
        : 'Google';
    try {
      const res = await signInWithPopup(auth, providerObj);
      if (res?.user) {
        completeCapRelayWithResult(capRelay.provider, res, capRelay.state);
      } else {
        setCapRelayStatus('ready');
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        try {
          await signInWithRedirect(auth, providerObj);
          return;
        } catch (redirectErr) {
          setCapRelayStatus('ready');
          setCapRelayError(formatAuthError(redirectErr, { isAdminContext: false, providerLabel }));
          return;
        }
      }
      setCapRelayStatus('ready');
      setCapRelayError(formatAuthError(err, { isAdminContext: false, providerLabel }));
    }
  };

  const handleNativeAuthCallback = useCallback(
    async (payload: NativeAuthCallbackPayload) => {
      const pending = readPendingCapacitorAuth();
      clearPendingCapacitorAuth();
      if (pending && payload.state && pending.state !== payload.state) {
        setAuthError('Sign-in session expired or mismatched. Please tap Sign in with Google again.');
        return;
      }
      if (payload.error) {
        setAuthError(payload.error);
        return;
      }
      const providerLabel =
        payload.provider === 'facebook'
          ? 'Facebook'
          : payload.provider === 'discord'
          ? 'Discord'
          : 'Google';

      let credential: AuthCredential | null = null;
      if (payload.provider === 'google') {
        if (payload.idToken || payload.accessToken) {
          credential = GoogleAuthProvider.credential(
            payload.idToken || null,
            payload.accessToken || null
          );
        }
      } else if (payload.provider === 'facebook') {
        if (payload.accessToken) {
          credential = FacebookAuthProvider.credential(payload.accessToken);
        }
      } else if (payload.idToken || payload.accessToken) {
        credential = discordProvider.credential({
          idToken: payload.idToken,
          accessToken: payload.accessToken,
        });
      }

      if (!credential) {
        setAuthError(`${providerLabel} sign-in did not include a valid token. Please try again.`);
        return;
      }

      setAuthError(null);
      setBusyAuth(true);
      const loginEventId = createLoginEventId(payload.provider);
      pendingExplicitLoginEventIdRef.current = loginEventId;
      try {
        const res = await signInWithCredential(auth, credential);
        if (res.user) {
          await res.user.getIdToken(true).catch(() => {});
          await syncSignedInUser(res.user, loginEventId);
        } else {
          pendingExplicitLoginEventIdRef.current = null;
        }
      } catch (err) {
        pendingExplicitLoginEventIdRef.current = null;
        setAuthError(formatAuthError(err, { isAdminContext: false, providerLabel }));
      } finally {
        setBusyAuth(false);
      }
    },
    [syncSignedInUser]
  );

  const handleNativeAuthCallbackRef = useRef(handleNativeAuthCallback);
  handleNativeAuthCallbackRef.current = handleNativeAuthCallback;
  const activitySheetOpenRef = useRef(activitySheetOpen);
  activitySheetOpenRef.current = activitySheetOpen;
  const matchViewOpenRef = useRef(matchView.open);
  matchViewOpenRef.current = matchView.open;

  const signInWithProvider = async (
    provider: typeof googleProvider | typeof facebookProvider | typeof discordProvider,
    prefix: string
  ) => {
    const providerLabel =
      prefix === 'fb' ? 'Facebook' : prefix === 'discord' ? 'Discord' : 'Google';
    setAuthError(null);
    setBusyAuth(true);
    const loginEventId = createLoginEventId(prefix);
    pendingExplicitLoginEventIdRef.current = loginEventId;
    try {
      if (isCapacitorNative()) {
        const nativeProvider: NativeAuthProvider =
          prefix === 'fb' ? 'facebook' : prefix === 'discord' ? 'discord' : 'google';
        const opened = await openCapacitorAuthBridge(nativeProvider);
        if (!opened) {
          pendingExplicitLoginEventIdRef.current = null;
          setAuthError(
            `Unable to launch Chrome verification for ${providerLabel}. Please use Email & Password below.`
          );
        }
        return;
      }

      const res = await signInWithPopup(auth, provider);
      if (res.user) {
        await res.user.getIdToken(true).catch(() => {});
        await syncSignedInUser(res.user, loginEventId);
      } else {
        pendingExplicitLoginEventIdRef.current = null;
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment') &&
        !isEmbeddedIframe()
      ) {
        try {
          await signInWithRedirect(auth, provider);
          return;
        } catch (redirectErr) {
          pendingExplicitLoginEventIdRef.current = null;
          const rMsg = formatAuthError(redirectErr, {
            isAdminContext: false,
            providerLabel,
          });
          setAuthError(rMsg);
          return;
        }
      }
      pendingExplicitLoginEventIdRef.current = null;
      const msg = formatAuthError(err, {
        isAdminContext: false,
        providerLabel,
      });
      setAuthError(msg);
    } finally {
      setBusyAuth(false);
    }
  };

  const handleGoogleSignIn = () => signInWithProvider(googleProvider, 'google');
  const handleFacebookSignIn = () => signInWithProvider(facebookProvider, 'fb');
  const handleDiscordSignIn = () => signInWithProvider(discordProvider, 'discord');

  const handleLogout = async () => {
    explicitLogoutRef.current = true;
    pendingExplicitLoginEventIdRef.current = null;
    await cameraControl.stopCameraSharing('stopped');
    if (fbUser) {
      const idToken = await fbUser.getIdToken().catch(() => null);
      if (idToken) {
        await unsubscribeDevicePush(idToken);
      }
      await recordLogoutEvent(fbUser.uid, profile, sessionStartRef.current, sessionIdRef.current, 'logged_out');
      clearCachedProfileLocally(fbUser.uid);
      sessionIdRef.current = undefined;
      restoredSessionUidRef.current = null;
    }
    await signOut(auth);
    setProfile(null);
    setAuthError(null);
    setRegBlocked(false);
    setSlotModalTournament(null);
    setBottomTab('home');
    setMatchView({ open: false, mode: 'All', title: 'ALL MATCHES', tab: 'upcoming' });
  };

  const canOpenJoinSlotPicker = (t: Tournament): boolean => {
    if (!profile) return false;
    if (profile.accountStatus === 'restricted') {
      showToast('Your account is temporarily restricted from joining tournaments.');
      return false;
    }
    if (t.status !== 'open') {
      showToast('Registration is closed');
      return false;
    }
    if (!/^\d{6,14}$/.test(profile.ffuid)) {
      showToast('Add your 6-14 digit Free Fire UID in My Profile first');
      setMatchView((v) => ({ ...v, open: false }));
      setBottomTab('account');
      setAccountSubView('edit_profile');
      return false;
    }
    if (myRegistrations[t.id]) {
      showToast('Already registered');
      return false;
    }
    if (t.filledSlots >= t.slots) {
      showToast('Match full');
      return false;
    }
    if (profile.coins < t.fee) {
      showToast('Not enough coins. Add coins in Wallet');
      setMatchView((v) => ({ ...v, open: false }));
      setBottomTab('account');
      setAccountSubView('wallet');
      return false;
    }
    return true;
  };

  const openSlotPicker = (t: Tournament, viaAdVerified = false) => {
    if (!canOpenJoinSlotPicker(t)) return;
    setJoinViaAdVerified(viaAdVerified);
    setSlotModalTournament(t);
  };

  const openMatchDetail = (t: Tournament, section: MatchDetailSection = 'view_match') => {
    setDetailInitialSection(section);
    setDetailTournament(t);
  };

  const openWatchJoinFlow = (t: Tournament) => {
    if (!canOpenJoinSlotPicker(t)) return;
    setWatchJoinModalTournament(t);
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied`);
    } catch {
      showToast(`${label}: ${text}`);
    }
  };

  const openWalletDirect = () => {
    setDetailTournament(null);
    setMatchView((v) => ({ ...v, open: false }));
    setBottomTab('account');
    setAccountSubView('wallet');
  };

  const openLeaderboardDirect = () => {
    setDetailTournament(null);
    setMatchView((v) => ({ ...v, open: false }));
    setBottomTab('account');
    setAccountSubView('leaderboard');
  };

  const mergedNotifications = useMemo(() => {
    const map = new Map<string, AppNotification>();
    [...sharedNotifications, ...personalNotifications].forEach((n) => map.set(n.id, n));
    return Array.from(map.values()).sort(
      (a, b) =>
        (b.scheduledForMs || b.createdAt?.toMillis() || 0) -
        (a.scheduledForMs || a.createdAt?.toMillis() || 0)
    );
  }, [sharedNotifications, personalNotifications]);

  const hasAnyRegistration = useMemo(
    () => Object.keys(myRegistrations).length > 0,
    [myRegistrations]
  );

  const markItemRead = useCallback(
    (id: string) => {
      const uid = profile?.uid;
      if (!uid) return;
      setReadNotifIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        saveReadNotificationIds(uid, next);
        return next;
      });
      void markInboxNotificationRead(uid, id);
    },
    [profile?.uid]
  );

  const navigateToPushDestination = useCallback(
    (input?: { url?: string; destination?: string; category?: string; ticketId?: string }) => {
      const dest = resolvePushDestination(input);
      const ticketId = extractTicketIdFromPushInput(input);
      if (dest === 'contests') {
        setMatchView({
          open: true,
          mode: 'All',
          title: 'MY CONTESTS',
          onlyMine: true,
          tab: 'ongoing',
        });
      } else if (dest === 'wallet') {
        setMatchView((v) => ({ ...v, open: false }));
        setBottomTab('account');
        setAccountSubView('wallet');
      } else if (dest === 'support') {
        setMatchView((v) => ({ ...v, open: false }));
        setBottomTab('account');
        if (ticketId) {
          setInitialSupportTicketId(ticketId);
        }
        setAccountSubView('support');
      } else if (dest === 'update') {
        setMatchView((v) => ({ ...v, open: false }));
        setBottomTab('account');
        setAccountSubView('announcements');
      } else {
        setMatchView((v) => ({ ...v, open: false }));
        setBottomTab('account');
        setAccountSubView('announcements');
      }
    },
    []
  );

  useEffect(() => {
    initApkConnectorBridge('com.agbattle.app');
    let cancelled = false;
    void fetch(resolveApiUrl('/api/app/apk-info'), { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { packageName?: string } | null) => {
        if (!cancelled && data?.packageName) {
          initApkConnectorBridge(data.packageName);
        }
      })
      .catch(() => {
        // Offline or unreachable — keep default package ID
      });

    const handleApkNavigate = (event: Event) => {
      const detail = (event as CustomEvent<ApkNavigateDetail>).detail;
      if (detail) {
        navigateToPushDestination(detail);
      }
    };
    window.addEventListener('agbattle:navigate', handleApkNavigate);
    return () => {
      cancelled = true;
      window.removeEventListener('agbattle:navigate', handleApkNavigate);
    };
  }, [navigateToPushDestination]);

  const recordActivityAlert = useCallback(
    (
      input: {
        id: string;
        title: string;
        body: string;
        senderLabel: string;
        kind: HeadsUpKind;
        destination: 'contests' | 'wallet' | 'support' | 'announcements' | 'update';
        url?: string;
        category?: string;
        timestampMs?: number;
      },
      options?: { recordFeed?: boolean }
    ) => {
      const uid = profile?.uid;
      const recordFeed = options?.recordFeed !== false;
      const ts = input.timestampMs || Date.now();

      if (recordFeed && uid) {
        const entry: StoredActivityAlert = {
          id: input.id,
          title: input.title,
          body: input.body,
          senderLabel: input.senderLabel,
          timestampMs: ts,
          kind: input.kind,
          destination: input.destination,
          url: input.url,
          category: input.category,
        };
        setLiveActivityAlerts((prev) => {
          const deduped = [entry, ...prev.filter((item) => item.id !== entry.id)].slice(0, 40);
          saveStoredActivityAlerts(uid, deduped);
          return deduped;
        });
      }
    },
    [profile?.uid]
  );

  // Hydrate / reset per-user notification state & run 15s clock tick for scheduled notifications
  useEffect(() => {
    const uid = profile?.uid;
    paymentsStatusRef.current = null;
    withdrawalsStatusRef.current = null;
    ticketsStateRef.current = null;
    announcementsIdsRef.current = null;
    coinTxIdsRef.current = null;
    credsSnapshotRef.current = {};

    if (!uid) {
      setReadNotifIds(new Set());
      setDeletedNotifIds(new Set());
      setInboxItems([]);
      setInboxCursor(null);
      setInboxHasMore(false);
      setLiveActivityAlerts([]);
      setMyCoinTxs([]);
      setActivitySheetOpen(false);
      return undefined;
    }

    const localReads = loadReadNotificationIds(uid);
    setReadNotifIds(localReads);
    setLiveActivityAlerts(loadStoredActivityAlerts(uid));
    setNotifClockMs(Date.now());

    // Hydrate cross-device Firestore inbox & notification states
    let cancelled = false;
    void fetchUserNotificationStates(uid).then((statesMap) => {
      if (cancelled) return;
      const readFromServer: string[] = [];
      const deletedFromServer = new Set<string>();
      Object.entries(statesMap).forEach(([id, st]) => {
        if (st?.read) readFromServer.push(id);
        if (st?.deleted) deletedFromServer.add(id);
      });
      if (readFromServer.length > 0) {
        setReadNotifIds((prev) => {
          const next = new Set(prev);
          readFromServer.forEach((id) => next.add(id));
          saveReadNotificationIds(uid, next);
          return next;
        });
      }
      if (deletedFromServer.size > 0) {
        setDeletedNotifIds(deletedFromServer);
      }
    });

    void fetchInboxNotificationsPage(uid, 25).then((page) => {
      if (cancelled) return;
      setInboxItems(page.items);
      setInboxCursor(page.lastDoc);
      setInboxHasMore(page.hasMore);
    });

    const unsubInbox = onSnapshot(
      query(
        collection(db, 'users', uid, 'inboxNotifications'),
        orderBy('createdAtMs', 'desc'),
        limit(25)
      ),
      (snap) => {
        const liveRows: InboxNotificationItem[] = snap.docs.map((d) => ({
          ...(d.data() as Omit<InboxNotificationItem, 'id'>),
          id: d.id,
        }));
        setInboxItems((prev) => {
          const map = new Map<string, InboxNotificationItem>();
          liveRows.forEach((item) => map.set(item.id, item));
          prev.forEach((item) => {
            if (!map.has(item.id)) map.set(item.id, item);
          });
          return Array.from(map.values()).sort(
            (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
          );
        });
      },
      () => {
        // Ignore transient permission errors
      }
    );

    const clockId = window.setInterval(() => {
      setNotifClockMs(Date.now());
    }, 15_000);

    return () => {
      cancelled = true;
      unsubInbox();
      window.clearInterval(clockId);
    };
  }, [profile?.uid]);

  // Sync per-user prompt dismissal and handle notification launch query param (?dest=...)
  useEffect(() => {
    if (!profile) return;
    setPushBannerDismissed(hasDismissedPushPrompt(profile.uid));
    if (handledInitialDestRef.current) return;
    handledInitialDestRef.current = true;
    try {
      const params = new URLSearchParams(window.location.search);
      const dest = params.get('dest');
      const ticketId = params.get('ticketId') || undefined;
      if (dest || ticketId) {
        navigateToPushDestination({ destination: dest || (ticketId ? 'support' : undefined), ticketId });
        params.delete('dest');
        params.delete('ticketId');
        const nextSearch = params.toString();
        window.history.replaceState(
          {},
          '',
          `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`
        );
      }
    } catch {
      // Ignore URL parse issues
    }
  }, [profile?.uid, navigateToPushDestination]);

  // Foreground FCM & Real-time OS/Heads-up Notification Delivery
  useEffect(() => {
    if (!profile) return undefined;
    let unsubFcm = () => {};
    const appName = pubSet.appName || 'AG BATTLE';
    void initFcmForegroundIfConfigured(app, (payload) => {
      if (payload.tag) {
        if (hasDeliveredNotification(profile.uid, payload.tag)) return;
        markNotificationDelivered(profile.uid, payload.tag);
      }
      const destUrl = payload.url || '/';
      const destination = resolvePushDestination({ url: destUrl, category: payload.category });
      const kind: HeadsUpKind =
        payload.category === 'tournament'
          ? 'tournament'
          : payload.category === 'reward'
          ? 'reward'
          : payload.category === 'announcement'
          ? 'announcement'
          : 'push';
      recordActivityAlert({
        id: payload.tag || `fcm_${Date.now()}`,
        title: payload.title,
        body: payload.body,
        senderLabel: `${appName} · Live Alert`,
        kind,
        destination,
        url: destUrl,
        category: payload.category,
      });
      void deliverLocalOsNotification({
        title: payload.title,
        body: payload.body,
        icon: payload.icon || pubSet.logoUrl || DEFAULT_LOGO_URL,
        tag: payload.tag,
        data: {
          url: destUrl,
          category: payload.category || '',
        },
        onTap: () => navigateToPushDestination({ url: destUrl, category: payload.category }),
      });
    }).then((fn) => {
      unsubFcm = fn;
    });
    return () => unsubFcm();
  }, [
    profile?.uid,
    pubSet.appName,
    pubSet.logoUrl,
    recordActivityAlert,
    navigateToPushDestination,
  ]);

  // Deliver Firestore notifications (including scheduled ones firing on clock tick & recent <15m alerts on load)
  useEffect(() => {
    if (!profile || mergedNotifications.length === 0) return;
    const relevant = mergedNotifications.filter((n) =>
      isNotificationRelevantToUser(n, profile, hasAnyRegistration, notifClockMs)
    );
    if (relevant.length === 0) return;

    if (!hasInitializedNotificationBaseline(profile.uid)) {
      const recentCutoffMs = Date.now() - 15 * 60_000;
      const oldIds = relevant
        .filter((n) => (n.scheduledForMs || n.createdAt?.toMillis() || 0) < recentCutoffMs)
        .map((n) => n.id);
      markNotificationBaselineInitialized(profile.uid, oldIds);
      if (oldIds.length === relevant.length) return;
    }

    const unseen = relevant.filter((n) => !hasDeliveredNotification(profile.uid, n.id));
    if (unseen.length === 0) return;

    const appName = pubSet.appName || 'AG BATTLE';
    unseen.forEach((n) => {
      markNotificationDelivered(profile.uid, n.id);
      const destUrl = getDefaultPushDestinationUrl(n.category);
      const destination = resolvePushDestination({ url: destUrl, category: n.category });
      const kind: HeadsUpKind =
        n.category === 'tournament'
          ? 'tournament'
          : n.category === 'reward'
          ? 'reward'
          : n.category === 'maintenance' || n.category === 'app_update'
          ? 'announcement'
          : 'push';
      const senderSuffix =
        n.category === 'tournament'
          ? 'Match Alert'
          : n.category === 'reward'
          ? 'Rewards'
          : n.category === 'app_update'
          ? 'App Update'
          : n.category === 'maintenance'
          ? 'Notice'
          : n.category === 'personal'
          ? 'Personal Alert'
          : 'Official';

      recordActivityAlert({
        id: n.id,
        title: n.title,
        body: n.message,
        senderLabel: `${appName} · ${senderSuffix}`,
        kind,
        destination,
        url: destUrl,
        category: n.category,
        timestampMs: n.scheduledForMs || n.createdAt?.toMillis() || Date.now(),
      });

      void deliverLocalOsNotification({
        title: n.title,
        body: n.message,
        icon: pubSet.logoUrl || DEFAULT_LOGO_URL,
        tag: n.id,
        data: {
          notificationId: n.id,
          category: n.category,
          url: destUrl,
        },
        onTap: () => navigateToPushDestination({ url: destUrl, category: n.category }),
      });
    });
  }, [
    mergedNotifications,
    profile,
    hasAnyRegistration,
    notifClockMs,
    pubSet.appName,
    pubSet.logoUrl,
    recordActivityAlert,
    navigateToPushDestination,
  ]);

  // Live Room ID & Password listeners for joined active matches
  const activeJoinedTournamentIdsKey = useMemo(
    () =>
      tournaments
        .filter(
          (t) =>
            Boolean(myRegistrations[t.id]) &&
            (t.status === 'upcoming' || t.status === 'open' || t.status === 'ongoing')
        )
        .map((t) => t.id)
        .sort()
        .join(','),
    [tournaments, myRegistrations]
  );

  useEffect(() => {
    if (!fbUser || !profile?.uid || !activeJoinedTournamentIdsKey) return undefined;
    const ids = activeJoinedTournamentIdsKey.split(',').filter(Boolean);
    const appName = pubSet.appName || 'AG BATTLE';
    const unsubs = ids.map((tid) =>
      onSnapshot(
        doc(db, 'tournaments', tid, 'private', 'credentials'),
        (snap) => {
          const data = snap.exists() ? (snap.data() as TournamentCredentials) : null;
          setMyCredentials((prev) => ({ ...prev, [tid]: data }));

          const sig = data ? `${(data.room || '').trim()}::${(data.rpass || '').trim()}` : '';
          const prevSig = credsSnapshotRef.current[tid];
          credsSnapshotRef.current[tid] = sig;

          if (!data?.room?.trim()) return;
          const updatedMs = data.updatedAt?.toMillis() || 0;
          const isRecentDrop = updatedMs > 0 && Date.now() - updatedMs < 10 * 60_000;
          const isLiveUpdate = prevSig !== undefined && sig !== prevSig;
          if (!isLiveUpdate && !(prevSig === undefined && isRecentDrop)) return;

          const alertId = `room_${tid}_${updatedMs || sig}`;
          if (hasDeliveredNotification(profile.uid, alertId)) return;
          markNotificationDelivered(profile.uid, alertId);

          const matchTitle =
            tournamentsRef.current.find((t) => t.id === tid)?.title || 'Joined Tournament';
          const title = `Room ID & Password Live · ${matchTitle}`;
          // SECURITY: Never expose plaintext custom room password in notification previews or OS tray
          const body = `Room credentials for ${matchTitle} are live. Open My Contests inside AG BATTLE to view & join.`;

          recordActivityAlert({
            id: alertId,
            title,
            body,
            senderLabel: `${appName} · Room Alert`,
            kind: 'room',
            destination: 'contests',
            url: '/?dest=contests',
            category: 'tournament',
          });
          void deliverLocalOsNotification({
            title,
            body,
            icon: pubSet.logoUrl || DEFAULT_LOGO_URL,
            tag: alertId,
            data: { url: '/?dest=contests', category: 'tournament' },
            onTap: () => navigateToPushDestination({ destination: 'contests' }),
          });
        },
        () => {
          // Ignore transient permission errors if match/registration is removed
        }
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [
    fbUser,
    profile?.uid,
    activeJoinedTournamentIdsKey,
    pubSet.appName,
    pubSet.logoUrl,
    recordActivityAlert,
    navigateToPushDestination,
  ]);

  // Live activity diffing: Deposit approvals, rejections & refunds
  useEffect(() => {
    if (!profile?.uid) return;
    if (paymentsStatusRef.current === null) {
      const initMap = new Map<string, string>();
      myPayments.forEach((p) => initMap.set(p.id, p.status));
      paymentsStatusRef.current = initMap;
      return;
    }

    const prevMap = paymentsStatusRef.current;
    const nextMap = new Map<string, string>();
    const appName = pubSet.appName || 'AG BATTLE';

    myPayments.forEach((p) => {
      nextMap.set(p.id, p.status);
      const prevStatus = prevMap.get(p.id);
      if (prevStatus === 'pending' && (p.status === 'approved' || p.status === 'rejected')) {
        const alertId = `pay_${p.id}_${p.status}`;
        if (!hasDeliveredNotification(profile.uid, alertId)) {
          markNotificationDelivered(profile.uid, alertId);
          const approved = p.status === 'approved';
          const title = approved
            ? `Deposit Approved · +${p.amount} AG Coins`
            : `Deposit Rejected · ₹${p.amount}`;
          const body = approved
            ? `UTR ${p.utr || 'verified'} approved and credited to your wallet.`
            : `Your deposit request (${p.utr || 'UTR'}) was rejected. Check Wallet or Support.`;

          recordActivityAlert({
            id: alertId,
            title,
            body,
            senderLabel: `${appName} · Wallet`,
            kind: 'wallet',
            destination: 'wallet',
            url: '/?dest=wallet',
            category: 'reward',
          });
          void deliverLocalOsNotification({
            title,
            body,
            icon: pubSet.logoUrl || DEFAULT_LOGO_URL,
            tag: alertId,
            data: { url: '/?dest=wallet', category: 'reward' },
            onTap: () => navigateToPushDestination({ destination: 'wallet' }),
          });
        }
      } else if (prevStatus === undefined && p.refundReason && p.status === 'approved') {
        const alertId = `refund_${p.id}`;
        if (!hasDeliveredNotification(profile.uid, alertId)) {
          markNotificationDelivered(profile.uid, alertId);
          const title = `Match Fee Refunded · +${p.amount} Coins`;
          recordActivityAlert({
            id: alertId,
            title,
            body: p.refundReason,
            senderLabel: `${appName} · Wallet`,
            kind: 'wallet',
            destination: 'wallet',
            url: '/?dest=wallet',
            category: 'reward',
          });
        }
      }
    });

    paymentsStatusRef.current = nextMap;
  }, [myPayments, profile?.uid, pubSet.appName, pubSet.logoUrl, recordActivityAlert, navigateToPushDestination]);

  // Live activity diffing: Withdrawal approvals & rejections
  useEffect(() => {
    if (!profile?.uid) return;
    if (withdrawalsStatusRef.current === null) {
      const initMap = new Map<string, string>();
      myWithdrawals.forEach((w) => initMap.set(w.id, w.status));
      withdrawalsStatusRef.current = initMap;
      return;
    }

    const prevMap = withdrawalsStatusRef.current;
    const nextMap = new Map<string, string>();
    const appName = pubSet.appName || 'AG BATTLE';

    myWithdrawals.forEach((w) => {
      nextMap.set(w.id, w.status);
      const prevStatus = prevMap.get(w.id);
      if (prevStatus === 'pending' && (w.status === 'approved' || w.status === 'rejected')) {
        const alertId = `wd_${w.id}_${w.status}`;
        if (!hasDeliveredNotification(profile.uid, alertId)) {
          markNotificationDelivered(profile.uid, alertId);
          const approved = w.status === 'approved';
          const title = approved
            ? `Withdrawal Approved · ₹${w.amountRs}`
            : `Withdrawal Rejected · ${w.coinsRequested} Coins Returned`;
          const body = approved
            ? w.redeemCode
              ? `Redeem code is ready in your Wallet (${w.coinsRequested} coins).`
              : `Your payout for ${w.coinsRequested} coins has been processed.`
            : `Your ₹${w.amountRs} withdrawal was declined and coins were returned.`;

          recordActivityAlert({
            id: alertId,
            title,
            body,
            senderLabel: `${appName} · Payouts`,
            kind: 'wallet',
            destination: 'wallet',
            url: '/?dest=wallet',
            category: 'reward',
          });
          void deliverLocalOsNotification({
            title,
            body,
            icon: pubSet.logoUrl || DEFAULT_LOGO_URL,
            tag: alertId,
            data: { url: '/?dest=wallet', category: 'reward' },
            onTap: () => navigateToPushDestination({ destination: 'wallet' }),
          });
        }
      }
    });

    withdrawalsStatusRef.current = nextMap;
  }, [
    myWithdrawals,
    profile?.uid,
    pubSet.appName,
    pubSet.logoUrl,
    recordActivityAlert,
    navigateToPushDestination,
  ]);

  // Live activity diffing: Support ticket replies, live chat messages & status updates
  useEffect(() => {
    if (!profile?.uid) return;
    if (ticketsStateRef.current === null) {
      const initMap = new Map<
        string,
        { status: string; replyText: string; lastMessageAtMs: number }
      >();
      mySupportTickets.forEach((t) =>
        initMap.set(t.id, {
          status: t.status,
          replyText: (t.lastMessagePreview || t.replyText || '').trim(),
          lastMessageAtMs: Number(t.lastMessageAtMs || 0),
        })
      );
      ticketsStateRef.current = initMap;
      return;
    }

    const prevMap = ticketsStateRef.current;
    const nextMap = new Map<
      string,
      { status: string; replyText: string; lastMessageAtMs: number }
    >();
    const appName = pubSet.appName || 'AG BATTLE';

    mySupportTickets.forEach((t) => {
      const nextReply = (t.lastMessagePreview || t.replyText || '').trim();
      const nextMsgAt = Number(t.lastMessageAtMs || 0);
      nextMap.set(t.id, {
        status: t.status,
        replyText: nextReply,
        lastMessageAtMs: nextMsgAt,
      });
      const prev = prevMap.get(t.id);
      if (!prev) return;

      const replyUpdated =
        t.lastSenderRole !== 'user' &&
        ((nextMsgAt > prev.lastMessageAtMs && nextMsgAt > 0) ||
          (Boolean(nextReply) && nextReply !== prev.replyText));
      const statusChanged = prev.status !== t.status;
      if (!replyUpdated && !statusChanged) return;

      const alertId = `ticket_${t.id}_${t.status}_${nextMsgAt}_${nextReply.length}`;
      const deepUrl = `/?dest=support&ticketId=${encodeURIComponent(t.id)}`;
      if (!hasDeliveredNotification(profile.uid, alertId)) {
        markNotificationDelivered(profile.uid, alertId);
        const title = `Support Reply · ${t.ticketNumber || t.subject}`;
        const body = nextReply || `Your ticket status changed to ${t.status.replace(/_/g, ' ')}.`;
        recordActivityAlert({
          id: alertId,
          title,
          body,
          senderLabel: `${appName} · Support`,
          kind: 'support',
          destination: 'support',
          url: deepUrl,
        });
        void deliverLocalOsNotification({
          title,
          body,
          icon: pubSet.logoUrl || DEFAULT_LOGO_URL,
          tag: alertId,
          data: { url: deepUrl, destination: 'support', ticketId: t.id },
          onTap: () => navigateToPushDestination({ destination: 'support', ticketId: t.id }),
        });
      }
    });

    ticketsStateRef.current = nextMap;
  }, [
    mySupportTickets,
    profile?.uid,
    pubSet.appName,
    pubSet.logoUrl,
    recordActivityAlert,
    navigateToPushDestination,
  ]);

  // Live activity diffing: Brand-new Announcements
  useEffect(() => {
    if (!profile?.uid) return;
    if (announcementsIdsRef.current === null) {
      announcementsIdsRef.current = new Set(announcements.map((a) => a.id));
      return;
    }

    const prevSet = announcementsIdsRef.current;
    const nextSet = new Set<string>();
    const appName = pubSet.appName || 'AG BATTLE';

    announcements.forEach((a) => {
      nextSet.add(a.id);
      if (prevSet.has(a.id)) return;
      const alertId = `ann_${a.id}`;
      if (!hasDeliveredNotification(profile.uid, alertId)) {
        markNotificationDelivered(profile.uid, alertId);
        recordActivityAlert({
          id: alertId,
          title: a.title || 'New Announcement',
          body: a.body,
          senderLabel: `${appName} · Broadcast`,
          kind: 'announcement',
          destination: 'announcements',
          url: '/?dest=announcements',
          category: 'announcement',
        });
        void deliverLocalOsNotification({
          title: a.title || 'New Announcement',
          body: a.body,
          icon: pubSet.logoUrl || DEFAULT_LOGO_URL,
          tag: alertId,
          data: { url: '/?dest=announcements', category: 'announcement' },
          onTap: () => navigateToPushDestination({ destination: 'announcements' }),
        });
      }
    });

    announcementsIdsRef.current = nextSet;
  }, [announcements, profile?.uid, pubSet.appName, pubSet.logoUrl, recordActivityAlert, navigateToPushDestination]);

  // Live activity diffing: Coin credits, tournament wins & bonuses (24h auto-expiry remains strictly silent)
  useEffect(() => {
    if (!profile?.uid) return;
    if (coinTxIdsRef.current === null) {
      coinTxIdsRef.current = new Set(myCoinTxs.map((tx) => tx.id));
      return;
    }

    const prevSet = coinTxIdsRef.current;
    const nextSet = new Set<string>();
    const appName = pubSet.appName || 'AG BATTLE';

    myCoinTxs.forEach((tx) => {
      nextSet.add(tx.id);
      if (prevSet.has(tx.id)) return;
      if (tx.type === 'coin_expired' || tx.type === 'payment_topup') return;
      if (
        tx.delta <= 0 ||
        !['add', 'bonus', 'compensation', 'set', 'tournament_win', 'refund'].includes(tx.type)
      ) {
        return;
      }

      const isAdminCoinAdd = ['add', 'bonus', 'compensation', 'set'].includes(tx.type);
      const alertId = isAdminCoinAdd ? `coin_credit_${tx.id}` : `cointx_${tx.id}`;
      if (!hasDeliveredNotification(profile.uid, alertId)) {
        markNotificationDelivered(profile.uid, alertId);
        const isWin = tx.type === 'tournament_win';
        const title = isWin
          ? `Match Prize Won · +${tx.delta} Coins!`
          : isAdminCoinAdd
          ? '🪙 AG Battle – Coins Received!'
          : `Coins Credited · +${tx.delta} AG Coins`;
        const body = isAdminCoinAdd
          ? `Congratulations! ${tx.delta} coins have been added to your AG Battle wallet by the Admin.`
          : tx.reason || 'Added directly to your AG BATTLE wallet.';
        recordActivityAlert({
          id: alertId,
          title,
          body,
          senderLabel: `${appName} · ${isWin ? 'Winner Prize' : 'Rewards'}`,
          kind: isWin ? 'tournament' : 'reward',
          destination: 'wallet',
          url: '/?dest=wallet',
          category: 'reward',
        });
        void deliverLocalOsNotification({
          title,
          body,
          icon: pubSet.logoUrl || DEFAULT_LOGO_URL,
          tag: alertId,
          data: { url: '/?dest=wallet', category: 'reward' },
          onTap: () => navigateToPushDestination({ destination: 'wallet' }),
        });
      }
    });

    coinTxIdsRef.current = nextSet;
  }, [myCoinTxs, profile?.uid, pubSet.appName, pubSet.logoUrl, recordActivityAlert, navigateToPushDestination]);

  // Sync device Web Push subscription whenever user grants permission or eligibility changes
  useEffect(() => {
    if (!fbUser || !profile || pushPermission !== 'granted') return;
    let cancelled = false;
    void (async () => {
      const idToken = await fbUser.getIdToken().catch(() => null);
      if (!idToken || cancelled) return;
      await ensureDevicePushSubscribed({
        idToken,
        eligibility: {
          active: !profile.banned && (profile.accountStatus || 'active') === 'active',
          verified: Boolean(profile.verified),
          participant: hasAnyRegistration || (profile.matchesPlayed || 0) > 0,
          importanceNotice: profile.importanceNotice !== false,
        },
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [
    fbUser,
    profile?.uid,
    profile?.banned,
    profile?.accountStatus,
    profile?.verified,
    profile?.matchesPlayed,
    profile?.importanceNotice,
    hasAnyRegistration,
    pushPermission,
  ]);

  // Receive background/foreground Service Worker messages (push received, notification clicked, subscription changed)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !fbUser || !profile) {
      return undefined;
    }
    const appName = pubSet.appName || 'AG BATTLE';
    const handleSwMessage = (event: MessageEvent) => {
      const msg = (event.data || {}) as {
        type?: string;
        notificationId?: string;
        title?: string;
        body?: string;
        url?: string;
        category?: string;
        data?: { url?: string; destination?: string; category?: string };
        subscription?: PushSubscriptionJSON;
      };
      if (msg.type === 'AG_PUSH_RECEIVED') {
        if (msg.notificationId) {
          markNotificationDelivered(profile.uid, msg.notificationId);
        }
        if (msg.title && msg.body) {
          const kind: HeadsUpKind =
            msg.category === 'tournament'
              ? 'tournament'
              : msg.category === 'reward'
              ? 'reward'
              : msg.category === 'announcement'
              ? 'announcement'
              : 'push';
          recordActivityAlert({
            id: msg.notificationId || `push_${Date.now()}`,
            title: msg.title,
            body: msg.body,
            senderLabel: `${appName} · Push Alert`,
            kind,
            destination: resolvePushDestination({ url: msg.url, category: msg.category }),
            url: msg.url,
            category: msg.category,
          });
        }
      } else if (msg.type === 'AG_NOTIFICATION_CLICKED') {
        navigateToPushDestination(msg.data);
      } else if (msg.type === 'AG_PUSH_SUBSCRIPTION_CHANGED' && msg.subscription) {
        void fbUser
          .getIdToken()
          .then((idToken) =>
            syncRawPushSubscription({
              idToken,
              subscription: msg.subscription!,
              eligibility: {
                active: !profile.banned && (profile.accountStatus || 'active') === 'active',
                verified: Boolean(profile.verified),
                participant: hasAnyRegistration || (profile.matchesPlayed || 0) > 0,
                importanceNotice: profile.importanceNotice !== false,
              },
            })
          )
          .catch(() => {});
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [
    fbUser,
    profile?.uid,
    profile?.banned,
    profile?.accountStatus,
    profile?.verified,
    profile?.matchesPlayed,
    profile?.importanceNotice,
    hasAnyRegistration,
    pubSet.appName,
    recordActivityAlert,
    navigateToPushDestination,
  ]);

  // Keep pushPermission synchronized across Android OS settings changes and resume
  useEffect(() => {
    let disposed = false;
    const refreshPermission = () => {
      void getNotificationPermissionAsync().then((perm) => {
        if (!disposed) setPushPermission(perm);
      });
    };
    refreshPermission();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshPermission();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    return () => {
      disposed = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, []);

  // Capacitor Native Android Bridge (Back button, Deep-link Auth, FCM Push Notifications)
  useEffect(() => {
    const appName = pubSet.appName || 'AG BATTLE';
    return initCapacitorNativeBridge({
      getIdToken: () => fbUserRef.current?.getIdToken().catch(() => null) ?? Promise.resolve(null),
      onNavigate: (dest) => navigateToPushDestination(dest),
      onNativeAuthCallback: (payload) => {
        void handleNativeAuthCallbackRef.current(payload);
      },
      onPermissionStatusChanged: (perm) => {
        setPushPermission(perm);
      },
      onSilentPushReceived: (payload) => {
        if (!payload.body) return;
        const activeUid = profileRef.current?.uid || fbUserRef.current?.uid;
        if (activeUid && payload.id) {
          if (hasDeliveredNotification(activeUid, payload.id)) {
            return;
          }
          markNotificationDelivered(activeUid, payload.id);
        }
        recordActivityAlert({
          id: payload.id,
          title: payload.title,
          body: payload.body,
          senderLabel: `${appName} · Push Alert`,
          kind:
            payload.category === 'tournament'
              ? 'tournament'
              : payload.category === 'reward'
              ? 'reward'
              : payload.category === 'announcement'
              ? 'announcement'
              : 'push',
          destination: resolvePushDestination({
            url: payload.url,
            destination: payload.destination,
            category: payload.category,
          }),
          url: payload.url,
          category: payload.category,
        });
      },
      onBackAtRoot: () => {
        if (activitySheetOpenRef.current) {
          setActivitySheetOpen(false);
          return true;
        }
        if (matchViewOpenRef.current) {
          setMatchView((v) => ({ ...v, open: false }));
          return true;
        }
        return false;
      },
      onAppResume: () => {
        void refreshNativeApkUpdateStatus(true);
      },
    });
  }, [pubSet.appName, recordActivityAlert, navigateToPushDestination, refreshNativeApkUpdateStatus]);

  const smartAdPubSetRef = useRef(pubSet);
  smartAdPubSetRef.current = pubSet;
  const smartAdSuppressRef = useRef(true);
  smartAdSuppressRef.current =
    !fbUser ||
    !profile ||
    Boolean(pubSet.maintenance) ||
    Boolean(
      apkUpdateEval &&
        (apkUpdateEval.mode === 'force_update' ||
          (apkUpdateEval.mode === 'optional_update' &&
            dismissedOptionalVersionCode !== apkUpdateEval.release.versionCode))
    ) ||
    cameraControl.streaming ||
    cameraControl.recordingStatus === 'Recording' ||
    Boolean(slotModalTournament) ||
    Boolean(detailTournament) ||
    Boolean(watchJoinModalTournament) ||
    rulesModalOpen ||
    activitySheetOpen ||
    (matchView.open && matchView.tab === 'ongoing') ||
    (bottomTab === 'account' &&
      (accountSubView === 'wallet' ||
        accountSubView === 'withdrawal' ||
        accountSubView === 'support' ||
        accountSubView === 'edit_profile' ||
        accountSubView === 'announcements'));

  // Smart Automatic Ad Timer: counts active foreground usage, pauses on background/idle
  useEffect(() => {
    if (!fbUser || !profile?.uid) return undefined;
    setSmartAutoAdAppActive(typeof document === 'undefined' ? true : !document.hidden);

    const markActivity = () => recordSmartAdUserActivity();
    const handleVisibility = () => {
      const visible = !document.hidden;
      setSmartAutoAdAppActive(visible);
      if (visible) {
        void showAppOpenIfEligible(smartAdPubSetRef.current, smartAdSuppressRef.current);
      }
    };
    const handleBlur = () => setSmartAutoAdAppActive(false);
    const handleFocus = () => setSmartAutoAdAppActive(true);

    const startupAppOpenTimer = window.setTimeout(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void showAppOpenIfEligible(smartAdPubSetRef.current, smartAdSuppressRef.current);
      }
    }, 1500);

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', handleBlur);
      window.addEventListener('pagehide', handleBlur);
      window.addEventListener('focus', handleFocus);
      window.addEventListener('pointerdown', markActivity, { passive: true });
      window.addEventListener('keydown', markActivity, { passive: true });
      window.addEventListener('touchstart', markActivity, { passive: true });
      window.addEventListener('scroll', markActivity, { passive: true });
    }

    const timerId = window.setInterval(() => {
      tickSmartAutoAdTimer(smartAdPubSetRef.current, {
        suppressAds: smartAdSuppressRef.current,
      });
    }, 1_000);

    return () => {
      window.clearInterval(timerId);
      window.clearTimeout(startupAppOpenTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('blur', handleBlur);
        window.removeEventListener('pagehide', handleBlur);
        window.removeEventListener('focus', handleFocus);
        window.removeEventListener('pointerdown', markActivity);
        window.removeEventListener('keydown', markActivity);
        window.removeEventListener('touchstart', markActivity);
        window.removeEventListener('scroll', markActivity);
      }
    };
  }, [fbUser, profile?.uid]);

  // Initialize Google AdMob + UMP Consent SDK & sync Capacitor FCM token when signed in on Android APK
  useEffect(() => {
    if (!fbUser || !profile?.uid) return;
    void ensureAdMobReady(pubSet);
    void syncCapacitorFcmToken(() => fbUser.getIdToken().catch(() => null), {
      active: !profile.banned && (profile.accountStatus || 'active') === 'active',
      verified: Boolean(profile.verified),
      participant: hasAnyRegistration || (profile.matchesPlayed || 0) > 0,
      importanceNotice: profile.importanceNotice !== false,
    });
  }, [
    fbUser,
    profile?.uid,
    profile?.banned,
    profile?.accountStatus,
    profile?.verified,
    profile?.matchesPlayed,
    profile?.importanceNotice,
    hasAnyRegistration,
    pubSet,
  ]);

  const handleEnablePushAlerts = async () => {
    if (isCapacitorNative() && pushPermission === 'denied') {
      const opened = await openAppNotificationSettings();
      if (opened) {
        showToast('Turn on Notifications in Android Settings, then return to AG BATTLE.');
        return;
      }
    }
    const nextPerm = await requestPushPermission();
    setPushPermission(nextPerm);
    if (nextPerm === 'granted') {
      if (fbUser && profile) {
        const idToken = await fbUser.getIdToken().catch(() => null);
        if (idToken) {
          await ensureDevicePushSubscribed({
            idToken,
            eligibility: {
              active: !profile.banned && (profile.accountStatus || 'active') === 'active',
              verified: Boolean(profile.verified),
              participant: hasAnyRegistration || (profile.matchesPlayed || 0) > 0,
              importanceNotice: profile.importanceNotice !== false,
            },
          });
        }
      }
      showToast('Background Match & Room Alerts enabled on this device!');
    } else if (nextPerm === 'denied') {
      if (isCapacitorNative()) {
        showToast('Notifications are turned off. You can allow them anytime in App Settings.');
      } else {
        showToast('Notifications blocked in browser settings. Enable them to receive tray alerts.');
      }
    } else {
      showToast('OS notifications are not supported inside this browser view.');
    }
  };

  const handleTestPushAlert = async () => {
    if (pushPermission !== 'granted') {
      const nextPerm = await requestPushPermission();
      setPushPermission(nextPerm);
      if (nextPerm !== 'granted') {
        if (isCapacitorNative() && nextPerm === 'denied') {
          showToast('Notifications are disabled in Android Settings. Enable them to receive tray alerts.');
        } else {
          showToast('Allow device notifications first so alerts arrive on your phone tray.');
        }
        return;
      }
    }

    if (fbUser) {
      const idToken = await fbUser.getIdToken().catch(() => null);
      if (idToken) {
        const bgRes = await scheduleBackgroundTestPush({
          idToken,
          delaySec: 5,
          title: 'Full Map Match Add Time 🚨',
          message: '2pm Add Match Time ‼️\nJaldi Se Jaldi Active Ho Jao 🚨',
        });
        if (bgRes.ok) {
          showToast('Background alert queued! Minimize or close AG BATTLE now — notification arrives in 5s.');
          return;
        }
        showToast(bgRes.error || 'Enable Match Alerts on this device first, then minimize app to test.');
        return;
      }
    }
    showToast('Sign in and allow notifications to test background tray delivery.');
  };

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    tournaments.forEach((t) => {
      if (t.status === 'upcoming' || t.status === 'open' || t.status === 'ongoing') {
        counts[t.mode] = (counts[t.mode] || 0) + 1;
      }
    });
    return counts;
  }, [tournaments]);

  const myJoinedTournaments = useMemo(
    () => tournaments.filter((t) => Boolean(myRegistrations[t.id])),
    [tournaments, myRegistrations]
  );

  const activityFeedItems = useMemo<ActivityFeedItem[]>(() => {
    if (!profile) return [];
    const items: ActivityFeedItem[] = [];
    const seen = new Set<string>();
    const appName = pubSet.appName || 'AG BATTLE';

    const pushItem = (item: ActivityFeedItem) => {
      if (deletedNotifIds.has(item.id) || seen.has(item.id)) return;
      seen.add(item.id);
      items.push(item);
    };

    // Priority 1: Persistent per-user Firestore inbox items
    inboxItems.forEach((docItem) => {
      const cat = String(docItem.category || 'push');
      const kind: HeadsUpKind =
        cat === 'tournament'
          ? 'tournament'
          : cat === 'match_update' || cat === 'room'
          ? 'room'
          : cat === 'payment' || cat === 'wallet' || cat === 'withdrawal'
          ? 'wallet'
          : cat === 'ag_coins' || cat === 'reward'
          ? 'reward'
          : cat === 'support'
          ? 'support'
          : cat === 'maintenance' || cat === 'app_update' || cat === 'announcement'
          ? 'announcement'
          : 'push';
      const destUrl = docItem.actionUrl || getDefaultPushDestinationUrl(docItem.category);
      pushItem({
        id: docItem.id,
        title: docItem.title,
        body: docItem.message,
        senderLabel: `${appName} · ${cat.replace(/_/g, ' ').toUpperCase()}`,
        timestampMs: docItem.createdAtMs || 0,
        kind,
        destination: resolvePushDestination({ url: destUrl, category: cat }),
        category: cat,
        url: destUrl,
        priority: docItem.priority === 'urgent' ? 'urgent' : 'normal',
        imageUrl: docItem.imageUrl,
        actionLabel: docItem.actionLabel,
        actionUrl: docItem.actionUrl,
        source: 'inbox',
      });
    });

    // Priority 2: Live in-app listener alerts
    liveActivityAlerts.forEach((a) => pushItem({ ...a, source: 'live' }));

    // Priority 3: Broadcast notifications
    mergedNotifications
      .filter((n) => isNotificationRelevantToUser(n, profile, hasAnyRegistration, notifClockMs))
      .forEach((n) => {
        const ts = n.scheduledForMs || n.createdAt?.toMillis() || Date.now();
        const kind: HeadsUpKind =
          n.category === 'tournament'
            ? 'tournament'
            : n.category === 'match_update'
            ? 'room'
            : n.category === 'payment'
            ? 'wallet'
            : n.category === 'coins' || n.category === 'reward'
            ? 'reward'
            : n.category === 'maintenance' || n.category === 'app_update' || n.category === 'announcement' || n.category === 'important'
            ? 'announcement'
            : 'push';
        const destUrl = n.actionUrl || getDefaultPushDestinationUrl(n.category);
        pushItem({
          id: n.id,
          title: n.title,
          body: n.message,
          senderLabel: `${appName} · ${n.category.replace(/_/g, ' ').toUpperCase()}`,
          timestampMs: ts,
          kind,
          destination: resolvePushDestination({ url: destUrl, category: n.category }),
          category: n.category,
          url: destUrl,
          priority: n.priority === 'urgent' ? 'urgent' : 'normal',
          imageUrl: n.imageUrl,
          actionLabel: n.actionLabel,
          actionUrl: n.actionUrl,
          source: 'broadcast',
        });
      });

    announcements.forEach((ann) => {
      pushItem({
        id: `ann_${ann.id}`,
        title: ann.title,
        body: ann.body,
        senderLabel: `${appName} · Announcement`,
        timestampMs: ann.updatedAt?.toMillis() || ann.createdAt?.toMillis() || 0,
        kind: 'announcement',
        category: 'announcement',
        destination: 'announcements',
        source: 'broadcast',
      });
    });

    if (pubSet.announcement?.trim()) {
      pushItem({
        id: `pub_ann_${pubSet.announcement.trim().slice(0, 24)}`,
        title: 'Official Notice',
        body: pubSet.announcement.trim(),
        senderLabel: `${appName} · Notice`,
        timestampMs: 0,
        kind: 'announcement',
        category: 'announcement',
        destination: 'announcements',
        source: 'broadcast',
      });
    }

    return items.sort((a, b) => b.timestampMs - a.timestampMs);
  }, [
    profile,
    deletedNotifIds,
    inboxItems,
    liveActivityAlerts,
    mergedNotifications,
    hasAnyRegistration,
    notifClockMs,
    announcements,
    pubSet.appName,
    pubSet.announcement,
  ]);

  const unreadNoticeCount = useMemo(
    () => activityFeedItems.filter((item) => !readNotifIds.has(item.id)).length,
    [activityFeedItems, readNotifIds]
  );

  const markAllFeedRead = useCallback(() => {
    const uid = profile?.uid;
    if (!uid) return;
    const entries = activityFeedItems.map((item) => ({
      id: item.id,
      isInboxDoc: item.source === 'inbox',
    }));
    setReadNotifIds((prev) => {
      const next = new Set(prev);
      entries.forEach((entry) => next.add(entry.id));
      saveReadNotificationIds(uid, next);
      return next;
    });
    void markAllInboxNotificationsRead(uid, entries);
  }, [profile?.uid, activityFeedItems]);

  const handleDeleteFeedItem = useCallback(
    (item: ActivityFeedItem) => {
      const uid = profile?.uid;
      if (!uid) return;
      setDeletedNotifIds((prev) => {
        const next = new Set(prev);
        next.add(item.id);
        return next;
      });
      setInboxItems((prev) => prev.filter((row) => row.id !== item.id));
      setLiveActivityAlerts((prev) => {
        const next = prev.filter((row) => row.id !== item.id);
        saveStoredActivityAlerts(uid, next);
        return next;
      });
      void deleteInboxNotification(uid, item.id, item.source === 'inbox');
    },
    [profile?.uid]
  );

  const handleClearFeedHistory = useCallback(() => {
    const uid = profile?.uid;
    if (!uid) return;
    const entries = activityFeedItems.map((item) => ({
      id: item.id,
      isInboxDoc: item.source === 'inbox',
    }));
    setDeletedNotifIds((prev) => {
      const next = new Set(prev);
      entries.forEach((entry) => next.add(entry.id));
      return next;
    });
    setInboxItems([]);
    setInboxHasMore(false);
    setInboxCursor(null);
    setLiveActivityAlerts([]);
    saveStoredActivityAlerts(uid, []);
    void clearInboxHistory(uid, entries);
    showToast('Notification history cleared');
  }, [profile?.uid, activityFeedItems]);

  const handleLoadMoreInbox = useCallback(async () => {
    const uid = profile?.uid;
    if (!uid || !inboxCursor || inboxLoadingMore) return;
    setInboxLoadingMore(true);
    try {
      const page = await fetchInboxNotificationsPage(uid, 25, inboxCursor);
      setInboxItems((prev) => {
        const map = new Map<string, InboxNotificationItem>();
        prev.forEach((row) => map.set(row.id, row));
        page.items.forEach((row) => map.set(row.id, row));
        return Array.from(map.values()).sort(
          (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
        );
      });
      setInboxCursor(page.lastDoc);
      setInboxHasMore(page.hasMore);
    } finally {
      setInboxLoadingMore(false);
    }
  }, [profile?.uid, inboxCursor, inboxLoadingMore]);

  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;

  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [bottomTab, detailTournament?.id, matchView.open, accountSubView]);

  if (!introDone || !authReady) {
    return (
      <LoginSplashAnimation
        appName={pubSet.appName}
        logoUrl={pubSet.logoUrl}
        statusText="LOADING..."
        durationMs={1800}
        onComplete={() => setIntroDone(true)}
      />
    );
  }

  if (fbUser && ((loadingProfile && !profile) || enteringArena)) {
    return (
      <LoginSplashAnimation
        appName={pubSet.appName}
        logoUrl={pubSet.logoUrl}
        statusText="ENTERING ARENA..."
        durationMs={1350}
        onComplete={() => setEnteringArena(false)}
      />
    );
  }

  // Maintenance gate
  if (pubSet.maintenance) {
    return (
      <>
        <MaintenanceScreen
          appName={pubSet.appName}
          logoUrl={pubSet.logoUrl}
          message={pubSet.maintenanceMessage}
          announcement={pubSet.announcement}
          showLogout={Boolean(fbUser)}
          onLogout={handleLogout}
          onCheckStatus={async () => {
            try {
              const pubRef = doc(db, 'settings', 'public');
              const snap = await getDocFromServer(pubRef).catch(() => getDoc(pubRef));
              if (snap.exists()) {
                const next = resolvePublicSettings(snap.data() as PublicSettings);
                setPubSet(next);
                if (next.maintenance) {
                  showToast('Maintenance is still in progress. Please check back shortly.');
                }
              } else {
                showToast('Maintenance is still in progress.');
              }
            } catch {
              showToast('Unable to refresh status right now.');
            }
          }}
        />
        <ToastBar message={toastMsg} />
      </>
    );
  }

  // Native Android APK Force / Optional Update Gate
  const showApkUpdateModal = Boolean(
    apkUpdateEval &&
      (apkUpdateEval.mode === 'force_update' ||
        (apkUpdateEval.mode === 'optional_update' &&
          dismissedOptionalVersionCode !== apkUpdateEval.release.versionCode))
  );

  if (showApkUpdateModal && apkUpdateEval) {
    return (
      <>
        <ForceUpdateOverlay
          evaluation={apkUpdateEval}
          logoUrl={pubSet.logoUrl}
          onDismissOptional={
            apkUpdateEval.mode === 'optional_update'
              ? () => setDismissedOptionalVersionCode(apkUpdateEval.release.versionCode)
              : undefined
          }
          onRecheckInstalledVersion={() => void refreshNativeApkUpdateStatus(true)}
        />
        <ToastBar message={toastMsg} />
      </>
    );
  }

  // Chrome Custom Tab OAuth Bridge Screen (returns signed-in token directly to Android APK via agbattle://auth)
  if (capRelay) {
    const providerLabel =
      capRelay.provider === 'facebook'
        ? 'Facebook'
        : capRelay.provider === 'discord'
        ? 'Discord'
        : 'Google';
    return (
      <div className="ag-app-shell overflow-y-auto ag-safe-top ag-safe-bottom bg-[#040917] text-[#f1f5f9] items-center justify-center px-5 py-10">
        <div className="w-full max-w-[420px] rounded-2xl border border-[#1d2d53] bg-[#0b142b] p-6 text-center space-y-5 shadow-[0_20px_50px_rgba(0,0,0,0.65)]">
          <div className="flex flex-col items-center">
            <img
              src={pubSet.logoUrl || DEFAULT_LOGO_URL}
              alt={`${pubSet.appName} logo`}
              className="w-16 h-16 rounded-2xl object-cover border border-sky-400/50 mb-3"
              referrerPolicy="no-referrer"
            />
            <h1 className="text-xl font-extrabold text-white">
              {capRelayStatus === 'returning'
                ? 'Returning to AG BATTLE...'
                : `Verify ${providerLabel} Account`}
            </h1>
            <p className="text-xs text-[#94a3b8] mt-1.5 leading-relaxed">
              {capRelayStatus === 'returning'
                ? 'Account verified! Switching back to the AG BATTLE Android app automatically.'
                : `Tap below to choose your ${providerLabel} account in Chrome. You will return straight inside AG BATTLE.`}
            </p>
          </div>

          {capRelayError ? (
            <div className="rounded-xl border border-red-800/70 bg-red-950/60 px-3.5 py-2.5 text-xs text-red-100">
              {capRelayError}
            </div>
          ) : null}

          {capRelayStatus === 'returning' && capRelayCallbackUrl ? (
            <a
              href={capRelayCallbackUrl}
              className="w-full h-12 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-sm font-extrabold text-slate-950 inline-flex items-center justify-center transition-colors"
            >
              Open AG BATTLE App
            </a>
          ) : (
            <button
              type="button"
              disabled={capRelayStatus === 'authenticating'}
              onClick={() => void triggerCapRelayLogin()}
              className="w-full h-12 rounded-xl bg-white hover:bg-slate-100 text-sm font-extrabold text-slate-900 inline-flex items-center justify-center gap-2 shadow-sm transition-colors disabled:opacity-60"
            >
              {capRelayStatus === 'authenticating'
                ? `Opening ${providerLabel}...`
                : `Continue with ${providerLabel}`}
            </button>
          )}

          <a
            href={`agbattle://auth?provider=${encodeURIComponent(capRelay.provider)}&error=${encodeURIComponent('Sign-in cancelled.')}`}
            className="block text-xs font-semibold text-[#7d8db0] hover:text-white"
          >
            Cancel &amp; Return to App
          </a>
        </div>
        <ToastBar message={toastMsg} />
      </div>
    );
  }

  // Unauthenticated / Profile Recovery / Login & Register View
  if (!fbUser || !profile) {
    return (
      <>
        <AuthPortal
          pubSet={pubSet}
          fbUser={fbUser}
          regBlocked={regBlocked}
          authError={authError}
          busyAuth={busyAuth}
          loadingProfile={loadingProfile}
          authMode={authMode}
          setAuthMode={setAuthMode}
          setAuthError={setAuthError}
          firstName={firstName}
          setFirstName={setFirstName}
          lastName={lastName}
          setLastName={setLastName}
          mobile={mobile}
          setMobile={setMobile}
          authEmail={authEmail}
          setAuthEmail={setAuthEmail}
          authPass={authPass}
          setAuthPass={setAuthPass}
          regRefCode={regRefCode}
          setRegRefCode={setRegRefCode}
          onEmailLogin={handleEmailLogin}
          onEmailRegister={handleEmailRegister}
          onGoogleSignIn={handleGoogleSignIn}
          onFacebookSignIn={handleFacebookSignIn}
          onDiscordSignIn={handleDiscordSignIn}
          onRetryProfile={() => fbUser && void syncSignedInUser(fbUser)}
          onLogout={handleLogout}
          showToast={showToast}
        />
        <ToastBar message={toastMsg} />
      </>
    );
  }

  // Banned / Temporarily Suspended / Deactivated / Deleted gate
  const isTempSuspended = Boolean(
    profile.accountStatus === 'suspended' && profile.banUntilMs && profile.banUntilMs > Date.now()
  );
  const isDeactivated = profile.accountStatus === 'deactivated';
  const isDeletedAcc = profile.accountStatus === 'deleted';
  if (
    profile.banned ||
    profile.accountStatus === 'banned' ||
    isTempSuspended ||
    isDeactivated ||
    isDeletedAcc
  ) {
    return (
      <div className="ag-app-shell overflow-y-auto ag-safe-top ag-safe-bottom">
        <div className="ag-wrap">
        <div className="ag-top">
          <BrandHeader appName={pubSet.appName} logoUrl={pubSet.logoUrl} />
        </div>
        <div className="ag-card text-center" style={{ borderColor: '#ef4444' }}>
          <h2 className="ag-h2" style={{ color: '#ef4444' }}>
            {isDeletedAcc
              ? 'Account Deleted'
              : isDeactivated
              ? 'Account Deactivated'
              : isTempSuspended
              ? 'Account Temporarily Suspended'
              : 'Account Banned'}
          </h2>
          <p className="text-[13px] text-[#cbd5e1] mb-2">
            Account <span className="font-mono">{profile.email}</span> cannot access matches right now.
          </p>
          {profile.banReason ? (
            <p className="text-xs text-red-300 bg-red-950/50 border border-red-800/60 rounded-xl p-2.5 mb-3">
              Reason: {profile.banReason}
            </p>
          ) : null}
          {isTempSuspended && profile.banUntilMs ? (
            <p className="text-xs text-amber-300 font-mono mb-3">
              Suspension ends: {new Date(profile.banUntilMs).toLocaleString()}
            </p>
          ) : null}
          <button type="button" className="ag-btn ghost" onClick={handleLogout}>
            Logout
          </button>
        </div>
        <ToastBar message={toastMsg} />
        </div>
      </div>
    );
  }

  // Forced Password Reset Gate for Email/Password accounts
  const usesEmailPasswordProvider = fbUser.providerData.some((p) => p.providerId === 'password');
  if (profile.forcePasswordReset && usesEmailPasswordProvider) {
    return (
      <div className="ag-app-shell overflow-y-auto ag-safe-top ag-safe-bottom">
        <div className="ag-wrap">
        <div className="ag-top">
          <BrandHeader appName={pubSet.appName} logoUrl={pubSet.logoUrl} />
        </div>
        <div className="ag-card space-y-3" style={{ borderColor: '#f59e0b' }}>
          <h2 className="ag-h2 text-amber-400">Password Update Required</h2>
          <p className="text-xs text-[#cbd5e1] leading-relaxed">
            An administrator required a security password update for{' '}
            <span className="font-mono text-white">{profile.email}</span> before continuing.
          </p>
          <form
            className="space-y-2.5"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!resetCurPass || resetNewPass.length < 6) {
                return showToast('Enter current password and a 6+ char new password');
              }
              if (resetNewPass !== resetConfPass) {
                return showToast('New password confirmation does not match');
              }
              setBusyResetPass(true);
              try {
                await changePlayerPassword(fbUser, resetCurPass, resetNewPass);
                setResetCurPass('');
                setResetNewPass('');
                setResetConfPass('');
                showToast('Password updated. Welcome back!');
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Failed to update password');
              } finally {
                setBusyResetPass(false);
              }
            }}
          >
            <input
              type="password"
              value={resetCurPass}
              onChange={(e) => setResetCurPass(e.target.value)}
              placeholder="Current password"
              className="ag-in"
            />
            <input
              type="password"
              value={resetNewPass}
              onChange={(e) => setResetNewPass(e.target.value)}
              placeholder="New password (min 6 characters)"
              className="ag-in"
            />
            <input
              type="password"
              value={resetConfPass}
              onChange={(e) => setResetConfPass(e.target.value)}
              placeholder="Confirm new password"
              className="ag-in"
            />
            <button type="submit" disabled={busyResetPass} className="ag-btn">
              {busyResetPass ? 'Updating Password...' : 'Update Password & Continue'}
            </button>
          </form>
          <div className="flex gap-2">
            <button
              type="button"
              className="ag-btn ghost flex-1"
              onClick={async () => {
                try {
                  await confirmForcedPasswordResetViaEmail(fbUser);
                  showToast(`Password reset email sent to ${fbUser.email}`);
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Could not send reset email');
                }
              }}
            >
              Send Reset Email
            </button>
            <button type="button" className="ag-btn ghost flex-1" onClick={handleLogout}>
              Logout
            </button>
          </div>
        </div>
        <ToastBar message={toastMsg} />
        </div>
      </div>
    );
  }

  const displayedMatches =
    matchView.mode === 'All'
      ? tournaments
      : tournaments.filter((t) => t.mode === matchView.mode);

  const myOngoingCount = myJoinedTournaments.filter((t) => t.status === 'ongoing').length;
  const myUpcomingCount = myJoinedTournaments.filter(
    (t) => t.status === 'upcoming' || t.status === 'open' || t.status === 'closed'
  ).length;
  const myDoneCount = myJoinedTournaments.filter(
    (t) => t.status === 'done' || t.status === 'cancelled'
  ).length;

  const hiddenModeSet = parseHiddenModes(pubSet.hiddenModesCsv);
  const visibleModeCards = MODE_CARD_CONFIG.filter((c) => !hiddenModeSet.has(c.mode));
  const earnEnabled = pubSet.earnEnabled !== false;
  const effectiveBottomTab: BottomTab = !earnEnabled && bottomTab === 'earn' ? 'home' : bottomTab;
  const showHomeQuickDaily = earnEnabled && pubSet.dailyTasksEnabled !== false;
  const showHomeQuickSpin = earnEnabled && pubSet.spinEnabled !== false;
  const showHomeQuickWatch = earnEnabled && pubSet.watchAdsEnabled !== false;
  const suppressAds =
    cameraControl.streaming ||
    cameraControl.recordingStatus === 'Recording' ||
    Boolean(slotModalTournament) ||
    Boolean(detailTournament) ||
    Boolean(watchJoinModalTournament) ||
    rulesModalOpen ||
    activitySheetOpen ||
    (matchView.open && matchView.tab === 'ongoing') ||
    (effectiveBottomTab === 'account' &&
      (accountSubView === 'wallet' ||
        accountSubView === 'withdrawal' ||
        accountSubView === 'support' ||
        accountSubView === 'edit_profile' ||
        accountSubView === 'announcements'));

  return (
    <div className="ag-app-shell ag-bg-ambient text-[#f1f5f9]">
      {/* Fixed App Header (Single-Row Compact Top Bar — Bell Always Visible) */}
      <header className="shrink-0 z-30 ag-safe-top bg-[#091126]/95 backdrop-blur-md border-b border-[#162344]">
        <div className="w-full max-w-5xl mx-auto px-3 sm:px-4 h-15 sm:h-16 flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 overflow-hidden">
            <img
              src={logoSrc}
              alt={pubSet.appName}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full border border-[#28427a] object-cover shrink-0"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0 overflow-hidden">
              <p className="text-[10px] sm:text-[11px] text-[#94a3b8] leading-none truncate">Welcome Back,</p>
              <p className="text-xs sm:text-sm font-extrabold tracking-wide text-white uppercase truncate mt-0.5">
                {pubSet.appName}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {(canAccessAdmin || isAdminEmail(profile.email)) && onOpenAdmin ? (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="flex items-center justify-center gap-1.5 rounded-full bg-sky-500/15 border border-sky-400/50 w-9 h-9 sm:w-auto sm:h-10 sm:px-3 text-xs font-extrabold text-sky-300 hover:bg-sky-500/25 transition-colors shrink-0"
                aria-label="Open Admin Panel"
                title="Admin Panel"
              >
                <Shield className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Admin</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={openWalletDirect}
              className="flex items-center gap-1.5 sm:gap-2 rounded-full bg-[#122042] border border-[#22396e] pl-2 pr-2 sm:pl-2.5 sm:pr-3 h-9 sm:h-10 hover:bg-[#172954] transition-colors shrink-0"
              aria-label="Open Wallet"
            >
              <AgCoinIcon size="sm" />
              <AnimatedAgCoinBalance
                value={profile.coins}
                particleAnchor="right"
                className="font-extrabold text-xs sm:text-sm text-white"
              />
              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white stroke-[2.5] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setActivitySheetOpen(true)}
              className="relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-white hover:bg-[#122042] transition-colors shrink-0"
              aria-label="Activity & Notifications"
            >
              <Bell className="w-5 h-5" />
              {unreadNoticeCount > 0 ? (
                <span className="absolute top-0 right-0 min-w-[16px] h-[16px] px-1 rounded-full bg-[#facc15] text-slate-950 text-[9.5px] font-extrabold flex items-center justify-center tabular-nums">
                  {unreadNoticeCount > 99 ? '99+' : unreadNoticeCount}
                </span>
              ) : null}
            </button>
          </div>
        </div>
      </header>

      {/* Scrollable Main Content Area (ONLY scrolling region) */}
      <main ref={mainScrollRef} className="ag-app-scroll">
        <div className="w-full max-w-5xl mx-auto px-3 sm:px-4 pt-3 sm:pt-4 pb-6 min-w-0">
        {detailTournament ? (
          <MatchDetailView
            tournament={
              tournaments.find((item) => item.id === detailTournament.id) || detailTournament
            }
            profile={profile}
            modeBanners={modeMatchBanners}
            myRegistration={myRegistrations[detailTournament.id]}
            credentials={myCredentials[detailTournament.id]}
            joinedTournaments={myJoinedTournaments}
            myRegistrations={myRegistrations}
            pubSet={pubSet}
            initialSection={detailInitialSection}
            onBack={() => setDetailTournament(null)}
            onJoinMatch={(t) => openSlotPicker(t, false)}
            onSelectTournament={(t) => openMatchDetail(t, 'view_match')}
            onCopy={copyText}
          />
        ) : matchView.open ? (
          <MatchBrowser
            title={matchView.title}
            onlyMine={matchView.onlyMine}
            tournaments={displayedMatches}
            modeBanners={modeMatchBanners}
            myRegistrations={myRegistrations}
            myCredentials={myCredentials}
            pubSet={pubSet}
            activeTab={matchView.tab}
            setActiveTab={(tab) => {
              setMatchView((v) => ({ ...v, tab }));
              if (tab !== 'ongoing') {
                void showInterstitialIfEligible(pubSet, suppressAds);
              }
            }}
            onBack={() => {
              void notifyNaturalScreenTransition(pubSet, suppressAds, 'close_matches');
              setMatchView((v) => ({ ...v, open: false }));
            }}
            onJoinMatch={(t) => openSlotPicker(t, false)}
            onViewMore={openMatchDetail}
            onWatchJoinMatch={openWatchJoinFlow}
            onCopyRoom={copyText}
            onOpenLeaderboard={openLeaderboardDirect}
            suppressAds={suppressAds}
          />
        ) : effectiveBottomTab === 'home' ? (
          <div className="space-y-4 pb-6 ag-page-fade">
            {profile.accountStatus === 'restricted' ? (
              <div className="rounded-2xl border border-orange-500/40 bg-orange-950/40 px-4 py-3 flex items-start gap-2.5 text-xs text-orange-200">
                <ShieldAlert className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                <span>
                  Your account is temporarily restricted from joining tournaments. Contact Support if you need review.
                </span>
              </div>
            ) : null}

            {pubSet.updateNoticeText?.trim() ? (
              <div className="rounded-2xl border border-sky-500/40 bg-sky-950/40 px-4 py-3 text-xs text-sky-200 font-semibold">
                <span className="font-extrabold text-sky-300 uppercase mr-1.5">
                  v{pubSet.appVersion || '2.4.0'} Update:
                </span>
                {pubSet.updateNoticeText}
              </div>
            ) : null}

            {isPushSupported() && pushPermission !== 'granted' && !pushBannerDismissed ? (
              <div className="rounded-2xl border border-amber-500/40 bg-[#121e3f] px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <BellRing className="w-5 h-5 text-amber-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-white truncate">
                      {pushPermission === 'denied'
                        ? isCapacitorNative()
                          ? 'Notifications Disabled in App Settings'
                          : 'Notifications Blocked in Browser'
                        : 'Turn on Match & Room Alerts'}
                    </p>
                    <p className="text-[11px] text-[#94a3b8]">
                      {pushPermission === 'denied'
                        ? isCapacitorNative()
                          ? 'Tap Settings to enable push alerts for Room ID, wallet & match times whenever you want.'
                          : 'Open Site Settings → Notifications → Allow so Room ID, wallet & match alerts appear on your phone tray.'
                        : 'Receive Room ID, match time, prize & wallet alerts even when AG BATTLE is closed'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {pushPermission === 'default' || (isCapacitorNative() && pushPermission === 'denied') ? (
                    <button
                      type="button"
                      onClick={() => void handleEnablePushAlerts()}
                      className="h-8 px-3 rounded-lg bg-[#1ea1ff] text-[11px] font-extrabold text-white"
                    >
                      {pushPermission === 'denied' ? 'Settings' : 'Enable'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      markPushPromptDismissed(profile.uid);
                      setPushBannerDismissed(true);
                    }}
                    className="w-7 h-7 rounded-lg text-slate-400 hover:text-white flex items-center justify-center"
                    aria-label="Dismiss"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : null}

            <PWAInstallButton />

            {/* Tournament Rules Card */}
            {pubSet.rulesCardEnabled !== false ? (
              <button
                type="button"
                onClick={() => setRulesModalOpen(true)}
                className="w-full rounded-2xl border border-[#1d3366] bg-[#0e1938] hover:bg-[#122047] px-4 py-3.5 flex items-center justify-between gap-3 transition-colors text-left"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-10 h-10 rounded-xl bg-slate-400/20 text-slate-300 flex items-center justify-center shrink-0">
                    <Shield className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-sm font-extrabold text-white">Tournament Rules</h2>
                    <p className="text-xs text-[#94a3b8]">Read rules before joining</p>
                  </div>
                </div>
                <span className="w-9 h-9 rounded-full bg-[#132959] text-sky-400 flex items-center justify-center shrink-0">
                  <ChevronRight className="w-4 h-4" />
                </span>
              </button>
            ) : null}

            {/* Auto-Scrolling Promo Carousel (Support · WhatsApp · Instagram) */}
            <HomeBannerCarousel
              pubSet={pubSet}
              onOpenSupport={() => {
                setBottomTab('account');
                setAccountSubView('support');
              }}
            />

            {/* Quick Action Tiles */}
            {(showHomeQuickDaily || showHomeQuickSpin || showHomeQuickWatch) ? (
              <div className="grid grid-cols-3 gap-3">
                {showHomeQuickDaily ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBottomTab('earn');
                      setEarnSubView('daily');
                    }}
                    className="rounded-2xl border border-[#1d315c] bg-[#0e1938] hover:border-[#2e5299] p-4 flex flex-col items-center gap-2.5 transition-colors"
                  >
                    <div className="w-11 h-11 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center shadow">
                      <CalendarCheck className="w-6 h-6" />
                    </div>
                    <span className="text-xs font-bold text-white whitespace-nowrap">Daily Task</span>
                  </button>
                ) : null}

                {showHomeQuickSpin ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBottomTab('earn');
                      setEarnSubView('spin');
                    }}
                    className="rounded-2xl border border-[#1d315c] bg-[#0e1938] hover:border-[#2e5299] p-4 flex flex-col items-center gap-2.5 transition-colors"
                  >
                    <div className="w-11 h-11 rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-indigo-500 text-white flex items-center justify-center shadow">
                      <Gift className="w-5 h-5" />
                    </div>
                    <span className="text-xs font-bold text-white whitespace-nowrap">Spin &amp; Win</span>
                  </button>
                ) : null}

                {showHomeQuickWatch ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBottomTab('earn');
                      setEarnSubView('watch');
                    }}
                    className="rounded-2xl border border-[#1d315c] bg-[#0e1938] hover:border-[#2e5299] p-4 flex flex-col items-center gap-2.5 transition-colors"
                  >
                    <div className="w-11 h-11 rounded-xl bg-amber-400/20 flex items-center justify-center shadow">
                      <AgCoinIcon size="sm" />
                    </div>
                    <span className="text-xs font-bold text-white whitespace-nowrap">Free Coins</span>
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Featured Tournaments 3x3 Category Grid */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-extrabold text-white">
                  {pubSet.homeSectionTitle || 'Featured Tournaments'}
                </h2>
                <button
                  type="button"
                  onClick={() =>
                    setMatchView({
                      open: true,
                      mode: 'All',
                      title: 'ALL MATCHES',
                      onlyMine: false,
                      tab: 'upcoming',
                    })
                  }
                  className="text-xs font-bold text-[#1ea1ff] flex items-center gap-1 hover:underline"
                >
                  <span>View All</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-3 lg:grid-cols-5 gap-2.5">
                {visibleModeCards.map((cat) => {
                  const firstModeCard = tournaments.find(
                    (t) => t.mode === cat.mode && Boolean(t.card_image_url?.trim())
                  )?.card_image_url?.trim();
                  const customImg =
                    modeCardBanners[cat.mode] ||
                    modeCardBanners[modeToBannerId(cat.mode)] ||
                    firstModeCard ||
                    cat.image;
                  const count = categoryCounts[cat.mode] || 0;
                  return (
                    <button
                      key={cat.mode}
                      type="button"
                      onClick={() => {
                        void showInterstitialIfEligible(pubSet, suppressAds);
                        setMatchView({
                          open: true,
                          mode: cat.mode,
                          title: cat.title,
                          onlyMine: false,
                          tab: 'upcoming',
                        });
                      }}
                      className="rounded-xl overflow-hidden border border-[#1d315c] bg-[#0d1936] hover:border-[#1ea1ff] transition-all text-left flex flex-col group"
                    >
                      <div className="relative aspect-square w-full bg-[#091229] overflow-hidden">
                        <img
                          src={customImg}
                          alt={cat.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          referrerPolicy="no-referrer"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                        <span className="absolute top-1.5 right-1.5 min-w-[22px] h-5 px-1.5 rounded bg-black/75 border border-white/15 text-[11px] font-extrabold text-white flex items-center justify-center tabular-nums">
                          {count}
                        </span>
                        <div className="absolute bottom-1.5 left-1.5 right-1.5 text-center">
                          <span className="text-[11px] font-black uppercase tracking-tight text-white drop-shadow">
                            {cat.badgeText}
                          </span>
                        </div>
                      </div>
                      <div className="py-2 px-1 text-center bg-[#101c3d]">
                        <span className="text-[10.5px] font-extrabold text-white tracking-wide uppercase block truncate">
                          {cat.title}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* My Contests Section */}
            {pubSet.myContestsEnabled !== false ? (
              <section className="space-y-3 pt-1">
                <div>
                  <h2 className="text-lg font-extrabold text-white">My Contests</h2>
                  <p className="text-xs text-[#94a3b8]">Your tournament journey</p>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setMatchView({
                        open: true,
                        mode: 'All',
                        title: 'MY CONTESTS',
                        onlyMine: true,
                        tab: 'ongoing',
                      })
                    }
                    className="rounded-2xl border border-[#1d315c] bg-[#0e1938] hover:border-[#2e5299] p-4 flex flex-col items-center gap-2 transition-colors"
                  >
                    <div className="w-10 h-10 rounded-full bg-sky-500/15 text-[#1ea1ff] flex items-center justify-center">
                      <RefreshCw className="w-5 h-5" />
                    </div>
                    <span className="text-xs font-bold text-white">Ongoing</span>
                    {myOngoingCount > 0 ? (
                      <span className="text-[10px] font-bold text-sky-400 tabular-nums">
                        {myOngoingCount} active
                      </span>
                    ) : null}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setMatchView({
                        open: true,
                        mode: 'All',
                        title: 'MY CONTESTS',
                        onlyMine: true,
                        tab: 'upcoming',
                      })
                    }
                    className="rounded-2xl border border-[#1d315c] bg-[#0e1938] hover:border-[#2e5299] p-4 flex flex-col items-center gap-2 transition-colors"
                  >
                    <div className="w-10 h-10 rounded-full bg-sky-500/15 text-[#1ea1ff] flex items-center justify-center">
                      <Calendar className="w-5 h-5" />
                    </div>
                    <span className="text-xs font-bold text-white">Upcoming</span>
                    {myUpcomingCount > 0 ? (
                      <span className="text-[10px] font-bold text-sky-400 tabular-nums">
                        {myUpcomingCount} booked
                      </span>
                    ) : null}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setMatchView({
                        open: true,
                        mode: 'All',
                        title: 'MY CONTESTS',
                        onlyMine: true,
                        tab: 'results',
                      })
                    }
                    className="rounded-2xl border border-[#1d315c] bg-[#0e1938] hover:border-[#2e5299] p-4 flex flex-col items-center gap-2 transition-colors"
                  >
                    <div className="w-10 h-10 rounded-full bg-sky-500/15 text-[#1ea1ff] flex items-center justify-center">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <span className="text-xs font-bold text-white">Completed</span>
                    {myDoneCount > 0 ? (
                      <span className="text-[10px] font-bold text-emerald-400 tabular-nums">
                        {myDoneCount} done
                      </span>
                    ) : null}
                  </button>
                </div>
              </section>
            ) : null}

            <AdMobNativeCard
              pubSet={pubSet}
              adId="home_native"
              isAppPromo={false}
              suppressAds={suppressAds}
            />
            <AdMobBannerSlot
              pubSet={pubSet}
              placement="home"
              suppressAds={suppressAds}
            />
          </div>
        ) : effectiveBottomTab === 'earn' ? (
          <EarnViews
            profile={profile}
            pubSet={pubSet}
            rewardLogs={rewardLogs}
            referralClaims={referralClaims}
            pendingRewardsCoins={myWithdrawals
              .filter((w) => w.status === 'pending')
              .reduce((acc, w) => acc + (Number(w.coinsRequested) || 0), 0)}
            subView={earnSubView}
            setSubView={setEarnSubView}
            onOpenMatches={() => {
              markDailyMissionActivityDone(profile.uid, 'tournaments');
              setMatchView({
                open: true,
                mode: 'All',
                title: 'ALL MATCHES',
                onlyMine: false,
                tab: 'upcoming',
              });
            }}
            onOpenWallet={openWalletDirect}
            onOpenProfile={() => {
              setBottomTab('account');
              setAccountSubView('edit_profile');
            }}
            onOpenAnnouncements={() => {
              markDailyMissionActivityDone(profile.uid, 'announcements');
              markAllFeedRead();
              setBottomTab('account');
              setAccountSubView('announcements');
            }}
            onOpenRefer={() => {
              setBottomTab('account');
              setAccountSubView('refer');
            }}
            showToast={showToast}
            suppressAds={suppressAds}
          />
        ) : (
          <AccountViews
            fbUser={fbUser}
            profile={profile}
            pubSet={pubSet}
            paySet={paySet}
            myPayments={myPayments}
            myWithdrawals={myWithdrawals}
            myCoinTxs={myCoinTxs}
            rewardLogs={rewardLogs}
            announcements={announcements}
            notifications={mergedNotifications}
            mySupportTickets={mySupportTickets}
            hasAnyRegistration={hasAnyRegistration}
            canAccessAdmin={canAccessAdmin}
            pushPermission={pushPermission}
            onEnablePush={() => void handleEnablePushAlerts()}
            onTestPush={() => void handleTestPushAlert()}
            referralClaims={referralClaims}
            leaderboard={leaderboard}
            subView={accountSubView}
            setSubView={(next) => {
              if (
                next !== 'wallet' &&
                next !== 'withdrawal' &&
                next !== 'support' &&
                next !== 'edit_profile' &&
                next !== 'announcements'
              ) {
                void notifyNaturalScreenTransition(pubSet, suppressAds, `account_${next}`);
              }
              setAccountSubView(next);
            }}
            initialSupportTicketId={initialSupportTicketId}
            onClearInitialSupportTicket={() => setInitialSupportTicketId('')}
            onOpenAnnouncement={() => {
              markDailyMissionActivityDone(profile.uid, 'announcements');
              markAllFeedRead();
              setAccountSubView('announcements');
            }}
            onOpenWatchAds={() => {
              setBottomTab('earn');
              setEarnSubView('watch');
            }}
            onOpenAdmin={onOpenAdmin}
            sessionId={sessionIdRef.current}
            cameraControl={cameraControl}
            joinedTournaments={myJoinedTournaments}
            myCredentials={myCredentials}
            onLogout={handleLogout}
            showToast={showToast}
          />
        )}
        </div>
      </main>

      {/* Restored Original 3-Tab Bottom Navigation: Earn | Home | Account */}
      <PlayerBottomNav
        earnEnabled={earnEnabled}
        detailOpen={Boolean(detailTournament)}
        matchViewOpen={matchView.open}
        effectiveBottomTab={effectiveBottomTab}
        unreadCount={unreadNoticeCount}
        onSelectEarn={() => {
          void notifyNaturalScreenTransition(pubSet, suppressAds, 'tab_earn');
          setDetailTournament(null);
          setMatchView((v) => ({ ...v, open: false }));
          setBottomTab('earn');
          setEarnSubView('hub');
        }}
        onSelectHome={() => {
          void notifyNaturalScreenTransition(pubSet, suppressAds, 'tab_home');
          setDetailTournament(null);
          setMatchView((v) => ({ ...v, open: false }));
          setBottomTab('home');
        }}
        onSelectAccount={() => {
          void notifyNaturalScreenTransition(pubSet, suppressAds, 'tab_account');
          setDetailTournament(null);
          setMatchView((v) => ({ ...v, open: false }));
          setBottomTab('account');
          setAccountSubView('menu');
        }}
      />

      {/* Tournament Rules Modal */}
      {rulesModalOpen ? (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRulesModalOpen(false);
          }}
        >
          <div className="w-full max-w-md max-h-[84vh] flex flex-col rounded-2xl border border-[#20396e] bg-[#0b142b] p-5 space-y-3">
            <div className="flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Shield className="w-5 h-5 text-[#1ea1ff]" />
                <h3 className="text-base font-bold text-white">Official Tournament Rules</h3>
              </div>
              <button
                type="button"
                onClick={() => setRulesModalOpen(false)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-[#e2e8f0] whitespace-pre-line leading-relaxed overflow-y-auto pr-1 space-y-1">
              {pubSet.rulesText || DEFAULT_TOURNAMENT_RULES}
            </div>
            <button
              type="button"
              onClick={() => setRulesModalOpen(false)}
              className="w-full h-10 rounded-xl bg-[#1ea1ff] text-xs font-bold text-white shrink-0"
            >
              I Understand
            </button>
          </div>
        </div>
      ) : null}

      {/* Instagram / Facebook Style Activity & Notifications Sheet */}
      <NotificationActivitySheet
        open={activitySheetOpen}
        onClose={() => setActivitySheetOpen(false)}
        items={activityFeedItems}
        readIds={readNotifIds}
        appName={pubSet.appName || 'AG BATTLE'}
        logoSrc={logoSrc}
        pushPermission={pushPermission}
        pushSupported={isPushSupported()}
        onEnablePush={() => void handleEnablePushAlerts()}
        onTestHeadsUp={() => void handleTestPushAlert()}
        onSelectItem={(item) => {
          markItemRead(item.id);
          setActivitySheetOpen(false);
          navigateToPushDestination({
            url: item.actionUrl || item.url,
            destination: item.destination,
            category: item.category,
          });
        }}
        onMarkRead={(item) => markItemRead(item.id)}
        onMarkAllRead={markAllFeedRead}
        onDeleteItem={handleDeleteFeedItem}
        onClearHistory={handleClearFeedHistory}
        hasMore={inboxHasMore}
        loadingMore={inboxLoadingMore}
        onLoadMore={() => void handleLoadMoreInbox()}
        onOpenAnnouncementsPage={() => {
          markAllFeedRead();
          setMatchView((v) => ({ ...v, open: false }));
          setBottomTab('account');
          setAccountSubView('announcements');
        }}
      />

      {/* Watch & Join Rewarded Ad Modal */}
      <WatchJoinAdModal
        tournament={watchJoinModalTournament}
        uid={profile.uid}
        pubSet={pubSet}
        onClose={() => setWatchJoinModalTournament(null)}
        onAdVerifiedContinue={(target) => {
          setWatchJoinModalTournament(null);
          openSlotPicker(target, true);
        }}
        onFallbackContinueWithoutAd={(target) => {
          setWatchJoinModalTournament(null);
          openSlotPicker(target, false);
        }}
      />

      {/* 3-Step Join Match Flow Modal (Select Position -> Joining Match -> Success Popup) */}
      <JoinMatchFlowModal
        tournament={slotModalTournament}
        profile={profile}
        takenSlots={takenSlots}
        pubSet={pubSet}
        joinViaAdVerified={joinViaAdVerified}
        onClose={() => {
          setSlotModalTournament(null);
          setJoinViaAdVerified(false);
        }}
        onJoinedComplete={refreshMyRegistrations}
        onJoinSuccess={(joinedT) => {
          setSlotModalTournament(null);
          setJoinViaAdVerified(false);
          openMatchDetail(joinedT, 'view_match');
        }}
        onOpenWallet={openWalletDirect}
      />

      <FloatingCameraPreviewBar
        camera={cameraControl}
        onOpenControls={() => {
          setMatchView((v) => ({ ...v, open: false }));
          setBottomTab('account');
          setAccountSubView('menu');
        }}
      />
      <OfflineIndicator />
      <ToastBar message={toastMsg} />
    </div>
  );
}

function PlayerBottomNav({
  earnEnabled,
  detailOpen,
  matchViewOpen,
  effectiveBottomTab,
  unreadCount,
  onSelectEarn,
  onSelectHome,
  onSelectAccount,
}: {
  earnEnabled: boolean;
  detailOpen: boolean;
  matchViewOpen: boolean;
  effectiveBottomTab: BottomTab;
  unreadCount: number;
  onSelectEarn: () => void;
  onSelectHome: () => void;
  onSelectAccount: () => void;
}) {
  const isHomeActive = detailOpen || matchViewOpen || effectiveBottomTab === 'home';
  const isEarnActive = !detailOpen && !matchViewOpen && effectiveBottomTab === 'earn';
  const isAccountActive = !detailOpen && !matchViewOpen && effectiveBottomTab === 'account';

  return (
    <nav
      className="shrink-0 z-30 ag-safe-bottom bg-white/95 dark:bg-[#080f22]/95 backdrop-blur-lg border-t border-slate-200 dark:border-[#1a2b52] transition-colors"
      aria-label="Primary Navigation"
    >
      <div className={`max-w-5xl mx-auto grid h-16 ${earnEnabled ? 'grid-cols-3' : 'grid-cols-2'} px-2`}>
        {earnEnabled ? (
          <button
            type="button"
            onClick={onSelectEarn}
            aria-current={isEarnActive ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center gap-1 text-[11px] font-bold transition-transform active:scale-95 min-h-[44px] ${
              isEarnActive
                ? 'text-[#2563eb] dark:text-[#1ea1ff]'
                : 'text-slate-500 dark:text-[#94a3b8] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {isEarnActive ? (
              <span className="absolute top-0 left-1/2 -translate-x-1/2 w-10 h-0.5 rounded-full bg-[#2563eb] dark:bg-[#1ea1ff] shadow-[0_0_10px_rgba(30,161,255,0.65)]" />
            ) : null}
            <IndianRupee className="w-5 h-5" />
            <span>Earn</span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={onSelectHome}
          aria-current={isHomeActive ? 'page' : undefined}
          className={`relative flex flex-col items-center justify-center gap-1 text-[11px] font-bold transition-transform active:scale-95 min-h-[44px] ${
            isHomeActive
              ? 'text-[#2563eb] dark:text-[#1ea1ff]'
              : 'text-slate-500 dark:text-[#94a3b8] hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {isHomeActive ? (
            <span className="absolute top-0 left-1/2 -translate-x-1/2 w-10 h-0.5 rounded-full bg-[#2563eb] dark:bg-[#1ea1ff] shadow-[0_0_10px_rgba(30,161,255,0.65)]" />
          ) : null}
          <Gamepad2 className="w-5 h-5" />
          <span>Home</span>
        </button>

        <button
          type="button"
          onClick={onSelectAccount}
          aria-current={isAccountActive ? 'page' : undefined}
          className={`relative flex flex-col items-center justify-center gap-1 text-[11px] font-bold transition-transform active:scale-95 min-h-[44px] ${
            isAccountActive
              ? 'text-[#2563eb] dark:text-[#1ea1ff]'
              : 'text-slate-500 dark:text-[#94a3b8] hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {isAccountActive ? (
            <span className="absolute top-0 left-1/2 -translate-x-1/2 w-10 h-0.5 rounded-full bg-[#2563eb] dark:bg-[#1ea1ff] shadow-[0_0_10px_rgba(30,161,255,0.65)]" />
          ) : null}
          <span className="relative">
            <UserIcon className="w-5 h-5" />
            {unreadCount > 0 ? (
              <span className="ag-badge-pulse absolute -top-1 -right-2 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#facc15] text-slate-950 text-[8.5px] font-black flex items-center justify-center tabular-nums">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            ) : null}
          </span>
          <span>Account</span>
        </button>
      </div>
    </nav>
  );
}


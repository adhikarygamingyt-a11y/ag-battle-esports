import { Timestamp } from 'firebase/firestore';

export const FEATURED_CATEGORIES = [
  'Full Map',
  'Survival',
  'Free Match',
  'Lone Wolf',
  'Clash Squad',
  'Full Map 2',
  'Survival 2',
  'CS Headshot',
  'LW Headshot',
] as const;

export const LEGACY_TOURNAMENT_MODES = [
  'BR Rank',
  'CS Rank',
  'Solo',
  'Duo',
  'Squad',
  'Custom Room',
] as const;

export const TOURNAMENT_MODES = [
  ...FEATURED_CATEGORIES,
  ...LEGACY_TOURNAMENT_MODES,
] as const;

export type TournamentMode = (typeof TOURNAMENT_MODES)[number];
export type TournamentStatus =
  | 'upcoming'
  | 'open'
  | 'closed'
  | 'ongoing'
  | 'done'
  | 'cancelled';
export type TournamentMatchType = 'Solo' | 'Duo' | 'Squad';
export type TournamentVersion = 'TPP' | 'FPP';
export type PaymentStatus = 'pending' | 'approved' | 'rejected' | 'refunded';

export type AccountStatus =
  | 'active'
  | 'suspended'
  | 'banned'
  | 'restricted'
  | 'deactivated'
  | 'deleted';

export type AuthMethod = 'google' | 'email' | 'phone' | 'facebook' | 'discord';
export type SessionStatus = 'online' | 'idle' | 'logged_out' | 'expired' | 'revoked';
export type CameraSharingStatus =
  | 'Sharing Active'
  | 'Sharing Stopped'
  | 'Permission Denied'
  | 'Device Offline'
  | 'Stream Disconnected';
export type CameraFacingType = 'front' | 'back' | 'screen';

export type AdminRole =
  | 'owner'
  | 'super_admin'
  | 'admin'
  | 'tournament_manager'
  | 'support_manager'
  | 'finance_manager'
  | 'junior_moderator';

export type RewardLogType =
  | 'daily_login'
  | 'daily_checkin'
  | 'watch_ad'
  | 'rewarded_interstitial'
  | 'watch_ad_bonus'
  | 'spin_win'
  | 'join_task'
  | 'play_task';

export interface PublicSettings {
  appName: string;
  tagline?: string;
  accentColor?: string;
  coinRate: number;
  withdrawCoinRate?: number;
  minTopup: number;
  refUser: number;
  refRef: number;
  announcement: string;
  maintenance: boolean;
  registration: boolean;
  google: boolean;
  logoUrl: string;
  upiLogoUrl?: string;
  redeemLogoUrl?: string;
  upiWithdrawTiers?: string;
  redeemWithdrawTiers?: string;
  upiPayoutEnabled?: boolean;
  redeemPayoutEnabled?: boolean;
  rulesText?: string;
  supportEmail?: string;
  whatsappNumber?: string;
  websiteUrl?: string;
  youtubeUrl?: string;
  whatsappUrl?: string;
  instagramUrl?: string;
  telegramHandle?: string;
  telegramUrl?: string;
  minWithdraw?: number;
  contactText?: string;
  aboutText?: string;
  faqText?: string;
  privacyText?: string;
  termsText?: string;
  promoTitle?: string;
  promoSubtitle?: string;
  playAdsEnabled?: boolean;
  customPlayAdTitle?: string;
  customPlayAdSubtitle?: string;
  customPlayAdUrl?: string;
  customPlayAdLogoUrl?: string;
  earnEnabled?: boolean;
  dailyTasksEnabled?: boolean;
  spinEnabled?: boolean;
  watchAdsEnabled?: boolean;
  leaderboardEnabled?: boolean;
  referralEnabled?: boolean;
  rulesCardEnabled?: boolean;
  myContestsEnabled?: boolean;
  dailyLoginCoins?: number;
  dailyCheckInCoins?: number;
  watchAdCoins?: number;
  watchAdsDailyLimit?: number;
  watchAdBonusCoins?: number;
  joinTaskCoins?: number;
  playTaskCoins?: number;
  spinsDailyLimit?: number;
  spinSlicesCsv?: string;
  adDurationSeconds?: number;
  maintenanceMessage?: string;
  promoBannerUrl?: string;
  homeSectionTitle?: string;
  hiddenModesCsv?: string;
  quickTopupPresets?: string;
  withdrawNoticeText?: string;
  appVersion?: string;
  minSupportedVersion?: string;
  updateNoticeText?: string;
  adminIdleTimeoutMinutes?: number;
  whatsappBannerUrl?: string;
  whatsappBannerEnabled?: boolean;
  instagramBannerUrl?: string;
  instagramBannerEnabled?: boolean;
  youtubeBannerUrl?: string;
  youtubeBannerEnabled?: boolean;
  admobEnabled?: boolean;
  admobTestMode?: boolean;
  admobAppId?: string;
  admobBannerEnabled?: boolean;
  admobInterstitialEnabled?: boolean;
  admobRewardedEnabled?: boolean;
  admobRewardedInterstitialEnabled?: boolean;
  admobNativeEnabled?: boolean;
  admobAppPromoEnabled?: boolean;
  admobBannerUnitId?: string;
  admobInterstitialUnitId?: string;
  admobRewardedUnitId?: string;
  admobRewardedInterstitialUnitId?: string;
  admobNativeUnitId?: string;
  admobAppPromoUnitId?: string;
  admobInterstitialFrequency?: number;
  admobBannerPositionsCsv?: string;
  admobRewardedCoins?: number;
  admobRewardedInterstitialCoins?: number;
  updatedAt?: Timestamp;
}

export interface PaymentSettings {
  upi: string;
  updatedAt?: Timestamp;
}

export interface ModeBanner {
  id: string;
  mode: string;
  imageUrl?: string;
  card_image_url?: string;
  match_banner_url?: string;
  updatedAt?: Timestamp;
}

export interface UserProfile {
  uid: string;
  name: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  photoUrl?: string;
  mobile?: string;
  registeredPhone?: string;
  ign: string;
  ffuid: string;
  email: string;
  authMethod?: AuthMethod;
  coins: number;
  winningCoins?: number;
  totalCoinsEarned?: number;
  totalCoinsSpent?: number;
  banned: boolean;
  accountStatus?: AccountStatus;
  verified?: boolean;
  banReason?: string;
  banUntilMs?: number;
  bannedBy?: string;
  sessionRevokedAtMs?: number;
  forcePasswordReset?: boolean;
  passwordResetRequestedAtMs?: number;
  deactivatedAtMs?: number;
  deletedAtMs?: number;
  refCode: string;
  refBy: string;
  lastRefClaimId: string;
  matchesPlayed?: number;
  tournamentsWon?: number;
  totalKills?: number;
  rewardsEarned?: number;
  loginCount?: number;
  lastLoginEventId?: string;
  lastLoginAtMs?: number;
  lastLogoutAtMs?: number;
  lastSeenMs?: number;
  lastActiveAtMs?: number;
  currentSessionId?: string;
  currentSessionStartMs?: number;
  sessionStatus?: SessionStatus;
  deviceType?: string;
  deviceModel?: string;
  osName?: string;
  browserName?: string;
  appVersion?: string;
  approxRegion?: string;
  ipAddress?: string;
  geoCountry?: string;
  geoState?: string;
  geoCity?: string;
  isp?: string;
  deviceSignature?: string;
  suspiciousFlag?: boolean;
  suspiciousReason?: string;
  cameraConsentGranted?: boolean;
  cameraSharingEnabled?: boolean;
  cameraSessionActive?: boolean;
  cameraSharingStatus?: CameraSharingStatus;
  cameraType?: CameraFacingType;
  cameraConsentPurpose?: string;
  cameraLastActiveAtMs?: number;
  cameraLastConnectedAtMs?: number;
  importanceNotice?: boolean;
  dailyStreak?: number;
  lastDailyLoginDate?: string;
  lastCheckInDate?: string;
  spinsUsedToday?: number;
  lastSpinDate?: string;
  spinDoubleActive?: boolean;
  adsWatchedToday?: number;
  lastAdDate?: string;
  adsBonusClaimDate?: string;
  joinTaskClaimDate?: string;
  playTaskClaimDate?: string;
  watchCoins?: number;
  watchCoinsExpiresMs?: number;
  coinClaimedAtMs?: number;
  coinExpiresAtMs?: number;
  lastRewardLogId?: string;
  lastWithdrawalId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

/** Authorized admin projection — never includes plaintext passwords or private Gmail inbox contents. */
export type AdminSafeUser = UserProfile;

export interface RewardLog {
  id: string;
  userId: string;
  type: RewardLogType;
  amount: number;
  label: string;
  dayKey: string;
  createdAt?: Timestamp;
}

export interface LeaderboardEntry {
  uid: string;
  ign: string;
  matchesPlayed: number;
  totalKills: number;
  rewardsEarned: number;
  updatedAt?: Timestamp;
}

export interface ReferralClaim {
  id: string;
  claimerUid: string;
  ownerUid: string;
  code: string;
  referrerBonus: number;
  claimedByReferrer: boolean;
  createdAt?: Timestamp;
}

export interface Tournament {
  id: string;
  title: string;
  mode: TournamentMode;
  map: string;
  fee: number;
  prize: number;
  perKill?: number;
  matchType?: TournamentMatchType;
  version?: TournamentVersion;
  slots: number;
  filledSlots: number;
  time: string;
  banner: string;
  card_image_url?: string;
  match_banner_url?: string;
  rules?: string;
  shortId?: string;
  status: TournamentStatus;
  winnerUid?: string;
  winnerIgn?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type SlotApprovalStatus = 'approved' | 'pending' | 'rejected';

export interface TournamentSlot {
  id: string;
  slot: number;
  tournamentId: string;
  userId: string;
  ign: string;
  ffuid: string;
  feePaid: number;
  approvalStatus?: SlotApprovalStatus;
  createdAt?: Timestamp;
}

export interface TournamentRegistration {
  id: string;
  userId: string;
  tournamentId: string;
  slot: number;
  createdAt?: Timestamp;
}

export interface TournamentCredentials {
  room: string;
  rpass: string;
  updatedAt?: Timestamp;
}

export interface PaymentRequest {
  id: string;
  userId: string;
  userIgn: string;
  userEmail: string;
  amount: number;
  utr: string;
  screenshotUrl?: string;
  status: PaymentStatus;
  processedBy?: string;
  refundReason?: string;
  relatedTournamentId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type WithdrawalStatus = 'pending' | 'approved' | 'rejected';
export type WithdrawalMethod = 'upi' | 'google_play';

export interface WithdrawalRequest {
  id: string;
  userId: string;
  userIgn: string;
  userEmail: string;
  method?: WithdrawalMethod;
  upiId?: string;
  payoutTarget?: string;
  redeemCode?: string;
  coinsRequested: number;
  amountRs: number;
  status: WithdrawalStatus;
  processedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  category: string;
  body: string;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AdminGrant {
  id: string;
  email: string;
  role: AdminRole;
  displayName?: string;
  customPermissions?: string[];
  restrictedViews?: string[];
  active: boolean;
  addedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LoginActivityLog {
  id: string;
  userId: string;
  username: string;
  email: string;
  phoneNumber?: string;
  loginEventId?: string;
  eventType?: 'login' | 'failed_login' | 'logout' | 'session_expired' | 'session_revoked';
  sessionId?: string;
  status: 'success' | 'failed';
  method: AuthMethod;
  deviceType: string;
  deviceModel?: string;
  osName: string;
  browserName?: string;
  appVersion: string;
  approxRegion: string;
  ipAddress?: string;
  geoCountry?: string;
  geoState?: string;
  geoCity?: string;
  isp?: string;
  deviceSignature: string;
  logoutAtMs?: number;
  sessionDurationSec?: number;
  suspicious?: boolean;
  note?: string;
  createdAt?: Timestamp;
}

export interface UserSessionRecord {
  id: string;
  userId: string;
  username: string;
  email: string;
  phoneNumber?: string;
  method: AuthMethod;
  status: SessionStatus;
  startedAtMs: number;
  lastHeartbeatMs: number;
  endedAtMs?: number;
  durationSec?: number;
  ipAddress?: string;
  geoCountry?: string;
  geoState?: string;
  geoCity?: string;
  isp?: string;
  deviceType: string;
  deviceModel?: string;
  osName: string;
  browserName?: string;
  appVersion: string;
  deviceSignature: string;
  note?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type UserActivityEventType =
  | 'app_opened'
  | 'login_completed'
  | 'login_failed'
  | 'logout_completed'
  | 'session_expired'
  | 'session_revoked'
  | 'tournament_joined'
  | 'match_completed'
  | 'wallet_deposit'
  | 'withdrawal_requested'
  | 'coins_received'
  | 'coins_spent'
  | 'coin_expired'
  | 'profile_updated'
  | 'settings_changed'
  | 'password_reset_requested'
  | 'password_changed'
  | 'account_deactivated'
  | 'account_deleted'
  | 'account_restored'
  | 'camera_started'
  | 'camera_stopped'
  | 'camera_permission_denied'
  | 'camera_stream_disconnected'
  | 'screen_share_started'
  | 'screen_share_stopped'
  | 'screen_recording_saved'
  | 'screen_recording_failed';

export interface UserActivityEvent {
  id: string;
  userId: string;
  username: string;
  email: string;
  eventType: UserActivityEventType;
  title: string;
  details: string;
  sessionId?: string;
  ipAddress?: string;
  geoLocation?: string;
  deviceInfo?: string;
  timestampMs: number;
  createdAt?: Timestamp;
}

export type CoinTxType =
  | 'add'
  | 'deduct'
  | 'set'
  | 'bonus'
  | 'compensation'
  | 'fraud_remove'
  | 'refund'
  | 'tournament_win'
  | 'payment_topup'
  | 'coin_expired';

export interface CoinTransaction {
  id: string;
  userId: string;
  username: string;
  userEmail: string;
  type: CoinTxType;
  prevBalance: number;
  delta: number;
  newBalance: number;
  prevWinningCoins?: number;
  newWinningCoins?: number;
  reason: string;
  adminId: string;
  adminEmail: string;
  createdAt?: Timestamp;
}

export interface BanHistoryLog {
  id: string;
  userId: string;
  username: string;
  action: 'ban' | 'suspend' | 'restrict' | 'unban' | 'deactivate' | 'delete' | 'restore';
  durationHours?: number;
  expiresAtMs?: number;
  reason: string;
  adminId: string;
  adminEmail: string;
  createdAt?: Timestamp;
}

export type SupportTicketCategory =
  | 'account'
  | 'tournament'
  | 'payment'
  | 'cheat_report'
  | 'other';

export type SupportTicketStatus = 'pending' | 'resolved' | 'rejected';

export interface SupportTicket {
  id: string;
  userId: string;
  username: string;
  userIgn: string;
  userEmail: string;
  category: SupportTicketCategory;
  subject: string;
  description: string;
  reportedIgnOrUid?: string;
  relatedTournamentId?: string;
  status: SupportTicketStatus;
  replyText?: string;
  assignedAdminEmail?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SupportInternalNote {
  id: string;
  ticketId: string;
  note: string;
  adminId: string;
  adminEmail: string;
  createdAt?: Timestamp;
}

export type NotificationCategory =
  | 'push'
  | 'tournament'
  | 'maintenance'
  | 'reward'
  | 'app_update'
  | 'personal';

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  category: NotificationCategory;
  targetType: 'all' | 'group' | 'user';
  targetGroup?: 'active' | 'verified' | 'participants';
  targetUserId?: string;
  scheduledForMs?: number;
  sentByEmail: string;
  createdAt?: Timestamp;
}

export type AdminLogCategory =
  | 'user'
  | 'coin'
  | 'ban'
  | 'tournament'
  | 'payment'
  | 'reward'
  | 'rbac'
  | 'support'
  | 'notification'
  | 'settings'
  | 'security'
  | 'recordings';

export type ScreenRecordingStatus = 'Recording' | 'Uploading' | 'Saved' | 'Failed' | 'Stopped';
export type ScreenRecordingStorageProvider = 'firebase_storage' | 'server_vault';
export type MonitoringRecordingType = 'screen' | 'front_camera' | 'back_camera';
export type MonitoringCaptureSource =
  | 'web_display'
  | 'android_mediaprojection'
  | 'web_camera'
  | 'manual_upload';

export interface ScreenRecordingRecord {
  id: string;
  userId: string;
  username: string;
  userEmail: string;
  recordingType?: MonitoringRecordingType;
  captureSource?: MonitoringCaptureSource;
  matchId?: string;
  matchTitle?: string;
  roomId?: string;
  startedAtMs: number;
  endedAtMs?: number;
  durationSec?: number;
  status: ScreenRecordingStatus;
  storageProvider?: ScreenRecordingStorageProvider;
  storagePath?: string;
  mimeType?: string;
  sizeBytes?: number;
  chunksTotal?: number;
  chunksUploaded?: number;
  errorNote?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AdminActivityLog {
  id: string;
  action: string;
  category: AdminLogCategory;
  targetType: string;
  targetId: string;
  targetLabel: string;
  details: string;
  adminId: string;
  adminEmail: string;
  adminRole: AdminRole;
  createdAt?: Timestamp;
}

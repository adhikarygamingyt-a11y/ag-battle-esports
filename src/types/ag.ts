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
  | 'play_task'
  | 'mission_profile'
  | 'mission_tournaments'
  | 'mission_announcements'
  | 'mission_referral';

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
  missionProfileCoins?: number;
  missionTourCoins?: number;
  missionAnnCoins?: number;
  missionReferralCoins?: number;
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
  latestVersionCode?: number;
  minSupportedVersion?: string;
  minSupportedVersionCode?: number;
  apkDownloadUrl?: string;
  updateTitle?: string;
  updateDescription?: string;
  releaseNotes?: string;
  releaseDate?: string;
  forceUpdate?: boolean;
  updateAvailable?: boolean;
  apkGithubRepo?: string;
  apkFileSizeBytes?: number;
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
  admobAppOpenEnabled?: boolean;
  admobBannerUnitId?: string;
  admobInterstitialUnitId?: string;
  admobRewardedUnitId?: string;
  admobRewardedInterstitialUnitId?: string;
  admobNativeUnitId?: string;
  admobAppPromoUnitId?: string;
  admobAppOpenUnitId?: string;
  admobAppOpenCooldownMinutes?: number;
  admobInterstitialFrequency?: number;
  admobBannerPositionsCsv?: string;
  admobRewardedCoins?: number;
  admobRewardedInterstitialCoins?: number;
  admobAutoTimerEnabled?: boolean;
  admobAutoTimerMinutes?: number;
  admobWatchJoinEnabled?: boolean;
  admobWatchJoinFreeEnabled?: boolean;
  admobWatchJoinPaidEnabled?: boolean;
  supportAvailabilityText?: string;
  supportExpectedResponseText?: string;
  supportAcceptingChat?: boolean;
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
  bio?: string;
  selectedFrame?: string;
  selectedTitle?: string;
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
  | 'ag_coins'
  | 'tournament'
  | 'payment'
  | 'withdrawal'
  | 'account'
  | 'registration'
  | 'bug_report'
  | 'technical'
  | 'app_update'
  | 'cheat_report'
  | 'other';

export type SupportTicketStatus =
  | 'open'
  | 'in_progress'
  | 'waiting_for_user'
  | 'resolved'
  | 'closed'
  | 'pending'
  | 'rejected';

export type SupportTicketPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface SupportTicket {
  id: string;
  ticketNumber?: string;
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
  priority?: SupportTicketPriority;
  replyText?: string;
  assignedAdminUid?: string;
  assignedAdminName?: string;
  assignedAdminEmail?: string;
  firstResponseAtMs?: number;
  resolvedAtMs?: number;
  lastMessagePreview?: string;
  lastMessageAtMs?: number;
  lastSenderRole?: 'user' | 'admin' | 'system';
  unreadAdminCount?: number;
  unreadUserCount?: number;
  userTypingAtMs?: number;
  adminTypingAtMs?: number;
  reopenAllowed?: boolean;
  reopenedCount?: number;
  ratingScore?: number;
  ratingComment?: string;
  ratedAtMs?: number;
  createdAtMs?: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SupportInternalNote {
  id: string;
  ticketId: string;
  note: string;
  adminId: string;
  adminEmail: string;
  adminName?: string;
  createdAtMs?: number;
  createdAt?: Timestamp;
}

export interface SupportMessageAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'video';
  url: string;
  storagePath?: string;
}

export type SupportMessageDeliveryStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface SupportMessage {
  id: string;
  ticketId: string;
  ticketNumber?: string;
  userId: string;
  senderUid: string;
  senderRole: 'user' | 'admin' | 'system';
  senderName: string;
  senderEmail?: string;
  text: string;
  attachments?: SupportMessageAttachment[];
  deliveryStatus: SupportMessageDeliveryStatus;
  deliveredAtMs?: number;
  readAtMs?: number;
  clientNonce?: string;
  errorText?: string;
  createdAtMs: number;
  createdAt?: Timestamp;
}

export interface SupportAttachmentRecord {
  id: string;
  ticketId: string;
  messageId?: string;
  userId: string;
  uploaderUid: string;
  uploaderRole: 'user' | 'admin';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'video';
  downloadUrl: string;
  storagePath?: string;
  createdAtMs: number;
  createdAt?: Timestamp;
}

export interface SupportAdminAssignment {
  id: string;
  ticketId: string;
  ticketNumber?: string;
  userId: string;
  assignedAdminUid: string;
  assignedAdminEmail: string;
  assignedAdminName: string;
  assignedByUid: string;
  assignedByEmail: string;
  createdAtMs: number;
  createdAt?: Timestamp;
}

export interface SupportQuickReply {
  id: string;
  title: string;
  category?: string;
  body: string;
  active: boolean;
  sortOrder: number;
  createdByEmail?: string;
  updatedAtMs?: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SupportRating {
  id: string;
  ticketId: string;
  ticketNumber?: string;
  userId: string;
  username: string;
  assignedAdminUid?: string;
  assignedAdminEmail?: string;
  score: number;
  comment?: string;
  createdAtMs: number;
  createdAt?: Timestamp;
}

export interface SupportNotificationItem {
  id: string;
  ticketId: string;
  ticketNumber?: string;
  userId: string;
  recipientRole: 'user' | 'admin';
  type: 'new_ticket' | 'user_message' | 'admin_reply' | 'status_change' | 'assignment';
  title: string;
  body: string;
  read: boolean;
  readAtMs?: number;
  createdAtMs: number;
  createdAt?: Timestamp;
}

export type SupportStaffRole = 'lead_agent' | 'support_agent' | 'viewer';

export interface SupportStaffMember {
  id: string;
  uid?: string;
  email: string;
  displayName: string;
  role: SupportStaffRole;
  active: boolean;
  online?: boolean;
  lastActiveMs?: number;
  canReply: boolean;
  canAssign: boolean;
  canCloseTickets: boolean;
  canManageFaqs: boolean;
  canManageQuickReplies: boolean;
  addedByEmail?: string;
  createdAtMs: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SupportAuditLog {
  id: string;
  ticketId?: string;
  ticketNumber?: string;
  action: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  details: string;
  createdAtMs: number;
  createdAt?: Timestamp;
}

export interface SupportFaqItem {
  id: string;
  question: string;
  answer: string;
  category: SupportTicketCategory | 'general';
  published: boolean;
  sortOrder: number;
  updatedAtMs?: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SupportPresenceState {
  id: string;
  onlineCount: number;
  anyOnline: boolean;
  lastUpdatedMs: number;
  activeAgents?: Array<{ uid: string; name: string; lastSeenMs: number }>;
}

export type NotificationCategory =
  | 'push'
  | 'tournament'
  | 'match_update'
  | 'payment'
  | 'coins'
  | 'announcement'
  | 'important'
  | 'maintenance'
  | 'reward'
  | 'app_update'
  | 'personal';

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  category: NotificationCategory;
  targetType: 'all' | 'group' | 'user' | 'users' | 'tournament';
  targetGroup?: 'active' | 'verified' | 'participants';
  targetUserId?: string;
  targetUserIds?: string[];
  targetTournamentId?: string;
  priority?: 'normal' | 'high' | 'urgent';
  imageUrl?: string;
  actionLabel?: string;
  actionUrl?: string;
  dispatchStatus?: 'sent' | 'scheduled' | 'failed';
  scheduledForMs?: number;
  sentByEmail: string;
  createdAt?: Timestamp;
}

export interface InboxNotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  category: NotificationCategory;
  priority: 'normal' | 'high' | 'urgent';
  read: boolean;
  deleted?: boolean;
  readAtMs?: number;
  createdAtMs: number;
  imageUrl?: string;
  actionLabel?: string;
  actionUrl?: string;
  destination?: string;
  tournamentId?: string;
  ticketId?: string;
  sourceNotifId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserNotificationState {
  notifId: string;
  read: boolean;
  deleted: boolean;
  readAtMs?: number;
  updatedAtMs: number;
}

export interface NotificationDeliveryLog {
  id: string;
  notificationId: string;
  title: string;
  category: NotificationCategory;
  targetType: string;
  totalTargets: number;
  sentCount: number;
  failedCount: number;
  prunedCount?: number;
  status: 'sent' | 'partial' | 'failed' | 'scheduled';
  errors?: Array<{ code: string; message: string; count: number; platform?: string }>;
  createdAtMs: number;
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

export type ApkReleaseStorageProvider =
  | 'github_release'
  | 'server_vault'
  | 'firebase_storage'
  | 'external_https';

export type ApkReleaseType = 'release' | 'bugfix' | 'security';

export interface ApkReleaseRecord {
  id: string;
  versionName: string;
  versionCode: number;
  downloadUrl: string;
  fileName: string;
  storageProvider: ApkReleaseStorageProvider;
  storagePath?: string;
  sha256?: string;
  signingCertSha256?: string;
  sourceUrl?: string;
  releaseType?: ApkReleaseType;
  sizeBytes: number;
  releaseNotes: string;
  published: boolean;
  isForceUpdate?: boolean;
  minSupportedVersion?: string;
  minSupportedVersionCode?: number;
  packageName?: string;
  releasedAtMs: number;
  publishedByEmail: string;
  publishedByUid?: string;
  htmlUrl?: string;
  checksumUrl?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ApkPublishJobStatus =
  | 'queued'
  | 'validating'
  | 'downloading'
  | 'verifying'
  | 'uploading'
  | 'publishing'
  | 'notifying'
  | 'published'
  | 'failed'
  | 'rolled_back';

export interface ApkPublishStepLog {
  step: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  detail: string;
  atMs: number;
}

export interface ApkPublishJobRecord {
  id: string;
  action: 'auto_publish' | 'rollback' | 'github_actions_publish';
  status: ApkPublishJobStatus;
  releaseType?: ApkReleaseType;
  sourceUrl?: string;
  releaseId?: string;
  versionName?: string;
  versionCode?: number;
  packageName?: string;
  sizeBytes?: number;
  sha256?: string;
  signingCertSha256?: string;
  downloadUrl?: string;
  releaseNotes?: string;
  forceUpdate?: boolean;
  notifyUsers?: boolean;
  vercelDeployTriggered?: boolean;
  githubReleaseUrl?: string;
  errorMessage?: string;
  steps: ApkPublishStepLog[];
  createdByUid?: string;
  createdByEmail: string;
  createdAtMs: number;
  updatedAtMs: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UnifiedApkReleaseItem {
  releaseId: string;
  versionName: string;
  versionCode: number;
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  releasedAtMs: number;
  releaseDateIso: string;
  whatsNew: string;
  published: boolean;
  storageProvider: ApkReleaseStorageProvider | 'server_file' | 'external_url';
  isForceUpdate?: boolean;
  minSupportedVersion?: string;
  minSupportedVersionCode?: number;
  sha256?: string;
  signingCertSha256?: string;
  releaseType?: ApkReleaseType;
  htmlUrl?: string;
  debugApkUrl?: string;
  checksumUrl?: string;
  sourceOrigin: 'firestore' | 'server_vault' | 'github_release';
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

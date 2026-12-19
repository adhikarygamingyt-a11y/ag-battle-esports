import { sendPasswordResetEmail } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { ADMIN_EMAIL, auth, db, handleFirestoreError, isOwnerEmail, OperationType } from '../firebase';
import {
  getDefaultPushDestinationUrl,
  sendServerPushNotification,
} from './pushNotificationService';
import { runWithUserRepair } from './agBattleService';
import {
  deleteRecordingBinaryAsset,
} from './screenRecordingService';
import {
  AccountStatus,
  AdminActivityLog,
  AdminGrant,
  AdminLogCategory,
  AdminRole,
  AdminSafeUser,
  AppNotification,
  BanHistoryLog,
  CoinTransaction,
  CoinTxType,
  LoginActivityLog,
  NotificationCategory,
  PaymentRequest,
  ScreenRecordingRecord,
  SlotApprovalStatus,
  SupportInternalNote,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketStatus,
  Tournament,
  TournamentSlot,
  UserProfile,
} from '../types/ag';

/* ==================== AUTHORIZED ADMIN PROJECTION ==================== */

/**
 * Returns user account profile fields for authorized Admin Panel use.
 * Plaintext passwords and private Gmail contents are never stored or accessible.
 */
export function sanitizeUserForAdmin(u: UserProfile): AdminSafeUser {
  return {
    ...u,
    registeredPhone: (u.registeredPhone || u.mobile || '').trim(),
  };
}

export interface AdminActorMeta {
  uid: string;
  email: string;
  role: AdminRole;
}

export async function dispatchAdminPushQuietly(input: {
  notificationId?: string;
  title: string;
  message: string;
  category: NotificationCategory;
  targetType: 'all' | 'group' | 'user' | 'users' | 'tournament';
  targetGroup?: 'active' | 'verified' | 'participants';
  targetUserId?: string;
  targetUserIds?: string[];
  targetTournamentId?: string;
  priority?: 'normal' | 'urgent';
  imageUrl?: string;
  actionLabel?: string;
  actionUrl?: string;
  ticketId?: string;
  url?: string;
}): Promise<void> {
  try {
    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!idToken) return;
    await sendServerPushNotification(
      {
        notificationId:
          input.notificationId || `auto_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: input.title,
        message: input.message,
        category: input.category,
        targetType: input.targetType,
        targetGroup: input.targetGroup,
        targetUserId: input.targetUserId,
        targetUserIds: input.targetUserIds,
        targetTournamentId: input.targetTournamentId,
        priority: input.priority,
        imageUrl: input.imageUrl,
        actionLabel: input.actionLabel,
        actionUrl: input.actionUrl,
        ticketId: input.ticketId,
        url: input.url || input.actionUrl || getDefaultPushDestinationUrl(input.category),
      },
      idToken
    );
  } catch {
    // Non-blocking: Firestore mutation already succeeded
  }
}

/* ==================== RBAC PERMISSIONS ==================== */

export const ROLE_LABELS: Record<AdminRole, string> = {
  owner: 'Owner',
  super_admin: 'Super Admin',
  admin: 'Admin',
  tournament_manager: 'Tournament Manager',
  support_manager: 'Support Manager',
  finance_manager: 'Finance Manager',
  junior_moderator: 'Junior Moderator',
};

export const ROLE_DESCRIPTIONS: Record<AdminRole, string> = {
  owner: 'Exclusive Owner account with complete customization authority and permanent protection from all admin blocks.',
  super_admin: 'High-level system authority including RBAC admin management, junior moderator view restrictions & security operations.',
  admin: 'Full operational access across users, tournaments, payments, support & app settings.',
  tournament_manager: 'Create/edit tournaments, manage slots, room IDs & distribute match prizes.',
  support_manager: 'Manage support tickets, cheat reports, bans/suspensions & player alerts.',
  finance_manager: 'Verify UPI deposits, approve/reject withdrawals, process refunds & coin ledger.',
  junior_moderator: 'Scoped moderation role with restricted admin views and granular permissions assigned by Super Admins.',
};

export type AdminPermission =
  | 'dashboard'
  | 'live_metrics'
  | 'users_view'
  | 'users_moderate'
  | 'logins_view'
  | 'sessions_view'
  | 'screen_share_view'
  | 'recordings_view'
  | 'recordings_delete'
  | 'tournaments_view'
  | 'tournaments'
  | 'finance'
  | 'coins'
  | 'support'
  | 'notifications'
  | 'announcements'
  | 'admob'
  | 'settings'
  | 'rbac'
  | 'logs';

export const ALL_ADMIN_PERMISSIONS: AdminPermission[] = [
  'dashboard',
  'live_metrics',
  'users_view',
  'users_moderate',
  'logins_view',
  'sessions_view',
  'screen_share_view',
  'recordings_view',
  'recordings_delete',
  'tournaments_view',
  'tournaments',
  'finance',
  'coins',
  'support',
  'notifications',
  'announcements',
  'admob',
  'settings',
  'rbac',
  'logs',
];

export const ADMIN_PERMISSION_LABELS: Record<AdminPermission, string> = {
  dashboard: 'Dashboard Overview',
  live_metrics: 'Real-Time Metrics & System Health',
  users_view: 'View Users & Profiles',
  users_moderate: 'Ban / Moderate Users',
  logins_view: 'View Login History & Counts',
  sessions_view: 'View Active User Sessions',
  screen_share_view: 'View Live Screen / Camera',
  recordings_view: 'View & Play Recordings',
  recordings_delete: 'Delete Recordings',
  tournaments_view: 'View Tournaments & Results',
  tournaments: 'Create/Edit Tournaments & Payouts',
  finance: 'Manage Payments & Withdrawals',
  coins: 'Adjust Coin Wallet & Ledger',
  support: 'Manage Support Tickets',
  notifications: 'Send Push Notifications',
  announcements: 'Manage Announcements',
  admob: 'Google AdMob Controls',
  settings: 'A-Z App Customization',
  rbac: 'Manage Admin Roles & Views',
  logs: 'View Admin Audit Logs',
};

export const ADMIN_PERMISSION_GROUPS: {
  label: string;
  permissions: AdminPermission[];
}[] = [
  { label: 'Overview & Health', permissions: ['dashboard', 'live_metrics', 'logs'] },
  { label: 'Players & Security', permissions: ['users_view', 'users_moderate', 'logins_view', 'sessions_view'] },
  { label: 'Monitoring & Storage', permissions: ['screen_share_view', 'recordings_view', 'recordings_delete'] },
  { label: 'Matches & Results', permissions: ['tournaments_view', 'tournaments'] },
  { label: 'Finance & Coins', permissions: ['finance', 'coins'] },
  { label: 'Support & Comms', permissions: ['support', 'notifications', 'announcements'] },
  { label: 'Platform & RBAC', permissions: ['admob', 'settings', 'rbac'] },
];

export const ADMIN_VIEW_OPTIONS: {
  id: string;
  label: string;
  requiredPerm: AdminPermission;
  sensitive?: boolean;
}[] = [
  { id: 'dash', label: 'Dashboard & Live Metrics', requiredPerm: 'dashboard' },
  { id: 'users', label: 'User Management', requiredPerm: 'users_view' },
  { id: 'monitor', label: 'User Monitoring', requiredPerm: 'sessions_view' },
  { id: 'logins', label: 'Login Activity', requiredPerm: 'logins_view' },
  { id: 'camera', label: 'Camera & Screen', requiredPerm: 'screen_share_view' },
  { id: 'recordings', label: 'Monitoring Storage', requiredPerm: 'recordings_view' },
  { id: 'coins', label: 'Coin Ledger', requiredPerm: 'coins', sensitive: true },
  { id: 'tour', label: 'Tournaments', requiredPerm: 'tournaments_view' },
  { id: 'results', label: 'Match Results', requiredPerm: 'tournaments_view' },
  { id: 'pay', label: 'Payments & Payouts', requiredPerm: 'finance', sensitive: true },
  { id: 'support', label: 'Support & Reports', requiredPerm: 'support' },
  { id: 'push', label: 'Push Alerts', requiredPerm: 'notifications' },
  { id: 'ann', label: 'Announcements', requiredPerm: 'announcements' },
  { id: 'ban', label: 'Banners & Images', requiredPerm: 'tournaments' },
  { id: 'rbac', label: 'Admin Roles', requiredPerm: 'rbac', sensitive: true },
  { id: 'logs', label: 'Activity Logs', requiredPerm: 'logs' },
  { id: 'admob', label: 'Google AdMob', requiredPerm: 'admob', sensitive: true },
  { id: 'set', label: 'A-Z Customize', requiredPerm: 'settings', sensitive: true },
];

export const ALL_ADMIN_VIEW_IDS = ADMIN_VIEW_OPTIONS.map((v) => v.id);

export const ROLE_PERMISSIONS: Record<AdminRole, AdminPermission[]> = {
  owner: ALL_ADMIN_PERMISSIONS,
  super_admin: ALL_ADMIN_PERMISSIONS,
  admin: [
    'dashboard',
    'live_metrics',
    'users_view',
    'users_moderate',
    'logins_view',
    'sessions_view',
    'screen_share_view',
    'recordings_view',
    'recordings_delete',
    'tournaments_view',
    'tournaments',
    'finance',
    'coins',
    'support',
    'notifications',
    'announcements',
    'admob',
    'settings',
    'logs',
  ],
  tournament_manager: [
    'dashboard',
    'live_metrics',
    'users_view',
    'logins_view',
    'screen_share_view',
    'recordings_view',
    'tournaments_view',
    'tournaments',
    'notifications',
    'announcements',
    'logs',
  ],
  support_manager: [
    'dashboard',
    'live_metrics',
    'users_view',
    'users_moderate',
    'logins_view',
    'sessions_view',
    'screen_share_view',
    'recordings_view',
    'support',
    'notifications',
    'logs',
  ],
  finance_manager: ['dashboard', 'live_metrics', 'users_view', 'logins_view', 'finance', 'coins', 'logs'],
  junior_moderator: [
    'dashboard',
    'live_metrics',
    'users_view',
    'tournaments_view',
    'support',
    'logs',
  ],
};

export const JUNIOR_MOD_DEFAULT_RESTRICTED_VIEWS: string[] = [
  'pay',
  'coins',
  'rbac',
  'admob',
  'set',
  'push',
  'ann',
  'ban',
  'camera',
  'recordings',
  'monitor',
  'logins',
];

function assertCanModifyTargetUser(targetUser: AdminSafeUser, actor: AdminActorMeta): void {
  if (isOwnerEmail(targetUser.email) && !isOwnerEmail(actor.email)) {
    throw new Error(
      'Protected Owner account (adhikarygamingyt@gmail.com) cannot be banned, restricted, or modified by other admins.'
    );
  }
}

export function hasAdminPermission(
  grantOrRole: AdminRole | AdminGrant | null | undefined,
  perm: AdminPermission
): boolean {
  if (!grantOrRole) return false;
  if (typeof grantOrRole === 'string') {
    if (perm === 'tournaments_view' && ROLE_PERMISSIONS[grantOrRole]?.includes('tournaments')) {
      return true;
    }
    return ROLE_PERMISSIONS[grantOrRole]?.includes(perm) ?? false;
  }
  if (grantOrRole.active === false) return false;
  if (grantOrRole.role === 'owner' || isOwnerEmail(grantOrRole.email)) {
    return true;
  }
  const hasExplicitCustom =
    Array.isArray(grantOrRole.customPermissions) && grantOrRole.customPermissions.length > 0;
  const list = hasExplicitCustom
    ? grantOrRole.customPermissions!
    : ROLE_PERMISSIONS[grantOrRole.role || 'admin'] || [];

  if (list.includes(perm)) return true;
  // Backward-compatible implication checks for legacy custom permission grants
  if (perm === 'live_metrics' && !hasExplicitCustom && list.includes('dashboard')) return true;
  if (perm === 'tournaments_view' && list.includes('tournaments')) return true;
  if (perm === 'announcements' && list.includes('notifications')) return true;
  if (perm === 'admob' && list.includes('settings')) return true;
  return false;
}

export function canAccessAdminTab(
  grant: AdminGrant | null | undefined,
  tabId: string
): boolean {
  if (!grant || grant.active === false) return false;
  if (grant.role === 'owner' || isOwnerEmail(grant.email)) return true;
  if (Array.isArray(grant.restrictedViews) && grant.restrictedViews.includes(tabId)) {
    return false;
  }
  const viewSpec = ADMIN_VIEW_OPTIONS.find((v) => v.id === tabId);
  if (!viewSpec) return true;
  return hasAdminPermission(grant, viewSpec.requiredPerm);
}

export async function loadMyAdminGrant(
  uid: string,
  email?: string | null
): Promise<AdminGrant | null> {
  if (isOwnerEmail(email) || uid === 'c43b705a-c773-4497-b0db-c965bccfb95b') {
    return {
      id: uid,
      email: email || ADMIN_EMAIL,
      role: 'owner',
      displayName: 'Owner',
      active: true,
    };
  }
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as Omit<AdminGrant, 'id'>;
    if (data.active === false) return null;
    return {
      id: snap.id,
      email: data.email,
      role: data.role || 'admin',
      displayName: data.displayName || '',
      active: true,
      customPermissions: Array.isArray(data.customPermissions)
        ? data.customPermissions.filter((p): p is string => typeof p === 'string')
        : undefined,
      restrictedViews: Array.isArray(data.restrictedViews)
        ? data.restrictedViews.filter((v): v is string => typeof v === 'string')
        : undefined,
      addedBy: data.addedBy,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
    };
  } catch {
    return null;
  }
}

export async function upsertAdminGrant(
  input: {
    uid: string;
    email: string;
    role: AdminRole;
    displayName?: string;
    active?: boolean;
    customPermissions?: string[];
    restrictedViews?: string[];
  },
  actor: AdminActorMeta
): Promise<void> {
  if (actor.role !== 'owner' && actor.role !== 'super_admin') {
    throw new Error('Only Owner or Super Admin can manage administrator accounts.');
  }
  const cleanUid = input.uid.trim();
  const cleanEmail = input.email.trim().toLowerCase();
  if (!cleanUid || !cleanEmail.includes('@')) {
    throw new Error('Provide a valid Firebase User UID and email address.');
  }
  if (input.role === 'owner' && (!isOwnerEmail(actor.email) || !isOwnerEmail(cleanEmail))) {
    throw new Error('Only the primary Owner account (adhikarygamingyt@gmail.com) can hold the Owner role.');
  }
  if (isOwnerEmail(cleanEmail) && !isOwnerEmail(actor.email)) {
    throw new Error('Cannot modify or deactivate the protected Owner account.');
  }
  const path = `admins/${cleanUid}`;
  try {
    const ref = doc(db, 'admins', cleanUid);
    const existing = await getDoc(ref);
    if (
      existing.exists() &&
      !isOwnerEmail(actor.email) &&
      (existing.data()?.role === 'owner' || isOwnerEmail(existing.data()?.email))
    ) {
      throw new Error('Protected Owner account cannot be modified by other admins.');
    }
    const cleanCustomPerms = Array.isArray(input.customPermissions)
      ? Array.from(
          new Set(
            input.customPermissions.filter((p): p is AdminPermission =>
              ALL_ADMIN_PERMISSIONS.includes(p as AdminPermission)
            )
          )
        )
      : [];

    const cleanRestrictedViews = Array.isArray(input.restrictedViews)
      ? Array.from(
          new Set(
            input.restrictedViews.filter(
              (v): v is string => typeof v === 'string' && ALL_ADMIN_VIEW_IDS.includes(v)
            )
          )
        )
      : [];

    await setDoc(ref, {
      email: cleanEmail.slice(0, 120),
      role: input.role,
      displayName: (input.displayName || cleanEmail.split('@')[0]).trim().slice(0, 80),
      active: input.active !== false,
      ...(cleanCustomPerms.length > 0 ? { customPermissions: cleanCustomPerms } : {}),
      ...(cleanRestrictedViews.length > 0 ? { restrictedViews: cleanRestrictedViews } : {}),
      addedBy: actor.email.slice(0, 120),
      createdAt: existing.exists() ? existing.data().createdAt || serverTimestamp() : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAdminActivityLog(
      {
        action: existing.exists() ? 'Updated Admin Role' : 'Added Admin Role',
        category: 'rbac',
        targetType: 'admin',
        targetId: cleanUid,
        targetLabel: cleanEmail,
        details: `Assigned role ${ROLE_LABELS[input.role]} (active: ${input.active !== false})${
          cleanCustomPerms.length > 0 ? ` · ${cleanCustomPerms.length} custom permissions` : ''
        }${cleanRestrictedViews.length > 0 ? ` · ${cleanRestrictedViews.length} restricted views` : ''}`,
      },
      actor
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes('Protected Owner')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeAdminGrant(grant: AdminGrant, actor: AdminActorMeta): Promise<void> {
  if (actor.role !== 'owner' && actor.role !== 'super_admin') {
    throw new Error('Only Owner or Super Admin can remove administrators.');
  }
  if (grant.id === actor.uid || isOwnerEmail(grant.email) || grant.role === 'owner') {
    throw new Error('Cannot remove the protected Owner account.');
  }
  const path = `admins/${grant.id}`;
  try {
    await deleteDoc(doc(db, 'admins', grant.id));
    await writeAdminActivityLog(
      {
        action: 'Removed Admin',
        category: 'rbac',
        targetType: 'admin',
        targetId: grant.id,
        targetLabel: grant.email,
        details: `Revoked ${ROLE_LABELS[grant.role || 'admin']} access`,
      },
      actor
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/* ==================== ADMIN AUDIT LOGGING ==================== */

export async function writeAdminActivityLog(
  input: {
    action: string;
    category: AdminLogCategory;
    targetType: string;
    targetId: string;
    targetLabel: string;
    details: string;
  },
  actor: AdminActorMeta
): Promise<void> {
  try {
    await setDoc(doc(collection(db, 'adminLogs')), {
      action: input.action.trim().slice(0, 100) || 'Admin Action',
      category: input.category,
      targetType: input.targetType.trim().slice(0, 40) || 'system',
      targetId: input.targetId.trim().slice(0, 128) || 'system',
      targetLabel: input.targetLabel.trim().slice(0, 120) || '-',
      details: input.details.trim().slice(0, 600) || '-',
      adminId: actor.uid.slice(0, 128),
      adminEmail: actor.email.slice(0, 120),
      adminRole: actor.role,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Could not write admin activity log:', err);
  }
}

/* ==================== COIN MANAGEMENT SYSTEM ==================== */

export async function adminAdjustUserCoins(params: {
  targetUser: AdminSafeUser;
  mode: 'add' | 'deduct' | 'set' | 'bonus' | 'compensation' | 'fraud_remove';
  amount: number;
  adjustWinning: boolean;
  reason: string;
  actor: AdminActorMeta;
}): Promise<void> {
  const { targetUser, mode, amount, adjustWinning, reason, actor } = params;
  assertCanModifyTargetUser(targetUser, actor);
  const cleanReason = reason.trim().slice(0, 300);
  if (cleanReason.length < 2) {
    throw new Error('Please enter a transaction reason (min 2 chars).');
  }
  const cleanAmount = Math.max(0, Math.floor(Number(amount) || 0));
  if (mode !== 'set' && cleanAmount <= 0) {
    throw new Error('Enter a positive coin amount.');
  }

  const path = `users/${targetUser.uid}`;
  const txRef = doc(collection(db, 'coinTransactions'));
  const txId = txRef.id;
  let txRecord: Omit<CoinTransaction, 'id' | 'createdAt'> | null = null;

  try {
    await runWithUserRepair(targetUser.uid, () =>
      runTransaction(db, async (tx) => {
        const userRef = doc(db, 'users', targetUser.uid);
        const snap = await tx.get(userRef);
        if (!snap.exists()) throw new Error('User not found.');

        const data = snap.data() as UserProfile;
        const expired = Boolean(data.coinExpiresAtMs && data.coinExpiresAtMs > 0 && Date.now() >= data.coinExpiresAtMs);
        const prevBalance = Math.max(0, Math.floor(Number(data.coins) || 0));
        const prevWinning = Math.min(prevBalance, Math.max(0, Math.floor(Number(data.winningCoins) || 0)));
        const prevEarned = Math.max(0, Math.floor(Number(data.totalCoinsEarned) || 0));
        const prevSpent = Math.max(0, Math.floor(Number(data.totalCoinsSpent) || 0));

        let nextBalance = prevBalance;
        if (mode === 'set') {
          nextBalance = Math.min(10000000, cleanAmount);
        } else if (mode === 'deduct' || mode === 'fraud_remove') {
          nextBalance = Math.max(0, prevBalance - cleanAmount);
        } else {
          nextBalance = Math.min(10000000, (expired ? 0 : prevBalance) + cleanAmount);
        }

        const delta = nextBalance - prevBalance;
        let nextWinning = Math.min(nextBalance, expired ? 0 : prevWinning);
        if (adjustWinning) {
          if (mode === 'set') {
            nextWinning = Math.min(nextBalance, cleanAmount);
          } else {
            nextWinning = Math.min(nextBalance, Math.max(0, (expired ? 0 : prevWinning) + delta));
          }
        }

        const nextEarned = delta > 0 ? Math.min(100000000, prevEarned + delta) : prevEarned;
        const nextSpent = delta < 0 ? Math.min(100000000, prevSpent + Math.abs(delta)) : prevSpent;

        const userUpdates: Record<string, unknown> = {
          coins: nextBalance,
          winningCoins: nextWinning,
          totalCoinsEarned: nextEarned,
          totalCoinsSpent: nextSpent,
          updatedAt: serverTimestamp(),
        };
        if (nextBalance === 0 || expired) {
          userUpdates.coinClaimedAtMs = 0;
          userUpdates.coinExpiresAtMs = 0;
        }

        tx.update(userRef, userUpdates);

        const username = (data.username || data.ign || data.name || 'Player').trim().slice(0, 60) || 'Player';
        const userEmail = (data.email || `${data.uid}@player.agbattle`).trim().slice(0, 120);
        const txType: CoinTxType = mode;

        txRecord = {
          userId: data.uid,
          username,
          userEmail,
          type: txType,
          prevBalance,
          delta,
          newBalance: nextBalance,
          prevWinningCoins: prevWinning,
          newWinningCoins: nextWinning,
          reason: cleanReason,
          adminId: actor.uid,
          adminEmail: actor.email,
        };
        tx.set(txRef, {
          ...txRecord,
          createdAt: serverTimestamp(),
        });
      })
    );

    if (txRecord) {
      const r = txRecord as Omit<CoinTransaction, 'id' | 'createdAt'>;
      if (r.delta > 0 && (mode === 'add' || mode === 'bonus' || mode === 'compensation')) {
        void (async () => {
          try {
            const lbRef = doc(db, 'leaderboard', targetUser.uid);
            const lbSnap = await getDoc(lbRef);
            if (lbSnap.exists()) {
              const curRewards = Number(lbSnap.data().rewardsEarned) || 0;
              await updateDoc(lbRef, {
                rewardsEarned: Math.min(10000000, curRewards + r.delta),
                updatedAt: serverTimestamp(),
              });
            } else {
              await setDoc(lbRef, {
                uid: targetUser.uid,
                ign: (targetUser.ign || targetUser.username || targetUser.name || 'Player').slice(0, 60),
                matchesPlayed: targetUser.matchesPlayed || 0,
                totalKills: targetUser.totalKills || 0,
                rewardsEarned: Math.min(10000000, r.delta),
                updatedAt: serverTimestamp(),
              });
            }
          } catch {
            // Non-blocking leaderboard sync
          }
        })();
      }
      await writeAdminActivityLog(
        {
          action: `Coin ${mode.toUpperCase()}`,
          category: 'coin',
          targetType: 'user',
          targetId: targetUser.uid,
          targetLabel: `${targetUser.ign} (${targetUser.email})`,
          details: `${r.prevBalance} → ${r.newBalance} (${r.delta >= 0 ? `+${r.delta}` : r.delta} 𝐀𝐆) · ${cleanReason}`,
        },
        actor
      );
      if (r.delta !== 0) {
        void dispatchAdminPushQuietly({
          notificationId: r.delta > 0 ? `coin_credit_${txId}` : `coin_debit_${txId}`,
          title: r.delta > 0 ? '🪙 AG Battle – Coins Received!' : 'Wallet Coins Updated 🪙',
          message:
            r.delta > 0
              ? `Congratulations! ${r.delta} coins have been added to your AG Battle wallet by the Admin.`
              : `${r.delta} 𝐀𝐆 coins deducted (${cleanReason}). New balance: ${r.newBalance} 𝐀𝐆.`,
          category: 'reward',
          targetType: 'user',
          targetUserId: targetUser.uid,
          url: '/?dest=wallet',
        });
      }
    }
  } catch (error) {
    if (error instanceof Error && (error.message.includes('reason') || error.message.includes('positive'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/* ==================== BAN, SUSPENSION & MODERATION ==================== */

export async function adminModerateUser(params: {
  targetUser: AdminSafeUser;
  action: 'ban' | 'suspend' | 'restrict' | 'unban' | 'deactivate' | 'delete' | 'restore';
  durationHours?: number;
  reason: string;
  revokeSessions: boolean;
  actor: AdminActorMeta;
}): Promise<void> {
  const { targetUser, action, durationHours, reason, revokeSessions, actor } = params;
  assertCanModifyTargetUser(targetUser, actor);
  if (isOwnerEmail(targetUser.email) && action !== 'unban' && action !== 'restore') {
    throw new Error('Protected Owner account (adhikarygamingyt@gmail.com) cannot be banned or restricted.');
  }
  const cleanReason = reason.trim().slice(0, 300);
  if (cleanReason.length < 2) {
    throw new Error('Provide a clear moderation reason.');
  }

  const nextStatus: AccountStatus =
    action === 'ban'
      ? 'banned'
      : action === 'suspend'
      ? 'suspended'
      : action === 'restrict'
      ? 'restricted'
      : action === 'deactivate'
      ? 'deactivated'
      : action === 'delete'
      ? 'deleted'
      : 'active';

  const isRestoring = action === 'unban' || action === 'restore';
  const isBlocked =
    action === 'ban' || action === 'suspend' || action === 'deactivate' || action === 'delete';
  const safeHours =
    action === 'suspend' ? Math.max(1, Math.min(87600, Number(durationHours) || 24)) : 0;
  const banUntilMs = action === 'suspend' ? Date.now() + safeHours * 3600 * 1000 : 0;
  const nowMs = Date.now();

  const path = `users/${targetUser.uid}`;
  try {
    await runWithUserRepair(targetUser.uid, async () => {
      const batch = writeBatch(db);
      const updates: Record<string, unknown> = {
        banned: isBlocked,
        accountStatus: nextStatus,
        banReason: isRestoring ? '' : cleanReason,
        banUntilMs,
        bannedBy: isRestoring ? '' : actor.email.slice(0, 120),
        updatedAt: serverTimestamp(),
      };
      if (action === 'deactivate') {
        updates.deactivatedAtMs = nowMs;
      } else if (action === 'delete') {
        updates.deletedAtMs = nowMs;
      }
      if (revokeSessions || isBlocked) {
        updates.sessionRevokedAtMs = nowMs;
        updates.sessionStatus = 'revoked';
      }

      batch.update(doc(db, 'users', targetUser.uid), updates);

      const safeUsername =
        (targetUser.username || targetUser.ign || targetUser.name || 'Player').trim().slice(0, 60) ||
        'Player';
      batch.set(doc(collection(db, 'banLogs')), {
        userId: targetUser.uid,
        username: safeUsername,
        action,
        ...(action === 'suspend' ? { durationHours: safeHours, expiresAtMs: banUntilMs } : {}),
        reason: cleanReason,
        adminId: actor.uid,
        adminEmail: actor.email.slice(0, 120),
        createdAt: serverTimestamp(),
      });

      batch.set(doc(collection(db, 'userActivityLogs')), {
        userId: targetUser.uid,
        username: safeUsername,
        email: (targetUser.email || `${targetUser.uid}@player.agbattle`).trim().slice(0, 120),
        eventType:
          action === 'delete'
            ? 'account_deleted'
            : action === 'deactivate'
            ? 'account_deactivated'
            : isRestoring
            ? 'account_restored'
            : 'session_revoked',
        title: `Admin ${action.toUpperCase()} Account`,
        details: `Account status changed to ${nextStatus} by ${actor.email}: ${cleanReason}`.slice(0, 400),
        timestampMs: nowMs,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
    });

    if (revokeSessions || isBlocked) {
      await markActiveSessionsRevoked(targetUser.uid, `Account ${action}: ${cleanReason}`);
    }

    await writeAdminActivityLog(
      {
        action: `Account ${action.toUpperCase()}`,
        category: 'ban',
        targetType: 'user',
        targetId: targetUser.uid,
        targetLabel: `${targetUser.ign} (${targetUser.email})`,
        details: `${nextStatus}${action === 'suspend' ? ` (${safeHours}h)` : ''} · ${cleanReason}`,
      },
      actor
    );
    void dispatchAdminPushQuietly({
      title: isRestoring
        ? 'Account Restored'
        : action === 'ban'
        ? 'Account Notice'
        : `Account ${nextStatus.charAt(0).toUpperCase()}${nextStatus.slice(1)} Notice`,
      message: isRestoring
        ? `Your AG BATTLE account is active again (${cleanReason}).`
        : `Account status changed to ${nextStatus}: ${cleanReason}`,
      category: 'personal',
      targetType: 'user',
      targetUserId: targetUser.uid,
      url: '/?dest=announcements',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

async function markActiveSessionsRevoked(userId: string, note: string): Promise<void> {
  try {
    const snap = await getDocs(query(collection(db, 'userSessions'), where('userId', '==', userId)));
    const nowMs = Date.now();
    const batch = writeBatch(db);
    let count = 0;
    snap.docs.forEach((d) => {
      const data = d.data() as { status?: string; startedAtMs?: number };
      if (data.status === 'online' || data.status === 'idle') {
        const started = Number(data.startedAtMs) || nowMs;
        batch.update(d.ref, {
          status: 'revoked',
          endedAtMs: nowMs,
          durationSec: Math.max(0, Math.min(864000, Math.round((nowMs - started) / 1000))),
          note: note.slice(0, 200),
          updatedAt: serverTimestamp(),
        });
        count += 1;
      }
    });
    if (count > 0) await batch.commit();
  } catch {
    // Non-blocking session cleanup
  }
}

export async function adminRevokeUserSessions(
  targetUser: AdminSafeUser,
  reason: string,
  actor: AdminActorMeta
): Promise<void> {
  assertCanModifyTargetUser(targetUser, actor);
  const cleanReason = reason.trim().slice(0, 240) || 'Admin forced session logout';
  const nowMs = Date.now();
  const path = `users/${targetUser.uid}`;
  try {
    await runWithUserRepair(targetUser.uid, () =>
      updateDoc(doc(db, 'users', targetUser.uid), {
        sessionRevokedAtMs: nowMs,
        sessionStatus: 'revoked',
        updatedAt: serverTimestamp(),
      })
    );
    await markActiveSessionsRevoked(targetUser.uid, cleanReason);
    await setDoc(doc(collection(db, 'userActivityLogs')), {
      userId: targetUser.uid,
      username: (targetUser.username || targetUser.ign || targetUser.name || 'Player').slice(0, 60),
      email: (targetUser.email || `${targetUser.uid}@player.agbattle`).slice(0, 120),
      eventType: 'session_revoked',
      title: 'All Active Sessions Revoked',
      details: `Admin ${actor.email} forced logout: ${cleanReason}`.slice(0, 400),
      timestampMs: nowMs,
      createdAt: serverTimestamp(),
    }).catch(() => {});
    await writeAdminActivityLog(
      {
        action: 'Revoked User Sessions',
        category: 'security',
        targetType: 'user',
        targetId: targetUser.uid,
        targetLabel: `${targetUser.ign} (${targetUser.email})`,
        details: cleanReason,
      },
      actor
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminInitiatePasswordReset(params: {
  targetUser: AdminSafeUser;
  sendResetEmail: boolean;
  forceChangeOnNextLogin: boolean;
  revokeSessions: boolean;
  reason: string;
  actor: AdminActorMeta;
}): Promise<void> {
  const { targetUser, sendResetEmail, forceChangeOnNextLogin, revokeSessions, reason, actor } = params;
  assertCanModifyTargetUser(targetUser, actor);
  const cleanEmail = (targetUser.email || '').trim();
  const cleanReason = reason.trim().slice(0, 240) || 'Admin-initiated account recovery';
  const nowMs = Date.now();

  if (sendResetEmail) {
    if (!cleanEmail || !cleanEmail.includes('@') || cleanEmail.endsWith('@player.agbattle')) {
      throw new Error('User does not have a real registered email address for Firebase password reset.');
    }
    await sendPasswordResetEmail(auth, cleanEmail);
  }

  const userUpdates: Record<string, unknown> = {
    passwordResetRequestedAtMs: nowMs,
    updatedAt: serverTimestamp(),
  };
  if (forceChangeOnNextLogin) {
    userUpdates.forcePasswordReset = true;
  }
  if (revokeSessions) {
    userUpdates.sessionRevokedAtMs = nowMs;
    userUpdates.sessionStatus = 'revoked';
  }

  try {
    await runWithUserRepair(targetUser.uid, () =>
      updateDoc(doc(db, 'users', targetUser.uid), userUpdates)
    );
    if (revokeSessions) {
      await markActiveSessionsRevoked(targetUser.uid, 'Password reset security revocation');
    }
    await setDoc(doc(collection(db, 'userActivityLogs')), {
      userId: targetUser.uid,
      username:
        (targetUser.username || targetUser.ign || targetUser.name || 'Player').trim().slice(0, 60) ||
        'Player',
      email: (cleanEmail || `${targetUser.uid}@player.agbattle`).slice(0, 120),
      eventType: 'password_reset_requested',
      title: 'Password Recovery Initiated',
      details: `${sendResetEmail ? 'Reset email dispatched · ' : ''}${
        forceChangeOnNextLogin ? 'Password update required on next login · ' : ''
      }${revokeSessions ? 'Active sessions revoked · ' : ''}${cleanReason}`.slice(0, 400),
      timestampMs: nowMs,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    await writeAdminActivityLog(
      {
        action: 'Password Recovery Initiated',
        category: 'security',
        targetType: 'user',
        targetId: targetUser.uid,
        targetLabel: `${targetUser.ign} (${cleanEmail})`,
        details: `Email link: ${sendResetEmail ? 'Yes' : 'No'} · Force update: ${
          forceChangeOnNextLogin ? 'Yes' : 'No'
        } · Revoke sessions: ${revokeSessions ? 'Yes' : 'No'} · ${cleanReason}`,
      },
      actor
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function adminClearForcePasswordReset(
  targetUser: AdminSafeUser,
  actor: AdminActorMeta
): Promise<void> {
  assertCanModifyTargetUser(targetUser, actor);
  const path = `users/${targetUser.uid}`;
  try {
    await runWithUserRepair(targetUser.uid, () =>
      updateDoc(doc(db, 'users', targetUser.uid), {
        forcePasswordReset: false,
        updatedAt: serverTimestamp(),
      })
    );
    await writeAdminActivityLog(
      {
        action: 'Cleared Force Password Reset',
        category: 'security',
        targetType: 'user',
        targetId: targetUser.uid,
        targetLabel: `${targetUser.ign} (${targetUser.email})`,
        details: 'Cleared forced password update flag',
      },
      actor
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminToggleUserVerified(
  user: AdminSafeUser,
  verified: boolean,
  actor: AdminActorMeta
): Promise<void> {
  assertCanModifyTargetUser(user, actor);
  const path = `users/${user.uid}`;
  try {
    await runWithUserRepair(user.uid, () =>
      updateDoc(doc(db, 'users', user.uid), {
        verified,
        updatedAt: serverTimestamp(),
      })
    );
    await writeAdminActivityLog(
      {
        action: verified ? 'Verified User Account' : 'Unverified User Account',
        category: 'user',
        targetType: 'user',
        targetId: user.uid,
        targetLabel: `${user.ign} (${user.email})`,
        details: `Account verification badge set to ${verified ? 'VERIFIED' : 'UNVERIFIED'}`,
      },
      actor
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminUpdateSuspiciousFlag(
  user: AdminSafeUser,
  suspiciousFlag: boolean,
  suspiciousReason: string,
  actor: AdminActorMeta
): Promise<void> {
  assertCanModifyTargetUser(user, actor);
  const path = `users/${user.uid}`;
  try {
    await runWithUserRepair(user.uid, () =>
      updateDoc(doc(db, 'users', user.uid), {
        suspiciousFlag,
        suspiciousReason: suspiciousFlag ? suspiciousReason.trim().slice(0, 240) : '',
        updatedAt: serverTimestamp(),
      })
    );
    await writeAdminActivityLog(
      {
        action: suspiciousFlag ? 'Flagged Suspicious User' : 'Cleared Suspicious Flag',
        category: 'user',
        targetType: 'user',
        targetId: user.uid,
        targetLabel: `${user.ign} (${user.email})`,
        details: suspiciousFlag ? suspiciousReason.slice(0, 240) : 'Cleared security flag',
      },
      actor
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/* ==================== TOURNAMENT SLOT APPROVAL & CANCELLATION ==================== */

export async function adminUpdateSlotApproval(
  tournament: Tournament,
  slotObj: TournamentSlot,
  approvalStatus: SlotApprovalStatus,
  actor: AdminActorMeta
): Promise<void> {
  const path = `tournaments/${tournament.id}/slots/${slotObj.id}`;
  try {
    if (approvalStatus === 'rejected') {
      await runTransaction(db, async (tx) => {
        const trnRef = doc(db, 'tournaments', tournament.id);
        const userRef = doc(db, 'users', slotObj.userId);
        const slotRef = doc(db, 'tournaments', tournament.id, 'slots', slotObj.id);
        const regRef = doc(db, 'tournaments', tournament.id, 'registrations', slotObj.userId);

        const [trnSnap, uSnap] = await Promise.all([tx.get(trnRef), tx.get(userRef)]);
        if (trnSnap.exists()) {
          const curFilled = (trnSnap.data() as Tournament).filledSlots || 0;
          tx.update(trnRef, {
            filledSlots: Math.max(0, curFilled - 1),
            updatedAt: serverTimestamp(),
          });
        }
        if (uSnap.exists() && slotObj.feePaid > 0) {
          const curCoins = (uSnap.data() as UserProfile).coins || 0;
          tx.update(userRef, {
            coins: curCoins + slotObj.feePaid,
            updatedAt: serverTimestamp(),
          });
        }
        tx.delete(slotRef);
        tx.delete(regRef);
      });
    } else {
      await updateDoc(doc(db, 'tournaments', tournament.id, 'slots', slotObj.id), {
        approvalStatus,
      });
    }

    await writeAdminActivityLog(
      {
        action: `Registration ${approvalStatus.toUpperCase()}`,
        category: 'tournament',
        targetType: 'tournament',
        targetId: tournament.id,
        targetLabel: tournament.title,
        details: `Slot #${slotObj.slot} (${slotObj.ign}) marked ${approvalStatus}${
          approvalStatus === 'rejected' ? ` · refunded ${slotObj.feePaid} 𝐀𝐆` : ''
        }`,
      },
      actor
    );
    void dispatchAdminPushQuietly({
      title:
        approvalStatus === 'approved'
          ? `Slot #${slotObj.slot} Confirmed ✅`
          : `Slot #${slotObj.slot} Rejected & Refunded`,
      message:
        approvalStatus === 'approved'
          ? `Your entry for ${tournament.title} (Slot #${slotObj.slot}) is confirmed. Watch My Contests for Room ID!`
          : `Your slot in ${tournament.title} was rejected and ${slotObj.feePaid} 𝐀𝐆 coins were refunded.`,
      category: 'tournament',
      targetType: 'user',
      targetUserId: slotObj.userId,
      url: approvalStatus === 'rejected' ? '/?dest=wallet' : '/?dest=contests',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminCancelTournamentWithRefunds(
  tournament: Tournament,
  reason: string,
  actor: AdminActorMeta
): Promise<void> {
  const path = `tournaments/${tournament.id}`;
  try {
    const slotsSnap = await getDocs(
      query(
        collection(db, 'tournaments', tournament.id, 'slots'),
        where('tournamentId', '==', tournament.id)
      )
    );
    const slots = slotsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TournamentSlot, 'id'>) }));

    for (const s of slots) {
      await runTransaction(db, async (tx) => {
        const uRef = doc(db, 'users', s.userId);
        const uSnap = await tx.get(uRef);
        if (uSnap.exists() && s.feePaid > 0) {
          const curCoins = (uSnap.data() as UserProfile).coins || 0;
          tx.update(uRef, {
            coins: curCoins + s.feePaid,
            updatedAt: serverTimestamp(),
          });
        }
        tx.delete(doc(db, 'tournaments', tournament.id, 'slots', s.id));
        tx.delete(doc(db, 'tournaments', tournament.id, 'registrations', s.userId));
      });
    }

    await updateDoc(doc(db, 'tournaments', tournament.id), {
      status: 'cancelled',
      filledSlots: 0,
      updatedAt: serverTimestamp(),
    });

    await writeAdminActivityLog(
      {
        action: 'Cancelled Tournament',
        category: 'tournament',
        targetType: 'tournament',
        targetId: tournament.id,
        targetLabel: tournament.title,
        details: `Refunded ${slots.length} booked slots · Reason: ${reason || 'Cancelled by admin'}`,
      },
      actor
    );

    const participantIds = Array.from(new Set(slots.map((s) => s.userId).filter(Boolean)));
    if (participantIds.length > 0) {
      void dispatchAdminPushQuietly({
        title: `Match Cancelled & Refunded 🪙`,
        message: `${tournament.title} has been cancelled (${reason || 'Cancelled by organizer'}). Your entry fee has been refunded to your Wallet.`,
        category: 'tournament',
        targetType: 'users',
        targetUserIds: participantIds,
        url: '/?dest=wallet',
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/* ==================== PAYMENT REFUND ==================== */

export async function refundApprovedPayment(
  payment: PaymentRequest,
  reason: string,
  coinRate: number,
  actor: AdminActorMeta
): Promise<void> {
  const cleanReason = reason.trim().slice(0, 240) || 'Refund issued by administrator';
  const path = `payments/${payment.id}`;
  const coinsToDebit = Math.max(0, Math.round(payment.amount * (coinRate || 1)));

  try {
    await runTransaction(db, async (tx) => {
      const payRef = doc(db, 'payments', payment.id);
      const userRef = doc(db, 'users', payment.userId);
      const [paySnap, uSnap] = await Promise.all([tx.get(payRef), tx.get(userRef)]);

      if (!paySnap.exists()) throw new Error('Payment not found.');
      const curPay = paySnap.data() as PaymentRequest;
      if (curPay.status !== 'approved') {
        throw new Error('Only approved payments can be refunded.');
      }

      tx.update(payRef, {
        status: 'refunded',
        processedBy: actor.email.slice(0, 120),
        refundReason: cleanReason,
        updatedAt: serverTimestamp(),
      });

      if (uSnap.exists() && coinsToDebit > 0) {
        const uData = uSnap.data() as UserProfile;
        const prevBalance = Math.max(0, Math.floor(Number(uData.coins) || 0));
        const nextBalance = Math.max(0, prevBalance - coinsToDebit);
        const prevWin = Math.max(0, Math.floor(Number(uData.winningCoins) || 0));
        const nextWin = Math.min(nextBalance, prevWin);
        tx.update(userRef, {
          coins: nextBalance,
          winningCoins: nextWin,
          updatedAt: serverTimestamp(),
        });

        tx.set(doc(collection(db, 'coinTransactions')), {
          userId: uData.uid,
          username: (uData.username || uData.ign || 'Player').slice(0, 60),
          userEmail: (uData.email || payment.userEmail).slice(0, 120),
          type: 'refund',
          prevBalance,
          delta: nextBalance - prevBalance,
          newBalance: nextBalance,
          prevWinningCoins: prevWin,
          newWinningCoins: nextWin,
          reason: `Payment UTR ${payment.utr} refunded: ${cleanReason}`.slice(0, 300),
          adminId: actor.uid,
          adminEmail: actor.email.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }
    });

    await writeAdminActivityLog(
      {
        action: 'Refunded Payment',
        category: 'payment',
        targetType: 'payment',
        targetId: payment.id,
        targetLabel: `Rs. ${payment.amount} (${payment.userIgn})`,
        details: `UTR ${payment.utr} refunded · Reversed up to ${coinsToDebit} 𝐀𝐆 · ${cleanReason}`,
      },
      actor
    );
    void dispatchAdminPushQuietly({
      title: 'Payment Refund Processed',
      message: `Rs. ${payment.amount} (UTR ${payment.utr}) was marked refunded (${cleanReason}).`,
      category: 'reward',
      targetType: 'user',
      targetUserId: payment.userId,
      url: '/?dest=wallet',
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Only approved')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/* ==================== SUPPORT TICKETS & CHEAT REPORTS ==================== */

export async function submitSupportTicket(
  user: UserProfile,
  input: {
    category: SupportTicketCategory;
    subject: string;
    description: string;
    reportedIgnOrUid?: string;
    relatedTournamentId?: string;
  }
): Promise<void> {
  const subject = input.subject.trim().slice(0, 120);
  const description = input.description.trim().slice(0, 2500);
  if (subject.length < 3 || description.length < 5) {
    throw new Error('Enter a subject (3+ chars) and detailed description (5+ chars).');
  }

  const path = 'supportTickets';
  try {
    const payload: Record<string, unknown> = {
      userId: user.uid,
      username: (user.username || user.ign || user.name || 'Player').slice(0, 60),
      userIgn: (user.ign || user.name || 'Player').slice(0, 60),
      userEmail: (user.email || `${user.uid}@player.agbattle`).slice(0, 120),
      category: input.category,
      subject,
      description,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.reportedIgnOrUid?.trim()) {
      payload.reportedIgnOrUid = input.reportedIgnOrUid.trim().slice(0, 80);
    }
    if (input.relatedTournamentId?.trim()) {
      payload.relatedTournamentId = input.relatedTournamentId.trim().slice(0, 128);
    }
    await setDoc(doc(collection(db, 'supportTickets')), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function adminUpdateSupportTicket(
  ticket: SupportTicket,
  status: SupportTicketStatus,
  replyText: string,
  actor: AdminActorMeta
): Promise<void> {
  const path = `supportTickets/${ticket.id}`;
  try {
    await updateDoc(doc(db, 'supportTickets', ticket.id), {
      status,
      replyText: replyText.trim().slice(0, 2500),
      assignedAdminEmail: actor.email.slice(0, 120),
      updatedAt: serverTimestamp(),
    });
    await writeAdminActivityLog(
      {
        action: `Support Ticket ${status.toUpperCase()}`,
        category: 'support',
        targetType: 'supportTicket',
        targetId: ticket.id,
        targetLabel: `${ticket.userIgn} · ${ticket.subject}`,
        details: `Marked ${status}${replyText.trim() ? ` · Reply: ${replyText.trim().slice(0, 160)}` : ''}`,
      },
      actor
    );
    void dispatchAdminPushQuietly({
      title: `Support Reply: ${ticket.subject.slice(0, 48)}`,
      message: replyText.trim()
        ? `${replyText.trim().slice(0, 180)} (Status: ${status})`
        : `Your support ticket "${ticket.subject}" has been marked ${status}.`,
      category: 'personal',
      targetType: 'user',
      targetUserId: ticket.userId,
      url: '/?dest=support',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchTicketInternalNotes(ticketId: string): Promise<SupportInternalNote[]> {
  const path = `supportTickets/${ticketId}/internalNotes`;
  try {
    const snap = await getDocs(
      query(collection(db, 'supportTickets', ticketId, 'internalNotes'), orderBy('createdAt', 'desc'))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<SupportInternalNote, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function addTicketInternalNote(
  ticketId: string,
  note: string,
  actor: AdminActorMeta
): Promise<void> {
  const cleanNote = note.trim().slice(0, 1500);
  if (!cleanNote) throw new Error('Enter an internal note.');
  const path = `supportTickets/${ticketId}/internalNotes`;
  try {
    await setDoc(doc(collection(db, 'supportTickets', ticketId, 'internalNotes')), {
      ticketId,
      note: cleanNote,
      adminId: actor.uid,
      adminEmail: actor.email.slice(0, 120),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/* ==================== TARGETED PUSH NOTIFICATIONS ==================== */

export interface NotificationPresetTemplate {
  id: string;
  label: string;
  category: NotificationCategory;
  title: string;
  message: string;
}

export const ESPORTS_NOTIFICATION_PRESETS: NotificationPresetTemplate[] = [
  {
    id: 'match_time',
    label: 'Full Map Match Time',
    category: 'tournament',
    title: 'Full Map Match Add Time 🚨',
    message: '2pm Add Match Time ‼️\nJaldi Se Jaldi Active Ho Jao 🚨',
  },
  {
    id: 'room_live',
    label: 'Room ID & Pass Live',
    category: 'match_update',
    title: 'Room ID & Password Live 🔑',
    message:
      'Custom Room credentials are now live inside My Contests!\nOpen the app to view credentials & join 10 mins before start.',
  },
  {
    id: 'starting_soon',
    label: 'Starting in 15 Mins',
    category: 'match_update',
    title: 'Match Starting in 15 Minutes ⏱️',
    message:
      'Check your slot number and keep POV screen recording ON before entering the custom room.',
  },
  {
    id: 'payment_update',
    label: 'Payment Update',
    category: 'payment',
    title: 'Wallet & Payment Update 💳',
    message:
      'Your latest deposit or withdrawal request has been reviewed. Open Wallet inside AG BATTLE for status.',
  },
  {
    id: 'ag_coins_drop',
    label: 'AG Coins Bonus',
    category: 'coins',
    title: 'Bonus AG Coins Active 🪙',
    message:
      'Complete today’s Daily Check-In and Watch & Earn tasks in the Earn tab to collect free AG Coins!',
  },
  {
    id: 'app_update',
    label: 'New APK Update',
    category: 'app_update',
    title: 'Important App Update Available ⬆️',
    message:
      'A new AG BATTLE update is ready with bug fixes and performance upgrades. Open Downloads to update now.',
  },
  {
    id: 'maintenance',
    label: 'Maintenance Notice',
    category: 'maintenance',
    title: 'Scheduled Server Maintenance ⚙️',
    message:
      'AG BATTLE will undergo brief maintenance for stability upgrades. All coins and booked slots remain safe.',
  },
];

export interface SendTargetedNotificationResult {
  notificationId: string;
  sent?: number;
  failed?: number;
  totalTargets?: number;
  scheduled?: boolean;
  errorSummary?: string;
}

export async function sendTargetedNotification(
  input: {
    title: string;
    message: string;
    category: NotificationCategory;
    targetType: 'all' | 'group' | 'user' | 'users' | 'tournament';
    targetGroup?: 'active' | 'verified' | 'participants';
    targetUserId?: string;
    targetUserIds?: string[];
    targetTournamentId?: string;
    priority?: 'normal' | 'urgent';
    imageUrl?: string;
    actionLabel?: string;
    actionUrl?: string;
    scheduledForMs?: number;
    url?: string;
  },
  actor: AdminActorMeta
): Promise<SendTargetedNotificationResult> {
  const title = input.title.trim().slice(0, 120);
  const message = input.message.trim().slice(0, 2000);
  if (!title || !message) {
    throw new Error('Enter a notification title and message.');
  }
  if (input.targetType === 'user' && !input.targetUserId?.trim()) {
    throw new Error('Select a target player for personal notification.');
  }
  const cleanUserIds = Array.from(
    new Set(
      (input.targetUserIds || [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 100);
  if (input.targetType === 'users' && cleanUserIds.length === 0) {
    throw new Error('Select at least one player for selected-users notification.');
  }
  if (input.targetType === 'tournament' && !input.targetTournamentId?.trim()) {
    throw new Error('Select a tournament to notify its participants.');
  }

  const safeImageUrl =
    input.imageUrl && /^https:\/\//i.test(input.imageUrl.trim())
      ? input.imageUrl.trim().slice(0, 500)
      : '';
  const safeActionUrl =
    input.actionUrl && (/^https?:\/\//i.test(input.actionUrl.trim()) || input.actionUrl.trim().startsWith('/'))
      ? input.actionUrl.trim().slice(0, 500)
      : '';
  const safeActionLabel = (input.actionLabel || '').trim().slice(0, 40);
  const priority = input.priority === 'urgent' ? 'urgent' : 'normal';
  const targetUrl =
    safeActionUrl || input.url || getDefaultPushDestinationUrl(input.category);

  const path = 'notifications';
  try {
    const ref = doc(collection(db, 'notifications'));
    const payload: Record<string, unknown> = {
      title,
      message,
      category: input.category,
      targetType: input.targetType,
      priority,
      sentByEmail: actor.email.slice(0, 120),
      createdAt: serverTimestamp(),
    };
    if (input.targetType === 'group') {
      payload.targetGroup = input.targetGroup || 'active';
    }
    if (input.targetType === 'user' && input.targetUserId) {
      payload.targetUserId = input.targetUserId.trim().slice(0, 128);
    }
    if (input.targetType === 'users' && cleanUserIds.length > 0) {
      payload.targetUserIds = cleanUserIds;
    }
    if (input.targetType === 'tournament' && input.targetTournamentId) {
      payload.targetTournamentId = input.targetTournamentId.trim().slice(0, 128);
    }
    if (safeImageUrl) payload.imageUrl = safeImageUrl;
    if (safeActionLabel) payload.actionLabel = safeActionLabel;
    if (safeActionUrl) payload.actionUrl = safeActionUrl;
    if (input.scheduledForMs && input.scheduledForMs > 0) {
      payload.scheduledForMs = input.scheduledForMs;
    }

    await setDoc(ref, payload);

    // Mirror directly into per-user inboxNotifications subcollection for targeted users
    const directInboxUids =
      input.targetType === 'user' && input.targetUserId
        ? [input.targetUserId.trim()]
        : input.targetType === 'users'
        ? cleanUserIds
        : [];
    if (directInboxUids.length > 0) {
      const batch = writeBatch(db);
      directInboxUids.slice(0, 200).forEach((uid) => {
        batch.set(doc(db, 'users', uid, 'inboxNotifications', ref.id), {
          notificationId: ref.id,
          userId: uid,
          title,
          message,
          category: input.category,
          priority,
          senderLabel: 'AG BATTLE Official',
          read: false,
          ...(safeImageUrl ? { imageUrl: safeImageUrl } : {}),
          ...(safeActionLabel ? { actionLabel: safeActionLabel } : {}),
          ...(safeActionUrl ? { actionUrl: safeActionUrl } : {}),
          url: targetUrl,
          createdAt: serverTimestamp(),
          createdAtMs: Date.now(),
        });
      });
      await batch.commit().catch(() => {});
    }

    let delivery: {
      sent?: number;
      failed?: number;
      totalTargets?: number;
      scheduled?: boolean;
      errorSummary?: string;
    } | null = null;
    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (idToken) {
      delivery = await sendServerPushNotification(
        {
          notificationId: ref.id,
          title,
          message,
          category: input.category,
          targetType: input.targetType,
          targetGroup: input.targetType === 'group' ? input.targetGroup || 'active' : undefined,
          targetUserId:
            input.targetType === 'user' && input.targetUserId
              ? input.targetUserId.trim().slice(0, 128)
              : undefined,
          targetUserIds: input.targetType === 'users' ? cleanUserIds : undefined,
          targetTournamentId:
            input.targetType === 'tournament' && input.targetTournamentId
              ? input.targetTournamentId.trim().slice(0, 128)
              : undefined,
          priority,
          imageUrl: safeImageUrl || undefined,
          actionLabel: safeActionLabel || undefined,
          actionUrl: safeActionUrl || undefined,
          scheduledForMs:
            input.scheduledForMs && input.scheduledForMs > 0 ? input.scheduledForMs : undefined,
          url: targetUrl,
        },
        idToken
      );
    }

    await writeAdminActivityLog(
      {
        action: 'Sent Push Notification',
        category: 'notification',
        targetType: input.targetType,
        targetId:
          input.targetUserId ||
          input.targetTournamentId ||
          (cleanUserIds.length > 0 ? `${cleanUserIds.length}_users` : '') ||
          input.targetGroup ||
          'all_players',
        targetLabel: title,
        details: `[${input.category}/${priority}] To ${input.targetType}${
          input.targetGroup ? ` (${input.targetGroup})` : ''
        }${input.targetTournamentId ? ` (${input.targetTournamentId})` : ''}: ${message.slice(
          0,
          140
        )}`,
      },
      actor
    );
    return {
      notificationId: ref.id,
      sent: delivery?.sent,
      failed: delivery?.failed,
      totalTargets: delivery?.totalTargets,
      scheduled: delivery?.scheduled,
      errorSummary: delivery?.errorSummary,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAppNotification(
  notif: AppNotification,
  actor: AdminActorMeta
): Promise<void> {
  const path = `notifications/${notif.id}`;
  try {
    await deleteDoc(doc(db, 'notifications', notif.id));
    await writeAdminActivityLog(
      {
        action: 'Deleted Notification',
        category: 'notification',
        targetType: 'notification',
        targetId: notif.id,
        targetLabel: notif.title,
        details: 'Removed push notification from feed',
      },
      actor
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/* ==================== LOGIN COUNT RECONCILIATION & SCREEN RECORDINGS ==================== */

/**
 * Safely reconciles corrupted user `loginCount` values from verified successful `loginLogs`
 * deduplicated by `loginEventId` (or doc ID). Never touches failed/logout/expired log rows.
 */
export async function reconcileUserLoginCounts(
  players: AdminSafeUser[],
  actor: AdminActorMeta
): Promise<{ scanned: number; updated: number }> {
  try {
    const snap = await getDocs(
      query(collection(db, 'loginLogs'), where('status', '==', 'success'))
    );
    const seenEventsByUser = new Map<string, Set<string>>();

    snap.docs.forEach((d) => {
      const data = d.data() as Omit<LoginActivityLog, 'id'>;
      if (!data.userId) return;
      if (data.eventType && data.eventType !== 'login') return;
      const eventKey = (data.loginEventId || d.id || '').trim();
      if (!eventKey) return;
      let set = seenEventsByUser.get(data.userId);
      if (!set) {
        set = new Set<string>();
        seenEventsByUser.set(data.userId, set);
      }
      set.add(eventKey);
    });

    const batch = writeBatch(db);
    let updated = 0;

    players.forEach((p) => {
      if (isOwnerEmail(p.email) && !isOwnerEmail(actor.email)) return;
      const verifiedSet = seenEventsByUser.get(p.uid);
      if (!verifiedSet) return;
      const verifiedCount = verifiedSet.size;
      const currentCount = Number(p.loginCount) || 0;
      if (currentCount !== verifiedCount) {
        batch.update(doc(db, 'users', p.uid), {
          loginCount: verifiedCount,
          updatedAt: serverTimestamp(),
        });
        updated += 1;
      }
    });

    if (updated > 0) {
      await batch.commit();
    }

    await writeAdminActivityLog(
      {
        action: 'Reconciled Login Counts',
        category: 'security',
        targetType: 'users',
        targetId: 'login_reconciliation',
        targetLabel: `${updated} user(s) corrected`,
        details: `Scanned ${snap.size} verified login logs across ${players.length} user(s); updated ${updated} mismatched count(s).`,
      },
      actor
    );

    return { scanned: snap.size, updated };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'users/loginCount');
    return { scanned: 0, updated: 0 };
  }
}

export async function logRecordingAdminAction(
  rec: ScreenRecordingRecord,
  action: 'Played Recording' | 'Downloaded Recording' | 'Deleted Recording',
  actor: AdminActorMeta
): Promise<void> {
  await writeAdminActivityLog(
    {
      action,
      category: 'recordings',
      targetType: 'screen_recording',
      targetId: rec.id,
      targetLabel: `${rec.username} · ${rec.matchTitle || 'Fair-Play'}`,
      details: `${action} (${rec.status}, ${rec.durationSec || 0}s) · User ${rec.userId}${
        rec.matchId ? ` · Match ${rec.matchId}` : ''
      }`,
    },
    actor
  );
}

export async function deleteScreenRecordingRecord(
  rec: ScreenRecordingRecord,
  actor: AdminActorMeta
): Promise<void> {
  const path = `screenRecordings/${rec.id}`;
  try {
    const idToken = (await auth.currentUser?.getIdToken().catch(() => '')) || '';
    await deleteRecordingBinaryAsset(rec, idToken);
    await deleteDoc(doc(db, 'screenRecordings', rec.id));
    await logRecordingAdminAction(rec, 'Deleted Recording', actor);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/* ==================== DUPLICATE DETECTION & CSV EXPORTS ==================== */

export interface SuspiciousClusterMap {
  duplicateFfuidUids: Set<string>;
  duplicateDeviceUids: Set<string>;
}

/**
 * Groups duplicate accounts strictly by Free Fire UID and hardware device signature (NEVER phone number).
 */
export function detectSuspiciousClusters(users: AdminSafeUser[]): SuspiciousClusterMap {
  const byFfuid = new Map<string, string[]>();
  const byDevSig = new Map<string, string[]>();

  users.forEach((u) => {
    const ffuid = (u.ffuid || '').trim();
    if (ffuid.length >= 6) {
      const list = byFfuid.get(ffuid) || [];
      list.push(u.uid);
      byFfuid.set(ffuid, list);
    }
    const sig = (u.deviceSignature || '').trim();
    if (sig && sig !== 'server') {
      const list = byDevSig.get(sig) || [];
      list.push(u.uid);
      byDevSig.set(sig, list);
    }
  });

  const duplicateFfuidUids = new Set<string>();
  byFfuid.forEach((uids) => {
    if (uids.length > 1) uids.forEach((id) => duplicateFfuidUids.add(id));
  });

  const duplicateDeviceUids = new Set<string>();
  byDevSig.forEach((uids) => {
    if (uids.length > 1) uids.forEach((id) => duplicateDeviceUids.add(id));
  });

  return { duplicateFfuidUids, duplicateDeviceUids };
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function triggerCsvDownload(filename: string, headers: string[], rows: unknown[][]): void {
  const csv = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportSafePlayersCsv(players: AdminSafeUser[]): void {
  const headers = [
    'UID',
    'Username',
    'Full Name',
    'IGN',
    'Email',
    'Registered Phone',
    'Auth Method',
    'Free Fire UID',
    'Account Status',
    'Session Status',
    'Verified',
    'Coins',
    'Winning Coins',
    'Total Earned',
    'Total Spent',
    'Matches Played',
    'Tournaments Won',
    'Logins',
    'IP Address',
    'Approx Location',
    'ISP',
    'Device Model',
    'Device OS / Browser',
    'Referral Code',
    'Referred By',
  ];
  const rows = players.map((p) => [
    p.uid,
    p.username || '',
    p.name,
    p.ign,
    p.email,
    p.registeredPhone || p.mobile || '',
    p.authMethod || 'email',
    p.ffuid || '',
    p.accountStatus || (p.banned ? 'banned' : 'active'),
    p.sessionStatus || 'offline',
    p.verified ? 'Yes' : 'No',
    p.coins,
    Math.min(p.coins, Number(p.winningCoins) || 0),
    p.totalCoinsEarned || 0,
    p.totalCoinsSpent || 0,
    p.matchesPlayed || 0,
    p.tournamentsWon || 0,
    p.loginCount || 0,
    p.ipAddress || '',
    [p.geoCity, p.geoState, p.geoCountry].filter((v) => v && v !== 'Unknown').join(', ') ||
      p.approxRegion ||
      '',
    p.isp || '',
    p.deviceModel || '',
    `${p.deviceType || ''} ${p.osName || ''} ${p.browserName || ''}`.trim(),
    p.refCode,
    p.refBy || '',
  ]);
  triggerCsvDownload(`ag-battle-players-${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
}

export function exportTransactionsCsv(payments: PaymentRequest[]): void {
  const headers = [
    'Transaction ID',
    'User ID',
    'Username/IGN',
    'Email',
    'Amount (INR)',
    'UTR / Reference',
    'Status',
    'Processed By',
    'Refund Reason',
    'Created At',
  ];
  const rows = payments.map((p) => [
    p.id,
    p.userId,
    p.userIgn,
    p.userEmail,
    p.amount,
    p.utr,
    p.status,
    p.processedBy || '',
    p.refundReason || '',
    p.createdAt ? p.createdAt.toDate().toISOString() : '',
  ]);
  triggerCsvDownload(
    `ag-battle-payments-${new Date().toISOString().slice(0, 10)}.csv`,
    headers,
    rows
  );
}

export function exportCoinLedgerCsv(txs: CoinTransaction[]): void {
  const headers = [
    'Transaction ID',
    'User ID',
    'Username',
    'Email',
    'Type',
    'Previous Coins',
    'Delta',
    'New Coins',
    'Reason',
    'Admin Email',
    'Timestamp',
  ];
  const rows = txs.map((t) => [
    t.id,
    t.userId,
    t.username,
    t.userEmail,
    t.type,
    t.prevBalance,
    t.delta,
    t.newBalance,
    t.reason,
    t.adminEmail,
    t.createdAt ? t.createdAt.toDate().toISOString() : '',
  ]);
  triggerCsvDownload(
    `ag-battle-coin-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
    headers,
    rows
  );
}

export function exportAdminLogsCsv(logs: AdminActivityLog[]): void {
  const headers = [
    'Log ID',
    'Action',
    'Category',
    'Target Type',
    'Target ID',
    'Target Label',
    'Details',
    'Admin Email',
    'Admin Role',
    'Timestamp',
  ];
  const rows = logs.map((l) => [
    l.id,
    l.action,
    l.category,
    l.targetType,
    l.targetId,
    l.targetLabel,
    l.details,
    l.adminEmail,
    l.adminRole,
    l.createdAt ? l.createdAt.toDate().toISOString() : '',
  ]);
  triggerCsvDownload(
    `ag-battle-admin-logs-${new Date().toISOString().slice(0, 10)}.csv`,
    headers,
    rows
  );
}

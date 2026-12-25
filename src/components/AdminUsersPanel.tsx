import {
  AlertTriangle,
  BadgeCheck,
  Coins,
  Download,
  Eye,
  Search,
  ShieldBan,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { isOwnerEmail } from '../firebase';
import { detectSuspiciousClusters, exportSafePlayersCsv } from '../services/adminManagementService';
import { AccountStatus, AdminSafeUser } from '../types/ag';
import { formatRelativeTimeAgo } from '../utils/imageUtils';

export type UserListFilter =
  | 'all'
  | 'active'
  | 'banned_suspended'
  | 'deactivated_deleted'
  | 'recent'
  | 'online'
  | 'expired_offline'
  | 'high_coins'
  | 'joined_tournaments'
  | 'suspicious_duplicate';

interface AdminUsersPanelProps {
  players: AdminSafeUser[];
  joinedUserIds: Set<string>;
  canModerate: boolean;
  canManageCoins: boolean;
  actorEmail?: string;
  onInspectUser: (u: AdminSafeUser, initialTab?: 'overview' | 'wallet' | 'bans') => void;
  showToast: (msg: string) => void;
}

const ONLINE_WINDOW_MS = 90_000;
const SEVEN_DAYS_MS = 7 * 24 * 3600 * 1000;

export function formatAccountStatusBadge(u: AdminSafeUser): {
  status: AccountStatus;
  label: string;
  classes: string;
} {
  const raw = u.accountStatus || (u.banned ? 'banned' : 'active');
  if (raw === 'deleted') {
    return {
      status: 'deleted',
      label: 'Deleted',
      classes: 'bg-rose-950/80 text-rose-300 border-rose-500/50',
    };
  }
  if (raw === 'deactivated') {
    return {
      status: 'deactivated',
      label: 'Deactivated',
      classes: 'bg-slate-800 text-slate-300 border-slate-600',
    };
  }
  if (raw === 'banned') {
    return {
      status: 'banned',
      label: 'Permanently Banned',
      classes: 'bg-red-500/15 text-red-300 border-red-500/40',
    };
  }
  if (raw === 'suspended') {
    return {
      status: 'suspended',
      label: 'Temporarily Suspended',
      classes: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    };
  }
  if (raw === 'restricted') {
    return {
      status: 'restricted',
      label: 'Restricted',
      classes: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
    };
  }
  return {
    status: 'active',
    label: 'Active',
    classes: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  };
}

export function AdminUsersPanel({
  players,
  joinedUserIds,
  canModerate,
  canManageCoins,
  actorEmail,
  onInspectUser,
  showToast,
}: AdminUsersPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<UserListFilter>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const clusters = useMemo(() => detectSuspiciousClusters(players), [players]);

  const isUserOnline = (u: AdminSafeUser) =>
    !u.banned &&
    u.accountStatus !== 'deactivated' &&
    u.accountStatus !== 'deleted' &&
    (u.sessionStatus === 'online' || !u.sessionStatus) &&
    Boolean(u.lastSeenMs && nowMs - u.lastSeenMs <= ONLINE_WINDOW_MS);

  const isUserSuspicious = (u: AdminSafeUser) =>
    Boolean(u.suspiciousFlag) ||
    clusters.duplicateFfuidUids.has(u.uid) ||
    clusters.duplicateDeviceUids.has(u.uid);

  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return players
      .filter((u) => {
        if (q) {
          const matchesSearch = [
            u.uid,
            u.username,
            u.name,
            u.email,
            u.ffuid,
            u.ign,
            u.registeredPhone,
            u.mobile,
            u.ipAddress,
            u.geoCity,
          ].some((field) => String(field || '').toLowerCase().includes(q));
          if (!matchesSearch) return false;
        }
        const status = u.accountStatus || (u.banned ? 'banned' : 'active');
        if (filter === 'active') return status === 'active' && !u.banned;
        if (filter === 'banned_suspended') {
          return u.banned || status === 'banned' || status === 'suspended' || status === 'restricted';
        }
        if (filter === 'deactivated_deleted') {
          return status === 'deactivated' || status === 'deleted';
        }
        if (filter === 'recent') {
          return Boolean(u.createdAt && nowMs - u.createdAt.toMillis() <= SEVEN_DAYS_MS);
        }
        if (filter === 'online') return isUserOnline(u);
        if (filter === 'expired_offline') return !isUserOnline(u);
        if (filter === 'high_coins') return (u.coins || 0) >= 500;
        if (filter === 'joined_tournaments') {
          return joinedUserIds.has(u.uid) || (u.matchesPlayed || 0) > 0;
        }
        if (filter === 'suspicious_duplicate') return isUserSuspicious(u);
        return true;
      })
      .sort((a, b) => {
        if (filter === 'high_coins') return b.coins - a.coins;
        return (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0);
      });
  }, [players, searchQuery, filter, joinedUserIds, nowMs, clusters]);

  const filterChips: { id: UserListFilter; label: string }[] = [
    { id: 'all', label: `All (${players.length})` },
    { id: 'active', label: 'Active' },
    { id: 'online', label: 'Online Now' },
    { id: 'expired_offline', label: 'Offline / Expired' },
    { id: 'recent', label: 'Recently Registered' },
    { id: 'high_coins', label: 'High Coin Balance' },
    { id: 'joined_tournaments', label: 'Tournament Players' },
    { id: 'banned_suspended', label: 'Banned / Suspended' },
    { id: 'deactivated_deleted', label: 'Deactivated / Deleted' },
    { id: 'suspicious_duplicate', label: 'Suspicious / Duplicates' },
  ];

  return (
    <main className="space-y-4">
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-[#7d8db0] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              className="ag-input pl-10"
              style={{ marginTop: 0 }}
              placeholder="Search UID, @username, name, Gmail/email, phone number, FF UID, or IGN..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <button
            type="button"
            onClick={() => {
              exportSafePlayersCsv(filteredPlayers);
              showToast(`Exported ${filteredPlayers.length} monitored player records`);
            }}
            className="h-10 px-3.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-xs font-extrabold text-white inline-flex items-center gap-2 shrink-0 whitespace-nowrap"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Export Safe CSV ({filteredPlayers.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {filterChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilter(chip.id)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                filter === chip.id
                  ? 'bg-[#1ea1ff] border-[#1ea1ff] text-white'
                  : 'bg-[#081024] border-[#1d315c] text-[#94a3b8] hover:text-white'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <p className="text-[11px] text-[#7d8db0] flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>
            Security Policy: Passwords, payment PINs, and private Gmail inboxes are never readable by administrators.
          </span>
        </p>
      </div>

      {filteredPlayers.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filteredPlayers.map((u) => {
            const statusBadge = formatAccountStatusBadge(u);
            const online = isUserOnline(u);
            const dupFfuid = clusters.duplicateFfuidUids.has(u.uid);
            const dupDevice = clusters.duplicateDeviceUids.has(u.uid);
            const suspicious = isUserSuspicious(u);
            const isProtectedOwner = isOwnerEmail(u.email);
            const canEditThisUser = !isProtectedOwner || isOwnerEmail(actorEmail);

            return (
              <div
                key={u.uid}
                className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex flex-col justify-between gap-3 shadow-sm hover:border-[#2d4a8a] transition-colors"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="relative w-11 h-11 rounded-full bg-[#152447] border border-[#243d75] flex items-center justify-center text-sm font-black text-sky-300 shrink-0 overflow-hidden">
                        {u.photoUrl?.trim() ? (
                          <img
                            src={u.photoUrl.trim()}
                            alt={u.ign}
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          (u.ign || u.name || 'P').slice(0, 2).toUpperCase()
                        )}
                        <span
                          title={online ? 'Online' : 'Offline'}
                          className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-[#0b1530] ${
                            online ? 'bg-emerald-400' : 'bg-slate-500'
                          }`}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-sm font-extrabold text-white truncate">
                            {u.ign || u.name}
                          </h3>
                          {u.verified ? (
                            <BadgeCheck className="w-4 h-4 text-[#38bdf8] shrink-0" />
                          ) : null}
                        </div>
                        <p className="text-[11px] text-[#94a3b8] truncate">
                          {u.name} {u.username ? `· @${u.username}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <span className="text-sm font-black text-[#38bdf8] block">
                        {u.coins} 𝐀𝐆
                      </span>
                      <span className="text-[10.5px] font-bold text-[#facc15]">
                        Win: {Math.min(u.coins, Number(u.winningCoins) || 0)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded border ${statusBadge.classes}`}
                    >
                      {statusBadge.label}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#101c3d] text-[#cbd5e1] border border-[#1d315c]">
                      {online ? 'Online' : 'Offline'}
                    </span>
                    {isProtectedOwner ? (
                      <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/20 text-[#f5b727] border border-amber-500/40">
                        Owner · Protected
                      </span>
                    ) : null}
                    {suspicious && !isProtectedOwner ? (
                      <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/40 inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" />
                        {dupFfuid ? 'Dup FF UID' : dupDevice ? 'Multi-Acct Device' : 'Flagged'}
                      </span>
                    ) : null}
                  </div>

                  <div className="rounded-xl bg-[#070d1f] border border-[#17274d] p-2.5 text-[11px] space-y-1 text-[#94a3b8] font-mono">
                    <div className="truncate text-[#cbd5e1]">{u.email}</div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Phone: {u.registeredPhone || u.mobile || 'Not provided'}</span>
                      <span>Logins: {u.loginCount || 0}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-[#7d8db0]">
                      <span>
                        FF UID: {u.ffuid || 'Not set'} ·{' '}
                        {u.geoCity && u.geoCity !== 'Unknown'
                          ? `${u.geoCity}, ${u.geoCountry || ''}`
                          : u.deviceModel || 'Web'}
                      </span>
                      <span title={u.lastSeenMs ? new Date(u.lastSeenMs).toLocaleString('en-IN') : ''}>
                        {u.lastSeenMs
                          ? `${formatRelativeTimeAgo(u.lastSeenMs, nowMs)} (${new Date(u.lastSeenMs).toLocaleDateString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })})`
                          : 'No activity'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onInspectUser(u, 'overview')}
                    className="flex-1 h-9 px-3 rounded-xl bg-[#162752] hover:bg-[#1e356e] text-xs font-extrabold text-white inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Inspect Profile</span>
                  </button>
                  {canManageCoins && canEditThisUser ? (
                    <button
                      type="button"
                      onClick={() => onInspectUser(u, 'wallet')}
                      className="h-9 px-3 rounded-xl bg-[#f5b727]/15 hover:bg-[#f5b727]/25 border border-[#f5b727]/40 text-xs font-extrabold text-[#f5b727] inline-flex items-center gap-1 transition-colors"
                    >
                      <Coins className="w-3.5 h-3.5" />
                      <span>Coins</span>
                    </button>
                  ) : null}
                  {canModerate && !isProtectedOwner ? (
                    <button
                      type="button"
                      onClick={() => onInspectUser(u, 'bans')}
                      className="h-9 px-3 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-xs font-extrabold text-red-300 inline-flex items-center gap-1 transition-colors"
                    >
                      <ShieldBan className="w-3.5 h-3.5" />
                      <span>{u.banned ? 'Unban' : 'Ban'}</span>
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="ag-card text-center py-8 text-xs text-[#7d8db0]">
          No players match this search or filter.
        </div>
      )}
    </main>
  );
}

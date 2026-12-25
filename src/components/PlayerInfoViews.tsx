import {
  AlertCircle,
  ArrowLeft,
  Bell,
  BellRing,
  CheckCircle2,
  ChevronRight,
  Copy,
  Crown,
  Gamepad2,
  Gift,
  Minus,
  Share2,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Trophy,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_LOGO_URL } from '../firebase';
import {
  DEFAULT_ABOUT_TEXT,
  DEFAULT_FAQ_TEXT,
  DEFAULT_OFFICIAL_ANNOUNCEMENT_BODY,
  DEFAULT_OFFICIAL_ANNOUNCEMENT_TITLE,
  DEFAULT_PRIVACY_POLICY,
  DEFAULT_TERMS_CONDITIONS,
  DEFAULT_TOURNAMENT_RULES,
} from '../services/agBattleService';
import { isNotificationRelevantToUser } from '../services/pushNotificationService';
import {
  AnnouncementItem,
  AppNotification,
  LeaderboardEntry,
  PublicSettings,
  ReferralClaim,
  SupportTicket,
  Tournament,
  UserProfile,
} from '../types/ag';
import { useAppPreferences } from '../utils/i18n';
import { formatFirestoreTime } from '../utils/imageUtils';
import { computePlayerLevel } from '../utils/profileCosmetics';
import { AgCoinIcon } from './AgCoinIcon';
import { AnimatedNumber } from './ArenaEffects';
import { PlayerSupportHub } from './PlayerSupportHub';

/* ==================== 1. SUPPORT CENTER VIEW ==================== */
export function SupportCenterView({
  pubSet,
  profile,
  myTickets = [],
  initialTicketId,
  onClearInitialTicket,
  onBack,
  onCopy,
  showToast,
}: {
  pubSet: PublicSettings;
  profile?: UserProfile;
  myTickets?: SupportTicket[];
  initialTicketId?: string;
  onClearInitialTicket?: () => void;
  onBack: () => void;
  onCopy: (text: string, label: string) => void;
  showToast?: (msg: string) => void;
}) {
  return (
    <PlayerSupportHub
      pubSet={pubSet}
      profile={profile}
      myTickets={myTickets}
      initialTicketId={initialTicketId}
      onClearInitialTicket={onClearInitialTicket}
      onBack={onBack}
      onCopy={onCopy}
      showToast={showToast}
    />
  );
}

/* ==================== 2. REFER & EARN VIEW ==================== */
export function ReferEarnView({
  profile,
  pubSet,
  referralClaims,
  claimCodeInput,
  setClaimCodeInput,
  onApplyReferral,
  onClaimPendingBonuses,
  onCopy,
  onShare,
  onBack,
}: {
  profile: UserProfile;
  pubSet: PublicSettings;
  referralClaims: ReferralClaim[];
  claimCodeInput: string;
  setClaimCodeInput: (v: string) => void;
  onApplyReferral: () => void;
  onClaimPendingBonuses: () => void;
  onCopy: (text: string, label: string) => void;
  onShare: () => void;
  onBack: () => void;
}) {
  const unclaimedReferrals = referralClaims.filter((c) => !c.claimedByReferrer);

  return (
    <div className="pb-8 space-y-4">
      {/* Header Bar */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="w-11 h-11 rounded-full bg-[#131e3d] border border-[#223564] flex items-center justify-center text-white"
          aria-label="Back to Account"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-base font-extrabold text-white">Refer &amp; Earn</h1>
        <div className="w-11" />
      </div>

      {/* Vibrant Purple Hero + Overlapping White Card */}
      <div className="rounded-3xl overflow-hidden bg-[#f8fafc] text-slate-900 shadow-xl">
        <div className="bg-gradient-to-br from-[#6d28d9] via-[#7c3aed] to-[#4f46e5] px-5 pt-7 pb-14 text-center text-white">
          <div className="w-16 h-16 rounded-full bg-white/15 border border-white/25 mx-auto flex items-center justify-center mb-3 shadow-inner">
            <Users className="w-8 h-8 text-amber-300" />
          </div>
          <h2 className="text-xl font-black tracking-wide text-[#facc15] uppercase">
            REFER MORE, EARN MORE
          </h2>
          <p className="text-xs text-violet-100 max-w-xs mx-auto mt-1.5 leading-relaxed">
            Invite your friends and earn {pubSet.refRef} <span className="font-bold">𝐀𝐆</span> coins
            when they join using your code (friends get {pubSet.refUser} 𝐀𝐆 coins!)
          </p>
        </div>

        <div className="px-4 -mt-9 pb-5 space-y-4">
          {/* Code Card */}
          <div className="rounded-2xl bg-white p-5 shadow-md text-center">
            <p className="text-[11px] font-extrabold tracking-widest text-slate-400 uppercase">
              YOUR REFERRAL CODE
            </p>
            <button
              type="button"
              onClick={() => onCopy(profile.refCode, 'Referral code')}
              className="w-full mt-3 py-3.5 px-4 rounded-2xl border-2 border-dashed border-violet-300 bg-violet-50/40 hover:bg-violet-50 transition-colors flex items-center justify-center gap-2.5"
            >
              <span className="font-mono text-2xl font-black tracking-[0.18em] text-slate-900">
                {profile.refCode}
              </span>
              <Copy className="w-4 h-4 text-violet-600" />
            </button>
            <p className="text-xs font-bold text-violet-700 mt-2.5">Tap to copy code</p>
          </div>

          {/* How It Works 3 Steps */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-center gap-3 text-xs font-extrabold tracking-widest text-slate-700">
              <span className="h-px w-8 bg-slate-300" />
              <span>HOW IT WORKS</span>
              <span className="h-px w-8 bg-slate-300" />
            </div>
            <div className="rounded-2xl bg-white p-4 shadow-sm flex items-center justify-between gap-2 text-center">
              <div className="flex-1">
                <div className="w-11 h-11 rounded-full bg-sky-100 text-sky-600 mx-auto flex items-center justify-center">
                  <UserPlus className="w-5 h-5" />
                </div>
                <p className="text-xs font-bold text-slate-800 mt-1.5">Register</p>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
              <div className="flex-1">
                <div className="w-11 h-11 rounded-full bg-violet-100 text-violet-600 mx-auto flex items-center justify-center">
                  <Gamepad2 className="w-5 h-5" />
                </div>
                <p className="text-xs font-bold text-slate-800 mt-1.5">Join Match</p>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
              <div className="flex-1">
                <div className="w-11 h-11 rounded-full bg-amber-100 text-amber-600 mx-auto flex items-center justify-center">
                  <Gift className="w-5 h-5" />
                </div>
                <p className="text-xs font-bold text-slate-800 mt-1.5">Rewards</p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onShare}
            className="w-full h-12 rounded-2xl bg-gradient-to-r from-[#5b21b6] to-[#6d28d9] hover:from-[#4c1d95] hover:to-[#5b21b6] text-sm font-extrabold text-white shadow-md flex items-center justify-center gap-2 transition-all"
          >
            <Share2 className="w-4 h-4" />
            <span>REFER NOW</span>
          </button>

          <p className="text-[11px] text-slate-500 text-center">
            * You&apos;ll receive your bonus once your friend registers with your referral code.
          </p>
        </div>
      </div>

      {/* Preserved Stats, Unclaimed Bonuses & Apply Friend Code */}
      <div className="ag-stats">
        <div className="ag-stat">
          <b>{referralClaims.length}</b>
          <small>Friends joined</small>
        </div>
        <div className="ag-stat">
          <b className="inline-flex items-center justify-center gap-1.5">
            <AgCoinIcon size="xs" />
            {referralClaims.length * pubSet.refRef}
          </b>
          <small>𝐀𝐆 Coins earned</small>
        </div>
      </div>

      {unclaimedReferrals.length > 0 ? (
        <div className="ag-card">
          <p className="text-[13px] text-[#e9eefb] mb-2">
            You have {unclaimedReferrals.length} unclaimed referral bonus(es) worth{' '}
            <b className="text-[#38bdf8]">{unclaimedReferrals.length * pubSet.refRef} 𝐀𝐆 coins</b>.
          </p>
          <button type="button" className="ag-btn ok" onClick={onClaimPendingBonuses}>
            Claim Referral Coins
          </button>
        </div>
      ) : null}

      <div className="ag-card">
        <h2 className="ag-h2">Have a friend&apos;s code?</h2>
        {profile.refBy ? (
          <p className="text-[12.5px] text-[#7d8db0]">
            Referral code already applied (<span className="font-mono">{profile.refBy}</span>).
          </p>
        ) : (
          <>
            <p className="text-[12.5px] text-[#7d8db0] mb-1">
              Enter a friend&apos;s code and get {pubSet.refUser} 𝐀𝐆 coins.
            </p>
            <input
              type="text"
              className="ag-input font-mono uppercase"
              value={claimCodeInput}
              onChange={(e) => setClaimCodeInput(e.target.value.toUpperCase())}
              placeholder="Referral code"
            />
            <button type="button" className="ag-btn" onClick={onApplyReferral}>
              Apply
            </button>
          </>
        )}
      </div>

      {/* Referral Progress & History */}
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-white">Referral Milestone Progress</h2>
          <span className="text-xs font-bold text-amber-300 tabular-nums">
            {referralClaims.length} / {Math.max(5, Math.ceil((referralClaims.length + 1) / 5) * 5)}
          </span>
        </div>
        <div className="h-2 rounded-full bg-[#152447] overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#22c55e] via-[#38bdf8] to-[#7c3aed] transition-all duration-500"
            style={{
              width: `${Math.min(
                100,
                (referralClaims.length / Math.max(5, Math.ceil((referralClaims.length + 1) / 5) * 5)) * 100
              )}%`,
            }}
          />
        </div>
        {referralClaims.length > 0 ? (
          <div className="space-y-2 pt-1 max-h-56 overflow-y-auto">
            {referralClaims.slice(0, 20).map((rc) => (
              <div
                key={rc.id}
                className="rounded-xl border border-[#1a2d54] bg-[#081024] px-3 py-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate font-mono">
                    Ref #{rc.claimerUid.slice(0, 8)}
                  </p>
                  <p className="text-[11px] text-[#8ea6cf]">
                    {rc.createdAt ? formatFirestoreTime(rc.createdAt) : 'Verified signup'}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-xs font-extrabold text-[#facc15] tabular-nums block">
                    +{rc.referrerBonus} AG
                  </span>
                  <span
                    className={`text-[10px] font-bold uppercase ${
                      rc.claimedByReferrer ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {rc.claimedByReferrer ? 'Credited' : 'Pending'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[#8ea6cf]">
            No referrals yet. Share your code above to start earning referral bonuses.
          </p>
        )}
      </div>
    </div>
  );
}

/* ==================== 3. LEADERBOARD PODIUM VIEW ==================== */
const LB_PREV_RANKS_KEY = 'ag_lb_prev_ranks_v1';

export function LeaderboardView({
  leaderboard,
  tournaments = [],
  currentUserUid,
  onBack,
}: {
  leaderboard: LeaderboardEntry[];
  tournaments?: Tournament[];
  currentUserUid?: string;
  onBack: () => void;
}) {
  const { t } = useAppPreferences();
  const [period, setPeriod] = useState<'fulltime' | 'weekly' | 'monthly' | 'tournament'>('fulltime');
  const [selectedTournamentId, setSelectedTournamentId] = useState<string>('');
  const [topLimit, setTopLimit] = useState<10 | 50 | 100>(50);
  const [visibleCount, setVisibleCount] = useState<number>(15);
  const [selectedPlayer, setSelectedPlayer] = useState<(LeaderboardEntry & { rank: number }) | null>(null);
  const [prevRanks, setPrevRanks] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(LB_PREV_RANKS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  });

  const ranked = useMemo(() => {
    const now = Date.now();
    const filtered = leaderboard.filter((row) => {
      if (period === 'fulltime') return true;
      if (period === 'tournament') {
        if (!selectedTournamentId) return true;
        const tObj = tournaments.find((x) => x.id === selectedTournamentId);
        if (!tObj) return true;
        // Match real recent activity within tournament window when per-tournament rows aren't split
        const createdMs = tObj.createdAt?.toMillis?.() || 0;
        const updatedMs = row.updatedAt?.toMillis?.() || 0;
        return updatedMs > 0 && createdMs > 0 ? updatedMs >= createdMs - 86_400_000 : true;
      }
      if (!row.updatedAt) return false;
      const ms = row.updatedAt.toMillis();
      const diffDays = (now - ms) / (1000 * 60 * 60 * 24);
      return period === 'weekly' ? diffDays <= 7 : diffDays <= 30;
    });
    return [...filtered]
      .sort(
        (a, b) =>
          b.rewardsEarned - a.rewardsEarned ||
          b.totalKills - a.totalKills ||
          b.matchesPlayed - a.matchesPlayed
      )
      .slice(0, topLimit);
  }, [leaderboard, period, selectedTournamentId, tournaments, topLimit]);

  // Persist rank snapshot cleanly for real rank-movement indicators
  useEffect(() => {
    if (period !== 'fulltime' || leaderboard.length === 0) return;
    const sorted = [...leaderboard].sort(
      (a, b) =>
        b.rewardsEarned - a.rewardsEarned ||
        b.totalKills - a.totalKills ||
        b.matchesPlayed - a.matchesPlayed
    );
    const nextMap: Record<string, number> = {};
    sorted.slice(0, 100).forEach((entry, idx) => {
      nextMap[entry.uid] = idx + 1;
    });
    try {
      const existing = localStorage.getItem(LB_PREV_RANKS_KEY);
      if (!existing) {
        localStorage.setItem(LB_PREV_RANKS_KEY, JSON.stringify(nextMap));
        setPrevRanks(nextMap);
      } else {
        localStorage.setItem(LB_PREV_RANKS_KEY, JSON.stringify(nextMap));
      }
    } catch {
      // Ignore storage errors
    }
  }, [leaderboard, period]);

  const getMovementBadge = (uid: string, currentRank: number) => {
    const oldRank = prevRanks[uid];
    if (!oldRank || oldRank === currentRank) {
      return (
        <span className="inline-flex items-center text-[10px] font-bold text-slate-400" title="No rank change">
          <Minus className="w-3 h-3" />
        </span>
      );
    }
    const delta = oldRank - currentRank;
    if (delta > 0) {
      return (
        <span
          className="inline-flex items-center gap-0.5 text-[10px] font-extrabold text-emerald-500"
          title={`Up ${delta} ranks`}
        >
          <TrendingUp className="w-3 h-3" />
          {delta}
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center gap-0.5 text-[10px] font-extrabold text-rose-500"
        title={`Down ${Math.abs(delta)} ranks`}
      >
        <TrendingDown className="w-3 h-3" />
        {Math.abs(delta)}
      </span>
    );
  };

  const top1 = ranked[0];
  const top2 = ranked[1];
  const top3 = ranked[2];
  const rest = ranked.slice(3, Math.max(3, visibleCount));
  const hasMoreRows = ranked.length > Math.max(3, visibleCount);

  return (
    <div className="pb-8 space-y-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="w-11 h-11 rounded-full bg-white dark:bg-[#131e3d] border border-slate-200 dark:border-[#223564] flex items-center justify-center text-slate-800 dark:text-white shadow-sm dark:shadow-none"
          aria-label="Back to Account"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="text-center">
          <h1 className="text-lg font-black tracking-wide text-slate-900 dark:text-white uppercase">
            {t('lb.title')}
          </h1>
          <p className="text-xs text-slate-500 dark:text-[#94a3b8]">
            {t('lb.subtitle')}
          </p>
        </div>
        <div className="w-11" />
      </div>

      {/* Period Toggle Pills */}
      <div className="grid grid-cols-4 p-1 rounded-2xl bg-slate-200/80 dark:bg-[#111e3e] border border-slate-300/70 dark:border-[#1d315c] gap-1">
        {(
          [
            { id: 'fulltime', label: t('lb.overall') },
            { id: 'weekly', label: t('lb.weekly') },
            { id: 'monthly', label: t('lb.monthly') },
            { id: 'tournament', label: t('lb.tournament') },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setPeriod(tab.id);
              setVisibleCount(15);
            }}
            className={`h-9 rounded-xl text-[11px] font-bold transition-all px-1 truncate ${
              period === tab.id
                ? 'bg-gradient-to-r from-[#2563eb] to-[#7c3aed] text-white shadow'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Top Limit Selector + Tournament Picker */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 bg-white dark:bg-[#0e1936] border border-slate-200 dark:border-[#1f3466] rounded-xl p-1">
          {([10, 50, 100] as const).map((lim) => (
            <button
              key={lim}
              type="button"
              onClick={() => {
                setTopLimit(lim);
                setVisibleCount(Math.min(lim, 20));
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                topLimit === lim
                  ? 'bg-[#2563eb] text-white'
                  : 'text-slate-600 dark:text-[#9cb2d8] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Top {lim}
            </button>
          ))}
        </div>

        {period === 'tournament' && tournaments.length > 0 && (
          <select
            value={selectedTournamentId}
            onChange={(e) => setSelectedTournamentId(e.target.value)}
            className="h-9 rounded-xl border border-slate-200 dark:border-[#1f3466] bg-white dark:bg-[#0e1936] text-xs font-semibold text-slate-800 dark:text-white px-2.5 max-w-[210px] outline-none"
          >
            <option value="">All Tournaments</option>
            {tournaments.slice(0, 30).map((tr) => (
              <option key={tr.id} value={tr.id}>
                {tr.title}
              </option>
            ))}
          </select>
        )}
      </div>

      {ranked.length === 0 ? (
        <div className="rounded-3xl border border-slate-200 dark:border-[#1d315c] bg-white dark:bg-[#0b1530] text-slate-700 dark:text-[#cbd5e1] p-8 text-center space-y-1.5">
          <Trophy className="w-8 h-8 text-slate-400 dark:text-[#5c76a8] mx-auto" />
          <p className="text-sm font-bold">{t('lb.empty')}</p>
        </div>
      ) : (
        <div className="rounded-3xl overflow-hidden bg-slate-100 dark:bg-[#091226] border border-slate-200 dark:border-[#1c2e59] shadow-xl dark:shadow-none">
          {/* Top Backdrop behind Podium */}
          <div className="bg-gradient-to-br from-[#1e3a8a] via-[#1d4ed8] to-[#0b1530] px-4 pt-2 pb-16" />

          <div className="px-4 -mt-14 pb-5 space-y-4">
            {/* Top 3 Podium */}
            <div className="rounded-3xl bg-white dark:bg-[#0f1c3d] border border-slate-200/80 dark:border-[#22396a] text-slate-900 dark:text-white p-5 shadow-md">
              <div className="grid grid-cols-3 items-end gap-2 text-center pt-2">
                {/* Rank 2 */}
                <button
                  type="button"
                  disabled={!top2}
                  onClick={() => top2 && setSelectedPlayer({ ...top2, rank: 2 })}
                  className="flex flex-col items-center disabled:opacity-60"
                >
                  {top2 ? (
                    <>
                      <div className="relative mb-2">
                        <div className="w-16 h-16 rounded-full bg-slate-200 dark:bg-slate-700 border-[3px] border-slate-400 flex items-center justify-center text-lg font-black text-slate-700 dark:text-white">
                          {(top2.ign || 'P').slice(0, 2).toUpperCase()}
                        </div>
                        <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-slate-400 text-white text-xs font-black flex items-center justify-center shadow">
                          2
                        </span>
                      </div>
                      <p className="text-xs font-extrabold truncate max-w-full px-1">
                        {top2.ign}
                      </p>
                      <p className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 dark:text-[#9cb2d8] mt-0.5 tabular-nums">
                        <AgCoinIcon size="xs" />
                        {top2.rewardsEarned} 𝐀𝐆
                      </p>
                      {getMovementBadge(top2.uid, 2)}
                    </>
                  ) : (
                    <span className="text-xs text-slate-400">—</span>
                  )}
                </button>

                {/* Rank 1 */}
                <button
                  type="button"
                  disabled={!top1}
                  onClick={() => top1 && setSelectedPlayer({ ...top1, rank: 1 })}
                  className="flex flex-col items-center pb-2"
                >
                  {top1 ? (
                    <>
                      <div className="relative mb-2">
                        <Crown className="w-5 h-5 text-[#facc15] mx-auto mb-0.5 drop-shadow-[0_0_8px_rgba(250,204,21,0.65)]" />
                        <div className="w-20 h-20 rounded-full bg-amber-100 dark:bg-amber-900/50 border-4 border-[#facc15] flex items-center justify-center text-xl font-black text-amber-900 dark:text-amber-200 shadow-[0_0_24px_rgba(250,204,21,0.35)]">
                          {(top1.ign || 'P').slice(0, 2).toUpperCase()}
                        </div>
                        <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-7 h-7 rounded-full bg-[#facc15] text-slate-950 text-xs font-black flex items-center justify-center shadow">
                          1
                        </span>
                      </div>
                      <p className="text-sm font-black truncate max-w-full px-1">
                        {top1.ign}
                      </p>
                      <p className="inline-flex items-center gap-1 text-xs font-extrabold text-amber-600 dark:text-[#facc15] mt-0.5 tabular-nums">
                        <AgCoinIcon size="xs" />
                        <AnimatedNumber value={top1.rewardsEarned} suffix=" AG" />
                      </p>
                      {getMovementBadge(top1.uid, 1)}
                    </>
                  ) : null}
                </button>

                {/* Rank 3 */}
                <button
                  type="button"
                  disabled={!top3}
                  onClick={() => top3 && setSelectedPlayer({ ...top3, rank: 3 })}
                  className="flex flex-col items-center disabled:opacity-60"
                >
                  {top3 ? (
                    <>
                      <div className="relative mb-2">
                        <div className="w-16 h-16 rounded-full bg-amber-100/70 dark:bg-amber-950/60 border-[3px] border-amber-700 flex items-center justify-center text-lg font-black text-amber-900 dark:text-amber-300">
                          {(top3.ign || 'P').slice(0, 2).toUpperCase()}
                        </div>
                        <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-amber-700 text-white text-xs font-black flex items-center justify-center shadow">
                          3
                        </span>
                      </div>
                      <p className="text-xs font-extrabold truncate max-w-full px-1">
                        {top3.ign}
                      </p>
                      <p className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-400 mt-0.5 tabular-nums">
                        <AgCoinIcon size="xs" />
                        {top3.rewardsEarned} 𝐀𝐆
                      </p>
                      {getMovementBadge(top3.uid, 3)}
                    </>
                  ) : (
                    <span className="text-xs text-slate-400">—</span>
                  )}
                </button>
              </div>
            </div>

            {rest.length > 0 ? (
              <div className="space-y-2">
                <div className="rounded-xl bg-slate-200 dark:bg-[#101d3e] px-4 py-2 flex items-center justify-between text-[11px] font-extrabold tracking-wider text-slate-600 dark:text-[#8ea6cf] uppercase">
                  <div className="flex items-center gap-5">
                    <span>RANK</span>
                    <span>PLAYER</span>
                  </div>
                  <span>EARNING</span>
                </div>
                {rest.map((row, idx) => {
                  const rankNum = idx + 4;
                  const isMe = Boolean(currentUserUid && row.uid === currentUserUid);
                  return (
                    <button
                      key={row.uid}
                      type="button"
                      onClick={() => setSelectedPlayer({ ...row, rank: rankNum })}
                      className={`w-full rounded-2xl px-3.5 py-3 flex items-center justify-between gap-3 text-left shadow-sm dark:shadow-none transition-colors ${
                        isMe
                          ? 'bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-400/60 text-slate-900 dark:text-white'
                          : 'bg-white dark:bg-[#0e1a36] border border-slate-200/80 dark:border-[#1d315c] text-slate-900 dark:text-white hover:border-[#2f6bff]/60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="flex flex-col items-center w-8 shrink-0">
                          <span className="text-xs font-black tabular-nums text-slate-800 dark:text-white">
                            #{rankNum}
                          </span>
                          {getMovementBadge(row.uid, rankNum)}
                        </div>
                        <div className="w-9 h-9 rounded-full bg-slate-200 dark:bg-[#172852] text-slate-700 dark:text-[#b8cbf0] font-extrabold text-xs flex items-center justify-center shrink-0">
                          {(row.ign || 'P').slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold truncate">
                            {row.ign} {isMe ? '(You)' : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-[#8ba2cc] tabular-nums">
                            {row.matchesPlayed} matches · {row.totalKills} kills
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-amber-600 dark:text-[#facc15] shrink-0 tabular-nums">
                        <AgCoinIcon size="xs" />
                        {row.rewardsEarned} 𝐀𝐆
                      </span>
                    </button>
                  );
                })}
                {hasMoreRows && (
                  <button
                    type="button"
                    onClick={() => setVisibleCount((c) => c + 15)}
                    className="w-full h-10 rounded-xl border border-slate-300 dark:border-[#243968] bg-white dark:bg-[#0e1a36] text-xs font-bold text-slate-700 dark:text-[#bcd0f2]"
                  >
                    {t('common.loadMore')} ({ranked.length - visibleCount})
                  </button>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Read-Only Player Profile Summary Modal */}
      {selectedPlayer ? (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedPlayer(null);
          }}
        >
          <div className="w-full max-w-xs rounded-3xl border border-slate-200 dark:border-[#243d75] bg-white dark:bg-[#0b1530] text-slate-900 dark:text-white p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-full bg-[#2563eb]/15 border-2 border-[#2563eb] flex items-center justify-center text-base font-black text-[#1d4ed8] dark:text-[#93b9ff] shrink-0">
                  {(selectedPlayer.ign || 'P').slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="text-base font-extrabold truncate">{selectedPlayer.ign}</p>
                  <p className="text-xs font-bold text-amber-600 dark:text-[#facc15]">
                    Rank #{selectedPlayer.rank} · Lv.{computePlayerLevel(selectedPlayer).level}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPlayer(null)}
                className="w-8 h-8 rounded-full bg-slate-100 dark:bg-[#132248] flex items-center justify-center text-slate-500 dark:text-slate-300"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-slate-50 dark:bg-[#081024] border border-slate-200 dark:border-[#1c2e59] p-2.5">
                <b className="block text-base font-black tabular-nums">{selectedPlayer.matchesPlayed}</b>
                <small className="text-[10px] text-slate-500 dark:text-[#8ea6cf]">Matches</small>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#081024] border border-slate-200 dark:border-[#1c2e59] p-2.5">
                <b className="block text-base font-black tabular-nums">{selectedPlayer.totalKills}</b>
                <small className="text-[10px] text-slate-500 dark:text-[#8ea6cf]">Kills</small>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#081024] border border-slate-200 dark:border-[#1c2e59] p-2.5">
                <b className="block text-base font-black text-amber-600 dark:text-[#facc15] tabular-nums">
                  {selectedPlayer.rewardsEarned}
                </b>
                <small className="text-[10px] text-slate-500 dark:text-[#8ea6cf]">AG Won</small>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ==================== 4. ANNOUNCEMENT & NOTIFICATIONS INBOX VIEW ==================== */
export function AnnouncementsView({
  announcements,
  notifications = [],
  profile,
  hasAnyRegistration = false,
  pushPermission = 'default',
  onEnablePush,
  onTestPush,
  pubSet,
  onBack,
}: {
  announcements: AnnouncementItem[];
  notifications?: AppNotification[];
  profile?: UserProfile;
  hasAnyRegistration?: boolean;
  pushPermission?: NotificationPermission | 'unsupported';
  onEnablePush?: () => void;
  onTestPush?: () => void;
  pubSet: PublicSettings;
  onBack: () => void;
}) {
  const [selected, setSelected] = useState<{
    id: string;
    title: string;
    category: string;
    body: string;
    timeLabel: string;
  } | null>(null);

  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;

  const relevantNotifs = useMemo(() => {
    if (!profile) return notifications;
    return notifications.filter((n) => isNotificationRelevantToUser(n, profile, hasAnyRegistration));
  }, [notifications, profile, hasAnyRegistration]);

  const items = useMemo(() => {
    const rows = announcements
      .filter((a) => a.active)
      .map((a) => {
        const isLegacyShortOfficial =
          a.id === 'official_rules' &&
          (a.body === DEFAULT_TOURNAMENT_RULES || a.body.includes('PBO ESPORTS'));
        return {
          id: a.id,
          title: isLegacyShortOfficial ? DEFAULT_OFFICIAL_ANNOUNCEMENT_TITLE : a.title,
          category: a.category || 'ANNOUNCEMENT',
          body: isLegacyShortOfficial ? DEFAULT_OFFICIAL_ANNOUNCEMENT_BODY : a.body,
          timeLabel: formatFirestoreTime(a.createdAt || a.updatedAt),
        };
      });

    if (!rows.some((r) => r.id === 'official_rules')) {
      rows.push({
        id: 'official_rules',
        title: DEFAULT_OFFICIAL_ANNOUNCEMENT_TITLE,
        category: 'ANNOUNCEMENT',
        body: DEFAULT_OFFICIAL_ANNOUNCEMENT_BODY,
        timeLabel: 'Official',
      });
    }

    if (pubSet.announcement?.trim()) {
      rows.unshift({
        id: 'banner_notice',
        title: `${pubSet.appName || '𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄'} LIVE NOTICE`,
        category: 'ANNOUNCEMENT',
        body: pubSet.announcement.trim(),
        timeLabel: formatFirestoreTime(pubSet.updatedAt),
      });
    }
    return rows;
  }, [announcements, pubSet.announcement, pubSet.appName, pubSet.updatedAt]);

  if (selected) {
    return (
      <div className="pb-8 space-y-4">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setSelected(null)}
            className="w-11 h-11 rounded-full bg-[#131e3d] border border-[#223564] flex items-center justify-center text-white"
            aria-label="Back to Announcements"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-xs font-extrabold tracking-widest text-cyan-400 uppercase">
            {selected.category}
          </span>
          <button
            type="button"
            onClick={() => setSelected(null)}
            className="w-11 h-11 rounded-full bg-[#131e3d] border border-[#223564] flex items-center justify-center text-slate-300"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <article className="rounded-3xl border border-[#23355c] bg-[#14203b] p-5 shadow-xl space-y-4">
          <div className="space-y-1 border-b border-[#23355c] pb-3">
            <span className="text-[11px] font-extrabold tracking-widest text-cyan-400 uppercase block">
              {selected.category}
            </span>
            <h2 className="text-lg font-black text-white leading-snug">{selected.title}</h2>
            <p className="text-xs text-[#94a3b8]">{selected.timeLabel}</p>
          </div>

          <div className="text-[13.5px] text-slate-100 whitespace-pre-line leading-relaxed tracking-[0.01em] font-medium">
            {selected.body}
          </div>
        </article>
      </div>
    );
  }

  return (
    <div className="pb-8 space-y-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="w-11 h-11 rounded-full bg-[#131e3d] border border-[#223564] flex items-center justify-center text-white"
          aria-label="Back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-base font-extrabold text-white">Notifications &amp; Rules</h1>
        <div className="w-11" />
      </div>

      {/* Device OS Push Alert Toggle Card */}
      <div className="rounded-2xl border border-[#243a6b] bg-[#101c3d] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              pushPermission === 'granted'
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/20 text-amber-300'
            }`}
          >
            {pushPermission === 'granted' ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : (
              <BellRing className="w-5 h-5" />
            )}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-white">Match &amp; Room Alerts</p>
            <p className="text-xs text-[#94a3b8]">
              {pushPermission === 'granted'
                ? 'Active — alerts appear in your phone notification tray & lock screen even when AG BATTLE is closed'
                : pushPermission === 'denied'
                ? 'Blocked by browser/Android: tap Site Settings (lock icon in address bar) → Permissions → Notifications → Allow'
                : 'Allow notifications to receive match reminders, Room ID drops, prizes & wallet alerts'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {pushPermission === 'default' && onEnablePush ? (
            <button
              type="button"
              onClick={onEnablePush}
              className="h-9 px-3.5 rounded-xl bg-[#1ea1ff] hover:bg-[#1486db] text-xs font-extrabold text-white"
            >
              Enable Match Alerts
            </button>
          ) : null}
          {pushPermission === 'granted' && onTestPush ? (
            <button
              type="button"
              onClick={onTestPush}
              className="h-9 px-3.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-xs font-extrabold text-emerald-300"
            >
              Test OS Alert
            </button>
          ) : null}
        </div>
      </div>

      {/* Targeted Push Notifications */}
      {relevantNotifs.length > 0 ? (
        <div className="space-y-2.5">
          <p className="text-[11px] font-extrabold tracking-widest text-amber-300 uppercase px-1 flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5" />
            Live Match Alerts ({relevantNotifs.length})
          </p>
          {relevantNotifs.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() =>
                setSelected({
                  id: n.id,
                  title: n.title,
                  category: n.category.toUpperCase(),
                  body: n.message,
                  timeLabel: n.scheduledForMs
                    ? new Date(n.scheduledForMs).toLocaleString()
                    : formatFirestoreTime(n.createdAt),
                })
              }
              className="w-full text-left rounded-[20px] bg-[#f4f6fa] text-slate-900 p-3.5 shadow-md flex items-start gap-3 hover:bg-white transition-colors"
            >
              <img
                src={logoSrc}
                alt={pubSet.appName}
                className="w-10 h-10 rounded-xl object-cover border border-slate-200 bg-slate-900 shrink-0 mt-0.5"
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-[13.5px] font-extrabold text-slate-950 leading-snug">
                    {n.title}
                  </h2>
                  <span className="text-[10.5px] font-semibold text-slate-500 shrink-0">
                    {n.scheduledForMs
                      ? new Date(n.scheduledForMs).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : formatFirestoreTime(n.createdAt)}
                  </span>
                </div>
                <p className="text-xs text-slate-700 whitespace-pre-line leading-snug mt-0.5">
                  {n.message}
                </p>
              </div>
            </button>
          ))}
        </div>
      ) : null}

      {/* Official Announcements & Rules */}
      <div className="space-y-2.5">
        <p className="text-[11px] font-extrabold tracking-widest text-cyan-400 uppercase px-1">
          Official Announcements &amp; Rules
        </p>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSelected(item)}
            className="w-full text-left rounded-2xl border border-[#23355c] bg-[#14203b] hover:bg-[#19284a] p-4 flex items-center justify-between gap-3 transition-colors shadow"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <span className="w-10 h-10 rounded-full bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
                <AlertCircle className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-black text-white uppercase tracking-wide truncate">
                  {item.title}
                </h2>
                <p className="text-[11px] font-bold tracking-wider text-cyan-400 uppercase mt-0.5 truncate">
                  {item.category}
                  <span className="text-[#94a3b8] font-medium ml-1.5">• {item.timeLabel}</span>
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        ))}
      </div>
    </div>
  );
}

/* ==================== 5. FULL-SCREEN ABOUT / FAQ / PRIVACY / TERMS VIEW ==================== */
export function LegalDocumentView({
  mode,
  pubSet,
  onBack,
}: {
  mode: 'about' | 'faq' | 'privacy' | 'terms';
  pubSet: PublicSettings;
  onBack: () => void;
}) {
  const title =
    mode === 'about'
      ? `About ${pubSet.appName || 'AG BATTLE'}`
      : mode === 'faq'
      ? 'Frequently Asked Questions'
      : mode === 'privacy'
      ? 'Privacy Policy'
      : 'Terms & Conditions';

  const rawBody =
    mode === 'about'
      ? pubSet.aboutText || DEFAULT_ABOUT_TEXT
      : mode === 'faq'
      ? pubSet.faqText || DEFAULT_FAQ_TEXT
      : mode === 'privacy'
      ? pubSet.privacyText || DEFAULT_PRIVACY_POLICY
      : pubSet.termsText || DEFAULT_TERMS_CONDITIONS;

  const blocks = useMemo(() => {
    return rawBody
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);
  }, [rawBody]);

  return (
    <div className="pb-8 space-y-4">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="w-11 h-11 rounded-full bg-[#131e3d] border border-[#223564] flex items-center justify-center text-white shrink-0"
          aria-label="Back to Account"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-lg font-extrabold text-white">{title}</h1>
      </div>

      <div className="rounded-3xl border border-[#1d315c] bg-[#0b1530] p-5 space-y-4">
        {blocks.map((block, index) => {
          const lines = block.split('\n');
          const firstLine = lines[0];
          const restLines = lines.slice(1).join('\n');
          const looksLikeSingleHeading =
            lines.length === 1 &&
            firstLine.length <= 56 &&
            !firstLine.endsWith('.') &&
            !firstLine.startsWith('-');
          const looksLikeHeading =
            looksLikeSingleHeading ||
            /^\d+\./.test(firstLine) ||
            firstLine.startsWith('Privacy Policy') ||
            firstLine.startsWith('Terms & Conditions') ||
            firstLine.startsWith('About AG BATTLE');

          return (
            <div key={`${index}_${firstLine.slice(0, 14)}`} className="space-y-1.5">
              {looksLikeHeading ? (
                <>
                  <h2
                    className={`font-extrabold leading-snug ${
                      looksLikeSingleHeading && !/^\d+\./.test(firstLine)
                        ? 'text-base text-[#38bdf8] pt-1'
                        : 'text-sm text-white'
                    }`}
                  >
                    {firstLine}
                  </h2>
                  {restLines ? (
                    <p className="text-xs text-[#cbd5e1] whitespace-pre-line leading-relaxed">
                      {restLines}
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="text-xs text-[#cbd5e1] whitespace-pre-line leading-relaxed">
                  {block}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

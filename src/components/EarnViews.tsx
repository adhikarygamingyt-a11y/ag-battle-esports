import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronRight,
  Clock,
  Flame,
  Gamepad2,
  Gift,
  HelpCircle,
  Info,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Trophy,
  UserCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_LOGO_URL } from '../firebase';
import { AnimatedAgCoinBalance } from './AgCoinAnimatedBalance';
import { AgCoinIcon } from './AgCoinIcon';
import { RewardCelebrationOverlay } from './ArenaEffects';
import { AdMobBannerSlot, AdMobNativeCard } from './AdMobPlacements';
import {
  claimDailyCheckInReward,
  claimDailyLoginReward,
  claimDailyMissionReward,
  claimJoinMatchTask,
  claimPlayGameTask,
  claimWatchAdReward,
  claimWatchAdsBonusTask,
  clearPendingAdMobReward,
  computeDailyStreakState,
  DailyMissionKind,
  enqueuePendingAdMobReward,
  getEscalatingStreakSchedule,
  getTodayKey,
  getYesterdayKey,
  hasDailyMissionActivityDone,
  isPlayerProfileMissionComplete,
  parseSpinSlices,
  performSpinAndWin,
  reconcilePendingAdMobRewards,
} from '../services/agBattleService';
import { PublicSettings, ReferralClaim, RewardLog, UserProfile } from '../types/ag';
import {
  ADMOB_REWARDED_ONLY_MODE,
  checkRewardedAdReady,
  formatFriendlyAdError,
  preloadRewardedAd,
  retryPendingAdMobVerifications,
  RewardVerificationDeferredError,
  watchVerifiedAdMobRewardedAd,
} from '../utils/admobBridge';
import { isCapacitorNative } from '../utils/capacitorBridge';
import { formatFirestoreTime } from '../utils/imageUtils';

function toFriendlyError(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback;
  try {
    const parsed = JSON.parse(err.message) as { error?: string };
    if (parsed.error) return parsed.error;
  } catch {
    // Plain error string
  }
  return formatFriendlyAdError(err, fallback);
}

export type EarnSubView = 'hub' | 'daily' | 'spin' | 'watch';

interface EarnViewsProps {
  profile: UserProfile;
  pubSet: PublicSettings;
  rewardLogs: RewardLog[];
  referralClaims?: ReferralClaim[];
  pendingRewardsCoins?: number;
  subView: EarnSubView;
  setSubView: (view: EarnSubView) => void;
  onOpenMatches: () => void;
  onOpenWallet: () => void;
  onOpenProfile?: () => void;
  onOpenAnnouncements?: () => void;
  onOpenRefer?: () => void;
  showToast: (msg: string) => void;
  suppressAds?: boolean;
}

export function EarnViews({
  profile,
  pubSet,
  rewardLogs,
  referralClaims = [],
  pendingRewardsCoins = 0,
  subView,
  setSubView,
  onOpenMatches,
  onOpenWallet,
  onOpenProfile,
  onOpenAnnouncements,
  onOpenRefer,
  showToast,
  suppressAds = false,
}: EarnViewsProps) {
  const today = getTodayKey();
  const yesterday = getYesterdayKey();
  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;

  const dailyLoginCoins = Math.max(0, Math.min(500, Number(pubSet.dailyLoginCoins ?? 5)));
  const dailyCheckInCoins = Math.max(0, Math.min(500, Number(pubSet.dailyCheckInCoins ?? 5)));
  const streakSchedule = getEscalatingStreakSchedule(dailyLoginCoins);
  const streakCycleTotal = streakSchedule.reduce((sum, v) => sum + v, 0);
  const watchAdCoins = Math.max(
    0,
    Math.min(500, Number(pubSet.admobRewardedCoins ?? pubSet.watchAdCoins ?? 10))
  );
  const rewardedInterstitialCoins = Math.max(
    0,
    Math.min(500, Number(pubSet.admobRewardedInterstitialCoins ?? 15))
  );
  const watchAdsLimit = Math.max(1, Math.min(50, Number(pubSet.watchAdsDailyLimit ?? 6)));
  const watchAdBonusCoins = Math.max(0, Math.min(1000, Number(pubSet.watchAdBonusCoins ?? 30)));
  const joinTaskCoins = Math.max(0, Math.min(500, Number(pubSet.joinTaskCoins ?? 10)));
  const playTaskCoins = Math.max(0, Math.min(500, Number(pubSet.playTaskCoins ?? 15)));
  const spinsLimit = Math.max(1, Math.min(50, Number(pubSet.spinsDailyLimit ?? 3)));
  const isNativeAndroid = isCapacitorNative();
  const spinSlices = parseSpinSlices(pubSet.spinSlicesCsv);
  const maxSpinCoin = Math.max(
    0,
    ...spinSlices.map((s) => (s.isDouble ? 0 : s.coins * 2))
  );
  const possibleRewardValues = Array.from(
    new Set(spinSlices.filter((s) => !s.isDouble).map((s) => s.coins))
  ).sort((a, b) => a - b);

  const adsToday = profile.lastAdDate === today ? profile.adsWatchedToday || 0 : 0;
  const spinsToday = profile.lastSpinDate === today ? profile.spinsUsedToday || 0 : 0;
  const spinsLeft = Math.max(0, spinsLimit - spinsToday);

  const streakState = computeDailyStreakState(
    profile.lastDailyLoginDate,
    profile.dailyStreak,
    today,
    yesterday
  );
  const dailyLoginClaimed = streakState.claimedToday;
  const dailyCheckInClaimed = profile.lastCheckInDate === today;
  const adsBonusClaimed = profile.adsBonusClaimDate === today;
  const joinTaskClaimed = profile.joinTaskClaimDate === today;
  const playTaskClaimed = profile.playTaskClaimDate === today;

  // Daily mission coin configuration (Admin-customizable via PublicSettings)
  const missionProfileCoins = Math.max(0, Math.min(500, Number(pubSet.missionProfileCoins ?? 10)));
  const missionTourCoins = Math.max(0, Math.min(500, Number(pubSet.missionTourCoins ?? 5)));
  const missionAnnCoins = Math.max(0, Math.min(500, Number(pubSet.missionAnnCoins ?? 5)));
  const missionReferralCoins = Math.max(0, Math.min(500, Number(pubSet.missionReferralCoins ?? 15)));

  const missionProfileDone = isPlayerProfileMissionComplete(profile);
  const missionTourDone = hasDailyMissionActivityDone(profile.uid, 'tournaments', today);
  const missionAnnDone = hasDailyMissionActivityDone(profile.uid, 'announcements', today);
  const missionReferralDone = referralClaims.length >= 1;

  const hasClaimedMission = (kind: DailyMissionKind) =>
    rewardLogs.some((log) => log.type === kind && log.dayKey === today);
  const missionProfileClaimed = hasClaimedMission('mission_profile');
  const missionTourClaimed = hasClaimedMission('mission_tournaments');
  const missionAnnClaimed = hasClaimedMission('mission_announcements');
  const missionReferralClaimed = hasClaimedMission('mission_referral');

  const spinHistoryLogs = rewardLogs.filter((l) => l.type === 'spin_win').slice(0, 8);
  const totalEarnedRewards = Math.max(
    0,
    Number(profile.totalCoinsEarned ?? profile.rewardsEarned ?? 0)
  );
  const redeemableCoins = Math.max(0, Number(profile.winningCoins ?? 0));

  const currentStreak = profile.dailyStreak || 0;
  const displayStreakDay = streakState.nextDay;
  const todayStreakReward = streakSchedule[displayStreakDay - 1] ?? dailyLoginCoins;
  const tomorrowStreakDay = displayStreakDay >= 7 ? 1 : displayStreakDay + 1;
  const tomorrowStreakReward = streakSchedule[tomorrowStreakDay - 1] ?? dailyLoginCoins;

  const [busyAction, setBusyAction] = useState(false);
  const [celebration, setCelebration] = useState<{ key: number; amount: number; label: string }>({
    key: 0,
    amount: 0,
    label: '',
  });
  const triggerCelebration = (amount: number, label: string) =>
    setCelebration((prev) => ({ key: prev.key + 1, amount, label }));

  // Spin Wheel animation state
  const [wheelRotation, setWheelRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [spinRulesOpen, setSpinRulesOpen] = useState(false);
  const [lastSpinBanner, setLastSpinBanner] = useState<string | null>(null);

  // Watch Ad modal/progress state
  const [adLoadingFormat, setAdLoadingFormat] = useState<'rewarded' | 'rewarded_interstitial' | null>(null);
  const [adReadyState, setAdReadyState] = useState<'idle' | 'loading' | 'ready' | 'error' | 'success'>('idle');
  const [adStatusMessage, setAdStatusMessage] = useState('');
  const [lastEarnedCoins, setLastEarnedCoins] = useState<number>(0);
  const [watchHistoryOpen, setWatchHistoryOpen] = useState(false);
  const [learnMoreOpen, setLearnMoreOpen] = useState(false);
  const spinTimerRef = useRef<number | null>(null);
  const watchInFlightRef = useRef(false);
  const preloadedWatchUidRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
        spinTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    const syncPending = async () => {
      const recovered = await retryPendingAdMobVerifications(profile.uid);
      if (active && recovered.length > 0) {
        for (const item of recovered) {
          enqueuePendingAdMobReward(profile.uid, {
            nonce: item.nonce,
            format: 'watch_ad',
            amount: item.coinsApproved || watchAdCoins,
            dailyLimit: watchAdsLimit,
            verifiedAtMs: Date.now(),
          });
        }
      }
      const credited = await reconcilePendingAdMobRewards(profile.uid, adsToday, watchAdsLimit);
      if (active && credited > 0) {
        showToast(`+${credited} pending 𝐀𝐆 Coins credited to your wallet!`);
      }
    };
    void syncPending();
    const onOnline = () => {
      void syncPending();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnline);
    }
    return () => {
      active = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
      }
    };
  }, [profile.uid, adsToday, watchAdsLimit, watchAdCoins, showToast]);

  const runPreloadRewarded = async (force = false) => {
    if (!isNativeAndroid || pubSet.admobEnabled === false || pubSet.admobRewardedEnabled === false) {
      return;
    }
    if (adsToday >= watchAdsLimit || watchInFlightRef.current) return;
    if (force) {
      setAdReadyState('loading');
      setAdStatusMessage('');
    }
    const status = await checkRewardedAdReady();
    if (status.ready) {
      setAdReadyState('ready');
      setAdStatusMessage('');
      return;
    }
    if (force) {
      const loaded = await preloadRewardedAd(pubSet, profile.uid, 'rewarded', { force: true });
      if (loaded) {
        setAdReadyState('ready');
        setAdStatusMessage('');
      } else {
        setAdReadyState('error');
        setAdStatusMessage('NO AD AVAILABLE RIGHT NOW. PLEASE TRY AGAIN SHORTLY.');
      }
      return;
    }
    const loaded = await preloadRewardedAd(pubSet, profile.uid, 'rewarded');
    if (loaded) {
      setAdReadyState((prev) => (prev === 'success' ? prev : 'ready'));
    }
  };

  useEffect(() => {
    if (subView !== 'watch' || !isNativeAndroid) return;
    const key = `${profile.uid}:${pubSet.admobRewardedUnitId || ''}`;
    if (preloadedWatchUidRef.current === key) return;
    preloadedWatchUidRef.current = key;
    void runPreloadRewarded(false);
    // Intentionally preload once per watch-view session to prevent request spam
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subView, isNativeAndroid, profile.uid, pubSet.admobRewardedUnitId]);

  const handleStartWatchAd = async (format: 'rewarded' | 'rewarded_interstitial' = 'rewarded') => {
    if (watchInFlightRef.current || busyAction || adLoadingFormat) return;
    if (adsToday >= watchAdsLimit) {
      showToast(`Daily limit of ${watchAdsLimit} ads reached. Come back tomorrow!`);
      return;
    }
    const rewardAmount = format === 'rewarded_interstitial' ? rewardedInterstitialCoins : watchAdCoins;
    const claimFormat = format === 'rewarded_interstitial' ? 'rewarded_interstitial' : 'watch_ad';
    watchInFlightRef.current = true;
    setAdLoadingFormat(format);
    setAdReadyState('loading');
    setAdStatusMessage('');
    setBusyAction(true);
    try {
      const verified = await watchVerifiedAdMobRewardedAd(
        pubSet,
        profile.uid,
        format,
        rewardAmount
      );
      const approvedCoins = verified.coinsApproved || rewardAmount;
      enqueuePendingAdMobReward(profile.uid, {
        nonce: verified.nonce,
        format: claimFormat,
        amount: approvedCoins,
        dailyLimit: watchAdsLimit,
        verifiedAtMs: Date.now(),
      });
      const earned = await claimWatchAdReward(
        profile.uid,
        adsToday,
        approvedCoins,
        watchAdsLimit,
        claimFormat
      );
      clearPendingAdMobReward(profile.uid, verified.nonce);
      setLastEarnedCoins(earned);
      setAdReadyState('success');
      setAdStatusMessage(`+${earned} AG COINS ADDED SUCCESSFULLY!`);
      showToast(`+${earned} 𝐀𝐆 Coins verified and added to your wallet!`);
      if (isNativeAndroid && adsToday + 1 < watchAdsLimit) {
        void preloadRewardedAd(pubSet, profile.uid, 'rewarded').then((loaded) => {
          if (loaded) {
            setAdReadyState((prev) => (prev === 'error' ? 'ready' : prev));
          }
        });
      }
    } catch (err) {
      if (err instanceof RewardVerificationDeferredError) {
        setAdReadyState('error');
        setAdStatusMessage(err.message);
        showToast(err.message);
      } else {
        const friendly = toFriendlyError(err, 'Could not verify AdMob reward');
        const lower = friendly.toLowerCase();
        const isUnavailable =
          lower.includes('no rewarded ad') ||
          lower.includes('no fill') ||
          lower.includes('publisher data not found') ||
          lower.includes('could not load') ||
          lower.includes('unavailable');
        setAdReadyState('error');
        setAdStatusMessage(
          isUnavailable
            ? 'NO AD AVAILABLE RIGHT NOW. PLEASE TRY AGAIN SHORTLY.'
            : friendly
        );
        showToast(friendly);
      }
    } finally {
      watchInFlightRef.current = false;
      setAdLoadingFormat(null);
      setBusyAction(false);
    }
  };

  const handleDailyLoginClaim = async () => {
    if (dailyLoginClaimed || busyAction) return;
    setBusyAction(true);
    try {
      const amt = await claimDailyLoginReward(profile.uid, currentStreak, dailyLoginCoins);
      triggerCelebration(amt, `Day ${displayStreakDay} Streak`);
      showToast(`Day ${displayStreakDay} Streak claimed! +${amt} 𝐀𝐆 Coins`);
    } catch (err) {
      showToast(toFriendlyError(err, 'Could not claim Daily Streak'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleCheckInClaim = async () => {
    if (dailyCheckInClaimed || busyAction) return;
    setBusyAction(true);
    try {
      const amt = await claimDailyCheckInReward(profile.uid, dailyCheckInCoins);
      triggerCelebration(amt, 'Daily Check-In');
      showToast(`Daily Check-in claimed! +${amt} coins`);
    } catch (err) {
      showToast(toFriendlyError(err, 'Could not claim Check-in'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleMissionClaim = async (kind: DailyMissionKind, rewardCoins: number, label: string) => {
    if (busyAction || hasClaimedMission(kind)) return;
    setBusyAction(true);
    try {
      const amt = await claimDailyMissionReward({
        uid: profile.uid,
        kind,
        rewardCoins,
        label,
      });
      triggerCelebration(amt, label);
      showToast(`${label} claimed! +${amt} AG Coins`);
    } catch (err) {
      showToast(toFriendlyError(err, 'Could not claim mission reward'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleWatchBonusClaim = async () => {
    if (adsBonusClaimed || busyAction) return;
    if (adsToday < watchAdsLimit) {
      setSubView('watch');
      return;
    }
    setBusyAction(true);
    try {
      const amt = await claimWatchAdsBonusTask(
        profile.uid,
        adsToday,
        watchAdBonusCoins,
        watchAdsLimit
      );
      showToast(`Watch Ads Task complete! +${amt} coins`);
    } catch (err) {
      showToast(toFriendlyError(err, 'Could not claim task'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleJoinTask = async () => {
    if (joinTaskClaimed || busyAction) return;
    if ((profile.matchesPlayed || 0) < 1) {
      onOpenMatches();
      return;
    }
    setBusyAction(true);
    try {
      const amt = await claimJoinMatchTask(profile.uid, joinTaskCoins);
      showToast(`Join Match bonus claimed! +${amt} coins`);
    } catch (err) {
      showToast(toFriendlyError(err, 'Could not claim task'));
    } finally {
      setBusyAction(false);
    }
  };

  const handlePlayTask = async () => {
    if (playTaskClaimed || busyAction) return;
    if ((profile.matchesPlayed || 0) < 1) {
      onOpenMatches();
      return;
    }
    setBusyAction(true);
    try {
      const amt = await claimPlayGameTask(profile.uid, playTaskCoins);
      showToast(`Play Game bonus claimed! +${amt} coins`);
    } catch (err) {
      showToast(toFriendlyError(err, 'Could not claim task'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleSpin = async () => {
    if (spinning || busyAction) return;
    if (spinsLeft <= 0) {
      return showToast('No free spins left today. Come back tomorrow!');
    }
    setSpinning(true);
    setBusyAction(true);
    setLastSpinBanner(null);
    try {
      const outcome = await performSpinAndWin(
        profile,
        spinsToday,
        spinsLimit,
        pubSet.spinSlicesCsv
      );
      const sliceAngle = 360 / spinSlices.length;
      const sliceCenter = outcome.sliceIndex * sliceAngle;
      // Rotate clockwise several full turns and land sliceCenter at top (0deg)
      const baseTurns = Math.ceil(wheelRotation / 360) * 360 + 1800;
      const targetDeg = baseTurns + (360 - sliceCenter);
      setWheelRotation(targetDeg);

      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
      }
      spinTimerRef.current = window.setTimeout(() => {
        spinTimerRef.current = null;
        setSpinning(false);
        setBusyAction(false);
        if (outcome.activatedDouble) {
          const msg = '2X Boost Activated! Your next winning spin earns double coins.';
          setLastSpinBanner(msg);
          triggerCelebration(0, 'Spin & Win · 2X Boost');
          showToast(msg);
        } else if (outcome.awardedCoins > 0) {
          const msg = `You won +${outcome.awardedCoins} coins!`;
          setLastSpinBanner(msg);
          triggerCelebration(outcome.awardedCoins, 'Spin & Win');
          showToast(msg);
        } else {
          const msg = 'No coins this spin — try another spin!';
          setLastSpinBanner(msg);
          showToast(msg);
        }
      }, 3400);
    } catch (err) {
      setSpinning(false);
      setBusyAction(false);
      showToast(toFriendlyError(err, 'Could not spin wheel'));
    }
  };

  const renderDailyStreakCard = () => {
    const streakDays = [1, 2, 3, 4, 5, 6, 7];
    const isFreshCycleStart = !dailyLoginClaimed && streakState.nextDay === 1;
    const completedCount = isFreshCycleStart ? 0 : streakState.activeStreak;
    return (
      <div className="rounded-2xl border border-[#21407a] bg-gradient-to-br from-[#0e1b3b] to-[#0a1229] p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Flame className="w-5 h-5 text-amber-400 shrink-0" />
              <h2 className="text-base font-extrabold text-white tracking-tight">
                Daily Check-In Streak
              </h2>
            </div>
            <p className="text-xs text-[#94a3b8] mt-1 tabular-nums">
              Day {completedCount} of 7 · {streakCycleTotal} AG Coins per 7-day cycle
            </p>
            {streakState.streakBroken ? (
              <p className="text-[11px] font-medium text-amber-300 mt-1">
                Missed a day — streak reset to Day 1. Claim today to rebuild.
              </p>
            ) : !dailyLoginClaimed && streakState.activeStreak === 7 ? (
              <p className="text-[11px] font-medium text-emerald-300 mt-1">
                7-day streak completed. Claim Day 1 to start your next bonus cycle.
              </p>
            ) : null}
          </div>
          <div className="text-right shrink-0">
            <span className="text-xl font-extrabold text-[#f5b727] tabular-nums leading-none block">
              +{todayStreakReward}
            </span>
            <span className="text-[11px] text-[#94a3b8] font-medium">
              {dailyLoginClaimed ? 'Claimed' : 'Today'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1.5">
          {streakDays.map((day) => {
            const rewardVal = streakSchedule[day - 1] ?? dailyLoginCoins;
            const isCompleted = isFreshCycleStart ? false : day <= streakState.activeStreak;
            const isToday = day === displayStreakDay;
            const isGrandDay = day === 7;
            return (
              <div key={day} className="flex flex-col items-center gap-1 min-w-0">
                <div
                  className={`w-full rounded-xl border py-2 px-0.5 flex flex-col items-center justify-center gap-1 transition-colors ${
                    isToday && !dailyLoginClaimed
                      ? 'border-[#f5b727] bg-[#f5b727]/15 text-[#f5b727]'
                      : isCompleted
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                      : isGrandDay
                      ? 'border-amber-500/35 bg-[#111b3b] text-amber-200'
                      : 'border-[#1d315c] bg-[#091229] text-slate-400'
                  }`}
                >
                  {isCompleted ? (
                    <span className="w-5 h-5 rounded-full bg-emerald-500/25 flex items-center justify-center text-emerald-300">
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </span>
                  ) : (
                    <AgCoinIcon size="xs" />
                  )}
                  <span className="text-[11px] font-extrabold tabular-nums leading-none">
                    +{rewardVal}
                  </span>
                </div>
                <span
                  className={`text-[10px] font-semibold leading-tight truncate ${
                    isToday
                      ? 'text-[#f5b727]'
                      : isGrandDay
                      ? 'text-amber-300'
                      : 'text-[#7c8eb2]'
                  }`}
                >
                  {isGrandDay ? 'Day 7' : `Day ${day}`}
                </span>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          disabled={dailyLoginClaimed || busyAction}
          onClick={handleDailyLoginClaim}
          className={`w-full min-h-[44px] py-2.5 px-4 rounded-xl text-xs font-extrabold tracking-wide transition-colors disabled:opacity-65 ${
            dailyLoginClaimed
              ? 'bg-[#122042] border border-[#22396e] text-slate-200'
              : 'bg-gradient-to-r from-[#facc15] to-[#f59e0b] hover:from-[#fde047] hover:to-[#f59e0b] text-slate-950 shadow-[0_8px_20px_rgba(245,183,39,0.25)]'
          }`}
        >
          {dailyLoginClaimed
            ? `Claimed Today · Come back tomorrow for +${tomorrowStreakReward} AG`
            : `Claim Day ${displayStreakDay} (+${todayStreakReward} AG Coins)`}
        </button>
      </div>
    );
  };

  if (subView === 'daily' && pubSet.dailyTasksEnabled !== false) {
    const matchesJoined = profile.matchesPlayed || 0;

    return (
      <div className="space-y-4 pb-6">
        {/* Subpage Top Bar */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setSubView('hub')}
            className="w-11 h-11 rounded-xl bg-[#101c3b] border border-[#1d3366] flex items-center justify-center text-white hover:bg-[#162752]"
            aria-label="Back to Earn"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={onOpenWallet}
            className="flex items-center gap-2 rounded-full bg-[#101c3b] border border-[#22396e] px-3.5 h-10"
          >
            <AgCoinIcon size="xs" />
            <AnimatedAgCoinBalance
              value={profile.coins}
              particleAnchor="right"
              className="font-bold text-white"
            />
            <span className="w-6 h-6 rounded-full bg-[#f5b727] text-slate-950 flex items-center justify-center">
              <Plus className="w-3.5 h-3.5 stroke-[3]" />
            </span>
          </button>
        </div>

        <div>
          <h1 className="text-[28px] font-extrabold text-white tracking-tight">
            Daily <span className="text-[#f5b727]">Tasks</span>
          </h1>
          <p className="text-sm text-[#94a3b8]">Complete daily tasks and earn coins!</p>
        </div>

        {/* Daily Login Streak Card */}
        {renderDailyStreakCard()}

        {/* Task List */}
        <div>
          <h2 className="text-lg font-bold text-white">Daily Tasks</h2>
          <p className="text-xs text-[#94a3b8] mb-3">
            Complete tasks and earn instant rewards
          </p>

          <div className="space-y-3">
            {/* Watch Video Ads Task */}
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 flex items-center justify-center shrink-0 text-white">
                <Play className="w-5 h-5 fill-current" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-white">Watch Video Ads</h3>
                <p className="text-xs text-[#94a3b8]">Watch {watchAdsLimit} video ads daily</p>
                <div className="mt-2 h-1.5 rounded-full bg-[#152447] overflow-hidden">
                  <div
                    className="h-full bg-indigo-500 rounded-full"
                    style={{ width: `${Math.min(100, (adsToday / watchAdsLimit) * 100)}%` }}
                  />
                </div>
              </div>
              <div className="text-right shrink-0 space-y-1">
                <div className="flex items-center justify-end gap-2">
                  <span className="text-sm font-extrabold text-[#f5b727]">
                    +{watchAdBonusCoins}
                  </span>
                  <span className="text-[11px] text-[#94a3b8] tabular-nums">
                    {adsToday}/{watchAdsLimit}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={adsBonusClaimed || busyAction}
                  onClick={handleWatchBonusClaim}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white disabled:opacity-50"
                >
                  {adsBonusClaimed
                    ? 'Claimed'
                    : adsToday >= watchAdsLimit
                    ? 'Claim'
                    : 'Watch Ads'}
                </button>
              </div>
            </div>

            {/* Daily Check-in Task */}
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-emerald-600 flex items-center justify-center shrink-0 text-white">
                <Calendar className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-white">Daily Check-in</h3>
                <p className="text-xs text-[#94a3b8]">Open the app daily</p>
                <div className="mt-2 h-1.5 rounded-full bg-[#152447] overflow-hidden">
                  <div className="h-full bg-emerald-400 rounded-full w-full" />
                </div>
              </div>
              <div className="text-right shrink-0 space-y-1">
                <div className="flex items-center justify-end gap-2">
                  <span className="text-sm font-extrabold text-[#f5b727]">
                    +{dailyCheckInCoins}
                  </span>
                  <span className="text-[11px] text-[#94a3b8] tabular-nums">1/1</span>
                </div>
                <button
                  type="button"
                  disabled={dailyCheckInClaimed || busyAction}
                  onClick={handleCheckInClaim}
                  className="px-4 py-2 rounded-xl bg-[#f5b727] hover:bg-[#e5a818] text-xs font-extrabold text-slate-950 disabled:opacity-50"
                >
                  {dailyCheckInClaimed ? 'Claimed' : 'Claim'}
                </button>
              </div>
            </div>

            {/* Join a Match Task */}
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-orange-500 flex items-center justify-center shrink-0 text-white">
                <Users className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-white">Join a Match</h3>
                <p className="text-xs text-[#94a3b8]">Join a tournament match</p>
                <div className="mt-2 h-1.5 rounded-full bg-[#152447] overflow-hidden">
                  <div
                    className="h-full bg-orange-400 rounded-full"
                    style={{ width: `${Math.min(100, (matchesJoined / 8) * 100)}%` }}
                  />
                </div>
              </div>
              <div className="text-right shrink-0 space-y-1">
                <div className="flex items-center justify-end gap-2">
                  <span className="text-sm font-extrabold text-[#f5b727]">+{joinTaskCoins}</span>
                  <span className="text-[11px] text-[#94a3b8] tabular-nums">
                    {Math.min(8, matchesJoined)}/8
                  </span>
                </div>
                <button
                  type="button"
                  disabled={joinTaskClaimed || busyAction}
                  onClick={handleJoinTask}
                  className="px-3.5 py-2 rounded-xl bg-[#1a6eff] hover:bg-[#155ce0] text-xs font-bold text-white disabled:opacity-50"
                >
                  {joinTaskClaimed ? 'Claimed' : matchesJoined >= 1 ? 'Claim' : 'Join Now'}
                </button>
              </div>
            </div>

            {/* Play a Game Task */}
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-[#f5b727] flex items-center justify-center shrink-0 text-slate-950">
                <Gamepad2 className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-white">Play a Game</h3>
                <p className="text-xs text-[#94a3b8]">Compete in arena matches</p>
                <div className="mt-2 h-1.5 rounded-full bg-[#152447] overflow-hidden">
                  <div
                    className="h-full bg-[#f5b727] rounded-full"
                    style={{ width: `${Math.min(100, (matchesJoined / 10) * 100)}%` }}
                  />
                </div>
              </div>
              <div className="text-right shrink-0 space-y-1">
                <div className="flex items-center justify-end gap-2">
                  <span className="text-sm font-extrabold text-[#f5b727]">+{playTaskCoins}</span>
                  <span className="text-[11px] text-[#94a3b8] tabular-nums">
                    {Math.min(10, matchesJoined)}/10
                  </span>
                </div>
                <button
                  type="button"
                  disabled={playTaskClaimed || busyAction}
                  onClick={handlePlayTask}
                  className="px-3.5 py-2 rounded-xl bg-[#1a6eff] hover:bg-[#155ce0] text-xs font-bold text-white disabled:opacity-50"
                >
                  {playTaskClaimed ? 'Claimed' : matchesJoined >= 1 ? 'Claim' : 'Play Now'}
                </button>
              </div>
            </div>

            {/* Extra Daily Arena Missions */}
            <div className="pt-2">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-extrabold text-white flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-emerald-400" />
                  <span>Arena Missions</span>
                </h3>
                <span className="text-[11px] font-bold text-[#94a3b8] tabular-nums">
                  {[
                    missionProfileClaimed,
                    missionTourClaimed,
                    missionAnnClaimed,
                    missionReferralClaimed,
                  ].filter(Boolean).length}
                  /4 claimed
                </span>
              </div>
              <div className="space-y-3">
                {/* Complete Profile Mission */}
                <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-xl bg-sky-500/20 text-sky-300 flex items-center justify-center shrink-0">
                    <UserCheck className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-bold text-white">Complete Player Profile</h4>
                    <p className="text-xs text-[#94a3b8]">Add IGN, Free Fire UID &amp; bio/mobile</p>
                    <div className="mt-2 h-1.5 rounded-full bg-[#152447] overflow-hidden">
                      <div
                        className="h-full bg-sky-400 rounded-full transition-all"
                        style={{ width: missionProfileDone ? '100%' : '45%' }}
                      />
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <span className="text-sm font-extrabold text-[#f5b727] block tabular-nums">
                      +{missionProfileCoins}
                    </span>
                    <button
                      type="button"
                      disabled={missionProfileClaimed || busyAction}
                      onClick={() =>
                        missionProfileDone
                          ? void handleMissionClaim('mission_profile', missionProfileCoins, 'Complete Profile Mission')
                          : onOpenProfile?.()
                      }
                      className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-bold text-white disabled:opacity-50"
                    >
                      {missionProfileClaimed ? 'Claimed' : missionProfileDone ? 'Claim' : 'Edit'}
                    </button>
                  </div>
                </div>

                {/* Visit Tournaments Mission */}
                <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center shrink-0">
                    <Trophy className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-bold text-white">Explore Tournaments</h4>
                    <p className="text-xs text-[#94a3b8]">Visit the Tournaments arena today</p>
                    <div className="mt-2 h-1.5 rounded-full bg-[#152447] overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 rounded-full transition-all"
                        style={{ width: missionTourDone ? '100%' : '0%' }}
                      />
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <span className="text-sm font-extrabold text-[#f5b727] block tabular-nums">
                      +{missionTourCoins}
                    </span>
                    <button
                      type="button"
                      disabled={missionTourClaimed || busyAction}
                      onClick={() =>
                        missionTourDone
                          ? void handleMissionClaim('mission_tournaments', missionTourCoins, 'Explore Tournaments Mission')
                          : onOpenMatches()
                      }
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white disabled:opacity-50"
                    >
                      {missionTourClaimed ? 'Claimed' : missionTourDone ? 'Claim' : 'Visit'}
                    </button>
                  </div>
                </div>

                {/* Read Gaming Announcements Mission */}
                <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-xl bg-purple-500/20 text-purple-300 flex items-center justify-center shrink-0">
                    <Info className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-bold text-white">Read Gaming News</h4>
                    <p className="text-xs text-[#94a3b8]">Check announcements &amp; patch notices</p>
                    <div className="mt-2 h-1.5 rounded-full bg-[#152447] overflow-hidden">
                      <div
                        className="h-full bg-purple-400 rounded-full transition-all"
                        style={{ width: missionAnnDone ? '100%' : '0%' }}
                      />
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <span className="text-sm font-extrabold text-[#f5b727] block tabular-nums">
                      +{missionAnnCoins}
                    </span>
                    <button
                      type="button"
                      disabled={missionAnnClaimed || busyAction}
                      onClick={() =>
                        missionAnnDone
                          ? void handleMissionClaim('mission_announcements', missionAnnCoins, 'Read Gaming News Mission')
                          : onOpenAnnouncements?.()
                      }
                      className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-xs font-bold text-white disabled:opacity-50"
                    >
                      {missionAnnClaimed ? 'Claimed' : missionAnnDone ? 'Claim' : 'Read'}
                    </button>
                  </div>
                </div>

                {/* Referral Activity Mission */}
                <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
                    <Users className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-bold text-white">Invite a Teammate</h4>
                    <p className="text-xs text-[#94a3b8]">
                      Have at least 1 verified referral signup ({referralClaims.length}/1)
                    </p>
                    <div className="mt-2 h-1.5 rounded-full bg-[#152447] overflow-hidden">
                      <div
                        className="h-full bg-amber-400 rounded-full transition-all"
                        style={{ width: missionReferralDone ? '100%' : '0%' }}
                      />
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <span className="text-sm font-extrabold text-[#f5b727] block tabular-nums">
                      +{missionReferralCoins}
                    </span>
                    <button
                      type="button"
                      disabled={missionReferralClaimed || busyAction}
                      onClick={() =>
                        missionReferralDone
                          ? void handleMissionClaim('mission_referral', missionReferralCoins, 'Referral Activity Bonus')
                          : onOpenRefer?.()
                      }
                      className="px-3.5 py-2 rounded-xl bg-[#f5b727] hover:bg-[#e5a818] text-xs font-extrabold text-slate-950 disabled:opacity-50"
                    >
                      {missionReferralClaimed ? 'Claimed' : missionReferralDone ? 'Claim' : 'Invite'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <RewardCelebrationOverlay
          amount={celebration.key > 0 ? celebration.amount : null}
          label={celebration.label}
          triggerKey={celebration.key}
        />
      </div>
    );
  }

  if (subView === 'spin' && pubSet.spinEnabled !== false) {
    const sliceDeg = 360 / spinSlices.length;
    return (
      <div className="space-y-4 pb-6">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setSubView('hub')}
            className="w-11 h-11 rounded-xl bg-[#101c3b] border border-[#1d3366] flex items-center justify-center text-white"
            aria-label="Back to Earn"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={onOpenWallet}
            className="flex items-center gap-2 rounded-full bg-[#101c3b] border border-[#22396e] px-3.5 h-10"
          >
            <AgCoinIcon size="xs" />
            <AnimatedAgCoinBalance
              value={profile.coins}
              particleAnchor="right"
              className="font-bold text-white"
            />
            <span className="w-6 h-6 rounded-full bg-[#f5b727] text-slate-950 flex items-center justify-center">
              <Plus className="w-3.5 h-3.5 stroke-[3]" />
            </span>
          </button>
        </div>

        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-[28px] font-extrabold text-white tracking-tight">
              Spin &amp; <span className="text-[#f5b727]">Win</span>
            </h1>
            <p className="text-xs text-[#94a3b8]">Spin the wheel and win exciting rewards!</p>
          </div>
          <button
            type="button"
            onClick={() => setSpinRulesOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-[#243966] bg-[#101c3b] px-3.5 h-10 text-xs font-bold text-white"
          >
            <HelpCircle className="w-4 h-4 text-rose-400" />
            <span>Rules</span>
          </button>
        </div>

        {profile.spinDoubleActive ? (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-200 text-center">
            2X Reward Multiplier Active for your next spin!
          </div>
        ) : null}

        {/* Interactive Wheel */}
        <div className="relative flex flex-col items-center justify-center py-2">
          {/* Top Pointer Triangle */}
          <div
            className="w-0 h-0 border-l-[12px] border-l-transparent border-r-[12px] border-r-transparent border-t-[20px] border-t-rose-500 z-20 -mb-2 drop-shadow-md"
            aria-hidden="true"
          />

          <div className="relative w-[300px] h-[300px] sm:w-[320px] sm:h-[320px] rounded-full p-2.5 bg-gradient-to-b from-[#d49e2a] to-[#9b6e13] shadow-[0_14px_40px_rgba(0,0,0,0.6)]">
            <svg
              viewBox="-110 -110 220 220"
              className="w-full h-full rounded-full"
              style={{
                transform: `rotate(${wheelRotation}deg)`,
                transition: spinning ? 'transform 3.3s cubic-bezier(0.16, 1, 0.3, 1)' : 'none',
              }}
            >
              {spinSlices.map((slice, i) => {
                const startDeg = i * sliceDeg - sliceDeg / 2 - 90;
                const endDeg = startDeg + sliceDeg;
                const rad1 = (startDeg * Math.PI) / 180;
                const rad2 = (endDeg * Math.PI) / 180;
                const r = 104;
                const x1 = r * Math.cos(rad1);
                const y1 = r * Math.sin(rad1);
                const x2 = r * Math.cos(rad2);
                const y2 = r * Math.sin(rad2);
                const textAngle = i * sliceDeg;
                const sliceEmoji = slice.isDouble || slice.label.toLowerCase() === '2x'
                  ? '🎁'
                  : slice.label === 'X' || slice.coins <= 0
                  ? '❌'
                  : slice.coins >= 100
                  ? '🪙'
                  : slice.coins >= 50
                  ? '💰'
                  : slice.coins >= 30
                  ? '💵'
                  : slice.coins >= 20
                  ? '🤑'
                  : slice.coins >= 10
                  ? '🪙'
                  : '💎';
                return (
                  <g key={`${slice.label}-${i}`}>
                    <path
                      d={`M 0 0 L ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2} Z`}
                      fill={slice.color}
                      stroke="#0a1226"
                      strokeWidth="1.5"
                    />
                    <g transform={`rotate(${textAngle}) translate(0, -68)`}>
                      <text
                        x="0"
                        y="5"
                        textAnchor="middle"
                        fontSize="19"
                        aria-hidden="true"
                      >
                        {sliceEmoji}
                      </text>
                      <text
                        x="0"
                        y="24"
                        textAnchor="middle"
                        fill={slice.label === 'X' ? '#ef4444' : '#ffffff'}
                        fontSize="13"
                        fontWeight="800"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        {slice.label}
                      </text>
                    </g>
                  </g>
                );
              })}
              {/* Decorative golden rim dots */}
              {Array.from({ length: 12 }, (_, idx) => {
                const a = (idx * 30 * Math.PI) / 180;
                return (
                  <circle
                    key={idx}
                    cx={102 * Math.cos(a)}
                    cy={102 * Math.sin(a)}
                    r="2.2"
                    fill="#fde68a"
                  />
                );
              })}
            </svg>

            {/* Center SPIN Hub */}
            <button
              type="button"
              disabled={spinning || spinsLeft <= 0}
              onClick={handleSpin}
              className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-18 h-18 rounded-full bg-gradient-to-b from-[#fcd34d] to-[#d97706] border-4 border-[#0a1226] text-slate-950 font-extrabold text-sm shadow-lg active:scale-95 transition-transform disabled:opacity-70"
            >
              SPIN
            </button>
          </div>
        </div>

        {lastSpinBanner ? (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-center text-sm font-bold text-emerald-300">
            {lastSpinBanner}
          </div>
        ) : null}

        <button
          type="button"
          disabled={spinning || spinsLeft <= 0}
          onClick={handleSpin}
          className="w-full h-13 rounded-full bg-gradient-to-r from-[#facc15] to-[#f59e0b] text-slate-950 font-extrabold text-base shadow-[0_10px_28px_rgba(245,183,39,0.3)] disabled:opacity-50"
        >
          {spinning ? 'Spinning...' : spinsLeft > 0 ? 'Spin Now' : 'Daily Spins Completed'}
        </button>
        <p className="text-center text-xs text-[#94a3b8]">
          Free spins left today: <b className="text-white tabular-nums">{spinsLeft}</b>
        </p>

        {/* Possible Rewards */}
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Gift className="w-4 h-4 text-[#f5b727]" />
            <h2 className="text-sm font-bold text-white">
              Possible <span className="text-[#f5b727]">Rewards</span>
            </h2>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {possibleRewardValues.slice(0, 8).map((amt) => (
              <div
                key={amt}
                className="rounded-xl border border-[#1d315c] bg-[#081024] p-2.5 text-center space-y-1"
              >
                <div className="w-8 h-8 rounded-full bg-[#f5b727]/15 flex items-center justify-center mx-auto">
                  <AgCoinIcon size="xs" />
                </div>
                <div className="text-sm font-extrabold text-white tabular-nums">{amt}</div>
                <div className="text-[10px] text-[#7c8eb2]">𝐀𝐆 Coins</div>
              </div>
            ))}
          </div>
        </div>

        {/* Recent Spin History */}
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-sky-400" />
            <span>Recent Spin History</span>
          </h2>
          {spinHistoryLogs.length > 0 ? (
            <div className="space-y-2">
              {spinHistoryLogs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-xl border border-[#1a2d54] bg-[#081024] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-white truncate">{log.label}</p>
                    <p className="text-[10.5px] text-[#8ea6cf]">
                      {log.createdAt ? formatFirestoreTime(log.createdAt) : log.dayKey}
                    </p>
                  </div>
                  <span className="font-extrabold text-[#f5b727] tabular-nums shrink-0">
                    +{log.amount} AG
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#8ea6cf]">No spins recorded yet. Try your free spin above!</p>
          )}
        </div>

        <RewardCelebrationOverlay
          amount={celebration.key > 0 ? celebration.amount : null}
          label={celebration.label}
          triggerKey={celebration.key}
        />

        {/* Rules Modal */}
        {spinRulesOpen ? (
          <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSpinRulesOpen(false);
            }}
          >
            <div className="w-full max-w-sm rounded-2xl border border-[#20396e] bg-[#0b142b] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-white">Spin &amp; Win Rules</h3>
                <button
                  type="button"
                  onClick={() => setSpinRulesOpen(false)}
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ul className="text-xs text-[#cbd5e1] space-y-1.5 list-disc pl-4">
                <li>Every player gets {spinsLimit} free spins per day.</li>
                <li>Winning coins are added immediately to your {pubSet.appName} wallet.</li>
                <li>Landing on 2x doubles your next winning spin reward.</li>
                <li>Spins reset every day at midnight local time.</li>
              </ul>
              <button
                type="button"
                onClick={() => setSpinRulesOpen(false)}
                className="w-full h-10 rounded-xl bg-[#1ea1ff] text-xs font-bold text-white"
              >
                Close
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (subView === 'watch' && pubSet.watchAdsEnabled !== false) {
    return (
      <div className="space-y-4 pb-6">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSubView('hub')}
            className="w-11 h-11 rounded-xl bg-[#101c3b] border border-[#1d3366] flex items-center justify-center text-white"
            aria-label="Back to Earn"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="text-center">
            <h1 className="text-lg font-extrabold text-white">
              Watch <span className="text-[#f5b727]">&amp; Earn</span>
            </h1>
            <p className="text-[11px] text-[#94a3b8]">Watch short ads and earn free coins!</p>
          </div>
          <button
            type="button"
            onClick={() => setWatchHistoryOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-[#243966] bg-[#101c3b] px-3 h-10 text-xs font-bold text-white"
          >
            <Clock className="w-3.5 h-3.5 text-sky-400" />
            <span>History</span>
          </button>
        </div>

        {/* Purple Coins Balance Card */}
        <div className="rounded-3xl bg-gradient-to-r from-[#4b38b3] to-[#6830cc] p-5 text-white shadow-lg flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-purple-100 font-medium">Your 𝐀𝐆 Coins</p>
            <div className="flex items-center gap-2.5 mt-1">
              <AgCoinIcon size="lg" />
              <AnimatedAgCoinBalance
                value={profile.coins}
                className="text-4xl font-extrabold text-white"
              />
            </div>
            <div className="mt-3 inline-block rounded-full bg-black/25 px-3 py-1 text-[11px] text-purple-100">
              Use 𝐀𝐆 coins to join matches &amp; win rewards
            </div>
          </div>
          <div className="w-16 h-16 rounded-2xl bg-white/10 flex items-center justify-center shrink-0">
            <Play className="w-8 h-8 text-white fill-white/80" />
          </div>
        </div>

        {/* How it works? */}
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-white">
              How it <span className="text-[#f5b727]">works?</span>
            </h2>
            <button
              type="button"
              onClick={() => setLearnMoreOpen(true)}
              className="flex items-center gap-1 rounded-full border border-[#243966] bg-[#101c3b] px-3 py-1.5 text-[11px] font-bold text-sky-300"
            >
              <Info className="w-3.5 h-3.5" />
              <span>Learn More</span>
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              { n: '1', text: 'Watch a short reward preview' },
              { n: '2', text: 'Coins are added automatically' },
              { n: '3', text: 'Use coins as match entry' },
            ].map((step) => (
              <div
                key={step.n}
                className="rounded-xl border border-[#1d315c] bg-[#081024] p-3 text-center relative pt-5"
              >
                <span className="absolute -top-2.5 left-2 w-6 h-6 rounded-full bg-purple-600 text-white text-xs font-extrabold flex items-center justify-center">
                  {step.n}
                </span>
                <p className="text-[11px] text-[#cbd5e1] leading-snug">{step.text}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Main Watch Ad CTA */}
        <div className="space-y-2.5">
          {pubSet.admobRewardedEnabled !== false ? (
            <button
              type="button"
              disabled={adsToday >= watchAdsLimit || busyAction || Boolean(adLoadingFormat)}
              onClick={() => void handleStartWatchAd('rewarded')}
              className="w-full h-14 rounded-2xl bg-gradient-to-r from-[#5851ea] to-[#9844ff] px-5 flex items-center justify-between text-white font-extrabold shadow-[0_10px_28px_rgba(120,68,255,0.35)] disabled:opacity-50"
            >
              <span className="flex items-center gap-3 text-sm tracking-wide">
                <Play className="w-5 h-5 fill-current" />
                <span>
                  {adLoadingFormat === 'rewarded' || adReadyState === 'loading'
                    ? 'LOADING REWARDED AD...'
                    : adsToday >= watchAdsLimit
                    ? 'DAILY AD LIMIT REACHED'
                    : adReadyState === 'ready'
                    ? 'PLAY REWARDED AD'
                    : `WATCH REWARDED AD (+${watchAdCoins} COINS)`}
                </span>
              </span>
              <span className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center">
                <ChevronRight className="w-5 h-5" />
              </span>
            </button>
          ) : null}

          {adReadyState === 'success' && lastEarnedCoins > 0 ? (
            <div className="rounded-xl border border-emerald-500/45 bg-emerald-950/40 px-4 py-3 text-center text-xs font-extrabold text-emerald-300">
              +{lastEarnedCoins} AG COINS ADDED SUCCESSFULLY!
            </div>
          ) : null}

          {adReadyState === 'error' && adStatusMessage ? (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/35 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-100">
              <span className="font-bold flex-1 min-w-[180px]">{adStatusMessage}</span>
              <button
                type="button"
                disabled={adsToday >= watchAdsLimit || busyAction || Boolean(adLoadingFormat)}
                onClick={() => void handleStartWatchAd('rewarded')}
                className="shrink-0 h-8 px-3 rounded-lg bg-[#1a6eff] hover:bg-[#1359d6] text-[11px] font-extrabold text-white disabled:opacity-50"
              >
                Retry
              </button>
            </div>
          ) : null}

          {!ADMOB_REWARDED_ONLY_MODE && pubSet.admobRewardedInterstitialEnabled !== false ? (
            <button
              type="button"
              disabled={adsToday >= watchAdsLimit || busyAction || Boolean(adLoadingFormat)}
              onClick={() => void handleStartWatchAd('rewarded_interstitial')}
              className="w-full h-12 rounded-2xl border border-amber-400/40 bg-[#141a3a] hover:bg-[#1a224d] px-5 flex items-center justify-between text-amber-200 font-extrabold text-xs tracking-wide disabled:opacity-50"
            >
              <span className="flex items-center gap-2.5">
                <Zap className="w-4 h-4 text-[#f5b727]" />
                <span>
                  {adLoadingFormat === 'rewarded_interstitial'
                    ? 'LOADING BONUS INTERSTITIAL...'
                    : `OPTIONAL BONUS INTERSTITIAL AD (+${rewardedInterstitialCoins} COINS)`}
                </span>
              </span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : null}

          {!isNativeAndroid ? (
            <div className="rounded-xl border border-sky-500/30 bg-[#0b1530] px-3.5 py-2.5 flex items-center justify-between gap-2 text-[11px] text-sky-200">
              <span>
                Google AdMob Rewarded Ads require the official AG BATTLE Android APK to verify ad completion and credit coins.
              </span>
              <a
                href="/ag-battle-apk-download"
                className="shrink-0 font-extrabold text-[#38bdf8] hover:underline"
              >
                Get APK
              </a>
            </div>
          ) : null}
        </div>

        {/* Watch & Earn Info Card */}
        <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/35 p-4 flex gap-3.5 items-start">
          <div className="w-11 h-11 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-sm font-bold text-emerald-300">Instant Wallet Credit</h3>
            <p className="text-xs text-emerald-100/90 leading-relaxed">
              Every 𝐀𝐆 coin you earn from Watch &amp; Earn is credited immediately to your wallet for tournament entries and prize play.
            </p>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-black/30 px-3 py-1 text-[11px] text-emerald-200">
              <Trophy className="w-3.5 h-3.5 text-[#f5b727]" />
              <span>Join daily matches and win withdrawable prize coins.</span>
            </div>
          </div>
        </div>

        {/* Today's Ads Progress */}
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-purple-600/25 text-purple-300 flex items-center justify-center">
                <Calendar className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Today&apos;s Ads</h3>
                <p className="text-[11px] text-[#94a3b8]">Watch ads and earn daily rewards</p>
              </div>
            </div>
            <span className="rounded-full bg-[#13244a] px-3 py-1 text-xs font-extrabold text-white tabular-nums">
              {adsToday} / {watchAdsLimit}
            </span>
          </div>
          <div className="h-2 rounded-full bg-[#132245] overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 to-purple-500 rounded-full"
              style={{ width: `${Math.min(100, (adsToday / watchAdsLimit) * 100)}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl border border-[#2b2042] bg-[#1a1333] p-4 space-y-2">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center">
              <Zap className="w-5 h-5" />
            </div>
            <p className="text-xs text-[#94a3b8]">Daily Limit</p>
            <div className="text-lg font-extrabold text-white">{watchAdsLimit} Ads</div>
            <p className="text-[11px] text-[#94a3b8]">
              Watch up to {watchAdsLimit} ads daily to earn free coins.
            </p>
          </div>
          <div className="rounded-2xl border border-[#1d315c] bg-[#0d1c3d] p-4 space-y-2">
            <div className="w-9 h-9 rounded-xl bg-sky-500/20 text-sky-400 flex items-center justify-center">
              <Gift className="w-5 h-5" />
            </div>
            <p className="text-xs text-[#94a3b8]">Instant Reward</p>
            <div className="text-lg font-extrabold text-[#f5b727]">
              +{watchAdCoins} 𝐀𝐆 Coins
            </div>
            <p className="text-[11px] text-[#94a3b8]">Coins credit right after completing the preview.</p>
          </div>
        </div>

        <div className="rounded-2xl border border-[#2a2a6b] bg-gradient-to-r from-[#1a1b4b] to-[#271b5c] p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Trophy className="w-7 h-7 text-[#f5b727] shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-white">
                Watch <span className="text-[#f5b727]">More, Earn More!</span>
              </h3>
              <p className="text-[11px] text-slate-300">
                Collect 𝐀𝐆 coins daily and enter your favorite tournaments.
              </p>
            </div>
          </div>
          <AgCoinIcon size="md" />
        </div>

        <AdMobNativeCard
          pubSet={pubSet}
          adId="watch_app_promo"
          isAppPromo
          suppressAds={suppressAds}
        />
        <AdMobBannerSlot pubSet={pubSet} placement="earn" suppressAds={suppressAds} />

        {/* History Modal */}
        {watchHistoryOpen ? (
          <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setWatchHistoryOpen(false);
            }}
          >
            <div className="w-full max-w-md max-h-[80vh] overflow-auto rounded-2xl border border-[#20396e] bg-[#0b142b] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-white">Coin Reward History</h3>
                <button
                  type="button"
                  onClick={() => setWatchHistoryOpen(false)}
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {rewardLogs.length > 0 ? (
                <div className="space-y-2.5">
                  {rewardLogs.map((log) => {
                    const isAdReward =
                      log.type === 'watch_ad' || log.type === 'rewarded_interstitial';
                    return (
                      <div
                        key={log.id}
                        className="rounded-xl border border-[#1d315c] bg-[#081024] px-3.5 py-3 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-white">
                              {isAdReward ? 'AG BATTLE REWARD' : log.label}
                            </p>
                            <p className="text-[11px] text-[#94a3b8]">
                              Source:{' '}
                              <span className="text-sky-300 font-semibold">
                                {isAdReward
                                  ? 'Google AdMob Rewarded Advertisement'
                                  : log.label || 'AG BATTLE Earn Task'}
                              </span>
                            </p>
                          </div>
                          <span className="text-sm font-extrabold text-[#f5b727] tabular-nums shrink-0">
                            +{log.amount} AG Coins
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#14254a] text-[10.5px] text-[#7c8eb2]">
                          <span className="font-mono truncate max-w-[65%]" title={log.id}>
                            TX: {log.id}
                          </span>
                          <span className="font-extrabold text-emerald-400">Status: SUCCESS</span>
                        </div>
                        <p className="text-[10.5px] text-[#7c8eb2]">
                          {formatFirestoreTime(log.createdAt)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-[#94a3b8]">No reward claims recorded yet.</p>
              )}
            </div>
          </div>
        ) : null}

        {learnMoreOpen ? (
          <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setLearnMoreOpen(false);
            }}
          >
            <div className="w-full max-w-sm rounded-2xl border border-[#20396e] bg-[#0b142b] p-5 space-y-3">
              <h3 className="text-base font-bold text-white">Free Coins Guide</h3>
              <p className="text-xs text-[#cbd5e1] leading-relaxed">
                Complete up to {watchAdsLimit} daily bonus claims for +{watchAdCoins} coins
                each (+{watchAdsLimit * watchAdCoins} coins/day), plus unlock an extra +
                {watchAdBonusCoins} coin bonus in Daily Tasks once you finish {watchAdsLimit}/
                {watchAdsLimit}!
              </p>
              <button
                type="button"
                onClick={() => setLearnMoreOpen(false)}
                className="w-full h-10 rounded-xl bg-[#1ea1ff] text-xs font-bold text-white"
              >
                Got it
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  /* ==================== MAIN EARN HUB TAB ==================== */
  return (
    <div className="space-y-4 pb-6 ag-page-fade">
      <div className="grid grid-cols-3 gap-2.5">
        {pubSet.dailyTasksEnabled !== false ? (
          <button
            type="button"
            onClick={() => setSubView('daily')}
            className="rounded-2xl border border-[#1d315c] bg-[#0c1836] p-3.5 text-center hover:border-[#2e4f96] transition-colors ag-card-lift"
          >
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto mb-2">
              <Calendar className="w-5 h-5" />
            </div>
            <span className="text-xs font-bold text-white block">Daily Task</span>
          </button>
        ) : null}
        {pubSet.spinEnabled !== false ? (
          <button
            type="button"
            onClick={() => setSubView('spin')}
            className="rounded-2xl border border-[#1d315c] bg-[#0c1836] p-3.5 text-center hover:border-[#2e4f96] transition-colors"
          >
            <div className="w-10 h-10 rounded-xl bg-purple-500/20 text-purple-300 flex items-center justify-center mx-auto mb-2">
              <Gift className="w-5 h-5" />
            </div>
            <span className="text-xs font-bold text-white block">Spin &amp; Win</span>
          </button>
        ) : null}
        {pubSet.watchAdsEnabled !== false ? (
          <button
            type="button"
            onClick={() => setSubView('watch')}
            className="rounded-2xl border border-[#1d315c] bg-[#0c1836] p-3.5 text-center hover:border-[#2e4f96] transition-colors"
          >
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 flex items-center justify-center mx-auto mb-2">
              <AgCoinIcon size="sm" />
            </div>
            <span className="text-xs font-bold text-white block">Free Coins</span>
          </button>
        ) : null}
      </div>

      {/* 7-Day Escalating Daily Check-In Streak directly on Earn Hub */}
      {pubSet.dailyTasksEnabled !== false ? renderDailyStreakCard() : null}

      {/* Stacked Promo Banners */}
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-1 gap-3.5">
        <button
          type="button"
          onClick={onOpenMatches}
          className="w-full text-left rounded-2xl overflow-hidden border border-[#22458a] bg-gradient-to-br from-[#0d2d6b] via-[#091a45] to-[#061029] p-5 relative shadow-lg group"
        >
          <div className="flex items-center gap-2.5 mb-2">
            <img src={logoSrc} alt={pubSet.appName} className="w-9 h-9 rounded-full object-cover" />
            <span className="px-3 py-1 rounded-full bg-gradient-to-r from-sky-500 to-blue-600 text-[11px] font-extrabold tracking-widest text-white uppercase">
              {pubSet.appName} TOURNAMENT
            </span>
          </div>
          <h2 className="text-2xl font-black italic tracking-tight text-white uppercase leading-tight">
            Skill Based Tournaments
          </h2>
          <p className="text-xs text-sky-200 mt-1">Enhance your skills · Compete &amp; Win Daily</p>
        </button>

        {pubSet.watchAdsEnabled !== false ? (
          <button
            type="button"
            onClick={() => setSubView('watch')}
            className="w-full text-left rounded-2xl overflow-hidden border border-[#2b3b8c] bg-gradient-to-br from-[#162770] via-[#0c1646] to-[#070f2b] p-5 relative shadow-lg"
          >
            <div className="flex items-center gap-2.5 mb-2">
              <img src={logoSrc} alt={pubSet.appName} className="w-9 h-9 rounded-full object-cover" />
              <span className="px-3 py-1 rounded-full bg-gradient-to-r from-indigo-500 to-purple-600 text-[11px] font-extrabold tracking-widest text-white uppercase">
                DAILY BONUS COINS
              </span>
            </div>
            <h2 className="text-2xl font-black italic tracking-tight text-white uppercase leading-tight">
              Claim Free Coins Daily
            </h2>
            <p className="text-xs text-purple-200 mt-1">
              Earn up to {watchAdsLimit * watchAdCoins} free coins daily ({adsToday}/{watchAdsLimit}{' '}
              claimed today)
            </p>
          </button>
        ) : null}

        {pubSet.spinEnabled !== false ? (
          <button
            type="button"
            onClick={() => setSubView('spin')}
            className="w-full text-left rounded-2xl overflow-hidden border border-[#1f4280] bg-gradient-to-br from-[#0e2e63] via-[#0a1b45] to-[#061029] p-5 relative shadow-lg"
          >
            <div className="flex items-center gap-2.5 mb-2">
              <img src={logoSrc} alt={pubSet.appName} className="w-9 h-9 rounded-full object-cover" />
              <span className="px-3 py-1 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 text-[11px] font-extrabold tracking-widest text-slate-950 uppercase">
                LUCKY WHEEL &amp; TASKS
              </span>
            </div>
            <h2 className="text-2xl font-black italic tracking-tight text-white uppercase leading-tight">
              Daily FF Tournaments
            </h2>
            <p className="text-xs text-amber-200 mt-1">
              {spinsLeft} free spins left today · Win up to {maxSpinCoin} coins
            </p>
          </button>
        ) : null}
      </div>

      <AdMobNativeCard
        pubSet={pubSet}
        adId="earn_hub_app_promo"
        isAppPromo
        suppressAds={suppressAds}
      />
      <AdMobBannerSlot pubSet={pubSet} placement="earn" suppressAds={suppressAds} />
      <RewardCelebrationOverlay
        amount={celebration.key > 0 ? celebration.amount : null}
        label={celebration.label}
        triggerKey={celebration.key}
      />
    </div>
  );
}

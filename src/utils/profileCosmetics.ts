import { UserProfile } from '../types/ag';

export interface ProfileFrameOption {
  id: string;
  label: string;
  ringClass: string;
  previewBgClass: string;
  minLevel: number;
}

export interface ProfileTitleOption {
  id: string;
  label: string;
}

export interface AchievementBadge {
  id: string;
  label: string;
  description: string;
  earned: boolean;
  toneClass: string;
}

export const PROFILE_FRAMES: ReadonlyArray<ProfileFrameOption> = [
  {
    id: 'classic',
    label: 'Classic',
    ringClass: 'ring-2 ring-slate-400/70',
    previewBgClass: 'bg-slate-200 dark:bg-slate-800',
    minLevel: 1,
  },
  {
    id: 'electric_cyan',
    label: 'Electric Cyan',
    ringClass: 'ring-[3px] ring-[#38bdf8] shadow-[0_0_16px_rgba(56,189,248,0.45)]',
    previewBgClass: 'bg-sky-500/20',
    minLevel: 1,
  },
  {
    id: 'gold_champion',
    label: 'Gold Champion',
    ringClass: 'ring-[3px] ring-[#facc15] shadow-[0_0_18px_rgba(250,204,21,0.45)]',
    previewBgClass: 'bg-amber-500/20',
    minLevel: 1,
  },
  {
    id: 'ember_strike',
    label: 'Ember Strike',
    ringClass: 'ring-[3px] ring-orange-500 shadow-[0_0_16px_rgba(249,115,22,0.45)]',
    previewBgClass: 'bg-orange-500/20',
    minLevel: 1,
  },
  {
    id: 'royal_violet',
    label: 'Royal Violet',
    ringClass: 'ring-[3px] ring-violet-400 shadow-[0_0_16px_rgba(167,139,250,0.45)]',
    previewBgClass: 'bg-violet-500/20',
    minLevel: 1,
  },
  {
    id: 'emerald_pro',
    label: 'Emerald Pro',
    ringClass: 'ring-[3px] ring-emerald-400 shadow-[0_0_16px_rgba(52,211,153,0.45)]',
    previewBgClass: 'bg-emerald-500/20',
    minLevel: 1,
  },
];

export const PROFILE_TITLES: ReadonlyArray<ProfileTitleOption> = [
  { id: 'competitor', label: 'Competitor' },
  { id: 'sharpshooter', label: 'Sharpshooter' },
  { id: 'squad_leader', label: 'Squad Leader' },
  { id: 'clutch_specialist', label: 'Clutch Specialist' },
  { id: 'rising_star', label: 'Rising Star' },
  { id: 'veteran', label: 'Arena Veteran' },
];

export const ALLOWED_FRAME_IDS = PROFILE_FRAMES.map((f) => f.id);
export const ALLOWED_TITLE_IDS = PROFILE_TITLES.map((t) => t.id);

export function getProfileFrame(frameId?: string): ProfileFrameOption {
  return PROFILE_FRAMES.find((f) => f.id === frameId) ?? PROFILE_FRAMES[0];
}

export function getProfileTitle(titleId?: string): ProfileTitleOption {
  return PROFILE_TITLES.find((t) => t.id === titleId) ?? PROFILE_TITLES[0];
}

/**
 * Computes player level strictly from verified cumulative gameplay statistics.
 */
export function computePlayerLevel(profile: Pick<UserProfile, 'matchesPlayed' | 'totalKills' | 'tournamentsWon' | 'rewardsEarned'>): {
  level: number;
  xp: number;
  nextLevelXp: number;
  progressPct: number;
} {
  const matches = Math.max(0, Number(profile.matchesPlayed) || 0);
  const kills = Math.max(0, Number(profile.totalKills) || 0);
  const wins = Math.max(0, Number(profile.tournamentsWon) || 0);
  const rewards = Math.max(0, Number(profile.rewardsEarned) || 0);

  const xp = matches * 40 + kills * 12 + wins * 150 + Math.floor(rewards / 20);
  const xpPerLevel = 250;
  const level = Math.max(1, Math.floor(xp / xpPerLevel) + 1);
  const levelFloor = (level - 1) * xpPerLevel;
  const progressPct = Math.min(100, Math.round(((xp - levelFloor) / xpPerLevel) * 100));
  return {
    level,
    xp,
    nextLevelXp: level * xpPerLevel,
    progressPct,
  };
}

/**
 * Computes verifiable achievement badges strictly from real player records.
 */
export function computeAchievementBadges(profile: UserProfile): AchievementBadge[] {
  const matches = Math.max(0, Number(profile.matchesPlayed) || 0);
  const kills = Math.max(0, Number(profile.totalKills) || 0);
  const wins = Math.max(0, Number(profile.tournamentsWon) || 0);
  const streak = Math.max(0, Number(profile.dailyStreak) || 0);
  const rewards = Math.max(0, Number(profile.rewardsEarned) || 0);

  return [
    {
      id: 'verified_player',
      label: 'Verified Player',
      description: 'Confirmed by AG BATTLE',
      earned: Boolean(profile.verified),
      toneClass: 'border-sky-400/50 bg-sky-500/15 text-sky-600 dark:text-sky-300',
    },
    {
      id: 'first_drop',
      label: 'First Match',
      description: 'Play 1 tournament match',
      earned: matches >= 1,
      toneClass: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    },
    {
      id: 'sharpshooter',
      label: '10+ Kills',
      description: 'Record 10 verified kills',
      earned: kills >= 10,
      toneClass: 'border-orange-400/50 bg-orange-500/15 text-orange-700 dark:text-orange-300',
    },
    {
      id: 'champion',
      label: 'Winner',
      description: 'Win an official tournament',
      earned: wins >= 1,
      toneClass: 'border-amber-400/50 bg-amber-500/15 text-amber-700 dark:text-amber-300',
    },
    {
      id: 'streak_master',
      label: '7-Day Streak',
      description: 'Reach a 7-day check-in streak',
      earned: streak >= 7,
      toneClass: 'border-violet-400/50 bg-violet-500/15 text-violet-700 dark:text-violet-300',
    },
    {
      id: 'earner',
      label: '500+ AG Earned',
      description: 'Earn 500 total reward coins',
      earned: rewards >= 500,
      toneClass: 'border-cyan-400/50 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
    },
  ];
}

export function isValidCustomPhotoUrl(url: string): boolean {
  const clean = url.trim();
  if (!clean) return true;
  if (clean.length > 300_000) return false;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(clean)) return true;
  if (/^https:\/\/[^\s<>"']+$/i.test(clean)) return true;
  return false;
}

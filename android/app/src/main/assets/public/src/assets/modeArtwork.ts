import agPromoBanner from './images/ag_promo_banner_1796194946180.jpg';
import agModeClashSquad from './images/ag_mode_clashsquad_1796194947097.jpg';
import agModeFullMap from './images/ag_mode_fullmap_1796194946193.jpg';
import agModeHeadshot from './images/ag_mode_headshot_1796194948906.jpg';
import agModeLoneWolf from './images/ag_mode_lonewolf_1796194947105.jpg';
import agModeSurvival from './images/ag_mode_survival_1796194946491.jpg';

export const AG_PROMO_BANNER = agPromoBanner;

export const MODE_CARD_CONFIG: {
  mode: string;
  title: string;
  badgeText: string;
  image: string;
  accent: string;
}[] = [
  {
    mode: 'Full Map',
    title: 'FULL MAP',
    badgeText: 'BR FULL MAP',
    image: agModeFullMap,
    accent: 'from-sky-500/20 to-blue-900/60',
  },
  {
    mode: 'Survival',
    title: 'SURVIVAL',
    badgeText: 'BR SURVIVAL',
    image: agModeSurvival,
    accent: 'from-cyan-500/20 to-indigo-900/60',
  },
  {
    mode: 'Free Match',
    title: 'FREE MATCH',
    badgeText: 'FREE MATCH',
    image: agModeClashSquad,
    accent: 'from-emerald-500/20 to-blue-900/60',
  },
  {
    mode: 'Lone Wolf',
    title: 'LONE WOLF',
    badgeText: 'LONE WOLF',
    image: agModeLoneWolf,
    accent: 'from-indigo-500/20 to-slate-900/60',
  },
  {
    mode: 'Clash Squad',
    title: 'CLASH SQUAD',
    badgeText: 'CLASH SQUAD',
    image: agModeClashSquad,
    accent: 'from-blue-500/20 to-slate-900/60',
  },
  {
    mode: 'Full Map 2',
    title: 'FULL MAP 2',
    badgeText: 'FULL MAP 2',
    image: agModeFullMap,
    accent: 'from-violet-500/20 to-blue-900/60',
  },
  {
    mode: 'Survival 2',
    title: 'SURVIVAL 2',
    badgeText: 'SURVIVAL 2',
    image: agModeSurvival,
    accent: 'from-teal-500/20 to-blue-900/60',
  },
  {
    mode: 'CS Headshot',
    title: 'CS HEADSHOT',
    badgeText: 'CS HEADSHOT',
    image: agModeHeadshot,
    accent: 'from-cyan-500/20 to-slate-900/60',
  },
  {
    mode: 'LW Headshot',
    title: 'LW HEADSHOT',
    badgeText: 'LW HEADSHOT',
    image: agModeLoneWolf,
    accent: 'from-amber-500/20 to-blue-900/60',
  },
];

export function getDefaultModeImage(mode: string): string {
  const found = MODE_CARD_CONFIG.find((c) => c.mode === mode);
  if (found) return found.image;
  if (mode === 'BR Rank' || mode === 'Solo' || mode === 'Duo') return agModeFullMap;
  if (mode === 'CS Rank' || mode === 'Squad') return agModeClashSquad;
  return agModeSurvival;
}

export function getDefaultMatchBannerImage(mode: string): string {
  if (mode === 'Full Map' || mode === 'Full Map 2' || mode === 'BR Rank') return agPromoBanner;
  if (mode === 'Clash Squad' || mode === 'CS Rank' || mode === 'CS Headshot') return agModeHeadshot;
  if (mode === 'Lone Wolf' || mode === 'LW Headshot') return agModeLoneWolf;
  if (mode === 'Survival' || mode === 'Survival 2') return agModeSurvival;
  return agPromoBanner;
}

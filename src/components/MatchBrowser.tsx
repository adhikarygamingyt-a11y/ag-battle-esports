import { ArrowLeft, Copy, Trophy } from 'lucide-react';
import { useState } from 'react';
import { getDefaultMatchBannerImage } from '../assets/modeArtwork';
import { DEFAULT_LOGO_URL } from '../firebase';
import {
  PublicSettings,
  Tournament,
  TournamentCredentials,
  TournamentRegistration,
} from '../types/ag';
import { modeToBannerId } from '../utils/imageUtils';
import { AdMobBannerSlot, AdMobNativeCard } from './AdMobPlacements';
import { AgCoinIcon } from './AgCoinIcon';

export type MatchFilterTab = 'upcoming' | 'ongoing' | 'results';

interface MatchBrowserProps {
  title: string;
  onlyMine?: boolean;
  tournaments: Tournament[];
  modeBanners: Record<string, string>;
  myRegistrations: Record<string, TournamentRegistration>;
  myCredentials: Record<string, TournamentCredentials | null>;
  pubSet: PublicSettings;
  activeTab: MatchFilterTab;
  setActiveTab: (tab: MatchFilterTab) => void;
  onBack: () => void;
  onJoinMatch: (t: Tournament) => void;
  onWatchJoinMatch?: (t: Tournament) => void;
  onCopyRoom: (text: string, label: string) => void;
  onOpenLeaderboard: () => void;
  suppressAds?: boolean;
}

export function MatchBrowser({
  title,
  onlyMine = false,
  tournaments,
  modeBanners,
  myRegistrations,
  myCredentials,
  pubSet,
  activeTab,
  setActiveTab,
  onBack,
  onJoinMatch,
  onWatchJoinMatch,
  onCopyRoom,
  onOpenLeaderboard,
  suppressAds = false,
}: MatchBrowserProps) {
  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;
  const [visibleMatches, setVisibleMatches] = useState(12);

  const handleJoinClick = (t: Tournament) => {
    onJoinMatch(t);
  };

  const filteredByTab = tournaments.filter((t) => {
    if (onlyMine && !myRegistrations[t.id]) return false;
    if (activeTab === 'upcoming') {
      return t.status === 'upcoming' || t.status === 'open' || t.status === 'closed';
    }
    if (activeTab === 'ongoing') return t.status === 'ongoing';
    return t.status === 'done' || t.status === 'cancelled';
  });
  const pagedMatches = filteredByTab.slice(0, visibleMatches);

  const bannerOf = (t: Tournament) =>
    t.match_banner_url?.trim() ||
    t.banner?.trim() ||
    modeBanners[t.mode] ||
    modeBanners[modeToBannerId(t.mode)] ||
    getDefaultMatchBannerImage(t.mode);

  return (
    <div className="space-y-4 pb-10 relative">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="w-11 h-11 rounded-full bg-white dark:bg-[#131e3d] border border-slate-200 dark:border-[#223564] flex items-center justify-center text-slate-800 dark:text-white shrink-0 shadow-sm dark:shadow-none"
          aria-label="Go back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-base font-extrabold tracking-wide text-slate-900 dark:text-white uppercase truncate">
          {title}
        </h1>
        <div className="w-11" />
      </div>

      {/* Sub Tabs */}
      <div className="grid grid-cols-3 border-b border-slate-200 dark:border-[#1c2b52]">
        {(
          [
            { id: 'upcoming' as MatchFilterTab, label: 'UPCOMING' },
            { id: 'ongoing' as MatchFilterTab, label: 'ONGOING' },
            { id: 'results' as MatchFilterTab, label: 'RESULTS' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setActiveTab(item.id);
              setVisibleMatches(12);
            }}
            className={`py-3 text-xs font-extrabold tracking-wider transition-colors border-b-2 ${
              activeTab === item.id
                ? 'border-[#2563eb] dark:border-[#f5b727] text-[#2563eb] dark:text-[#f5b727]'
                : 'border-transparent text-slate-500 dark:text-[#cbd5e1] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Match List */}
      {pagedMatches.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {pagedMatches.map((t) => {
            const myReg = myRegistrations[t.id];
            const creds = myCredentials[t.id];
            const isFull = t.filledSlots >= t.slots;
            const pct = Math.min(100, Math.round((t.filledSlots / Math.max(1, t.slots)) * 100));
            const bImg = bannerOf(t);

            return (
              <div
                key={t.id}
                className="rounded-2xl bg-white text-slate-900 overflow-hidden shadow-lg border border-slate-200 flex flex-col"
              >
                {/* Show inner match banner (never uses outer card_image_url) */}
                {activeTab === 'upcoming' || t.match_banner_url || t.banner ? (
                  <div className="relative h-44 bg-[#08122b] overflow-hidden">
                    <img
                      src={bImg}
                      alt={t.title}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
                    <div className="absolute top-3 left-3 flex items-center gap-2">
                      <img
                        src={logoSrc}
                        alt={pubSet.appName}
                        className="w-8 h-8 rounded-full border border-white/40 object-cover"
                      />
                      <span className="px-2.5 py-0.5 rounded-md bg-black/70 text-[10px] font-extrabold text-sky-300 uppercase tracking-wider">
                        {t.mode}
                      </span>
                    </div>
                    <div className="absolute bottom-2.5 left-3 right-3 flex items-end justify-between gap-2">
                      <span className="text-lg font-black uppercase tracking-tight text-amber-300 drop-shadow">
                        {t.matchType || 'Squad'} · {t.mode}
                      </span>
                    </div>
                  </div>
                ) : null}

                <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                  {/* Title Row */}
                  <div className="flex items-start gap-3">
                    <img
                      src={logoSrc}
                      alt={pubSet.appName}
                      className="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0"
                    />
                    <div className="min-w-0">
                      <h3 className="text-sm font-extrabold text-slate-900 leading-snug">
                        {t.title} {t.shortId ? t.shortId : ''}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">{t.time || 'Schedule TBA'}</p>
                    </div>
                  </div>

                  {/* 2x3 Stats Grid */}
                  <div className="grid grid-cols-3 gap-y-3 gap-x-2 text-center pt-1">
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase block">
                        PRIZE POOL
                      </span>
                      <span className="inline-flex items-center justify-center gap-1 text-sm font-extrabold text-slate-900 tabular-nums mt-0.5">
                        <AgCoinIcon size="xs" />
                        {t.prize}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase block">
                        PER KILL
                      </span>
                      <span className="inline-flex items-center justify-center gap-1 text-sm font-extrabold text-slate-900 tabular-nums mt-0.5">
                        <AgCoinIcon size="xs" />
                        {t.perKill ?? 0}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase block">
                        ENTRY FEE
                      </span>
                      <span className="inline-flex items-center justify-center gap-1 text-sm font-extrabold text-slate-900 tabular-nums mt-0.5">
                        <AgCoinIcon size="xs" />
                        {t.fee}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase block">
                        TYPE
                      </span>
                      <span className="text-xs font-extrabold text-slate-900 block mt-0.5">
                        {t.matchType || 'Squad'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase block">
                        VERSION
                      </span>
                      <span className="text-xs font-extrabold text-slate-900 block mt-0.5">
                        {t.version || 'TPP'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase block">
                        MAP
                      </span>
                      <span className="text-xs font-extrabold text-slate-900 uppercase block mt-0.5 truncate">
                        {t.map || 'BERMUDA'}
                      </span>
                    </div>
                  </div>

                  {/* Room Details for Registered Players */}
                  {myReg ? (
                    <div className="rounded-xl bg-slate-100 border border-slate-200 p-2.5 text-xs">
                      <div className="flex items-center justify-between font-bold text-emerald-700 mb-1">
                        <span>Registered · Slot #{myReg.slot}</span>
                        {creds?.room ? (
                          <button
                            type="button"
                            onClick={() =>
                              onCopyRoom(
                                `Room ID: ${creds.room} | Pass: ${creds.rpass || 'None'}`,
                                'Room details'
                              )
                            }
                            className="inline-flex items-center gap-1 text-[#1a6eff] hover:underline"
                          >
                            <Copy className="w-3 h-3" />
                            Copy
                          </button>
                        ) : null}
                      </div>
                      <div className="flex justify-between font-mono text-[11px] text-slate-700">
                        <span>ID: {creds?.room || 'Pending'}</span>
                        <span>Pass: {creds?.rpass || 'Pending'}</span>
                      </div>
                    </div>
                  ) : null}

                  {/* Footer CTA */}
                  {activeTab === 'upcoming' ? (
                    (() => {
                      const canJoinOpen = !myReg && !isFull && t.status === 'open';
                      const watchJoinMaster =
                        pubSet.admobEnabled !== false &&
                        pubSet.admobRewardedEnabled !== false &&
                        pubSet.admobWatchJoinEnabled !== false;
                      const isFreeWatchJoin =
                        canJoinOpen &&
                        t.fee <= 0 &&
                        watchJoinMaster &&
                        pubSet.admobWatchJoinFreeEnabled !== false &&
                        Boolean(onWatchJoinMatch);
                      const isPaidWatchJoin =
                        canJoinOpen &&
                        t.fee > 0 &&
                        watchJoinMaster &&
                        pubSet.admobWatchJoinPaidEnabled !== false &&
                        Boolean(onWatchJoinMatch);

                      return (
                        <div className="pt-1 space-y-2">
                          <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full bg-purple-600 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <p
                                className={`text-[11px] font-semibold ${
                                  isFull ? 'text-red-600' : 'text-slate-600'
                                }`}
                              >
                                {isFull
                                  ? 'No Spots Left! Match is Full.'
                                  : `${t.slots - t.filledSlots} Spots Left`}
                              </p>
                              <p className="text-[11px] font-bold text-slate-500 tabular-nums">
                                {t.filledSlots}/{t.slots}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(myReg) || isFull || t.status !== 'open'}
                              onClick={() =>
                                isFreeWatchJoin && onWatchJoinMatch
                                  ? onWatchJoinMatch(t)
                                  : handleJoinClick(t)
                              }
                              className={`px-4 h-10 rounded-lg text-xs font-extrabold uppercase tracking-wide transition-colors inline-flex items-center gap-1.5 ${
                                myReg
                                  ? 'bg-emerald-600 text-white'
                                  : isFull || t.status !== 'open'
                                  ? 'bg-slate-400 text-white cursor-not-allowed'
                                  : isFreeWatchJoin
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                  : 'bg-[#1a6eff] hover:bg-[#1359d6] text-white'
                              }`}
                            >
                              {myReg ? (
                                `Slot #${myReg.slot}`
                              ) : isFull ? (
                                'MATCH FULL'
                              ) : t.status === 'upcoming' ? (
                                'COMING SOON'
                              ) : t.status === 'closed' ? (
                                'CLOSED'
                              ) : isFreeWatchJoin ? (
                                'WATCH AD & JOIN'
                              ) : (
                                'JOIN NOW'
                              )}
                            </button>
                          </div>
                          {isPaidWatchJoin && onWatchJoinMatch ? (
                            <button
                              type="button"
                              onClick={() => onWatchJoinMatch(t)}
                              className="w-full h-9 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[11px] font-extrabold uppercase tracking-wide text-[#1a6eff] transition-colors"
                            >
                              WATCH AD &amp; JOIN
                            </button>
                          ) : null}
                        </div>
                      );
                    })()
                  ) : activeTab === 'results' ? (
                    <div className="pt-1">
                      {t.status === 'cancelled' ? (
                        <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-center text-xs font-extrabold text-red-700 uppercase">
                          Match Cancelled · Entry Refunded
                        </div>
                      ) : t.winnerIgn ? (
                        <div className="rounded-lg border border-emerald-500/40 bg-emerald-50 px-3 py-2 text-center text-xs font-extrabold text-emerald-700">
                          Winner: {t.winnerIgn} (+{t.prize} coins)
                        </div>
                      ) : (
                        <div className="rounded-lg border border-slate-300 py-2 text-center text-xs font-extrabold text-[#1a91ff] uppercase">
                          {myReg ? `PLAYED · SLOT #${myReg.slot}` : 'NOT JOINED'}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-lg bg-amber-50 border border-amber-300 py-2 text-center text-xs font-extrabold text-amber-800 uppercase">
                      Match Live Now · Check Room ID Above
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-8 text-center">
          <p className="text-sm text-slate-500 dark:text-[#94a3b8]">
            No {activeTab} matches in this category yet.
          </p>
        </div>
      )}

      {filteredByTab.length > visibleMatches ? (
        <button
          type="button"
          onClick={() => setVisibleMatches((v) => v + 12)}
          className="w-full h-11 rounded-2xl border border-slate-300 dark:border-[#243968] bg-white dark:bg-[#0b1530] text-xs font-bold text-slate-700 dark:text-[#bcd0f2] hover:bg-slate-50 dark:hover:bg-[#101f44]"
        >
          Load More ({filteredByTab.length - visibleMatches})
        </button>
      ) : null}

      {activeTab !== 'ongoing' ? (
        <>
          <AdMobNativeCard
            pubSet={pubSet}
            adId={
              activeTab === 'results'
                ? 'results_app_promo'
                : title.toLowerCase().includes('free')
                ? 'free_match_native'
                : 'tournaments_native'
            }
            isAppPromo={activeTab === 'results'}
            suppressAds={suppressAds}
          />
          <AdMobBannerSlot
            pubSet={pubSet}
            placement={
              activeTab === 'results'
                ? 'results'
                : title.toLowerCase().includes('free')
                ? 'free_match'
                : 'tournaments'
            }
            suppressAds={suppressAds}
          />
        </>
      ) : null}

      {/* Floating Trophy Leaderboard Button */}
      {pubSet.leaderboardEnabled !== false ? (
        <button
          type="button"
          onClick={onOpenLeaderboard}
          aria-label="Top Players Leaderboard"
          className="fixed bottom-20 right-4 z-30 w-13 h-13 rounded-full bg-purple-600 hover:bg-purple-500 text-white shadow-[0_8px_24px_rgba(147,51,234,0.45)] flex items-center justify-center transition-transform active:scale-95"
        >
          <Trophy className="w-6 h-6" />
        </button>
      ) : null}
    </div>
  );
}

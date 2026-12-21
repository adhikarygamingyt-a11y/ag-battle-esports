import { AlertTriangle, Coins, Film, Loader2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PublicSettings, Tournament } from '../types/ag';
import { formatFriendlyAdError, watchJoinAdMobRewardedAd } from '../utils/admobBridge';
import { AgCoinIcon } from './AgCoinIcon';

interface WatchJoinAdModalProps {
  tournament: Tournament | null;
  uid: string;
  pubSet: PublicSettings;
  onClose: () => void;
  onAdVerifiedContinue: (tournament: Tournament) => void;
  onFallbackContinueWithoutAd: (tournament: Tournament) => void;
}

export function WatchJoinAdModal({
  tournament,
  uid,
  pubSet,
  onClose,
  onAdVerifiedContinue,
  onFallbackContinueWithoutAd,
}: WatchJoinAdModalProps) {
  const [phase, setPhase] = useState<'loading' | 'verifying' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const inFlightRef = useRef(false);

  const startAdFlow = useCallback(
    async (target: Tournament) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setPhase('loading');
      setErrorMessage('');
      try {
        const purpose = target.fee <= 0 ? 'watch_and_join_free' : 'watch_and_join_paid';
        await watchJoinAdMobRewardedAd(pubSet, uid, purpose);
        setPhase('verifying');
        onAdVerifiedContinue(target);
      } catch (err) {
        setPhase('error');
        setErrorMessage(
          formatFriendlyAdError(
            err,
            'Unable to load the Google AdMob rewarded video right now.'
          )
        );
      } finally {
        inFlightRef.current = false;
      }
    },
    [onAdVerifiedContinue, pubSet, uid]
  );

  useEffect(() => {
    if (!tournament) return;
    void startAdFlow(tournament);
  }, [tournament, startAdFlow]);

  if (!tournament) return null;

  const isFreeMatch = tournament.fee <= 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Watch Ad and Join Match"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#243d73] bg-[#0a142d] text-white shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1b2e5a] flex items-center justify-between gap-3 bg-[#081024]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#1a6eff]/20 border border-[#3b82f6]/40 flex items-center justify-center shrink-0">
              <Film className="w-4 h-4 text-[#60a5fa]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold uppercase tracking-wide truncate">
                Watch Ad &amp; Join Match
              </h2>
              <p className="text-[11px] text-[#94a3b8] truncate">
                {tournament.title} {tournament.shortId || ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[#1d315c] bg-[#0d1936] hover:bg-[#152752] flex items-center justify-center text-[#94a3b8] hover:text-white shrink-0"
            aria-label="Close Watch & Join modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl border border-[#1d315c] bg-[#081024] p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#94a3b8] font-semibold">Match Type</span>
              <span className="font-extrabold text-white uppercase">
                {tournament.matchType || 'Squad'} · {tournament.mode}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#94a3b8] font-semibold">Schedule</span>
              <span className="font-bold text-slate-200">{tournament.time || 'Schedule TBA'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#94a3b8] font-semibold">Entry Fee</span>
              {isFreeMatch ? (
                <span className="font-extrabold text-emerald-400">FREE ENTRY (0 Coins)</span>
              ) : (
                <span className="inline-flex items-center gap-1 font-extrabold text-[#f5b727]">
                  <AgCoinIcon size="xs" />
                  <span>{tournament.fee} AG Coins</span>
                </span>
              )}
            </div>
          </div>

          {!isFreeMatch ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/30 px-3.5 py-2.5 flex items-start gap-2.5 text-[11px] text-amber-100">
              <Coins className="w-4 h-4 text-[#f5b727] shrink-0 mt-0.5" />
              <p>
                Watching the ad continues directly to the Paid Match slot &amp; payment form. The full{' '}
                <span className="font-extrabold text-[#f5b727]">{tournament.fee} AG Coins</span> entry fee still applies upon confirming your slot.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/25 px-3.5 py-2.5 flex items-start gap-2.5 text-[11px] text-emerald-100">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <p>
                After watching this short Google AdMob rewarded video, your Free Match registration form will open automatically.
              </p>
            </div>
          )}

          {phase === 'loading' || phase === 'verifying' ? (
            <div className="rounded-xl border border-[#1d315c] bg-[#071127] p-5 text-center space-y-2.5">
              <Loader2 className="w-7 h-7 text-[#38bdf8] animate-spin mx-auto" />
              <p className="text-xs font-extrabold text-white">
                {phase === 'verifying'
                  ? 'Ad Verified! Opening Registration Form...'
                  : 'Loading Google AdMob Rewarded Ad...'}
              </p>
              <p className="text-[11px] text-[#94a3b8]">
                Please watch the complete ad without closing early.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3.5 flex items-start gap-2.5 text-xs text-rose-100 overflow-hidden">
                <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="font-extrabold text-rose-200">Rewarded Ad Not Completed</p>
                  <p className="text-[11px] text-rose-100/90 mt-0.5 break-words [overflow-wrap:anywhere]">
                    {errorMessage}
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => void startAdFlow(tournament)}
                  className="w-full sm:flex-1 min-h-[44px] py-2.5 px-4 shrink-0 rounded-xl bg-[#1a6eff] hover:bg-[#1359d6] text-xs font-extrabold uppercase tracking-wide text-white inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <RefreshCw className="w-4 h-4 shrink-0" />
                  <span>Retry Watch Ad</span>
                </button>
                <button
                  type="button"
                  onClick={() => onFallbackContinueWithoutAd(tournament)}
                  className="w-full sm:flex-1 min-h-[44px] py-2.5 px-4 shrink-0 rounded-xl border border-[#2b457e] bg-[#0e1b3c] hover:bg-[#162957] text-xs font-extrabold uppercase tracking-wide text-slate-100 inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <span>Continue Without Ad</span>
                </button>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full h-9 rounded-lg text-[11px] font-bold text-[#94a3b8] hover:text-white"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

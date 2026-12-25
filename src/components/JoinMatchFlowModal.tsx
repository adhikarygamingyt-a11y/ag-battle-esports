import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Pencil,
  ShieldCheck,
  Square,
  CheckSquare,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_LOGO_URL } from '../firebase';
import { getSlotTeamPosition, joinTournamentSlot } from '../services/agBattleService';
import { PublicSettings, Tournament, TournamentSlot, UserProfile } from '../types/ag';
import { AgCoinIcon } from './AgCoinIcon';

export type JoinMatchStep = 'position' | 'confirm' | 'success';

interface JoinMatchFlowModalProps {
  tournament: Tournament | null;
  profile: UserProfile;
  takenSlots: TournamentSlot[];
  pubSet: PublicSettings;
  joinViaAdVerified?: boolean;
  onClose: () => void;
  onJoinSuccess: (tournament: Tournament, slotNumber: number) => void;
  onOpenWallet: () => void;
  onJoinedComplete?: () => Promise<void>;
}

export function JoinMatchFlowModal({
  tournament,
  profile,
  takenSlots,
  pubSet,
  joinViaAdVerified = false,
  onClose,
  onJoinSuccess,
  onOpenWallet,
  onJoinedComplete,
}: JoinMatchFlowModalProps) {
  const [step, setStep] = useState<JoinMatchStep>('position');
  const [selectedSlot, setSelectedSlot] = useState<number>(0);
  const [ignDraft, setIgnDraft] = useState<string>('');
  const [editingIgn, setEditingIgn] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bookedIgn, setBookedIgn] = useState<string>('');
  const submittingRef = useRef(false);

  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;

  // Reset modal state whenever a different tournament opens
  useEffect(() => {
    if (!tournament) return;
    setStep('position');
    setSelectedSlot(0);
    setIgnDraft((profile.ign || profile.name || '').trim());
    setEditingIgn(false);
    setSubmitting(false);
    setErrorMsg(null);
    setBookedIgn('');
    submittingRef.current = false;
  }, [tournament?.id]);

  // Keep player's selected slot safe if another user books it live
  useEffect(() => {
    if (!selectedSlot) return;
    const justTaken = takenSlots.some((s) => s.slot === selectedSlot);
    if (justTaken && step !== 'success') {
      setSelectedSlot(0);
      setStep('position');
      setErrorMsg('That team position was just booked by another player. Please choose another slot.');
    }
  }, [takenSlots, selectedSlot, step]);

  const takenSlotSet = useMemo(() => {
    const set = new Set<number>();
    takenSlots.forEach((s) => set.add(s.slot));
    return set;
  }, [takenSlots]);

  if (!tournament) return null;

  const totalSlots = Math.max(1, Math.min(100, Number(tournament.slots) || 1));
  const takenCount = takenSlotSet.size;
  const availableCount = Math.max(0, totalSlots - takenCount);
  const selectedMeta = selectedSlot ? getSlotTeamPosition(selectedSlot, tournament.matchType) : null;
  const isSquadOrDuo =
    (tournament.matchType || 'Solo').toLowerCase() === 'squad' ||
    (tournament.matchType || 'Solo').toLowerCase() === 'duo';

  const currentCoins = Number(profile.coins) || 0;
  const entryFee = Math.max(0, Number(tournament.fee) || 0);
  const remainingCoins = currentCoins - entryFee;
  const insufficientBalance = remainingCoins < 0;
  const cleanedIgn = ignDraft.trim();

  const handleCloseSafe = () => {
    if (submitting) return;
    onClose();
  };

  const handleNextToConfirm = () => {
    if (!selectedSlot) {
      setErrorMsg('Please select an available team position to continue.');
      return;
    }
    if (takenSlotSet.has(selectedSlot)) {
      setSelectedSlot(0);
      setErrorMsg('Selected position is no longer available. Choose another one.');
      return;
    }
    setErrorMsg(null);
    if (!ignDraft.trim()) {
      setIgnDraft((profile.ign || profile.name || '').trim());
    }
    setStep('confirm');
  };

  const handleJoinNow = async () => {
    if (submittingRef.current || submitting) return;
    if (!selectedSlot) {
      setStep('position');
      setErrorMsg('Please select a team position first.');
      return;
    }
    if (takenSlotSet.has(selectedSlot)) {
      setSelectedSlot(0);
      setStep('position');
      setErrorMsg('That slot was just taken. Please pick another position.');
      return;
    }
    if (!cleanedIgn || cleanedIgn.length < 1 || cleanedIgn.length > 60) {
      setEditingIgn(true);
      setErrorMsg('Enter a valid in-game name (1 to 60 characters).');
      return;
    }
    if (!/^\d{6,14}$/.test(profile.ffuid || '')) {
      setErrorMsg('Please add a valid Free Fire UID (6–14 digits) in your Profile first.');
      return;
    }
    if (insufficientBalance) {
      setErrorMsg('Not enough AG Coins. Add coins to your wallet to join this match.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await joinTournamentSlot(profile, tournament, selectedSlot, cleanedIgn);
      setBookedIgn(cleanedIgn);
      if (onJoinedComplete) {
        await onJoinedComplete().catch(() => {});
      }
      setStep('success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not join tournament. Please try again.';
      setErrorMsg(msg);
      if (msg.toLowerCase().includes('taken')) {
        setSelectedSlot(0);
        setStep('position');
      }
    } finally {
      setSubmitting(false);
      submittingRef.current = false;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/82 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && step !== 'success') {
          handleCloseSafe();
        }
      }}
    >
      {/* ==================== STEP 3: ANIMATED SUCCESS POPUP ==================== */}
      {step === 'success' ? (
        <div className="ag-success-pop w-full max-w-sm m-4 rounded-3xl border border-emerald-500/50 bg-[#0b1530] p-6 text-center shadow-[0_24px_64px_rgba(0,0,0,0.75)] space-y-4">
          <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
            <div className="ag-success-ring absolute inset-0 rounded-full bg-emerald-500/20 border-2 border-emerald-400" />
            <div className="relative w-16 h-16 rounded-full bg-gradient-to-br from-emerald-400 to-green-600 flex items-center justify-center shadow-[0_0_28px_rgba(34,197,94,0.55)]">
              <Check className="w-9 h-9 text-slate-950 stroke-[3]" />
            </div>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-lg font-black uppercase tracking-wide text-emerald-300 leading-snug">
              SUCCESSFULLY JOINED THE MATCH!
            </h2>
            <p className="text-xs text-[#cbd5e1]">
              Your tournament entry has been confirmed.
            </p>
          </div>

          <div className="rounded-2xl border border-[#1f3668] bg-[#081024] p-3.5 text-left space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8ea6cf] font-semibold">Match</span>
              <span className="font-extrabold text-white truncate max-w-[180px]">
                {tournament.title}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8ea6cf] font-semibold">Position</span>
              <span className="font-extrabold text-sky-300">
                {selectedMeta ? selectedMeta.label : `Slot #${selectedSlot}`}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8ea6cf] font-semibold">Player IGN</span>
              <span className="font-extrabold text-[#facc15] truncate max-w-[180px]">
                {bookedIgn || cleanedIgn}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8ea6cf] font-semibold">Entry Paid</span>
              <span className="inline-flex items-center gap-1 font-extrabold text-white tabular-nums">
                {entryFee <= 0 ? (
                  'FREE'
                ) : (
                  <>
                    <AgCoinIcon size="xs" />
                    {entryFee}
                  </>
                )}
              </span>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={() => onJoinSuccess(tournament, selectedSlot)}
              className="ag-gold-join-btn w-full h-12 rounded-2xl text-xs font-black uppercase tracking-wider text-slate-950"
            >
              VIEW MATCH DETAILS
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-full h-11 rounded-2xl border border-[#243b6e] bg-[#0e1938] hover:bg-[#15244c] text-xs font-extrabold uppercase tracking-wider text-white transition-colors"
            >
              OK
            </button>
          </div>
        </div>
      ) : (
        /* ==================== STEP 1 & STEP 2 SHEET ==================== */
        <div className="ag-modal-slide-up w-full max-w-xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-[#26407a] bg-[#080f22] text-white shadow-[0_24px_64px_rgba(0,0,0,0.8)] overflow-hidden">
          {/* Top Header */}
          <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[#1c2f59] bg-gradient-to-r from-[#0b1530] via-[#121d42] to-[#0b1530]">
            <div className="flex items-center gap-2.5 min-w-0">
              {step === 'confirm' ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setErrorMsg(null);
                    setStep('position');
                  }}
                  className="w-9 h-9 rounded-full bg-[#132248] border border-[#27407a] flex items-center justify-center text-white hover:bg-[#1b2f61] shrink-0 disabled:opacity-50"
                  aria-label="Back to Select Match Position"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              ) : (
                <img
                  src={logoSrc}
                  alt={pubSet.appName}
                  className="w-9 h-9 rounded-full border border-sky-400/40 object-cover shrink-0"
                  referrerPolicy="no-referrer"
                />
              )}
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-black tracking-wide text-white truncate">
                  {step === 'position' ? 'Select Match Position' : 'Joining Match'}
                </h2>
                <p className="text-[11px] text-[#94a3b8] truncate">
                  {tournament.title} · {tournament.matchType || 'Solo'} ·{' '}
                  {entryFee <= 0 ? 'FREE ENTRY' : `${entryFee} AG Coins`}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={handleCloseSafe}
              className="w-9 h-9 rounded-full bg-[#132248] border border-[#24396b] flex items-center justify-center text-slate-300 hover:text-white shrink-0 disabled:opacity-50"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Step Body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Step Progress Dots */}
            <div className="flex items-center justify-center gap-2 text-[10px] font-extrabold uppercase tracking-wider">
              <span
                className={`px-2.5 py-1 rounded-full border ${
                  step === 'position'
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                }`}
              >
                1. Position
              </span>
              <span className="w-5 h-px bg-[#24396b]" />
              <span
                className={`px-2.5 py-1 rounded-full border ${
                  step === 'confirm'
                    ? 'bg-amber-400/20 border-amber-400 text-[#facc15]'
                    : 'bg-[#0e1938] border-[#1f3466] text-[#64748b]'
                }`}
              >
                2. Confirm
              </span>
            </div>

            {joinViaAdVerified ? (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/35 px-3 py-2 text-[11px] font-semibold text-emerald-200 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  Rewarded Ad Verified · Select your match position below
                  {entryFee > 0 ? ` (Entry fee ${entryFee} AG Coins applies).` : '.'}
                </span>
              </div>
            ) : null}

            {errorMsg ? (
              <div className="rounded-xl border border-red-500/50 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-100 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            ) : null}

            {step === 'position' ? (
              /* ==================== STEP 1: SELECT MATCH POSITION ==================== */
              <div className="space-y-3.5">
                {/* Slot Availability Stats */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl border border-[#1f3466] bg-[#0b1530] py-2 px-2">
                    <p className="text-[10px] font-bold uppercase text-[#8ea6cf]">Available</p>
                    <p className="text-sm font-black text-emerald-400 tabular-nums mt-0.5">
                      {availableCount}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#1f3466] bg-[#0b1530] py-2 px-2">
                    <p className="text-[10px] font-bold uppercase text-[#8ea6cf]">Selected</p>
                    <p className="text-sm font-black text-sky-400 tabular-nums mt-0.5">
                      {selectedSlot ? '1/1' : '0/1'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#1f3466] bg-[#0b1530] py-2 px-2">
                    <p className="text-[10px] font-bold uppercase text-[#8ea6cf]">Booked</p>
                    <p className="text-sm font-black text-slate-400 tabular-nums mt-0.5">
                      {takenCount}/{totalSlots}
                    </p>
                  </div>
                </div>

                {/* Responsive Team Position Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {Array.from({ length: totalSlots }, (_, idx) => {
                    const slotNum = idx + 1;
                    const meta = getSlotTeamPosition(slotNum, tournament.matchType);
                    const isTaken = takenSlotSet.has(slotNum);
                    const isSelected = selectedSlot === slotNum;

                    return (
                      <button
                        key={slotNum}
                        type="button"
                        disabled={isTaken}
                        onClick={() => {
                          setErrorMsg(null);
                          setSelectedSlot((prev) => (prev === slotNum ? 0 : slotNum));
                        }}
                        aria-pressed={isSelected}
                        aria-label={`Team ${meta.team} Position ${meta.position} Slot ${slotNum}${
                          isTaken ? ' unavailable' : isSelected ? ' selected' : ' available'
                        }`}
                        className={`ag-card-enter relative rounded-2xl border p-3 text-left transition-all duration-150 flex flex-col justify-between gap-2 active:scale-[0.97] ${
                          isTaken
                            ? 'border-dashed border-[#243459] bg-[#0a1124]/60 text-slate-500 cursor-not-allowed opacity-60'
                            : isSelected
                            ? 'border-sky-400 bg-gradient-to-br from-[#1b3678] via-[#2b1f66] to-[#112456] text-white shadow-[0_0_20px_rgba(47,123,255,0.45)] ring-1 ring-purple-400/60'
                            : 'border-[#1f3466] bg-[#0c1733] text-white hover:border-[#3b66bd] hover:bg-[#101f44]'
                        }`}
                        style={{ animationDelay: `${Math.min(idx * 18, 240)}ms` }}
                      >
                        <div className="flex items-start justify-between gap-1">
                          <div>
                            <span
                              className={`text-xs font-black tracking-wide block ${
                                isTaken
                                  ? 'text-slate-500'
                                  : isSelected
                                  ? 'text-[#facc15]'
                                  : 'text-white'
                              }`}
                            >
                              Team {meta.team}
                            </span>
                            <span className="text-[10px] font-bold text-[#8ea6cf] uppercase">
                              {isSquadOrDuo ? `Pos ${meta.position}` : `Slot #${slotNum}`}
                            </span>
                          </div>
                          {isTaken ? (
                            <span className="px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 text-[9px] font-black uppercase">
                              FULL
                            </span>
                          ) : isSelected ? (
                            <CheckSquare className="w-5 h-5 text-sky-300 shrink-0" />
                          ) : (
                            <Square className="w-5 h-5 text-[#49639c] shrink-0" />
                          )}
                        </div>
                        <div className="flex items-center justify-between text-[10px] font-bold">
                          <span className={isSelected ? 'text-sky-200' : 'text-[#6e85b3]'}>
                            #{slotNum}
                          </span>
                          <span
                            className={
                              isTaken
                                ? 'text-slate-500'
                                : isSelected
                                ? 'text-emerald-300'
                                : 'text-emerald-400/80'
                            }
                          >
                            {isTaken ? 'Booked' : isSelected ? 'Selected' : 'Open'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* ==================== STEP 2: JOINING MATCH ==================== */
              <div className="space-y-4 ag-card-enter">
                {/* Live Coin Balance Card */}
                <div className="ag-neon-border-pulse rounded-2xl border border-[#2c4a8d] bg-gradient-to-br from-[#0e1b3f] via-[#131940] to-[#0a142e] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-9 h-9 rounded-xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center text-[#facc15]">
                        <Wallet className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                          Your Coin Balance
                        </p>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <AgCoinIcon size="sm" />
                          <span className="text-xl font-black text-white tabular-nums">
                            {currentCoins}
                          </span>
                        </div>
                      </div>
                    </div>

                    {insufficientBalance ? (
                      <button
                        type="button"
                        onClick={() => {
                          handleCloseSafe();
                          onOpenWallet();
                        }}
                        className="h-9 px-3.5 rounded-xl bg-[#1ea1ff] hover:bg-sky-400 text-[11px] font-black text-slate-950 uppercase tracking-wide shrink-0"
                      >
                        Add Coins
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                        Ready
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#1e315d] text-xs">
                    <div className="flex items-center justify-between bg-[#081024] rounded-xl px-3 py-2 border border-[#1a2b52]">
                      <span className="text-[#8ea6cf] font-semibold">Entry Fee</span>
                      <span className="font-extrabold text-[#facc15] tabular-nums inline-flex items-center gap-1">
                        {entryFee <= 0 ? (
                          'FREE'
                        ) : (
                          <>
                            <AgCoinIcon size="xs" />
                            {entryFee}
                          </>
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between bg-[#081024] rounded-xl px-3 py-2 border border-[#1a2b52]">
                      <span className="text-[#8ea6cf] font-semibold">Balance After</span>
                      <span
                        className={`font-extrabold tabular-nums inline-flex items-center gap-1 ${
                          insufficientBalance ? 'text-red-400' : 'text-emerald-300'
                        }`}
                      >
                        <AgCoinIcon size="xs" />
                        {remainingCoins}
                      </span>
                    </div>
                  </div>
                </div>

                {/* ENTER PLAYER DETAILS 3-Column Table */}
                <div className="rounded-2xl border border-[#243b6e] bg-[#0c1633] overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#1d315c] bg-[#101e42] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-sky-400" />
                      <h3 className="text-xs font-black uppercase tracking-wider text-white">
                        ENTER PLAYER DETAILS
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingIgn((v) => !v)}
                      className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-[#1a2f63] hover:bg-[#244085] border border-sky-400/40 text-[10.5px] font-black uppercase tracking-wide text-sky-200 transition-colors"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>{editingIgn ? 'DONE' : 'EDIT'}</span>
                    </button>
                  </div>

                  {/* Table Header */}
                  <div className="grid grid-cols-12 gap-2 px-4 py-2 bg-[#091229] border-b border-[#1a2c54] text-[10px] font-extrabold uppercase tracking-wider text-[#8ea6cf]">
                    <div className="col-span-3">Team</div>
                    <div className="col-span-3">Position</div>
                    <div className="col-span-6">Player Details</div>
                  </div>

                  {/* Table Row */}
                  <div className="grid grid-cols-12 gap-2 items-center px-4 py-3.5 text-xs">
                    <div className="col-span-3 font-black text-white">
                      Team {selectedMeta?.team ?? 1}
                    </div>
                    <div className="col-span-3">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-purple-500/20 border border-purple-400/40 text-[11px] font-black text-purple-200">
                        Pos {selectedMeta?.position ?? 'A'}
                      </span>
                    </div>
                    <div className="col-span-6 min-w-0">
                      {editingIgn ? (
                        <input
                          type="text"
                          value={ignDraft}
                          onChange={(e) => setIgnDraft(e.target.value.slice(0, 60))}
                          placeholder="Enter In-Game Name"
                          autoFocus
                          className="w-full h-9 rounded-lg border border-sky-400 bg-[#071024] px-2.5 text-xs font-bold text-white outline-none focus:ring-2 focus:ring-sky-500/40"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setEditingIgn(true)}
                          className="text-left w-full group"
                        >
                          <p className="font-extrabold text-white truncate group-hover:text-sky-300 transition-colors">
                            {cleanedIgn || 'Tap EDIT to add IGN'}
                          </p>
                          <p className="text-[10.5px] font-mono text-[#8ea6cf] truncate mt-0.5">
                            UID: {profile.ffuid || 'Not set'}
                          </p>
                        </button>
                      )}
                    </div>
                  </div>
                  {editingIgn ? (
                    <div className="px-4 pb-3 text-[10.5px] text-[#94a3b8]">
                      Enter your exact Free Fire in-game name so the room host can verify your slot #{selectedSlot}.
                    </div>
                  ) : null}
                </div>

                {/* Room Safety Reminder */}
                <div className="rounded-xl border border-[#1d315c] bg-[#0a1329] px-3.5 py-2.5 text-[11px] text-[#cbd5e1] leading-relaxed">
                  Please join with the exact Free Fire account shown above. Slot #{selectedSlot} (
                  {selectedMeta?.label}) will be locked to your account immediately after confirmation.
                </div>
              </div>
            )}
          </div>

          {/* Sticky Bottom CTA */}
          <div className="shrink-0 p-4 border-t border-[#1c2f59] bg-[#091229]">
            {step === 'position' ? (
              <button
                type="button"
                disabled={!selectedSlot}
                onClick={handleNextToConfirm}
                className={`w-full h-12 rounded-2xl text-sm font-black uppercase tracking-wider transition-all ${
                  selectedSlot
                    ? 'bg-gradient-to-r from-[#2f7bff] via-[#5b4bff] to-[#7c3aed] text-white shadow-[0_8px_24px_rgba(47,123,255,0.45)] active:scale-[0.98]'
                    : 'bg-[#172447] text-[#64748b] cursor-not-allowed'
                }`}
              >
                {selectedSlot ? 'NEXT (1/1 FULL)' : 'NEXT (0/1)'}
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting || insufficientBalance}
                onClick={() => void handleJoinNow()}
                className="ag-gold-join-btn w-full h-13 rounded-2xl text-sm font-black uppercase tracking-wider text-slate-950 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submitting
                  ? 'CONFIRMING ENTRY...'
                  : insufficientBalance
                  ? 'INSUFFICIENT COIN BALANCE'
                  : 'JOIN NOW'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Copy,
  KeyRound,
  Lock,
  LogIn,
  Shield,
  Trophy,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getDefaultMatchBannerImage } from '../assets/modeArtwork';
import { db, DEFAULT_LOGO_URL } from '../firebase';
import { getSlotTeamPosition, parseTournamentStartMs } from '../services/agBattleService';
import {
  PublicSettings,
  Tournament,
  TournamentCredentials,
  TournamentRegistration,
  TournamentSlot,
  UserProfile,
} from '../types/ag';
import { modeToBannerId } from '../utils/imageUtils';
import { AgCoinIcon } from './AgCoinIcon';

export type MatchDetailSection = 'view_match' | 'view_entries' | 'my_entries' | 'joined';

interface MatchDetailViewProps {
  tournament: Tournament;
  profile: UserProfile;
  modeBanners: Record<string, string>;
  myRegistration?: TournamentRegistration;
  credentials?: TournamentCredentials | null;
  joinedTournaments: Tournament[];
  myRegistrations: Record<string, TournamentRegistration>;
  pubSet: PublicSettings;
  initialSection?: MatchDetailSection;
  onBack: () => void;
  onJoinMatch: (t: Tournament) => void;
  onSelectTournament: (t: Tournament) => void;
  onCopy: (text: string, label: string) => void;
}

interface CountdownParts {
  hasTarget: boolean;
  isLive: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

function computeCountdown(targetMs: number | null, nowMs: number): CountdownParts {
  if (!targetMs || !Number.isFinite(targetMs)) {
    return { hasTarget: false, isLive: false, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { hasTarget: true, isLive: true, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { hasTarget: true, isLive: false, days, hours, minutes, seconds };
}

function CircularCountdownRing({
  label,
  value,
  max,
  strokeColor,
}: {
  label: string;
  value: number;
  max: number;
  strokeColor: string;
}) {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const safeMax = Math.max(1, max);
  const progress = Math.max(0, Math.min(1, value / safeMax));
  const dashOffset = circumference * (1 - progress);

  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative w-16 h-16 sm:w-[70px] sm:h-[70px]">
        <svg className="w-full h-full -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            stroke="#16264d"
            strokeWidth="4.5"
          />
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{
              transition: 'stroke-dashoffset 0.55s ease',
              filter: `drop-shadow(0 0 6px ${strokeColor})`,
            }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-base sm:text-lg font-black text-white tabular-nums">
            {String(value).padStart(2, '0')}
          </span>
        </div>
      </div>
      <span className="text-[10px] font-extrabold uppercase tracking-widest text-[#94a3b8]">
        {label}
      </span>
    </div>
  );
}

function maskUidTail(uidStr?: string): string {
  const cleaned = (uidStr || '').trim();
  if (cleaned.length <= 4) return cleaned || '—';
  return `••••${cleaned.slice(-4)}`;
}

export function MatchDetailView({
  tournament,
  profile,
  modeBanners,
  myRegistration,
  credentials,
  joinedTournaments,
  myRegistrations,
  pubSet,
  initialSection = 'view_match',
  onBack,
  onJoinMatch,
  onSelectTournament,
  onCopy,
}: MatchDetailViewProps) {
  const [activeSection, setActiveSection] = useState<MatchDetailSection>(initialSection);
  const [slots, setSlots] = useState<TournamentSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState<boolean>(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;

  useEffect(() => {
    setActiveSection(initialSection);
  }, [tournament.id, initialSection]);

  // Real-time Firestore listener for confirmed tournament slots (sorted client-side, no composite index needed)
  useEffect(() => {
    setLoadingSlots(true);
    const q = query(
      collection(db, 'tournaments', tournament.id, 'slots'),
      where('tournamentId', '==', tournament.id)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TournamentSlot, 'id'>) }))
          .sort((a, b) => a.slot - b.slot);
        setSlots(list);
        setLoadingSlots(false);
      },
      () => {
        setLoadingSlots(false);
      }
    );
    return () => unsub();
  }, [tournament.id]);

  // Live 1-second timer tick for circular countdown
  const targetStartMs = useMemo(() => parseTournamentStartMs(tournament.time), [tournament.time]);
  useEffect(() => {
    if (!targetStartMs) return undefined;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [targetStartMs]);

  const countdown = computeCountdown(targetStartMs, nowMs);
  const bannerImg =
    tournament.match_banner_url?.trim() ||
    tournament.banner?.trim() ||
    modeBanners[tournament.mode] ||
    modeBanners[modeToBannerId(tournament.mode)] ||
    getDefaultMatchBannerImage(tournament.mode);

  const isRegistered = Boolean(myRegistration);
  const roomPublished = Boolean(credentials?.room?.trim());
  const isFull = tournament.filledSlots >= tournament.slots;
  const canJoin = !isRegistered && !isFull && tournament.status === 'open';
  const mySlotEntry = slots.find((s) => s.userId === profile.uid);
  const myMeta = myRegistration
    ? getSlotTeamPosition(myRegistration.slot, tournament.matchType)
    : null;

  return (
    <div className="space-y-4 pb-10 ag-page-fade">
      {/* Top Bar: Back + "View More" + Existing AG-BATTLE Logo */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="w-10 h-10 rounded-full bg-[#0e1938] border border-[#243b6e] flex items-center justify-center text-white hover:bg-[#162756] shrink-0"
          aria-label="Back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-base font-black uppercase tracking-wider text-white truncate">
          View More
        </h1>
        <img
          src={logoSrc}
          alt={pubSet.appName}
          className="w-10 h-10 rounded-full border border-sky-400/50 object-cover shrink-0 shadow-[0_0_12px_rgba(47,123,255,0.35)]"
          referrerPolicy="no-referrer"
        />
      </div>

      {/* Match Banner Card */}
      <div className="ag-card-enter rounded-3xl overflow-hidden border border-[#22396e] bg-[#0b1530] shadow-xl">
        <div className="relative h-44 bg-[#071024]">
          <img
            src={bannerImg}
            alt={tournament.title}
            className="w-full h-full object-cover"
            referrerPolicy="no-referrer"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b1530] via-black/35 to-transparent" />
          <div className="absolute top-3 left-3 flex items-center gap-2">
            <img
              src={logoSrc}
              alt={pubSet.appName}
              className="w-8 h-8 rounded-full border border-white/40 object-cover"
              referrerPolicy="no-referrer"
            />
            <span className="px-2.5 py-0.5 rounded-md bg-black/70 border border-sky-400/40 text-[10px] font-black uppercase tracking-wider text-sky-300">
              {tournament.mode} · {tournament.matchType || 'Solo'}
            </span>
          </div>
          <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-lg font-black text-white leading-tight truncate">
                {tournament.title} {tournament.shortId ? tournament.shortId : ''}
              </h2>
              <p className="text-[11px] text-[#cbd5e1] flex items-center gap-1 mt-0.5">
                <Calendar className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="truncate">{tournament.time || 'Schedule TBA'}</span>
              </p>
            </div>
            <span
              className={`shrink-0 px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider ${
                tournament.status === 'ongoing'
                  ? 'bg-amber-400 text-slate-950'
                  : tournament.status === 'open'
                  ? 'bg-emerald-500 text-slate-950'
                  : tournament.status === 'cancelled'
                  ? 'bg-red-600 text-white'
                  : 'bg-[#1f3466] text-sky-200'
              }`}
            >
              {tournament.status}
            </span>
          </div>
        </div>

        {/* Quick Stats Grid */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 p-3.5 text-center border-t border-[#1b2e58]">
          <div className="rounded-xl bg-[#081024] border border-[#1a2b52] p-2">
            <p className="text-[9.5px] font-bold uppercase text-[#8ea6cf]">Prize Pool</p>
            <p className="inline-flex items-center justify-center gap-1 text-xs font-black text-[#facc15] mt-0.5 tabular-nums">
              <AgCoinIcon size="xs" />
              {tournament.prize}
            </p>
          </div>
          <div className="rounded-xl bg-[#081024] border border-[#1a2b52] p-2">
            <p className="text-[9.5px] font-bold uppercase text-[#8ea6cf]">Per Kill</p>
            <p className="inline-flex items-center justify-center gap-1 text-xs font-black text-white mt-0.5 tabular-nums">
              <AgCoinIcon size="xs" />
              {tournament.perKill ?? 0}
            </p>
          </div>
          <div className="rounded-xl bg-[#081024] border border-[#1a2b52] p-2">
            <p className="text-[9.5px] font-bold uppercase text-[#8ea6cf]">Entry Fee</p>
            <p className="text-xs font-black text-emerald-400 mt-0.5 tabular-nums">
              {tournament.fee <= 0 ? 'FREE' : `${tournament.fee} AG`}
            </p>
          </div>
          <div className="rounded-xl bg-[#081024] border border-[#1a2b52] p-2">
            <p className="text-[9.5px] font-bold uppercase text-[#8ea6cf]">Type</p>
            <p className="text-xs font-black text-white mt-0.5">
              {tournament.matchType || 'Solo'}
            </p>
          </div>
          <div className="rounded-xl bg-[#081024] border border-[#1a2b52] p-2">
            <p className="text-[9.5px] font-bold uppercase text-[#8ea6cf]">Map</p>
            <p className="text-xs font-black text-sky-300 mt-0.5 uppercase truncate">
              {tournament.map || 'BERMUDA'}
            </p>
          </div>
          <div className="rounded-xl bg-[#081024] border border-[#1a2b52] p-2">
            <p className="text-[9.5px] font-bold uppercase text-[#8ea6cf]">Slots</p>
            <p className="text-xs font-black text-white mt-0.5 tabular-nums">
              {tournament.filledSlots}/{tournament.slots}
            </p>
          </div>
        </div>
      </div>

      {/* Live Circular Countdown Timer ("Game Start In") */}
      <div className="ag-neon-border-pulse rounded-3xl border border-[#2c4687] bg-gradient-to-br from-[#0c1636] via-[#13153b] to-[#0a132c] p-5 text-center space-y-3.5">
        <p className="text-xs font-black uppercase tracking-[0.2em] text-purple-300">
          Game Start In
        </p>

        {countdown.hasTarget && !countdown.isLive ? (
          <div className="grid grid-cols-4 gap-2 max-w-sm mx-auto">
            <CircularCountdownRing
              label="DAYS"
              value={countdown.days}
              max={Math.max(30, countdown.days)}
              strokeColor="#7c3aed"
            />
            <CircularCountdownRing
              label="HOURS"
              value={countdown.hours}
              max={24}
              strokeColor="#3b82f6"
            />
            <CircularCountdownRing
              label="MINUTES"
              value={countdown.minutes}
              max={60}
              strokeColor="#06b6d4"
            />
            <CircularCountdownRing
              label="SECONDS"
              value={countdown.seconds}
              max={60}
              strokeColor="#f59e0b"
            />
          </div>
        ) : countdown.isLive || tournament.status === 'ongoing' ? (
          <div className="py-3">
            <span className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-xs font-black uppercase tracking-widest text-emerald-300">
              <CheckCircle2 className="w-4 h-4" />
              {tournament.status === 'done'
                ? 'MATCH COMPLETED'
                : tournament.status === 'cancelled'
                ? 'MATCH CANCELLED'
                : 'MATCH LIVE / STARTING'}
            </span>
          </div>
        ) : (
          <div className="py-2 space-y-1">
            <p className="text-sm font-extrabold text-white">
              {tournament.time || 'Schedule To Be Announced'}
            </p>
            <p className="text-[11px] text-[#94a3b8]">
              Exact countdown starts once the match schedule time is set.
            </p>
          </div>
        )}
      </div>

      {/* 4 Match Navigation Buttons (2x2 Grid) */}
      <div className="grid grid-cols-2 gap-2.5">
        {(
          [
            { id: 'view_match' as MatchDetailSection, label: 'VIEW MATCH', icon: KeyRound },
            { id: 'view_entries' as MatchDetailSection, label: 'VIEW ENTRIES', icon: Users },
            { id: 'my_entries' as MatchDetailSection, label: 'MY ENTRIES', icon: ClipboardList },
            { id: 'joined' as MatchDetailSection, label: 'JOINED', icon: Trophy },
          ] as const
        ).map((btn) => {
          const Icon = btn.icon;
          const active = activeSection === btn.id;
          return (
            <button
              key={btn.id}
              type="button"
              onClick={() => setActiveSection(btn.id)}
              className={`h-12 rounded-2xl border text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-[0.98] ${
                active
                  ? 'border-sky-400 bg-gradient-to-r from-[#2563eb] via-[#4f46e5] to-[#7c3aed] text-white shadow-[0_6px_20px_rgba(47,123,255,0.4)]'
                  : 'border-[#1f3466] bg-[#0b1530] text-[#cbd5e1] hover:border-[#35569c] hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{btn.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Section Content */}
      {activeSection === 'view_match' ? (
        <div className="space-y-4 ag-card-enter">
          {/* Room Information Section */}
          <div className="rounded-3xl border border-[#243b6e] bg-[#0b1530] p-4 space-y-3.5 shadow-lg">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center text-[#facc15]">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black uppercase tracking-wide text-white">
                  Room Information
                </h3>
                <p className="text-[11px] text-[#94a3b8]">Official match room notices</p>
              </div>
            </div>

            <div className="space-y-2 text-[11px] font-extrabold uppercase tracking-wide">
              <div className="rounded-xl border border-amber-500/35 bg-amber-950/30 px-3 py-2.5 text-amber-200 leading-relaxed">
                ROOM ID AND PASSWORD WILL BE DISPLAYED HERE 4 TO 6 MINS PRIOR TO MATCH
              </div>
              <div className="rounded-xl border border-red-500/35 bg-red-950/30 px-3 py-2.5 text-red-200 leading-relaxed">
                STAY IN YOUR GIVEN ROOM SLOT OR YOU WILL BE KICKED FROM THE ROOM
              </div>
            </div>

            {/* Room Credentials Box */}
            {isRegistered && roomPublished && credentials ? (
              <div className="rounded-2xl border border-emerald-500/45 bg-emerald-950/30 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs font-black text-emerald-300 uppercase tracking-wider">
                  <span className="inline-flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4" />
                    Room Credentials Ready
                  </span>
                  {myMeta ? <span>{myMeta.label}</span> : null}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="rounded-xl bg-[#071024] border border-emerald-500/30 p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase text-[#8ea6cf]">Room ID</p>
                      <p className="text-sm font-mono font-black text-white truncate">
                        {credentials.room}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onCopy(credentials.room, 'Room ID')}
                      className="shrink-0 h-8 px-2.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[10px] font-black text-emerald-200 inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy Room ID</span>
                    </button>
                  </div>

                  <div className="rounded-xl bg-[#071024] border border-emerald-500/30 p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase text-[#8ea6cf]">Password</p>
                      <p className="text-sm font-mono font-black text-white truncate">
                        {credentials.rpass || 'None'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onCopy(credentials.rpass || '', 'Password')}
                      className="shrink-0 h-8 px-2.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-[10px] font-black text-sky-200 inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy Password</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-[#2c4687] bg-[#081024] p-4 text-center space-y-2">
                <Lock className="w-6 h-6 text-[#64748b] mx-auto" />
                <p className="text-xs font-bold text-[#cbd5e1]">
                  Room ID and Password will be displayed here
                </p>
                {!isRegistered ? (
                  <p className="text-[11px] text-[#8ea6cf]">
                    Join this match first to unlock private Room ID &amp; Password when the host publishes them.
                  </p>
                ) : (
                  <p className="text-[11px] text-[#8ea6cf]">
                    Your slot is confirmed ({myMeta?.label}). Refresh automatically updates once the admin publishes credentials.
                  </p>
                )}
              </div>
            )}

            {canJoin ? (
              <button
                type="button"
                onClick={() => onJoinMatch(tournament)}
                className="ag-gold-join-btn w-full h-12 rounded-2xl text-xs font-black uppercase tracking-wider text-slate-950"
              >
                {tournament.fee <= 0 ? 'JOIN FREE MATCH' : `JOIN NOW · ${tournament.fee} AG`}
              </button>
            ) : null}
          </div>

          {/* HOW TO JOIN CUSTOM ROOM? Instructional Section */}
          <div className="rounded-3xl border border-[#243b6e] bg-[#0b1530] p-4 space-y-3.5 shadow-lg">
            <div className="flex items-center gap-3">
              <img
                src={logoSrc}
                alt={pubSet.appName}
                className="w-10 h-10 rounded-full border border-sky-400/50 object-cover shrink-0"
                referrerPolicy="no-referrer"
              />
              <div>
                <h3 className="text-sm font-black uppercase tracking-wide text-sky-300">
                  HOW TO JOIN CUSTOM ROOM?
                </h3>
                <p className="text-[11px] text-[#94a3b8]">Follow these 3 quick steps before match start</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="rounded-2xl border border-[#1d315c] bg-[#081024] p-3.5 space-y-2">
                <div className="w-9 h-9 rounded-xl bg-sky-500/20 border border-sky-400/40 text-sky-300 flex items-center justify-center">
                  <Copy className="w-4 h-4" />
                </div>
                <p className="text-xs font-black text-white">1. Copy Room ID</p>
                <p className="text-[11px] text-[#94a3b8] leading-relaxed">
                  Open this View More screen 4–6 mins before start and tap Copy Room ID.
                </p>
              </div>
              <div className="rounded-2xl border border-[#1d315c] bg-[#081024] p-3.5 space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-400/40 text-purple-300 flex items-center justify-center">
                  <LogIn className="w-4 h-4" />
                </div>
                <p className="text-xs font-black text-white">2. Enter Password</p>
                <p className="text-[11px] text-[#94a3b8] leading-relaxed">
                  In Free Fire go to Mode → Custom → Search Room ID and enter the Room Password.
                </p>
              </div>
              <div className="rounded-2xl border border-[#1d315c] bg-[#081024] p-3.5 space-y-2">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 flex items-center justify-center">
                  <Shield className="w-4 h-4" />
                </div>
                <p className="text-xs font-black text-white">3. Sit In Your Slot</p>
                <p className="text-[11px] text-[#94a3b8] leading-relaxed">
                  Join your exact assigned {myMeta ? myMeta.label : 'Team & Position'} and do not switch seats.
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : activeSection === 'view_entries' ? (
        /* ==================== VIEW ENTRIES ==================== */
        <div className="rounded-3xl border border-[#243b6e] bg-[#0b1530] overflow-hidden ag-card-enter">
          <div className="px-4 py-3 border-b border-[#1d315c] flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-white">
              Confirmed Entries ({slots.length}/{tournament.slots})
            </h3>
            <span className="text-[11px] font-bold text-sky-300">
              {Math.max(0, tournament.slots - tournament.filledSlots)} open
            </span>
          </div>
          {loadingSlots ? (
            <div className="p-6 text-center text-xs text-[#94a3b8]">Loading confirmed entries...</div>
          ) : slots.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#94a3b8]">
              No players have joined this match yet. Be the first!
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-[#081024] border-b border-[#1a2c54] text-[10px] uppercase tracking-wider text-[#8ea6cf]">
                    <th className="py-2.5 px-3 text-left">Team</th>
                    <th className="py-2.5 px-2 text-left">Pos</th>
                    <th className="py-2.5 px-2 text-left">Player</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {slots.map((s) => {
                    const tp = getSlotTeamPosition(s.slot, tournament.matchType);
                    const isMine = s.userId === profile.uid;
                    return (
                      <tr
                        key={s.id}
                        className={`border-b border-[#162447] ${
                          isMine ? 'bg-sky-500/10' : ''
                        }`}
                      >
                        <td className="py-2.5 px-3 font-extrabold text-white whitespace-nowrap">
                          Team {tp.team}
                        </td>
                        <td className="py-2.5 px-2 font-bold text-purple-300 whitespace-nowrap">
                          {tp.position}
                        </td>
                        <td className="py-2.5 px-2 min-w-0">
                          <p className="font-bold text-white truncate max-w-[140px]">
                            {s.ign}
                            {isMine ? (
                              <span className="ml-1.5 text-[9.5px] font-black text-sky-300 uppercase">
                                (YOU)
                              </span>
                            ) : null}
                          </p>
                          <p className="text-[10px] font-mono text-[#7d8db0]">
                            UID {maskUidTail(s.ffuid)}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase ${
                              s.approvalStatus === 'pending'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {s.approvalStatus || 'confirmed'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : activeSection === 'my_entries' ? (
        /* ==================== MY ENTRIES ==================== */
        <div className="rounded-3xl border border-[#243b6e] bg-[#0b1530] p-4 ag-card-enter">
          {myRegistration && myMeta ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Your Entry Confirmed
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-black text-emerald-300 uppercase">
                  {mySlotEntry?.approvalStatus || 'confirmed'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="rounded-xl bg-[#081024] border border-[#1a2b52] p-3">
                  <p className="text-[10px] font-bold uppercase text-[#8ea6cf]">Team</p>
                  <p className="font-black text-white mt-0.5">Team {myMeta.team}</p>
                </div>
                <div className="rounded-xl bg-[#081024] border border-[#1a2b52] p-3">
                  <p className="text-[10px] font-bold uppercase text-[#8ea6cf]">Position</p>
                  <p className="font-black text-purple-300 mt-0.5">Pos {myMeta.position}</p>
                </div>
                <div className="rounded-xl bg-[#081024] border border-[#1a2b52] p-3">
                  <p className="text-[10px] font-bold uppercase text-[#8ea6cf]">Player IGN</p>
                  <p className="font-black text-[#facc15] mt-0.5 truncate">
                    {mySlotEntry?.ign || profile.ign || profile.name}
                  </p>
                </div>
                <div className="rounded-xl bg-[#081024] border border-[#1a2b52] p-3">
                  <p className="text-[10px] font-bold uppercase text-[#8ea6cf]">Slot #</p>
                  <p className="font-black text-sky-300 mt-0.5 tabular-nums">#{myRegistration.slot}</p>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-center py-5 space-y-3">
              <p className="text-sm font-bold text-white">You have not joined this match yet.</p>
              <p className="text-xs text-[#94a3b8]">
                Select your preferred Team and Position to book a slot.
              </p>
              {canJoin ? (
                <button
                  type="button"
                  onClick={() => onJoinMatch(tournament)}
                  className="ag-gold-join-btn h-11 px-6 rounded-2xl text-xs font-black uppercase tracking-wider text-slate-950"
                >
                  JOIN MATCH
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : (
        /* ==================== JOINED MATCHES LIST ==================== */
        <div className="rounded-3xl border border-[#243b6e] bg-[#0b1530] p-4 space-y-2.5 ag-card-enter">
          <h3 className="text-xs font-black uppercase tracking-wider text-white">
            All Joined Matches ({joinedTournaments.length})
          </h3>
          {joinedTournaments.length === 0 ? (
            <p className="text-xs text-[#94a3b8] py-4 text-center">
              You have not joined any tournaments yet.
            </p>
          ) : (
            <div className="space-y-2">
              {joinedTournaments.map((jt) => {
                const reg = myRegistrations[jt.id];
                const tp = reg ? getSlotTeamPosition(reg.slot, jt.matchType) : null;
                const isCurrent = jt.id === tournament.id;
                return (
                  <button
                    key={jt.id}
                    type="button"
                    onClick={() => onSelectTournament(jt)}
                    className={`w-full text-left rounded-2xl border p-3 flex items-center justify-between gap-3 transition-colors ${
                      isCurrent
                        ? 'border-sky-400 bg-sky-500/15'
                        : 'border-[#1d315c] bg-[#081024] hover:border-[#34549a]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-white truncate">{jt.title}</p>
                      <p className="text-[10.5px] text-[#94a3b8] truncate mt-0.5">
                        {jt.mode} · {jt.matchType || 'Solo'} · {jt.time || 'TBA'}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="inline-block px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-black">
                        {tp ? tp.label : reg ? `Slot #${reg.slot}` : jt.status}
                      </span>
                      <p className="text-[10px] font-bold text-[#8ea6cf] uppercase mt-0.5">
                        {jt.status}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

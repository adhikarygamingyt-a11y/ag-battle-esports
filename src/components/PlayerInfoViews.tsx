import {
  AlertCircle,
  ArrowLeft,
  Bell,
  BellRing,
  CheckCircle2,
  ChevronRight,
  Copy,
  Gamepad2,
  Gift,
  Globe,
  Headphones,
  Instagram,
  Lock,
  Mail,
  MessageCircle,
  Send,
  Share2,
  ShieldCheck,
  Ticket,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { ADMIN_EMAIL, DEFAULT_LOGO_URL } from '../firebase';
import { submitSupportTicket } from '../services/adminManagementService';
import {
  DEFAULT_ABOUT_TEXT,
  DEFAULT_CONTACT_TEXT,
  DEFAULT_FAQ_TEXT,
  DEFAULT_OFFICIAL_ANNOUNCEMENT_BODY,
  DEFAULT_OFFICIAL_ANNOUNCEMENT_TITLE,
  DEFAULT_PRIVACY_POLICY,
  DEFAULT_SUPPORT_EMAIL,
  DEFAULT_TELEGRAM_HANDLE,
  DEFAULT_TELEGRAM_URL,
  DEFAULT_TERMS_CONDITIONS,
  DEFAULT_TOURNAMENT_RULES,
  DEFAULT_WHATSAPP_CHANNEL_URL,
  extractInstagramHandle,
  normalizeInstagramUrl,
} from '../services/agBattleService';
import { isNotificationRelevantToUser } from '../services/pushNotificationService';
import {
  AnnouncementItem,
  AppNotification,
  LeaderboardEntry,
  PublicSettings,
  ReferralClaim,
  SupportTicket,
  SupportTicketCategory,
  UserProfile,
} from '../types/ag';
import { formatFirestoreTime } from '../utils/imageUtils';
import { AgCoinIcon } from './AgCoinIcon';

function resolveSupportEmail(pubSet: PublicSettings): string {
  if (!pubSet.supportEmail || pubSet.supportEmail.trim().toLowerCase() === ADMIN_EMAIL) {
    return DEFAULT_SUPPORT_EMAIL;
  }
  return pubSet.supportEmail;
}

function hydrateContactText(raw: string, pubSet: PublicSettings): string {
  const email = resolveSupportEmail(pubSet);
  const wa = pubSet.whatsappNumber?.trim() || pubSet.whatsappUrl || DEFAULT_WHATSAPP_CHANNEL_URL;
  const web = pubSet.websiteUrl?.trim() || 'https://agbattle.app';
  const ig = extractInstagramHandle(pubSet.instagramUrl);
  return raw
    .replace(/\[Your Official Support Email\]/gi, email)
    .replace(/\[Your Official WhatsApp Number\]/gi, wa)
    .replace(/\[Your Website URL\]/gi, web)
    .replace(/\[Your Instagram Username\]/gi, ig);
}

/* ==================== 1. SUPPORT CENTER VIEW ==================== */
export function SupportCenterView({
  pubSet,
  profile,
  myTickets = [],
  onBack,
  onCopy,
  showToast,
}: {
  pubSet: PublicSettings;
  profile?: UserProfile;
  myTickets?: SupportTicket[];
  onBack: () => void;
  onCopy: (text: string, label: string) => void;
  showToast?: (msg: string) => void;
}) {
  const [ticketCategory, setTicketCategory] = useState<SupportTicketCategory>('tournament');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketDescription, setTicketDescription] = useState('');
  const [reportedIgn, setReportedIgn] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSubmittingTicket(true);
    try {
      await submitSupportTicket(profile, {
        category: ticketCategory,
        subject: ticketSubject,
        description: ticketDescription,
        reportedIgnOrUid: ticketCategory === 'cheat_report' ? reportedIgn : undefined,
      });
      setTicketSubject('');
      setTicketDescription('');
      setReportedIgn('');
      showToast?.('Support ticket submitted! Our team will reply shortly.');
    } catch (err) {
      showToast?.(err instanceof Error ? err.message : 'Could not submit ticket');
    } finally {
      setSubmittingTicket(false);
    }
  };

  const supportEmail = resolveSupportEmail(pubSet);
  const telegramHandle = pubSet.telegramHandle || DEFAULT_TELEGRAM_HANDLE;
  const telegramUrl = pubSet.telegramUrl || DEFAULT_TELEGRAM_URL;
  const whatsappUrl = pubSet.whatsappUrl || DEFAULT_WHATSAPP_CHANNEL_URL;
  const instagramUrl = normalizeInstagramUrl(pubSet.instagramUrl);
  const instagramHandle = extractInstagramHandle(pubSet.instagramUrl);
  const websiteUrl = pubSet.websiteUrl?.trim() || '';

  const contactParagraphs = useMemo(() => {
    const raw = hydrateContactText(pubSet.contactText || DEFAULT_CONTACT_TEXT, pubSet);
    return raw
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);
  }, [pubSet]);

  const contactHeadings = new Set([
    'Contact Us',
    'Welcome to AG BATTLE Support!',
    'How Can We Help You?',
    'Account & Profile Issues',
    'Tournament Support',
    'Payment & Wallet Support',
    'Contact Information',
    'Before Contacting Support',
    'Support Hours',
    'AG BATTLE Support Team',
  ]);

  return (
    <div className="min-h-[82vh] rounded-3xl bg-[#f8fafc] text-slate-900 p-5 flex flex-col justify-between shadow-xl space-y-6">
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={onBack}
              className="w-10 h-10 rounded-full hover:bg-slate-200/70 flex items-center justify-center text-slate-900 -ml-2 mb-2 transition-colors"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="text-2xl font-black tracking-tight text-[#0f172a]">Support Center</h1>
            <p className="text-sm text-slate-500 mt-0.5">We&apos;re here to help you</p>
          </div>
          <div className="w-14 h-14 rounded-2xl bg-violet-100 text-[#6d28d9] flex items-center justify-center shrink-0">
            <Headphones className="w-8 h-8" />
          </div>
        </div>

        <div className="space-y-3">
          {/* Telegram Support */}
          <a
            href={telegramUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-2xl bg-white border border-slate-100 p-4 flex items-center justify-between gap-3 shadow-sm hover:shadow-md transition-shadow"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-rose-500 to-red-500 text-white flex items-center justify-center shrink-0 shadow-sm">
                <Send className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-slate-900">Telegram Support</p>
                <p className="text-xs text-slate-500 truncate">{telegramHandle}</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </a>

          {/* Email Support */}
          <div className="rounded-2xl bg-white border border-slate-100 p-4 flex items-center justify-between gap-3 shadow-sm">
            <button
              type="button"
              onClick={() => onCopy(supportEmail, 'Support email')}
              className="flex items-center gap-3.5 min-w-0 flex-1 text-left"
            >
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-sky-500 to-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <Mail className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-slate-900">Email Support</p>
                <p className="text-xs text-slate-600 font-mono truncate">{supportEmail}</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onCopy(supportEmail, 'Support email')}
              className="text-[11px] font-bold text-blue-600 shrink-0 px-2 py-1 rounded-lg hover:bg-blue-50"
            >
              Copy
            </button>
          </div>

          {/* Official WhatsApp Channel */}
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-2xl bg-white border border-slate-100 p-4 flex items-center justify-between gap-3 shadow-sm hover:shadow-md transition-shadow"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500 to-green-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <MessageCircle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-slate-900">WhatsApp Channel</p>
                <p className="text-xs text-slate-500 truncate">
                  {pubSet.whatsappNumber?.trim() || '𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄 🇮🇳 Official Updates'}
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </a>

          {/* Instagram Support */}
          <a
            href={instagramUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-2xl bg-white border border-slate-100 p-4 flex items-center justify-between gap-3 shadow-sm hover:shadow-md transition-shadow"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-pink-500 to-purple-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <Instagram className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-slate-900">Official Instagram</p>
                <p className="text-xs text-slate-500 truncate">{instagramHandle}</p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </a>

          {websiteUrl ? (
            <a
              href={websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-2xl bg-white border border-slate-100 p-4 flex items-center justify-between gap-3 shadow-sm hover:shadow-md transition-shadow"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-slate-700 to-slate-900 text-white flex items-center justify-center shrink-0 shadow-sm">
                  <Globe className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-slate-900">Official Website</p>
                  <p className="text-xs text-slate-500 truncate">{websiteUrl}</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </a>
          ) : null}
        </div>

        {/* Submit Support Ticket / Report Cheater */}
        {profile ? (
          <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-sm space-y-3">
            <div className="flex items-center gap-2">
              <Ticket className="w-4 h-4 text-violet-600" />
              <h2 className="text-sm font-extrabold text-slate-900">
                Submit Support Ticket / Report Player
              </h2>
            </div>

            <form onSubmit={handleSubmitTicket} className="space-y-2.5">
              <select
                value={ticketCategory}
                onChange={(e) => setTicketCategory(e.target.value as SupportTicketCategory)}
                className="w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-800 outline-none"
              >
                <option value="tournament">Tournament / Match Issue</option>
                <option value="payment">Payment / Deposit / Withdrawal</option>
                <option value="cheat_report">Report Hacker / Cheater / Teaming</option>
                <option value="account">Account / UID / Suspension Help</option>
                <option value="other">Other Question</option>
              </select>

              {ticketCategory === 'cheat_report' ? (
                <input
                  value={reportedIgn}
                  onChange={(e) => setReportedIgn(e.target.value)}
                  placeholder="Suspect Player IGN or Free Fire UID"
                  className="w-full h-10 rounded-xl border border-rose-200 bg-rose-50/40 px-3 text-xs text-slate-900 outline-none"
                />
              ) : null}

              <input
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                placeholder="Subject (e.g. Match #1248 prize or UTR pending)"
                className="w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 outline-none"
              />

              <textarea
                rows={3}
                value={ticketDescription}
                onChange={(e) => setTicketDescription(e.target.value)}
                placeholder="Describe details clearly (match time, UTR, or POV/proof link)..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 outline-none"
              />

              <button
                type="submit"
                disabled={submittingTicket}
                className="w-full h-10 rounded-xl bg-violet-600 hover:bg-violet-700 text-xs font-extrabold text-white transition-colors"
              >
                {submittingTicket ? 'Submitting Ticket...' : 'Submit Support Ticket'}
              </button>
            </form>

            {myTickets.length > 0 ? (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  My Tickets ({myTickets.length})
                </p>
                {myTickets.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-slate-900 truncate">{t.subject}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                          t.status === 'resolved'
                            ? 'bg-emerald-100 text-emerald-700'
                            : t.status === 'rejected'
                            ? 'bg-red-100 text-red-700'
                            : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 whitespace-pre-line">{t.description}</p>
                    {t.replyText ? (
                      <div className="mt-1.5 rounded-lg bg-violet-50 border border-violet-200 p-2 text-[11px] text-violet-950">
                        <b className="block text-[10px] uppercase tracking-wider text-violet-700">
                          Admin Reply
                        </b>
                        {t.replyText}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Full Official Contact Us Guide */}
        <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-sm space-y-3">
          {contactParagraphs.map((para, idx) => {
            const isHeading =
              contactHeadings.has(para) ||
              (para.length < 48 && !para.includes('.') && !para.startsWith('-'));
            if (isHeading) {
              return (
                <h2
                  key={`${idx}_${para.slice(0, 12)}`}
                  className="text-sm font-extrabold text-slate-900 pt-1"
                >
                  {para}
                </h2>
              );
            }
            return (
              <p
                key={`${idx}_${para.slice(0, 12)}`}
                className="text-xs text-slate-600 whitespace-pre-line leading-relaxed"
              >
                {para}
              </p>
            );
          })}
        </div>
      </div>

      {/* Bottom 24-Hour Assurance Card */}
      <div className="rounded-2xl bg-violet-100/80 border border-violet-200/70 p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-violet-600 text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-extrabold text-[#1e1b4b]">Support Team</p>
            <p className="text-xs text-violet-800/80">We typically reply within 24 hours.</p>
          </div>
        </div>
        <Lock className="w-6 h-6 text-violet-400 shrink-0" />
      </div>
    </div>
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
    </div>
  );
}

/* ==================== 3. LEADERBOARD PODIUM VIEW ==================== */
export function LeaderboardView({
  leaderboard,
  onBack,
}: {
  leaderboard: LeaderboardEntry[];
  onBack: () => void;
}) {
  const [period, setPeriod] = useState<'fulltime' | 'weekly' | 'monthly'>('fulltime');

  const ranked = useMemo(() => {
    const now = Date.now();
    const filtered = leaderboard.filter((row) => {
      if (period === 'fulltime' || !row.updatedAt) return true;
      const ms = row.updatedAt.toMillis();
      const diffDays = (now - ms) / (1000 * 60 * 60 * 24);
      return period === 'weekly' ? diffDays <= 7 : diffDays <= 30;
    });
    const list = filtered.length > 0 ? filtered : leaderboard;
    return [...list].sort(
      (a, b) =>
        b.rewardsEarned - a.rewardsEarned ||
        b.totalKills - a.totalKills ||
        b.matchesPlayed - a.matchesPlayed
    );
  }, [leaderboard, period]);

  const top1 = ranked[0];
  const top2 = ranked[1];
  const top3 = ranked[2];
  const rest = ranked.slice(3);

  return (
    <div className="pb-8 space-y-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="w-11 h-11 rounded-full bg-[#131e3d] border border-[#223564] flex items-center justify-center text-white"
          aria-label="Back to Account"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="text-center">
          <h1 className="text-lg font-black tracking-wide text-white uppercase">LEADERBOARD</h1>
          <p className="text-xs text-[#94a3b8]">Top Players &amp; Highest Earners</p>
        </div>
        <div className="w-11" />
      </div>

      {/* Period Toggle Pills */}
      <div className="grid grid-cols-3 p-1 rounded-full bg-[#111e3e] border border-[#1d315c]">
        {(
          [
            { id: 'fulltime', label: 'Fulltime' },
            { id: 'weekly', label: 'Weekly' },
            { id: 'monthly', label: 'Monthly' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setPeriod(tab.id)}
            className={`h-9 rounded-full text-xs font-bold transition-all ${
              period === tab.id ? 'bg-[#3b82f6] text-white shadow' : 'text-slate-300 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {ranked.length === 0 ? (
        <div className="rounded-3xl bg-white text-slate-700 p-8 text-center text-sm font-semibold">
          No leaderboard records yet. Play matches and claim rewards to climb!
        </div>
      ) : (
        <div className="rounded-3xl overflow-hidden bg-[#eef2f7] shadow-xl">
          {/* Top Navy Backdrop behind top of White Podium */}
          <div className="bg-[#08122b] px-4 pt-2 pb-16" />

          <div className="px-4 -mt-14 pb-5 space-y-4">
            {/* White Top 3 Podium */}
            <div className="rounded-3xl bg-white text-slate-900 p-5 shadow-md">
              <div className="grid grid-cols-3 items-end gap-2 text-center pt-2">
                {/* Rank 2 */}
                <div className="flex flex-col items-center">
                  {top2 ? (
                    <>
                      <div className="relative mb-2">
                        <div className="w-16 h-16 rounded-full bg-slate-200 border-[3px] border-slate-400 flex items-center justify-center text-lg font-black text-slate-700">
                          {(top2.ign || 'P').slice(0, 2).toUpperCase()}
                        </div>
                        <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-slate-400 text-white text-xs font-black flex items-center justify-center shadow">
                          2
                        </span>
                      </div>
                      <p className="text-xs font-extrabold text-slate-900 truncate max-w-full px-1">
                        {top2.ign}
                      </p>
                      <p className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 mt-0.5 tabular-nums">
                        <AgCoinIcon size="xs" />
                        {top2.rewardsEarned} 𝐀𝐆
                      </p>
                    </>
                  ) : (
                    <span className="text-xs text-slate-400">—</span>
                  )}
                </div>

                {/* Rank 1 */}
                <div className="flex flex-col items-center pb-2">
                  {top1 ? (
                    <>
                      <div className="relative mb-2">
                        <div className="w-20 h-20 rounded-full bg-amber-100 border-4 border-[#facc15] flex items-center justify-center text-xl font-black text-amber-900 shadow-md">
                          {(top1.ign || 'P').slice(0, 2).toUpperCase()}
                        </div>
                        <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-7 h-7 rounded-full bg-[#facc15] text-slate-950 text-xs font-black flex items-center justify-center shadow">
                          1
                        </span>
                      </div>
                      <p className="text-sm font-black text-slate-900 truncate max-w-full px-1">
                        {top1.ign}
                      </p>
                      <p className="inline-flex items-center gap-1 text-xs font-extrabold text-violet-700 mt-0.5 tabular-nums">
                        <AgCoinIcon size="xs" />
                        {top1.rewardsEarned} 𝐀𝐆
                      </p>
                    </>
                  ) : null}
                </div>

                {/* Rank 3 */}
                <div className="flex flex-col items-center">
                  {top3 ? (
                    <>
                      <div className="relative mb-2">
                        <div className="w-16 h-16 rounded-full bg-amber-100/70 border-[3px] border-amber-700 flex items-center justify-center text-lg font-black text-amber-900">
                          {(top3.ign || 'P').slice(0, 2).toUpperCase()}
                        </div>
                        <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-amber-700 text-white text-xs font-black flex items-center justify-center shadow">
                          3
                        </span>
                      </div>
                      <p className="text-xs font-extrabold text-slate-900 truncate max-w-full px-1">
                        {top3.ign}
                      </p>
                      <p className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 mt-0.5 tabular-nums">
                        <AgCoinIcon size="xs" />
                        {top3.rewardsEarned} 𝐀𝐆
                      </p>
                    </>
                  ) : (
                    <span className="text-xs text-slate-400">—</span>
                  )}
                </div>
              </div>
            </div>

            {rest.length > 0 ? (
              <div className="space-y-2.5">
                <div className="rounded-full bg-[#cbd5e1] px-4 py-2 flex items-center justify-between text-[11px] font-extrabold tracking-wider text-slate-600 uppercase">
                  <div className="flex items-center gap-5">
                    <span>RANK</span>
                    <span>PLAYER</span>
                  </div>
                  <span>EARNING</span>
                </div>
                {rest.map((row, idx) => (
                  <div
                    key={row.uid}
                    className="rounded-2xl bg-white text-slate-900 px-4 py-3 flex items-center justify-between gap-3 shadow-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-slate-100 text-slate-800 font-extrabold text-xs flex items-center justify-center shrink-0 tabular-nums">
                        {idx + 4}
                      </span>
                      <div className="w-9 h-9 rounded-full bg-slate-200 text-slate-700 font-extrabold text-xs flex items-center justify-center shrink-0">
                        {(row.ign || 'P').slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">{row.ign}</p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          {row.matchesPlayed} matches · {row.totalKills} kills
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-violet-700 shrink-0 tabular-nums">
                      <AgCoinIcon size="xs" />
                      {row.rewardsEarned} 𝐀𝐆
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      )}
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

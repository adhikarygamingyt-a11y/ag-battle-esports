import {
  ArrowLeft,
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  FileVideo,
  Globe,
  Headphones,
  HelpCircle,
  History,
  Image as ImageIcon,
  Instagram,
  Mail,
  MessageCircle,
  MessageSquarePlus,
  Paperclip,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Star,
  Ticket,
  X,
} from 'lucide-react';
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ADMIN_EMAIL, DEFAULT_LOGO_URL } from '../firebase';
import {
  DEFAULT_CONTACT_TEXT,
  DEFAULT_FAQ_TEXT,
  DEFAULT_SUPPORT_EMAIL,
  DEFAULT_TELEGRAM_HANDLE,
  DEFAULT_TELEGRAM_URL,
  DEFAULT_WHATSAPP_CHANNEL_URL,
  extractInstagramHandle,
  normalizeInstagramUrl,
} from '../services/agBattleService';
import {
  createSupportTicketWithChat,
  getSupportCategoryLabel,
  getSupportPriorityMeta,
  getSupportStatusMeta,
  getTicketDisplayNumber,
  markSupportNotificationRead,
  normalizeTicketStatus,
  sendSupportChatMessage,
  subscribeSupportFaqs,
  subscribeSupportNotifications,
  subscribeSupportPresence,
  SUPPORT_SELECTABLE_CATEGORIES,
  SUPPORT_WELCOME_HEADING,
  SUPPORT_WELCOME_SUBTEXT,
  uploadSupportAttachmentFile,
  validateSupportAttachmentFile,
} from '../services/supportService';
import {
  PublicSettings,
  SupportFaqItem,
  SupportNotificationItem,
  SupportPresenceState,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketPriority,
  UserProfile,
} from '../types/ag';
import { SupportChatThread } from './SupportChatThread';

export type SupportHubSection = 'home' | 'create' | 'tickets' | 'history' | 'faq' | 'contact';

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

function parseFallbackFaqs(rawText: string): SupportFaqItem[] {
  const blocks = rawText
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: SupportFaqItem[] = [];
  let idx = 0;
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length >= 2) {
      const first = lines[0].replace(/^Q\d*[:.)\s-]+/i, '').trim();
      const rest = lines.slice(1).join('\n').replace(/^A[:.)\s-]+/i, '').trim();
      if (first.length >= 4 && rest.length >= 4) {
        idx += 1;
        out.push({
          id: `fallback_faq_${idx}`,
          question: first,
          answer: rest,
          category: 'general',
          published: true,
          sortOrder: idx,
        });
      }
    }
  }
  return out;
}

function formatShortRelativeTime(ms?: number): string {
  if (!ms) return '';
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  try {
    return new Date(ms).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  } catch {
    return '';
  }
}

export function PlayerSupportHub({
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
  const [section, setSection] = useState<SupportHubSection>(initialTicketId ? 'tickets' : 'home');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(initialTicketId || null);
  const [notifDrawerOpen, setNotifDrawerOpen] = useState(false);

  const [presence, setPresence] = useState<SupportPresenceState | null>(null);
  const [notifications, setNotifications] = useState<SupportNotificationItem[]>([]);
  const [firestoreFaqs, setFirestoreFaqs] = useState<SupportFaqItem[]>([]);

  // Create Ticket Form State
  const [category, setCategory] = useState<SupportTicketCategory>('tournament');
  const [priority, setPriority] = useState<SupportTicketPriority>('medium');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [referenceNote, setReferenceNote] = useState('');
  const [pendingFiles, setPendingFiles] = useState<
    Array<{ id: string; file: File; previewUrl: string; kind: 'image' | 'video' }>
  >([]);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Ticket / History Search & Filters
  const [ticketQuery, setTicketQuery] = useState('');
  const [historyQuery, setHistoryQuery] = useState('');

  // FAQ Search & Accordion
  const [faqQuery, setFaqQuery] = useState('');
  const [faqCategory, setFaqCategory] = useState<string>('all');
  const [expandedFaqId, setExpandedFaqId] = useState<string | null>(null);

  useEffect(() => {
    const unsubPres = subscribeSupportPresence(setPresence);
    const unsubFaqs = subscribeSupportFaqs(true, setFirestoreFaqs);
    return () => {
      unsubPres();
      unsubFaqs();
    };
  }, []);

  useEffect(() => {
    if (!profile?.uid) {
      setNotifications([]);
      return undefined;
    }
    return subscribeSupportNotifications('user', profile.uid, setNotifications);
  }, [profile?.uid]);

  useEffect(() => {
    if (initialTicketId) {
      setSelectedTicketId(initialTicketId);
      setSection('tickets');
      onClearInitialTicket?.();
    }
  }, [initialTicketId, onClearInitialTicket]);

  const sortedTickets = useMemo(() => {
    return [...myTickets].sort((a, b) => {
      const am = a.lastMessageAtMs || a.createdAtMs || (a.createdAt?.toMillis ? a.createdAt.toMillis() : 0);
      const bm = b.lastMessageAtMs || b.createdAtMs || (b.createdAt?.toMillis ? b.createdAt.toMillis() : 0);
      return bm - am;
    });
  }, [myTickets]);

  const activeTickets = useMemo(
    () =>
      sortedTickets.filter((t) => {
        const s = normalizeTicketStatus(t.status);
        return s === 'open' || s === 'in_progress' || s === 'waiting_for_user';
      }),
    [sortedTickets]
  );

  const previousTickets = useMemo(
    () =>
      sortedTickets.filter((t) => {
        const s = normalizeTicketStatus(t.status);
        return s === 'resolved' || s === 'closed' || s === 'rejected';
      }),
    [sortedTickets]
  );

  const totalUnreadMessages = useMemo(
    () => sortedTickets.reduce((sum, t) => sum + (Number(t.unreadUserCount) || 0), 0),
    [sortedTickets]
  );

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const selectedTicket = useMemo(
    () => sortedTickets.find((t) => t.id === selectedTicketId) || null,
    [sortedTickets, selectedTicketId]
  );

  const filteredTicketsList = useMemo(() => {
    const q = ticketQuery.trim().toLowerCase();
    if (!q) return sortedTickets;
    return sortedTickets.filter(
      (t) =>
        getTicketDisplayNumber(t).toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        getSupportCategoryLabel(t.category).toLowerCase().includes(q)
    );
  }, [sortedTickets, ticketQuery]);

  const filteredHistoryList = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return previousTickets;
    return previousTickets.filter(
      (t) =>
        getTicketDisplayNumber(t).toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        (t.lastMessagePreview || '').toLowerCase().includes(q)
    );
  }, [previousTickets, historyQuery]);

  const allFaqs = useMemo(() => {
    const fallback = parseFallbackFaqs(pubSet.faqText || DEFAULT_FAQ_TEXT);
    return firestoreFaqs.length > 0 ? firestoreFaqs : fallback;
  }, [firestoreFaqs, pubSet.faqText]);

  const filteredFaqs = useMemo(() => {
    const q = faqQuery.trim().toLowerCase();
    return allFaqs.filter((f) => {
      if (faqCategory !== 'all' && f.category !== faqCategory) return false;
      if (!q) return true;
      return f.question.toLowerCase().includes(q) || f.answer.toLowerCase().includes(q);
    });
  }, [allFaqs, faqCategory, faqQuery]);

  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;
  const adminOnline = Boolean(presence?.anyOnline);
  const showAvailabilityInfo = Boolean(
    pubSet.supportAvailabilityText?.trim() || pubSet.supportExpectedResponseText?.trim()
  );
  const acceptingChat = pubSet.supportAcceptingChat !== false;

  const handleOpenLiveChat = () => {
    if (!profile) {
      showToast?.('Sign in to start live chat with AG BATTLE Support.');
      return;
    }
    if (activeTickets.length > 0) {
      setSelectedTicketId(activeTickets[0].id);
      setSection('tickets');
    } else if (sortedTickets.length > 0) {
      setSelectedTicketId(sortedTickets[0].id);
      setSection('tickets');
    } else {
      setSection('create');
      showToast?.('Create a quick support ticket to open a real-time chat thread.');
    }
  };

  const handleAttachFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const next: Array<{ id: string; file: File; previewUrl: string; kind: 'image' | 'video' }> = [];
    for (const file of files.slice(0, 4 - pendingFiles.length)) {
      const check = validateSupportAttachmentFile(file);
      if (!check.valid || !check.kind) {
        showToast?.(check.error || 'Unsupported file selected.');
        continue;
      }
      next.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        kind: check.kind,
      });
    }
    if (next.length > 0) {
      setPendingFiles((prev) => [...prev, ...next].slice(0, 4));
    }
    e.target.value = '';
  };

  const handleRemovePendingFile = (id: string) => {
    setPendingFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleCreateTicket = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) {
      showToast?.('Please sign in first.');
      return;
    }
    setSubmitting(true);
    try {
      const created = await createSupportTicketWithChat(profile, {
        category,
        priority,
        subject,
        description,
        reportedIgnOrUid: referenceNote.trim() || undefined,
      });

      if (pendingFiles.length > 0) {
        const uploaded = [];
        for (const item of pendingFiles) {
          const att = await uploadSupportAttachmentFile({
            ticketId: created.ticketId,
            ticketUserId: profile.uid,
            uploaderUid: profile.uid,
            uploaderRole: 'user',
            file: item.file,
          });
          uploaded.push(att);
          URL.revokeObjectURL(item.previewUrl);
        }
        await sendSupportChatMessage({
          ticket: {
            id: created.ticketId,
            ticketNumber: created.ticketNumber,
            userId: profile.uid,
            username: profile.name || profile.ign || 'Player',
            userIgn: profile.ign || profile.name || 'Player',
            userEmail: profile.email,
            category,
            subject: subject.trim(),
            description: description.trim(),
            status: 'open',
            priority,
          },
          senderUid: profile.uid,
          senderRole: 'user',
          senderName: profile.ign || profile.name || 'Player',
          senderEmail: profile.email,
          text: `Attached ${uploaded.length} file${uploaded.length > 1 ? 's' : ''} for ${created.ticketNumber}.`,
          attachments: uploaded,
        });
      }

      setSubject('');
      setDescription('');
      setReferenceNote('');
      setPendingFiles([]);
      setSelectedTicketId(created.ticketId);
      setSection('tickets');
      showToast?.(`Ticket ${created.ticketNumber} created! Live chat is ready.`);
    } catch (err) {
      showToast?.(err instanceof Error ? err.message : 'Could not create support ticket');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenNotificationItem = async (notif: SupportNotificationItem) => {
    setNotifDrawerOpen(false);
    if (!notif.read) {
      void markSupportNotificationRead(notif.id);
    }
    if (notif.ticketId) {
      setSelectedTicketId(notif.ticketId);
      setSection('tickets');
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

  return (
    <div className="min-h-[82vh] rounded-3xl border border-[#1d315c] bg-[#060d1f] text-slate-100 p-4 sm:p-5 shadow-2xl space-y-4">
      {/* Top Support Header with AG BATTLE Logo & Notification Center */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (section === 'tickets' && selectedTicket) {
                setSelectedTicketId(null);
              } else if (section !== 'home') {
                setSection('home');
              } else {
                onBack();
              }
            }}
            className="w-10 h-10 rounded-xl border border-[#1d315c] bg-[#0b1530] hover:bg-[#132247] flex items-center justify-center text-white shrink-0 transition-colors"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <img
            src={logoSrc}
            alt="AG BATTLE"
            className="w-10 h-10 rounded-xl object-cover border border-[#243d73] shrink-0"
          />

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-lg font-black tracking-tight text-white truncate">
                {pubSet.appName || 'AG BATTLE'} Support
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                  adminOnline
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-slate-800/80 text-slate-400 border-slate-700'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    adminOnline ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                  }`}
                />
                {adminOnline ? 'Support Online' : 'Support Offline'}
              </span>
            </div>
            <p className="text-[11px] text-[#94a3b8] truncate">
              Official Player Help Desk &amp; Real-Time Resolution Center
            </p>
          </div>
        </div>

        {/* Support Notification Center Toggle */}
        <button
          type="button"
          onClick={() => setNotifDrawerOpen((prev) => !prev)}
          className="relative w-10 h-10 rounded-xl border border-[#1d315c] bg-[#0b1530] hover:bg-[#132247] flex items-center justify-center text-sky-300 shrink-0 transition-colors"
          aria-label="Support Notification Center"
        >
          <Bell className="w-5 h-5" />
          {unreadNotifCount > 0 ? (
            <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center shadow">
              {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
            </span>
          ) : null}
        </button>
      </div>

      {/* Collapsible Support Notification Center */}
      {notifDrawerOpen ? (
        <div className="rounded-2xl border border-[#233d73] bg-[#0a142d] p-4 space-y-2.5 shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#38bdf8]" />
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Support Notification Center
              </h2>
              {unreadNotifCount > 0 ? (
                <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-extrabold">
                  {unreadNotifCount} unread
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setNotifDrawerOpen(false)}
              className="text-xs font-bold text-slate-400 hover:text-white"
            >
              Close
            </button>
          </div>

          {notifications.length > 0 ? (
            <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
              {notifications.slice(0, 20).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void handleOpenNotificationItem(n)}
                  className={`w-full text-left rounded-xl border p-2.5 transition-colors flex items-start justify-between gap-2 ${
                    n.read
                      ? 'border-[#18274d] bg-[#070f24] text-slate-300'
                      : 'border-sky-500/40 bg-sky-950/35 text-white'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold truncate">{n.title}</p>
                    <p className="text-[11px] text-slate-400 line-clamp-2 mt-0.5">{n.body}</p>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <p className="text-[10px] text-slate-500">{formatShortRelativeTime(n.createdAtMs)}</p>
                    {!n.read ? (
                      <span className="inline-block w-2 h-2 rounded-full bg-sky-400" />
                    ) : null}
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#7d8db0] py-3 text-center">
              No support alerts yet. You will be notified here whenever an admin replies or updates your ticket.
            </p>
          )}
        </div>
      ) : null}

      {/* Section Pill Switcher */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        {[
          { id: 'home' as SupportHubSection, label: 'Support Home' },
          {
            id: 'tickets' as SupportHubSection,
            label: `My Tickets (${sortedTickets.length})`,
            badge: totalUnreadMessages,
          },
          { id: 'create' as SupportHubSection, label: 'New Ticket' },
          { id: 'history' as SupportHubSection, label: `History (${previousTickets.length})` },
          { id: 'faq' as SupportHubSection, label: 'FAQ' },
          { id: 'contact' as SupportHubSection, label: 'Contact' },
        ].map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSection(tab.id);
                if (tab.id !== 'tickets') setSelectedTicketId(null);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold whitespace-nowrap border transition-colors flex items-center gap-1.5 ${
                active
                  ? 'bg-[#1ea1ff] text-slate-950 border-[#1ea1ff]'
                  : 'bg-[#0b1530] text-[#cbd5e1] border-[#1d315c] hover:border-[#38bdf8]'
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge && tab.badge > 0 ? (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                    active ? 'bg-slate-950 text-white' : 'bg-rose-500 text-white'
                  }`}
                >
                  {tab.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* ==================== SECTION: SUPPORT HOME ==================== */}
      {section === 'home' ? (
        <div className="space-y-4">
          {/* Welcome Banner + Conditional Admin Availability */}
          <div className="rounded-2xl border border-[#24407a] bg-gradient-to-br from-[#0e1b3e] via-[#0b1633] to-[#081026] p-5 space-y-3 shadow-lg">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-widest text-[#38bdf8]">
                  <Sparkles className="w-3.5 h-3.5" />
                  AG BATTLE Player Support
                </span>
                <h2 className="text-xl font-black text-white leading-tight">
                  {SUPPORT_WELCOME_HEADING}
                </h2>
                <p className="text-sm text-sky-100/90 font-medium">{SUPPORT_WELCOME_SUBTEXT}</p>
              </div>
              <div className="w-12 h-12 rounded-2xl bg-sky-500/15 border border-sky-500/35 text-sky-300 flex items-center justify-center shrink-0">
                <Headphones className="w-6 h-6" />
              </div>
            </div>

            {showAvailabilityInfo ? (
              <div className="rounded-xl border border-[#1d3366] bg-[#071024]/85 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                {pubSet.supportAvailabilityText?.trim() ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    {pubSet.supportAvailabilityText.trim()}
                  </span>
                ) : null}
                {pubSet.supportExpectedResponseText?.trim() ? (
                  <span className="text-sky-200/90 font-semibold">
                    Expected Response: {pubSet.supportExpectedResponseText.trim()}
                  </span>
                ) : null}
              </div>
            ) : null}

            {!acceptingChat ? (
              <div className="rounded-xl border border-amber-500/35 bg-amber-950/35 px-3.5 py-2 text-xs text-amber-200 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  Live chat replies are temporarily paused by administrators. You can still submit a support ticket and check FAQ below.
                </span>
              </div>
            ) : null}
          </div>

          {/* Main Action Hub Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleOpenLiveChat}
              className="rounded-2xl border border-sky-500/40 bg-[#0b183a] hover:bg-[#10214e] p-4 text-left flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#1ea1ff] to-indigo-600 text-white flex items-center justify-center shrink-0 shadow">
                  <MessageCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">Live Chat with Admin</p>
                  <p className="text-xs text-[#94a3b8]">
                    {activeTickets.length > 0
                      ? `${activeTickets.length} active conversation${activeTickets.length > 1 ? 's' : ''}`
                      : 'Instant 2-way real-time support chat'}
                  </p>
                </div>
              </div>
              {totalUnreadMessages > 0 ? (
                <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[11px] font-black shrink-0">
                  {totalUnreadMessages}
                </span>
              ) : (
                <ChevronRight className="w-4 h-4 text-sky-400 shrink-0" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setSection('create')}
              className="rounded-2xl border border-[#1d315c] bg-[#0b1530] hover:border-emerald-400/50 p-4 text-left flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-500/35 text-emerald-300 flex items-center justify-center shrink-0">
                  <MessageSquarePlus className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">Create New Support Ticket</p>
                  <p className="text-xs text-[#94a3b8]">
                    AG Coins, Tournament, Payment, Withdrawal &amp; more
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#7d8db0] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedTicketId(null);
                setSection('tickets');
              }}
              className="rounded-2xl border border-[#1d315c] bg-[#0b1530] hover:border-[#38bdf8] p-4 text-left flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-violet-500/20 border border-violet-500/35 text-violet-300 flex items-center justify-center shrink-0">
                  <Ticket className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">My Support Tickets</p>
                  <p className="text-xs text-[#94a3b8]">
                    Track status, unread replies &amp; sequential Ticket IDs
                  </p>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-[#152447] text-sky-300 text-xs font-extrabold shrink-0">
                {sortedTickets.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSection('history')}
              className="rounded-2xl border border-[#1d315c] bg-[#0b1530] hover:border-[#38bdf8] p-4 text-left flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-amber-500/20 border border-amber-500/35 text-amber-300 flex items-center justify-center shrink-0">
                  <History className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">Previous Conversations</p>
                  <p className="text-xs text-[#94a3b8]">
                    Resolved tickets, ratings &amp; conversation reopen
                  </p>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-[#152447] text-amber-300 text-xs font-extrabold shrink-0">
                {previousTickets.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSection('faq')}
              className="rounded-2xl border border-[#1d315c] bg-[#0b1530] hover:border-[#38bdf8] p-4 text-left flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-cyan-500/20 border border-cyan-500/35 text-cyan-300 flex items-center justify-center shrink-0">
                  <HelpCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">Frequently Asked Questions</p>
                  <p className="text-xs text-[#94a3b8]">
                    Search instant answers ({allFaqs.length} guides)
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#7d8db0] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setSection('contact')}
              className="rounded-2xl border border-[#1d315c] bg-[#0b1530] hover:border-[#38bdf8] p-4 text-left flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-rose-500/20 border border-rose-500/35 text-rose-300 flex items-center justify-center shrink-0">
                  <Mail className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">Contact Support</p>
                  <p className="text-xs text-[#94a3b8]">
                    Telegram, Email, WhatsApp &amp; Instagram channels
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#7d8db0] shrink-0" />
            </button>
          </div>

          {/* Notification Center Summary Card */}
          <button
            type="button"
            onClick={() => setNotifDrawerOpen(true)}
            className="w-full rounded-2xl border border-[#1d315c] bg-[#0b1530] hover:border-[#38bdf8] p-4 flex items-center justify-between gap-3 text-left transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/35 text-indigo-300 flex items-center justify-center shrink-0">
                <Bell className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-white">Support Notification Center</p>
                <p className="text-xs text-[#94a3b8] truncate">
                  {unreadNotifCount > 0
                    ? `${unreadNotifCount} unread support update${unreadNotifCount > 1 ? 's' : ''} waiting`
                    : notifications[0]?.body || 'View real-time admin reply and ticket status alerts'}
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[#7d8db0] shrink-0" />
          </button>

          {/* Active Tickets Quick Preview */}
          {activeTickets.length > 0 ? (
            <div className="rounded-2xl border border-[#1d315c] bg-[#0a142d] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-300">
                  Recent Active Tickets
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTicketId(null);
                    setSection('tickets');
                  }}
                  className="text-xs font-bold text-[#38bdf8] hover:underline"
                >
                  View All
                </button>
              </div>
              <div className="space-y-2">
                {activeTickets.slice(0, 3).map((t) => {
                  const statusMeta = getSupportStatusMeta(t.status);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setSelectedTicketId(t.id);
                        setSection('tickets');
                      }}
                      className="w-full rounded-xl border border-[#18274d] bg-[#070e22] hover:border-sky-500/50 p-3 text-left flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[11px] font-mono font-extrabold text-sky-300">
                            {getTicketDisplayNumber(t)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-extrabold ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                          <span className="text-[10px] text-[#94a3b8]">
                            {getSupportCategoryLabel(t.category)}
                          </span>
                        </div>
                        <p className="text-xs font-bold text-white truncate mt-1">{t.subject}</p>
                        {t.lastMessagePreview ? (
                          <p className="text-[11px] text-[#7d8db0] truncate mt-0.5">
                            {t.lastSenderRole === 'admin' ? 'Support: ' : 'You: '}
                            {t.lastMessagePreview}
                          </p>
                        ) : null}
                      </div>
                      {(t.unreadUserCount || 0) > 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black shrink-0">
                          {t.unreadUserCount} new
                        </span>
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[#7d8db0] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ==================== SECTION: CREATE NEW SUPPORT TICKET ==================== */}
      {section === 'create' ? (
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 sm:p-5 space-y-4">
          <div>
            <h2 className="text-base font-extrabold text-white">Create New Support Ticket</h2>
            <p className="text-xs text-[#94a3b8] mt-0.5">
              Every ticket automatically creates a unique sequential ID (e.g. AG-10001) with two-way real-time live chat.
            </p>
          </div>

          {!profile ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/30 p-4 text-xs text-amber-200">
              Please sign in to submit support tickets and use real-time live chat.
            </div>
          ) : (
            <form onSubmit={handleCreateTicket} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                    Issue Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
                    className="ag-input text-xs"
                  >
                    {SUPPORT_SELECTABLE_CATEGORIES.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                    Priority Level
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as SupportTicketPriority)}
                    className="ag-input text-xs"
                  >
                    <option value="low">Low — General question</option>
                    <option value="medium">Medium — Standard help</option>
                    <option value="high">High — Match / Coin / Payment delay</option>
                    <option value="urgent">Urgent — Live match / account lockout</option>
                  </select>
                </div>
              </div>

              <p className="text-[11px] text-sky-300/90 bg-sky-950/30 border border-sky-500/25 rounded-xl px-3 py-2">
                {SUPPORT_SELECTABLE_CATEGORIES.find((c) => c.value === category)?.hint}
              </p>

              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                  Subject
                </label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  maxLength={120}
                  placeholder="Short summary (e.g. Deposit UTR #829140 or Match #12 Prize)"
                  className="ag-input text-xs"
                  required
                />
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                  Match ID / UTR / Suspect UID (Optional)
                </label>
                <input
                  value={referenceNote}
                  onChange={(e) => setReferenceNote(e.target.value)}
                  maxLength={80}
                  placeholder="Optional reference number, Tournament name, or Suspect FF UID"
                  className="ag-input text-xs"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
                  Detailed Description
                </label>
                <textarea
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={2500}
                  placeholder="Explain what happened clearly so our support team can resolve it quickly..."
                  className="ag-input text-xs"
                  required
                />
              </div>

              {/* Screenshot / Video Attachments */}
              <div className="rounded-xl border border-[#1d315c] bg-[#070e22] p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-white">Attach Screenshots or Video (Optional)</p>
                    <p className="text-[10px] text-[#7d8db0]">
                      Images (JPG/PNG/WEBP/GIF up to 5 MB) · Video (MP4/WEBM/MOV up to 25 MB)
                    </p>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
                    multiple
                    onChange={handleAttachFiles}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={pendingFiles.length >= 4}
                    onClick={() => fileInputRef.current?.click()}
                    className="ag-btn sm ghost"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>Add Media ({pendingFiles.length}/4)</span>
                  </button>
                </div>

                {pendingFiles.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                    {pendingFiles.map((item) => (
                      <div
                        key={item.id}
                        className="relative rounded-xl border border-[#243d73] bg-[#0b1530] p-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => handleRemovePendingFile(item.id)}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow"
                          aria-label="Remove attachment"
                        >
                          <X className="w-3 h-3" />
                        </button>
                        {item.kind === 'image' && item.previewUrl?.trim() ? (
                          <img
                            src={item.previewUrl.trim()}
                            alt={item.file.name}
                            className="w-full h-16 object-cover rounded-lg"
                          />
                        ) : (
                          <div className="w-full h-16 rounded-lg bg-[#050a18] flex flex-col items-center justify-center text-sky-300 px-1">
                            <FileVideo className="w-5 h-5" />
                            <span className="text-[9px] truncate max-w-full mt-1">{item.file.name}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>

              <button type="submit" disabled={submitting} className="ag-btn">
                {submitting ? (
                  <span>Submitting Ticket &amp; Starting Live Chat...</span>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Submit Support Ticket &amp; Open Live Chat</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      ) : null}

      {/* ==================== SECTION: MY TICKETS & LIVE CHAT ==================== */}
      {section === 'tickets' ? (
        <div className="space-y-3">
          {!profile ? (
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-6 text-center text-xs text-[#94a3b8]">
              Sign in to view your support tickets and chat live with AG BATTLE admins.
            </div>
          ) : selectedTicket ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#1d315c] bg-[#0b1530] px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedTicketId(null)}
                  className="text-xs font-extrabold text-[#38bdf8] hover:underline flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>All My Tickets ({sortedTickets.length})</span>
                </button>
                <div className="flex items-center gap-2 text-[11px] text-[#94a3b8]">
                  <span>{getSupportCategoryLabel(selectedTicket.category)}</span>
                  <span>·</span>
                  <span className="font-mono font-bold text-white">
                    {getTicketDisplayNumber(selectedTicket)}
                  </span>
                </div>
              </div>

              <SupportChatThread
                ticket={selectedTicket}
                viewerRole="user"
                viewerUid={profile.uid}
                viewerName={profile.ign || profile.name || 'Player'}
                viewerEmail={profile.email}
                playerProfile={profile}
                presence={presence}
                acceptingChat={acceptingChat}
                showToast={showToast}
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-[#7d8db0] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={ticketQuery}
                    onChange={(e) => setTicketQuery(e.target.value)}
                    placeholder="Search ticket ID (AG-10001), subject, or category..."
                    className="ag-input pl-9 text-xs"
                    style={{ marginTop: 0 }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setSection('create')}
                  className="ag-btn sm"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  <span>New Ticket</span>
                </button>
              </div>

              {filteredTicketsList.length > 0 ? (
                <div className="space-y-2.5">
                  {filteredTicketsList.map((t) => {
                    const statusMeta = getSupportStatusMeta(t.status);
                    const priorityMeta = getSupportPriorityMeta(t.priority);
                    const unread = Number(t.unreadUserCount) || 0;
                    const lastMs =
                      t.lastMessageAtMs ||
                      t.createdAtMs ||
                      (t.createdAt?.toMillis ? t.createdAt.toMillis() : 0);

                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelectedTicketId(t.id)}
                        className={`w-full text-left rounded-2xl border p-4 transition-colors space-y-2 ${
                          unread > 0
                            ? 'border-sky-500/50 bg-[#0d1c42]'
                            : 'border-[#1d315c] bg-[#0b1530] hover:border-[#38bdf8]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded-lg bg-[#152447] text-sky-300 font-mono text-[11px] font-extrabold">
                              {getTicketDisplayNumber(t)}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded border text-[10px] font-extrabold ${statusMeta.badgeClass}`}
                            >
                              {statusMeta.label}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded border text-[10px] font-bold ${priorityMeta.badgeClass}`}
                            >
                              {priorityMeta.label}
                            </span>
                            <span className="text-[11px] text-[#94a3b8]">
                              {getSupportCategoryLabel(t.category)}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {unread > 0 ? (
                              <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black">
                                {unread} new
                              </span>
                            ) : null}
                            <span className="text-[11px] text-[#7d8db0]">
                              {formatShortRelativeTime(lastMs)}
                            </span>
                          </div>
                        </div>

                        <p className="text-sm font-extrabold text-white">{t.subject}</p>
                        <p className="text-xs text-[#94a3b8] line-clamp-2">
                          {t.lastMessagePreview || t.description}
                        </p>

                        <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[#18274d] text-sky-300 font-bold">
                          <span className="inline-flex items-center gap-1">
                            <MessageCircle className="w-3.5 h-3.5" />
                            Open Live Chat Thread
                          </span>
                          {t.ratingScore ? (
                            <span className="inline-flex items-center gap-1 text-amber-300">
                              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                              {t.ratingScore}/5
                            </span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-6 text-center space-y-3">
                  <Ticket className="w-9 h-9 text-sky-400/70 mx-auto" />
                  <p className="text-sm font-extrabold text-white">No support tickets found</p>
                  <p className="text-xs text-[#94a3b8]">
                    Create a support ticket to message the AG BATTLE support team directly.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSection('create')}
                    className="ag-btn sm"
                  >
                    Create Support Ticket
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}

      {/* ==================== SECTION: PREVIOUS CONVERSATIONS ==================== */}
      {section === 'history' ? (
        <div className="space-y-3">
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-white">Previous Conversations</h2>
              <p className="text-xs text-[#94a3b8]">
                Review full chat transcripts, submit feedback ratings, or reopen resolved tickets.
              </p>
            </div>
            <div className="relative min-w-[200px] flex-1 sm:flex-initial">
              <Search className="w-4 h-4 text-[#7d8db0] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="Search history..."
                className="ag-input pl-9 text-xs"
                style={{ marginTop: 0 }}
              />
            </div>
          </div>

          {filteredHistoryList.length > 0 ? (
            <div className="space-y-2.5">
              {filteredHistoryList.map((t) => {
                const statusMeta = getSupportStatusMeta(t.status);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSelectedTicketId(t.id);
                      setSection('tickets');
                    }}
                    className="w-full text-left rounded-2xl border border-[#1d315c] bg-[#0b1530] hover:border-[#38bdf8] p-4 space-y-2 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-extrabold text-sky-300">
                          {getTicketDisplayNumber(t)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-extrabold ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#7d8db0]">
                        {formatShortRelativeTime(t.resolvedAtMs || t.lastMessageAtMs || t.createdAtMs)}
                      </span>
                    </div>
                    <p className="text-sm font-extrabold text-white">{t.subject}</p>
                    <p className="text-xs text-[#94a3b8] line-clamp-2">
                      {t.lastMessagePreview || t.replyText || t.description}
                    </p>
                    <div className="flex items-center justify-between text-[11px] pt-1">
                      <span className="text-sky-300 font-bold inline-flex items-center gap-1">
                        <CheckCheck className="w-3.5 h-3.5" />
                        View Transcript / Reopen
                      </span>
                      {t.ratingScore ? (
                        <span className="text-amber-300 font-bold inline-flex items-center gap-1">
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                          Rated {t.ratingScore}/5
                        </span>
                      ) : (
                        <span className="text-emerald-300 font-bold">Tap to Rate Experience</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-6 text-center text-xs text-[#94a3b8]">
              No resolved or closed conversations yet.
            </div>
          )}
        </div>
      ) : null}

      {/* ==================== SECTION: FAQ ==================== */}
      {section === 'faq' ? (
        <div className="space-y-3">
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold text-white">Frequently Asked Questions</h2>
                <p className="text-xs text-[#94a3b8]">
                  Instant answers to common AG BATTLE questions before opening a ticket.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSection('create')}
                className="ag-btn sm"
              >
                Still Need Help?
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="relative sm:col-span-2">
                <Search className="w-4 h-4 text-[#7d8db0] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={faqQuery}
                  onChange={(e) => setFaqQuery(e.target.value)}
                  placeholder="Search FAQ keywords (coins, UPI, room ID, withdrawal)..."
                  className="ag-input pl-9 text-xs"
                  style={{ marginTop: 0 }}
                />
              </div>
              <select
                value={faqCategory}
                onChange={(e) => setFaqCategory(e.target.value)}
                className="ag-input text-xs"
                style={{ marginTop: 0 }}
              >
                <option value="all">All FAQ Topics</option>
                <option value="general">General</option>
                {SUPPORT_SELECTABLE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredFaqs.length > 0 ? (
            <div className="space-y-2">
              {filteredFaqs.map((item) => {
                const isOpen = expandedFaqId === item.id;
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-[#1d315c] bg-[#0b1530] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedFaqId(isOpen ? null : item.id)}
                      className="w-full p-4 text-left flex items-center justify-between gap-3 hover:bg-[#101e42] transition-colors"
                    >
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
                          {item.category === 'general' ? 'General' : getSupportCategoryLabel(item.category)}
                        </span>
                        <p className="text-sm font-extrabold text-white mt-0.5">{item.question}</p>
                      </div>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-sky-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#7d8db0] shrink-0" />
                      )}
                    </button>
                    {isOpen ? (
                      <div className="px-4 pb-4 pt-1 border-t border-[#18274d] text-xs text-slate-300 whitespace-pre-line leading-relaxed">
                        {item.answer}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-6 text-center space-y-2">
              <p className="text-sm font-bold text-white">No matching FAQ entries found</p>
              <button
                type="button"
                onClick={() => setSection('create')}
                className="ag-btn sm"
              >
                Create Support Ticket
              </button>
            </div>
          )}
        </div>
      ) : null}

      {/* ==================== SECTION: CONTACT SUPPORT ==================== */}
      {section === 'contact' ? (
        <div className="space-y-3">
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
            <h2 className="text-base font-extrabold text-white">Official Contact Channels</h2>

            <a
              href={telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-2xl border border-[#1d315c] bg-[#070e22] hover:border-rose-400/50 p-3.5 flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-rose-500 to-red-600 text-white flex items-center justify-center shrink-0">
                  <Send className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">Telegram Support</p>
                  <p className="text-xs text-[#94a3b8] truncate">{telegramHandle}</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#7d8db0] shrink-0" />
            </a>

            <div className="rounded-2xl border border-[#1d315c] bg-[#070e22] p-3.5 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => onCopy(supportEmail, 'Support email')}
                className="flex items-center gap-3 min-w-0 flex-1 text-left"
              >
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 text-white flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">Email Support</p>
                  <p className="text-xs text-sky-300 font-mono truncate">{supportEmail}</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onCopy(supportEmail, 'Support email')}
                className="ag-btn sm ghost"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </button>
            </div>

            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-2xl border border-[#1d315c] bg-[#070e22] hover:border-emerald-400/50 p-3.5 flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-green-600 text-white flex items-center justify-center shrink-0">
                  <MessageCircle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">WhatsApp Channel</p>
                  <p className="text-xs text-[#94a3b8] truncate">
                    {pubSet.whatsappNumber?.trim() || 'AG BATTLE Official Updates'}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#7d8db0] shrink-0" />
            </a>

            <a
              href={instagramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-2xl border border-[#1d315c] bg-[#070e22] hover:border-pink-400/50 p-3.5 flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-pink-500 to-purple-600 text-white flex items-center justify-center shrink-0">
                  <Instagram className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-white">Official Instagram</p>
                  <p className="text-xs text-[#94a3b8] truncate">{instagramHandle}</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#7d8db0] shrink-0" />
            </a>

            {websiteUrl ? (
              <a
                href={websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-2xl border border-[#1d315c] bg-[#070e22] hover:border-sky-400/50 p-3.5 flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-slate-700 text-white flex items-center justify-center shrink-0">
                    <Globe className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-white">Official Website</p>
                    <p className="text-xs text-[#94a3b8] truncate">{websiteUrl}</p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#7d8db0] shrink-0" />
              </a>
            ) : null}
          </div>

          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5">
            {contactParagraphs.map((para, idx) => (
              <p
                key={`${idx}_${para.slice(0, 12)}`}
                className="text-xs text-slate-300 whitespace-pre-line leading-relaxed"
              >
                {para}
              </p>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

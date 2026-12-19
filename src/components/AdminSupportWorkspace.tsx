import {
  Activity,
  Award,
  Bell,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Coins,
  ExternalLink,
  Filter,
  Headphones,
  HelpCircle,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Send,
  Shield,
  Sparkles,
  Star,
  Ticket,
  Trash2,
  UserCheck,
  Users,
  Zap,
} from 'lucide-react';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { AdminActorMeta } from '../services/adminManagementService';
import {
  addSupportInternalNoteRecord,
  adminUpdateSupportTicketFull,
  assignSupportTicketAgent,
  computeSupportMetrics,
  deleteSupportFaqItem,
  deleteSupportQuickReply,
  fetchSupportInternalNotes,
  fetchTicketAssignmentHistory,
  getSupportCategoryLabel,
  getSupportPriorityMeta,
  getSupportStatusMeta,
  getTicketDisplayNumber,
  markSupportNotificationRead,
  normalizeTicketStatus,
  pingAdminSupportPresence,
  saveSupportFaqItem,
  saveSupportQuickReply,
  seedDefaultQuickReplies,
  subscribeQuickReplies,
  subscribeSupportAuditLogs,
  subscribeSupportFaqs,
  subscribeSupportNotifications,
  subscribeSupportPresence,
  subscribeSupportRatings,
  subscribeSupportStaff,
  SUPPORT_SELECTABLE_CATEGORIES,
  upsertSupportStaffMember,
  removeSupportStaffMember,
} from '../services/supportService';
import {
  AdminGrant,
  PublicSettings,
  SupportAdminAssignment,
  SupportAuditLog,
  SupportFaqItem,
  SupportInternalNote,
  SupportNotificationItem,
  SupportPresenceState,
  SupportQuickReply,
  SupportRating,
  SupportStaffMember,
  SupportStaffRole,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketPriority,
  SupportTicketStatus,
  UserProfile,
} from '../types/ag';
import { formatFirestoreTime } from '../utils/imageUtils';
import { SupportChatThread } from './SupportChatThread';

type WorkspaceSubTab = 'queue' | 'quick_replies' | 'faqs' | 'ratings' | 'staff' | 'audit';

function formatShortTime(ms?: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function AdminSupportWorkspace({
  tickets,
  players = [],
  adminsList = [],
  pubSet,
  actor,
  onInspectUser,
  showToast,
}: {
  tickets: SupportTicket[];
  players?: UserProfile[];
  adminsList?: AdminGrant[];
  pubSet?: PublicSettings;
  actor: AdminActorMeta;
  onInspectUser?: (uid: string) => void;
  showToast: (msg: string) => void;
}) {
  const [subTab, setSubTab] = useState<WorkspaceSubTab>('queue');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);

  // Realtime sub-collections
  const [presence, setPresence] = useState<SupportPresenceState | null>(null);
  const [quickReplies, setQuickReplies] = useState<SupportQuickReply[]>([]);
  const [faqs, setFaqs] = useState<SupportFaqItem[]>([]);
  const [ratings, setRatings] = useState<SupportRating[]>([]);
  const [staffList, setStaffList] = useState<SupportStaffMember[]>([]);
  const [notifications, setNotifications] = useState<SupportNotificationItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<SupportAuditLog[]>([]);

  // Search & Queue Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SupportTicketStatus>('all');
  const [catFilter, setCatFilter] = useState<'all' | SupportTicketCategory>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | SupportTicketPriority>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Selected Ticket Controls State
  const [editStatus, setEditStatus] = useState<SupportTicketStatus>('open');
  const [editPriority, setEditPriority] = useState<SupportTicketPriority>('medium');
  const [editReopenAllowed, setEditReopenAllowed] = useState(true);
  const [savingControls, setSavingControls] = useState(false);
  const [assignAgentKey, setAssignAgentKey] = useState('');
  const [assigningAgent, setAssigningAgent] = useState(false);
  const [internalNotes, setInternalNotes] = useState<SupportInternalNote[]>([]);
  const [assignmentHistory, setAssignmentHistory] = useState<SupportAdminAssignment[]>([]);
  const [noteInput, setNoteInput] = useState('');
  const [addingNote, setAddingNote] = useState(false);

  // Quick Reply CRUD State
  const [qrTitle, setQrTitle] = useState('');
  const [qrCategory, setQrCategory] = useState('general');
  const [qrBody, setQrBody] = useState('');
  const [savingQr, setSavingQr] = useState(false);

  // FAQ CRUD State
  const [faqQuestion, setFaqQuestion] = useState('');
  const [faqAnswer, setFaqAnswer] = useState('');
  const [faqCategory, setFaqCategory] = useState<SupportTicketCategory | 'general'>('general');
  const [faqSortOrder, setFaqSortOrder] = useState('10');
  const [savingFaq, setSavingFaq] = useState(false);

  // Staff RBAC CRUD State
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffUid, setStaffUid] = useState('');
  const [staffRole, setStaffRole] = useState<SupportStaffRole>('support_agent');
  const [staffCanReply, setStaffCanReply] = useState(true);
  const [staffCanAssign, setStaffCanAssign] = useState(true);
  const [staffCanClose, setStaffCanClose] = useState(true);
  const [staffCanFaqs, setStaffCanFaqs] = useState(false);
  const [staffCanQr, setStaffCanQr] = useState(false);
  const [savingStaff, setSavingStaff] = useState(false);

  // Audit search
  const [auditSearch, setAuditSearch] = useState('');

  // Presence heartbeat
  useEffect(() => {
    const agentName = actor.email.split('@')[0] || 'Support Admin';
    void pingAdminSupportPresence({ uid: actor.uid, name: agentName, online: true });
    const intervalId = window.setInterval(() => {
      void pingAdminSupportPresence({ uid: actor.uid, name: agentName, online: true });
    }, 45_000);
    return () => {
      window.clearInterval(intervalId);
      void pingAdminSupportPresence({ uid: actor.uid, name: agentName, online: false });
    };
  }, [actor.uid, actor.email]);

  // Realtime subscriptions
  useEffect(() => {
    const u1 = subscribeSupportPresence(setPresence);
    const u2 = subscribeQuickReplies(setQuickReplies);
    const u3 = subscribeSupportFaqs(false, setFaqs);
    const u4 = subscribeSupportRatings(setRatings);
    const u5 = subscribeSupportStaff(setStaffList);
    const u6 = subscribeSupportNotifications('admin', actor.uid, setNotifications);
    const u7 = subscribeSupportAuditLogs(setAuditLogs);
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
      u7();
    };
  }, [actor.uid]);

  const metrics = useMemo(() => computeSupportMetrics(tickets, ratings), [tickets, ratings]);

  const sortedTickets = useMemo(() => {
    return [...tickets].sort((a, b) => {
      const aUnread = Number(a.unreadAdminCount) || 0;
      const bUnread = Number(b.unreadAdminCount) || 0;
      if (aUnread !== bUnread) return bUnread - aUnread;
      const am = a.lastMessageAtMs || a.createdAtMs || (a.createdAt?.toMillis ? a.createdAt.toMillis() : 0);
      const bm = b.lastMessageAtMs || b.createdAtMs || (b.createdAt?.toMillis ? b.createdAt.toMillis() : 0);
      return bm - am;
    });
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : 0;
    const toMs = toDate ? new Date(`${toDate}T23:59:59`).getTime() : 0;

    return sortedTickets.filter((t) => {
      const norm = normalizeTicketStatus(t.status);
      if (statusFilter !== 'all' && norm !== normalizeTicketStatus(statusFilter)) return false;
      if (catFilter !== 'all' && t.category !== catFilter) return false;
      if (priorityFilter !== 'all' && (t.priority || 'medium') !== priorityFilter) return false;

      const createdMs = t.createdAtMs || (t.createdAt?.toMillis ? t.createdAt.toMillis() : 0);
      if (fromMs && createdMs < fromMs) return false;
      if (toMs && createdMs > toMs) return false;

      if (!q) return true;
      return (
        getTicketDisplayNumber(t).toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.userId.toLowerCase().includes(q) ||
        (t.userIgn || '').toLowerCase().includes(q) ||
        (t.username || '').toLowerCase().includes(q) ||
        (t.userEmail || '').toLowerCase().includes(q) ||
        (t.subject || '').toLowerCase().includes(q)
      );
    });
  }, [sortedTickets, statusFilter, catFilter, priorityFilter, fromDate, toDate, searchQuery]);

  const activeTicket = useMemo(() => {
    if (selectedTicketId) {
      return tickets.find((t) => t.id === selectedTicketId) || null;
    }
    return filteredTickets[0] || null;
  }, [selectedTicketId, tickets, filteredTickets]);

  const activeUserProfile = useMemo(
    () => (activeTicket ? players.find((p) => p.uid === activeTicket.userId) : undefined),
    [activeTicket, players]
  );

  // Sync ticket controls & fetch notes when active ticket changes
  useEffect(() => {
    if (!activeTicket) {
      setInternalNotes([]);
      setAssignmentHistory([]);
      return;
    }
    setEditStatus(normalizeTicketStatus(activeTicket.status));
    setEditPriority(activeTicket.priority || 'medium');
    setEditReopenAllowed(activeTicket.reopenAllowed !== false);
    setAssignAgentKey(activeTicket.assignedAdminUid || '');

    void fetchSupportInternalNotes(activeTicket.id).then(setInternalNotes);
    void fetchTicketAssignmentHistory(activeTicket.id).then(setAssignmentHistory);
  }, [
    activeTicket?.id,
    activeTicket?.status,
    activeTicket?.priority,
    activeTicket?.reopenAllowed,
    activeTicket?.assignedAdminUid,
  ]);

  const assignableAgents = useMemo(() => {
    const map = new Map<string, { uid: string; email: string; name: string }>();
    map.set(actor.uid, {
      uid: actor.uid,
      email: actor.email,
      name: `${actor.email.split('@')[0]} (You)`,
    });
    adminsList.forEach((a) => {
      if (a.active !== false && a.id) {
        map.set(a.id, {
          uid: a.id,
          email: a.email,
          name: a.displayName || a.email.split('@')[0],
        });
      }
    });
    staffList.forEach((s) => {
      if (s.active && (s.uid || s.id)) {
        const key = s.uid || s.id;
        map.set(key, {
          uid: key,
          email: s.email,
          name: s.displayName || s.email.split('@')[0],
        });
      }
    });
    return Array.from(map.values());
  }, [actor.uid, actor.email, adminsList, staffList]);

  const unreadAdminNotifs = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        (l.ticketNumber || '').toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.actorEmail.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const handleSaveTicketControls = async () => {
    if (!activeTicket) return;
    setSavingControls(true);
    try {
      await adminUpdateSupportTicketFull({
        ticket: activeTicket,
        status: editStatus,
        priority: editPriority,
        reopenAllowed: editReopenAllowed,
        actor,
      });
      showToast(`Ticket ${getTicketDisplayNumber(activeTicket)} updated (${editStatus})`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update ticket controls');
    } finally {
      setSavingControls(false);
    }
  };

  const handleAssignAgent = async () => {
    if (!activeTicket || !assignAgentKey) return;
    const found = assignableAgents.find((a) => a.uid === assignAgentKey);
    if (!found) return;
    setAssigningAgent(true);
    try {
      await assignSupportTicketAgent({
        ticket: activeTicket,
        agentUid: found.uid,
        agentEmail: found.email,
        agentName: found.name.replace(' (You)', ''),
        actor,
      });
      const hist = await fetchTicketAssignmentHistory(activeTicket.id);
      setAssignmentHistory(hist);
      showToast(`Ticket assigned to ${found.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not assign agent');
    } finally {
      setAssigningAgent(false);
    }
  };

  const handleAddInternalNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !noteInput.trim()) return;
    setAddingNote(true);
    try {
      await addSupportInternalNoteRecord(activeTicket, noteInput, actor);
      setNoteInput('');
      const refreshed = await fetchSupportInternalNotes(activeTicket.id);
      setInternalNotes(refreshed);
      showToast('Internal staff note saved');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save internal note');
    } finally {
      setAddingNote(false);
    }
  };

  const handleSaveQuickReply = async (e: FormEvent) => {
    e.preventDefault();
    setSavingQr(true);
    try {
      await saveSupportQuickReply({ title: qrTitle, category: qrCategory, body: qrBody }, actor);
      setQrTitle('');
      setQrBody('');
      showToast('Quick reply preset saved');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save quick reply');
    } finally {
      setSavingQr(false);
    }
  };

  const handleSaveFaq = async (e: FormEvent) => {
    e.preventDefault();
    setSavingFaq(true);
    try {
      await saveSupportFaqItem({
        question: faqQuestion,
        answer: faqAnswer,
        category: faqCategory,
        published: true,
        sortOrder: Number(faqSortOrder) || 10,
      });
      setFaqQuestion('');
      setFaqAnswer('');
      showToast('FAQ published to Support Home');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save FAQ');
    } finally {
      setSavingFaq(false);
    }
  };

  const handleSaveStaff = async (e: FormEvent) => {
    e.preventDefault();
    setSavingStaff(true);
    try {
      await upsertSupportStaffMember(
        {
          email: staffEmail,
          displayName: staffName,
          uid: staffUid || undefined,
          role: staffRole,
          active: true,
          canReply: staffCanReply,
          canAssign: staffCanAssign,
          canCloseTickets: staffCanClose,
          canManageFaqs: staffCanFaqs,
          canManageQuickReplies: staffCanQr,
        },
        actor
      );
      setStaffEmail('');
      setStaffName('');
      setStaffUid('');
      showToast('Support staff permissions updated');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save staff member');
    } finally {
      setSavingStaff(false);
    }
  };

  return (
    <main className="space-y-4">
      {/* Header Bar */}
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-500/35 text-[#38bdf8] flex items-center justify-center shrink-0">
            <Headphones className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-black tracking-wide text-white uppercase">
                SUPPORT MANAGEMENT
              </h2>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-extrabold text-emerald-300">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                {Math.max(1, presence?.onlineCount || 0)} Agent Online
              </span>
            </div>
            <p className="text-xs text-[#94a3b8]">
              Real-time two-way player chat, ticket routing, quick replies, FAQ knowledge base, and staff RBAC.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {pubSet?.supportAvailabilityText ? (
            <span className="px-2.5 py-1 rounded-lg bg-[#081024] border border-[#1d315c] text-[11px] text-sky-300 font-semibold">
              {pubSet.supportAvailabilityText}
            </span>
          ) : null}

          <div className="relative">
            <button
              type="button"
              onClick={() => setNotifPopoverOpen((p) => !p)}
              className="relative h-10 px-3 rounded-xl border border-[#1d315c] bg-[#081024] hover:border-[#38bdf8] text-xs font-bold text-white inline-flex items-center gap-2"
            >
              <Bell className="w-4 h-4 text-[#38bdf8]" />
              <span>Alerts</span>
              {unreadAdminNotifs > 0 ? (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-black">
                  {unreadAdminNotifs}
                </span>
              ) : null}
            </button>

            {notifPopoverOpen ? (
              <div className="absolute right-0 mt-2 w-80 max-w-[90vw] z-40 rounded-2xl border border-[#243d73] bg-[#0a142d] p-3 shadow-2xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-white">Support Queue Alerts</span>
                  <button
                    type="button"
                    onClick={() => setNotifPopoverOpen(false)}
                    className="text-[11px] text-slate-400 hover:text-white"
                  >
                    Close
                  </button>
                </div>
                <div className="max-h-64 overflow-y-auto space-y-1.5">
                  {notifications.slice(0, 15).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        void markSupportNotificationRead(n.id);
                        setNotifPopoverOpen(false);
                        if (n.ticketId) {
                          setSelectedTicketId(n.ticketId);
                          setSubTab('queue');
                        }
                      }}
                      className={`w-full text-left rounded-xl border p-2 text-xs transition-colors ${
                        n.read
                          ? 'border-[#18274d] bg-[#070d1f] text-slate-300'
                          : 'border-sky-500/40 bg-sky-950/40 text-white'
                      }`}
                    >
                      <p className="font-extrabold truncate">{n.title}</p>
                      <p className="text-[11px] text-slate-400 line-clamp-2">{n.body}</p>
                    </button>
                  ))}
                  {notifications.length === 0 ? (
                    <p className="text-[11px] text-[#7d8db0] text-center py-3">
                      No new support alerts.
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3">
          <p className="text-[10px] font-bold uppercase text-[#94a3b8]">Total Tickets</p>
          <p className="text-lg font-black text-white mt-0.5 tabular-nums">{metrics.total}</p>
          <p className="text-[10px] text-sky-300">{metrics.unreadAdminMessages} unread msgs</p>
        </div>
        <div className="rounded-xl border border-indigo-500/35 bg-[#0b1530] p-3">
          <p className="text-[10px] font-bold uppercase text-indigo-300">Open / New</p>
          <p className="text-lg font-black text-white mt-0.5 tabular-nums">{metrics.openNew}</p>
          <p className="text-[10px] text-rose-300">{metrics.urgentCount} urgent</p>
        </div>
        <div className="rounded-xl border border-sky-500/35 bg-[#0b1530] p-3">
          <p className="text-[10px] font-bold uppercase text-sky-300">In Progress</p>
          <p className="text-lg font-black text-white mt-0.5 tabular-nums">{metrics.inProgress}</p>
          <p className="text-[10px] text-amber-300">{metrics.pendingWait} waiting user</p>
        </div>
        <div className="rounded-xl border border-emerald-500/35 bg-[#0b1530] p-3">
          <p className="text-[10px] font-bold uppercase text-emerald-300">Resolved / Closed</p>
          <p className="text-lg font-black text-white mt-0.5 tabular-nums">{metrics.resolvedClosed}</p>
          <p className="text-[10px] text-slate-400">Completed threads</p>
        </div>
        <div className="rounded-xl border border-amber-500/35 bg-[#0b1530] p-3">
          <p className="text-[10px] font-bold uppercase text-amber-300">Avg Rating</p>
          <p className="text-lg font-black text-amber-300 mt-0.5 tabular-nums">
            {metrics.avgRating > 0 ? `${metrics.avgRating} / 5` : '—'}
          </p>
          <p className="text-[10px] text-slate-400">{metrics.ratingCount} ratings</p>
        </div>
        <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3">
          <p className="text-[10px] font-bold uppercase text-[#94a3b8]">Response Speed</p>
          <p className="text-lg font-black text-white mt-0.5 tabular-nums">
            {metrics.avgFirstResponseMin > 0 ? `${metrics.avgFirstResponseMin}m` : '—'}
          </p>
          <p className="text-[10px] text-slate-400">
            Resolve avg: {metrics.avgResolutionMin > 0 ? `${metrics.avgResolutionMin}m` : '—'}
          </p>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'queue', label: 'Queue & Live Chat', icon: <MessageSquare className="w-3.5 h-3.5" /> },
            { id: 'quick_replies', label: `Quick Replies (${quickReplies.length})`, icon: <Zap className="w-3.5 h-3.5" /> },
            { id: 'faqs', label: `FAQ Manager (${faqs.length})`, icon: <HelpCircle className="w-3.5 h-3.5" /> },
            { id: 'ratings', label: `Ratings (${ratings.length})`, icon: <Star className="w-3.5 h-3.5" /> },
            { id: 'staff', label: `Support Staff (${staffList.length})`, icon: <Shield className="w-3.5 h-3.5" /> },
            { id: 'audit', label: `Audit Logs (${auditLogs.length})`, icon: <ClipboardList className="w-3.5 h-3.5" /> },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSubTab(item.id)}
            className={`px-3 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap border inline-flex items-center gap-1.5 transition-colors ${
              subTab === item.id
                ? 'bg-[#2563eb] text-white border-[#2563eb]'
                : 'bg-[#0b1530] text-[#cbd5e1] border-[#1d315c] hover:border-[#38bdf8]'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {/* ==================== TAB 1: QUEUE & LIVE CHAT ==================== */}
      {subTab === 'queue' ? (
        <div className="space-y-4">
          {/* Search & Multi-Filters Bar */}
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-3.5 grid grid-cols-1 md:grid-cols-6 gap-2.5">
            <div className="relative md:col-span-2">
              <Search className="w-4 h-4 text-[#7d8db0] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search AG-10001, UID, IGN, Email..."
                className="ag-input pl-9 text-xs"
                style={{ marginTop: 0 }}
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="ag-input text-xs"
              style={{ marginTop: 0 }}
            >
              <option value="all">All Statuses</option>
              <option value="open">Open / Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="waiting_for_user">Waiting for User</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
              <option value="rejected">Rejected</option>
            </select>

            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value as typeof catFilter)}
              className="ag-input text-xs"
              style={{ marginTop: 0 }}
            >
              <option value="all">All Categories</option>
              {SUPPORT_SELECTABLE_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
              <option value="cheat_report">Cheat / Fraud Report (Legacy)</option>
            </select>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as typeof priorityFilter)}
              className="ag-input text-xs"
              style={{ marginTop: 0 }}
            >
              <option value="all">All Priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>

            <div className="flex gap-1.5">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="ag-input text-[11px] flex-1"
                style={{ marginTop: 0 }}
                aria-label="From date"
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="ag-input text-[11px] flex-1"
                style={{ marginTop: 0 }}
                aria-label="To date"
              />
            </div>
          </div>

          {/* Split Master-Detail Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Concurrent Multi-Ticket Queue */}
            <div className="lg:col-span-4 rounded-2xl border border-[#1d315c] bg-[#0b1530] p-3 space-y-2 max-h-[720px] overflow-y-auto">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5" />
                  Queue ({filteredTickets.length})
                </span>
                {(statusFilter !== 'all' || catFilter !== 'all' || priorityFilter !== 'all' || searchQuery) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all');
                      setCatFilter('all');
                      setPriorityFilter('all');
                      setSearchQuery('');
                      setFromDate('');
                      setToDate('');
                    }}
                    className="text-[11px] font-bold text-[#38bdf8] hover:underline"
                  >
                    Reset
                  </button>
                ) : null}
              </div>

              {filteredTickets.length > 0 ? (
                filteredTickets.map((t) => {
                  const selected = activeTicket?.id === t.id;
                  const statusMeta = getSupportStatusMeta(t.status);
                  const priorityMeta = getSupportPriorityMeta(t.priority);
                  const unread = Number(t.unreadAdminCount) || 0;

                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTicketId(t.id)}
                      className={`w-full text-left rounded-xl border p-3 transition-colors space-y-1.5 ${
                        selected
                          ? 'border-[#38bdf8] bg-[#102048]'
                          : unread > 0
                          ? 'border-rose-500/45 bg-[#0c1836] hover:border-[#38bdf8]'
                          : 'border-[#18274d] bg-[#070e22] hover:border-[#2a4580]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-extrabold text-sky-300">
                          {getTicketDisplayNumber(t)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {unread > 0 ? (
                            <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black">
                              {unread}
                            </span>
                          ) : null}
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[9px] font-extrabold ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>
                      </div>

                      <p className="text-xs font-extrabold text-white line-clamp-1">{t.subject}</p>

                      <div className="flex items-center justify-between gap-2 text-[10px] text-[#94a3b8]">
                        <span className="truncate font-semibold">
                          {t.userIgn || t.username || t.userEmail}
                        </span>
                        <span
                          className={`px-1.5 py-0.2 rounded border text-[9px] font-bold shrink-0 ${priorityMeta.badgeClass}`}
                        >
                          {priorityMeta.label}
                        </span>
                      </div>

                      <p className="text-[11px] text-[#7d8db0] line-clamp-1">
                        {t.lastMessagePreview || t.description}
                      </p>
                    </button>
                  );
                })
              ) : (
                <div className="py-10 text-center text-xs text-[#7d8db0]">
                  No tickets match your current filters.
                </div>
              )}
            </div>

            {/* Right Active Conversation & Player/Ticket Controls */}
            <div className="lg:col-span-8 space-y-4">
              {activeTicket ? (
                <>
                  {/* Player Profile & Account Summary Context Card */}
                  <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-extrabold text-white">
                            {activeUserProfile?.name || activeTicket.username || activeTicket.userIgn}
                          </span>
                          <span className="text-[11px] font-mono text-sky-300">
                            IGN: {activeUserProfile?.ign || activeTicket.userIgn}
                          </span>
                          {activeUserProfile?.ffuid ? (
                            <span className="text-[11px] font-mono text-[#94a3b8]">
                              FF UID: {activeUserProfile.ffuid}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-[11px] font-mono text-[#7d8db0]">
                          Email: {activeTicket.userEmail} · UID: {activeTicket.userId}
                        </p>
                        {activeTicket.reportedIgnOrUid ? (
                          <p className="text-xs font-bold text-amber-300">
                            Reference / Reported ID: {activeTicket.reportedIgnOrUid}
                          </p>
                        ) : null}
                      </div>

                      {onInspectUser ? (
                        <button
                          type="button"
                          onClick={() => onInspectUser(activeTicket.userId)}
                          className="ag-btn sm ghost"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Inspect Full Profile</span>
                        </button>
                      ) : null}
                    </div>

                    {activeUserProfile ? (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[#18274d] text-xs">
                        <div className="rounded-lg bg-[#070e22] px-2.5 py-1.5">
                          <span className="text-[10px] text-[#7d8db0] block">Wallet Coins</span>
                          <span className="font-extrabold text-[#f5b727] inline-flex items-center gap-1">
                            <Coins className="w-3 h-3" />
                            {activeUserProfile.coins}
                          </span>
                        </div>
                        <div className="rounded-lg bg-[#070e22] px-2.5 py-1.5">
                          <span className="text-[10px] text-[#7d8db0] block">Winning Coins</span>
                          <span className="font-extrabold text-emerald-300">
                            {activeUserProfile.winningCoins ?? 0}
                          </span>
                        </div>
                        <div className="rounded-lg bg-[#070e22] px-2.5 py-1.5">
                          <span className="text-[10px] text-[#7d8db0] block">Matches / Wins</span>
                          <span className="font-extrabold text-white">
                            {activeUserProfile.matchesPlayed ?? 0} / {activeUserProfile.tournamentsWon ?? 0}
                          </span>
                        </div>
                        <div className="rounded-lg bg-[#070e22] px-2.5 py-1.5">
                          <span className="text-[10px] text-[#7d8db0] block">Status</span>
                          <span className="font-extrabold text-sky-300 uppercase">
                            {activeUserProfile.banned ? 'BANNED' : activeUserProfile.accountStatus || 'active'}
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {/* Two-Way Real-Time Live Chat Thread */}
                  <SupportChatThread
                    ticket={activeTicket}
                    viewerRole="admin"
                    viewerUid={actor.uid}
                    viewerName={actor.email.split('@')[0] || 'AG BATTLE Support'}
                    viewerEmail={actor.email}
                    playerProfile={activeUserProfile}
                    adminActor={actor}
                    presence={presence}
                    quickReplies={
                      quickReplies.length > 0
                        ? quickReplies
                        : []
                    }
                    showToast={showToast}
                  />

                  {/* Ticket Status, Priority, Reopen Lock & Assignment Controls */}
                  <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-300">
                        Ticket Controls
                      </h3>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] font-bold uppercase text-[#7d8db0]">Status</label>
                          <select
                            value={editStatus}
                            onChange={(e) => setEditStatus(e.target.value as SupportTicketStatus)}
                            className="ag-input text-xs"
                          >
                            <option value="open">Open</option>
                            <option value="in_progress">In Progress</option>
                            <option value="waiting_for_user">Waiting for User</option>
                            <option value="resolved">Resolved</option>
                            <option value="closed">Closed</option>
                            <option value="rejected">Rejected</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase text-[#7d8db0]">Priority</label>
                          <select
                            value={editPriority}
                            onChange={(e) => setEditPriority(e.target.value as SupportTicketPriority)}
                            className="ag-input text-xs"
                          >
                            <option value="low">Low</option>
                            <option value="medium">Medium</option>
                            <option value="high">High</option>
                            <option value="urgent">Urgent</option>
                          </select>
                        </div>
                      </div>

                      <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={editReopenAllowed}
                          onChange={(e) => setEditReopenAllowed(e.target.checked)}
                          className="accent-[#38bdf8]"
                        />
                        <span>Allow player to reopen conversation after resolution</span>
                      </label>

                      <button
                        type="button"
                        disabled={savingControls}
                        onClick={() => void handleSaveTicketControls()}
                        className="ag-btn sm"
                      >
                        {savingControls ? 'Updating Ticket...' : 'Save Status & Priority'}
                      </button>
                    </div>

                    <div className="space-y-2.5">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-300">
                        Assign Support Agent
                      </h3>
                      <div className="flex gap-2">
                        <select
                          value={assignAgentKey}
                          onChange={(e) => setAssignAgentKey(e.target.value)}
                          className="ag-input text-xs flex-1"
                          style={{ marginTop: 0 }}
                        >
                          <option value="">Select support agent...</option>
                          {assignableAgents.map((a) => (
                            <option key={a.uid} value={a.uid}>
                              {a.name} ({a.email})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={assigningAgent || !assignAgentKey}
                          onClick={() => void handleAssignAgent()}
                          className="ag-btn sm ghost shrink-0"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>{assigningAgent ? 'Assigning...' : 'Assign'}</span>
                        </button>
                      </div>

                      {activeTicket.assignedAdminEmail ? (
                        <p className="text-[11px] text-emerald-300 font-semibold">
                          Currently assigned to {activeTicket.assignedAdminName || activeTicket.assignedAdminEmail}
                        </p>
                      ) : (
                        <p className="text-[11px] text-[#7d8db0]">Unassigned — open to any support admin.</p>
                      )}

                      {assignmentHistory.length > 0 ? (
                        <div className="text-[10px] text-[#7d8db0] space-y-0.5 pt-1 border-t border-[#18274d] max-h-20 overflow-y-auto">
                          {assignmentHistory.slice(0, 4).map((h) => (
                            <p key={h.id}>
                              Assigned to <b>{h.assignedAdminName}</b> by {h.assignedByEmail} ·{' '}
                              {formatShortTime(h.createdAtMs)}
                            </p>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Private Admin-Only Internal Staff Notes */}
                  <div className="rounded-2xl border border-amber-500/35 bg-[#0b1530] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5" />
                        Private Internal Staff Notes (Hidden from Player)
                      </p>
                      <span className="text-[11px] text-[#7d8db0]">{internalNotes.length} notes</span>
                    </div>

                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {internalNotes.map((n) => (
                        <div
                          key={n.id}
                          className="rounded-xl border border-[#18274d] bg-[#070e22] p-2.5 text-xs text-slate-200"
                        >
                          <p className="whitespace-pre-line">{n.note}</p>
                          <p className="text-[10px] text-[#7d8db0] font-mono mt-1">
                            {n.adminEmail} · {formatFirestoreTime(n.createdAt)}
                          </p>
                        </div>
                      ))}
                      {internalNotes.length === 0 ? (
                        <p className="text-[11px] text-[#7d8db0]">
                          No internal notes added yet for {getTicketDisplayNumber(activeTicket)}.
                        </p>
                      ) : null}
                    </div>

                    <form onSubmit={handleAddInternalNote} className="flex gap-2">
                      <input
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        placeholder="Write internal investigation note..."
                        className="ag-input text-xs flex-1"
                        style={{ marginTop: 0 }}
                      />
                      <button type="submit" disabled={addingNote} className="ag-btn sm">
                        {addingNote ? 'Saving...' : 'Add Note'}
                      </button>
                    </form>
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-12 text-center space-y-2">
                  <Ticket className="w-10 h-10 text-sky-400/70 mx-auto" />
                  <p className="text-sm font-extrabold text-white">No ticket selected</p>
                  <p className="text-xs text-[#94a3b8]">
                    Select a player ticket from the queue to start replying in real time.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* ==================== TAB 2: QUICK REPLIES ==================== */}
      {subTab === 'quick_replies' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form
            onSubmit={handleSaveQuickReply}
            className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-white">Create Quick Reply Template</h3>
              <button
                type="button"
                onClick={async () => {
                  await seedDefaultQuickReplies(actor);
                  showToast('Default 6 quick replies loaded');
                }}
                className="ag-btn sm ghost"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Seed 6 Presets</span>
              </button>
            </div>
            <input
              value={qrTitle}
              onChange={(e) => setQrTitle(e.target.value)}
              placeholder="Template Title (e.g. Request UTR Screenshot)"
              className="ag-input text-xs"
              required
            />
            <select
              value={qrCategory}
              onChange={(e) => setQrCategory(e.target.value)}
              className="ag-input text-xs"
            >
              <option value="general">General</option>
              {SUPPORT_SELECTABLE_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <textarea
              rows={3}
              value={qrBody}
              onChange={(e) => setQrBody(e.target.value)}
              placeholder="Message inserted into admin chat box on 1 click..."
              className="ag-input text-xs"
              required
            />
            <button type="submit" disabled={savingQr} className="ag-btn sm">
              <Plus className="w-3.5 h-3.5" />
              <span>{savingQr ? 'Saving...' : 'Save Quick Reply'}</span>
            </button>
          </form>

          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5 max-h-[460px] overflow-y-auto">
            <h3 className="text-sm font-extrabold text-white">Active Quick Replies</h3>
            {quickReplies.map((qr) => (
              <div
                key={qr.id}
                className="rounded-xl border border-[#18274d] bg-[#070e22] p-3 flex items-start justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold text-white">{qr.title}</span>
                    <span className="text-[10px] text-sky-300 uppercase">{qr.category}</span>
                  </div>
                  <p className="text-[11px] text-[#94a3b8] mt-1">{qr.body}</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteSupportQuickReply(qr.id);
                    showToast('Quick reply removed');
                  }}
                  className="text-rose-400 hover:text-rose-300 p-1 shrink-0"
                  aria-label="Delete quick reply"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            {quickReplies.length === 0 ? (
              <p className="text-xs text-[#7d8db0] py-6 text-center">
                No quick replies saved yet. Click &quot;Seed 6 Presets&quot; or create your own.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ==================== TAB 3: FAQ MANAGER ==================== */}
      {subTab === 'faqs' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form
            onSubmit={handleSaveFaq}
            className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3"
          >
            <h3 className="text-sm font-extrabold text-white">Publish FAQ Entry</h3>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={faqCategory}
                onChange={(e) => setFaqCategory(e.target.value as SupportTicketCategory | 'general')}
                className="ag-input text-xs"
                style={{ marginTop: 0 }}
              >
                <option value="general">General</option>
                {SUPPORT_SELECTABLE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input
                type="number"
                value={faqSortOrder}
                onChange={(e) => setFaqSortOrder(e.target.value)}
                placeholder="Sort order (10)"
                className="ag-input text-xs"
                style={{ marginTop: 0 }}
              />
            </div>
            <input
              value={faqQuestion}
              onChange={(e) => setFaqQuestion(e.target.value)}
              placeholder="Question displayed to players..."
              className="ag-input text-xs"
              required
            />
            <textarea
              rows={4}
              value={faqAnswer}
              onChange={(e) => setFaqAnswer(e.target.value)}
              placeholder="Detailed answer..."
              className="ag-input text-xs"
              required
            />
            <button type="submit" disabled={savingFaq} className="ag-btn sm">
              <Plus className="w-3.5 h-3.5" />
              <span>{savingFaq ? 'Publishing...' : 'Publish FAQ'}</span>
            </button>
          </form>

          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5 max-h-[500px] overflow-y-auto">
            <h3 className="text-sm font-extrabold text-white">Published Support FAQs ({faqs.length})</h3>
            {faqs.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-[#18274d] bg-[#070e22] p-3 flex items-start justify-between gap-2"
              >
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase text-sky-400">
                    {item.category === 'general' ? 'General' : getSupportCategoryLabel(item.category)} · #{item.sortOrder ?? 10}
                  </span>
                  <p className="text-xs font-extrabold text-white mt-0.5">{item.question}</p>
                  <p className="text-[11px] text-[#94a3b8] mt-1 line-clamp-3">{item.answer}</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteSupportFaqItem(item.id);
                    showToast('FAQ deleted');
                  }}
                  className="text-rose-400 hover:text-rose-300 p-1 shrink-0"
                  aria-label="Delete FAQ"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            {faqs.length === 0 ? (
              <p className="text-xs text-[#7d8db0] py-6 text-center">
                No custom Firestore FAQs yet (players currently see the official default FAQ guide from Customization settings).
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ==================== TAB 4: RATINGS & FEEDBACK ==================== */}
      {subTab === 'ratings' ? (
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-white">Player Satisfaction Ratings</h3>
              <p className="text-xs text-[#94a3b8]">
                Post-resolution ratings submitted by players on closed/resolved conversations.
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-300 text-xs font-extrabold">
              <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
              <span>Average: {metrics.avgRating > 0 ? `${metrics.avgRating} / 5.0` : 'No ratings yet'}</span>
            </div>
          </div>

          <div className="space-y-2">
            {ratings.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-[#18274d] bg-[#070e22] p-3 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-extrabold text-sky-300">{r.ticketNumber}</span>
                    <span className="text-xs font-bold text-white">{r.username}</span>
                    <span className="inline-flex items-center gap-0.5 text-amber-400 text-xs font-black">
                      {'★'.repeat(r.score)}
                      {'☆'.repeat(5 - r.score)}
                    </span>
                  </div>
                  {r.comment ? <p className="text-xs text-[#cbd5e1] mt-1">{r.comment}</p> : null}
                </div>
                <span className="text-[11px] text-[#7d8db0]">{formatShortTime(r.createdAtMs)}</span>
              </div>
            ))}
            {ratings.length === 0 ? (
              <p className="text-xs text-[#7d8db0] py-8 text-center">No satisfaction ratings recorded yet.</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ==================== TAB 5: SUPPORT STAFF & SCOPED RBAC ==================== */}
      {subTab === 'staff' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form
            onSubmit={handleSaveStaff}
            className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3"
          >
            <div>
              <h3 className="text-sm font-extrabold text-white">Add Support Agent (Scoped Access)</h3>
              <p className="text-[11px] text-[#94a3b8] mt-0.5">
                Support agents only receive support queue permissions — never financial, coin ledger, or system settings rights.
              </p>
            </div>
            <input
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              placeholder="Agent Display Name"
              className="ag-input text-xs"
              required
            />
            <input
              type="email"
              value={staffEmail}
              onChange={(e) => setStaffEmail(e.target.value)}
              placeholder="Agent Google / Firebase Email"
              className="ag-input text-xs"
              required
            />
            <input
              value={staffUid}
              onChange={(e) => setStaffUid(e.target.value)}
              placeholder="Firebase UID (recommended for live Admin Panel login)"
              className="ag-input font-mono text-xs"
            />
            <select
              value={staffRole}
              onChange={(e) => setStaffRole(e.target.value as SupportStaffRole)}
              className="ag-input text-xs"
            >
              <option value="lead_agent">Lead Support Agent</option>
              <option value="support_agent">Support Agent</option>
              <option value="viewer">Support Viewer (Read-Only)</option>
            </select>

            <div className="grid grid-cols-2 gap-2 text-xs text-slate-300 pt-1">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={staffCanReply} onChange={(e) => setStaffCanReply(e.target.checked)} />
                <span>Can Reply</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={staffCanAssign} onChange={(e) => setStaffCanAssign(e.target.checked)} />
                <span>Can Assign</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={staffCanClose} onChange={(e) => setStaffCanClose(e.target.checked)} />
                <span>Can Close Tickets</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={staffCanFaqs} onChange={(e) => setStaffCanFaqs(e.target.checked)} />
                <span>Manage FAQs</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={staffCanQr} onChange={(e) => setStaffCanQr(e.target.checked)} />
                <span>Manage Quick Replies</span>
              </label>
            </div>

            <button type="submit" disabled={savingStaff} className="ag-btn sm">
              <Users className="w-3.5 h-3.5" />
              <span>{savingStaff ? 'Saving Agent...' : 'Save Support Agent'}</span>
            </button>
          </form>

          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5">
            <h3 className="text-sm font-extrabold text-white">Active Support Team</h3>
            {staffList.map((s) => (
              <div
                key={s.id}
                className="rounded-xl border border-[#18274d] bg-[#070e22] p-3 flex items-start justify-between gap-2"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold text-white">{s.displayName}</span>
                    <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-bold uppercase">
                      {s.role.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-[#94a3b8]">{s.email}</p>
                  <p className="text-[10px] text-[#7d8db0] mt-1">
                    {[
                      s.canReply && 'Reply',
                      s.canAssign && 'Assign',
                      s.canCloseTickets && 'Close',
                      s.canManageFaqs && 'FAQs',
                      s.canManageQuickReplies && 'QuickReplies',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await removeSupportStaffMember(s.id, actor);
                    showToast(`Removed ${s.displayName}`);
                  }}
                  className="text-rose-400 hover:text-rose-300 p-1"
                  aria-label="Remove staff member"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            {staffList.length === 0 ? (
              <p className="text-xs text-[#7d8db0] py-6 text-center">
                No extra support agents configured yet.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ==================== TAB 6: AUDIT LOGS ==================== */}
      {subTab === 'audit' ? (
        <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-white">Support Operations Audit Logs</h3>
            <div className="relative min-w-[220px]">
              <Search className="w-4 h-4 text-[#7d8db0] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search action, ticket ID, agent..."
                className="ag-input pl-9 text-xs"
                style={{ marginTop: 0 }}
              />
            </div>
          </div>

          <div className="space-y-1.5 max-h-[520px] overflow-y-auto">
            {filteredAuditLogs.map((log) => (
              <div
                key={log.id}
                className="rounded-xl border border-[#18274d] bg-[#070e22] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    {log.ticketNumber ? (
                      <span className="font-mono font-extrabold text-sky-300">{log.ticketNumber}</span>
                    ) : null}
                    <span className="font-extrabold text-white">{log.action}</span>
                    <span className="text-[11px] text-[#94a3b8] font-mono">{log.actorEmail}</span>
                  </div>
                  <p className="text-[11px] text-[#cbd5e1] mt-0.5">{log.details}</p>
                </div>
                <span className="text-[10px] text-[#7d8db0] shrink-0">
                  {formatShortTime(log.createdAtMs)}
                </span>
              </div>
            ))}
            {filteredAuditLogs.length === 0 ? (
              <p className="text-xs text-[#7d8db0] py-8 text-center">No support audit entries yet.</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </main>
  );
}

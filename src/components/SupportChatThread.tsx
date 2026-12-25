import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  FileVideo,
  History,
  Image as ImageIcon,
  Lock,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Send,
  Star,
  X,
  Zap,
} from 'lucide-react';
import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AdminActorMeta } from '../services/adminManagementService';
import {
  getSupportCategoryLabel,
  getSupportPriorityMeta,
  getSupportStatusMeta,
  getTicketDisplayNumber,
  markMessagesDeliveredAndRead,
  normalizeTicketStatus,
  reopenSupportConversation,
  sendSupportChatMessage,
  submitSupportRating,
  subscribeSupportMessages,
  updateSupportTypingState,
  uploadSupportAttachmentFile,
  validateSupportAttachmentFile,
} from '../services/supportService';
import {
  SupportMessage,
  SupportMessageAttachment,
  SupportPresenceState,
  SupportQuickReply,
  SupportTicket,
  UserProfile,
} from '../types/ag';

interface OptimisticMessage extends SupportMessage {
  _failedFiles?: File[];
}

function formatMessageTime(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatMessageDateTime(ms: number): string {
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

export function SupportChatThread({
  ticket,
  viewerRole,
  viewerUid,
  viewerName,
  viewerEmail,
  playerProfile,
  adminActor,
  presence,
  quickReplies = [],
  acceptingChat = true,
  canReply = true,
  showToast,
}: {
  ticket: SupportTicket;
  viewerRole: 'user' | 'admin';
  viewerUid: string;
  viewerName: string;
  viewerEmail?: string;
  playerProfile?: UserProfile;
  adminActor?: AdminActorMeta;
  presence?: SupportPresenceState | null;
  quickReplies?: SupportQuickReply[];
  acceptingChat?: boolean;
  canReply?: boolean;
  showToast?: (msg: string) => void;
}) {
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(40);
  const [loadingMessages, setLoadingMessages] = useState(true);

  const [draftText, setDraftText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<{ id: string; file: File; previewUrl: string; kind: 'image' | 'video' }>
  >([]);
  const [sending, setSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [optimisticFailed, setOptimisticFailed] = useState<OptimisticMessage[]>([]);

  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);

  // User satisfaction rating state
  const [ratingScore, setRatingScore] = useState<number>(0);
  const [ratingHover, setRatingHover] = useState<number>(0);
  const [ratingComment, setRatingComment] = useState('');
  const [submittingRating, setSubmittingRating] = useState(false);

  // Live clock for typing indicator freshness
  const [nowMs, setNowMs] = useState(() => Date.now());
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastTypingSentRef = useRef<number>(0);
  const suppressAutoScrollRef = useRef(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 2000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setVisibleLimit(40);
    setOptimisticFailed([]);
    setLoadingMessages(true);
  }, [ticket.id]);

  useEffect(() => {
    if (!ticket.id) return undefined;
    const unsub = subscribeSupportMessages(
      ticket.id,
      ticket.userId,
      viewerRole,
      visibleLimit,
      (list, more) => {
        setMessages(list);
        setHasMore(more);
        setLoadingMessages(false);
      },
      () => {
        setLoadingMessages(false);
      }
    );
    return () => unsub();
  }, [ticket.id, ticket.userId, viewerRole, visibleLimit]);

  // Mark incoming messages as delivered & read when visible
  useEffect(() => {
    if (messages.length === 0) return;
    void markMessagesDeliveredAndRead({ ticket, messages, viewerRole });
  }, [ticket.id, ticket.unreadUserCount, ticket.unreadAdminCount, messages, viewerRole]);

  // Auto-scroll to newest message
  useEffect(() => {
    if (suppressAutoScrollRef.current) {
      suppressAutoScrollRef.current = false;
      return;
    }
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, optimisticFailed.length]);

  useEffect(() => {
    return () => {
      pendingAttachments.forEach((p) => {
        if (p.previewUrl.startsWith('blob:')) URL.revokeObjectURL(p.previewUrl);
      });
    };
  }, []);

  const ticketNumber = getTicketDisplayNumber(ticket);
  const statusMeta = getSupportStatusMeta(ticket.status);
  const priorityMeta = getSupportPriorityMeta(ticket.priority);
  const normStatus = normalizeTicketStatus(ticket.status);
  const isClosedOrResolved =
    normStatus === 'resolved' || normStatus === 'closed' || normStatus === 'rejected';

  const isOtherTyping = useMemo(() => {
    const ts = viewerRole === 'user' ? ticket.adminTypingAtMs : ticket.userTypingAtMs;
    return Boolean(ts && nowMs - ts < 6500);
  }, [ticket.adminTypingAtMs, ticket.userTypingAtMs, viewerRole, nowMs]);

  const handleDraftChange = (val: string) => {
    setDraftText(val);
    const now = Date.now();
    if (val.trim() && now - lastTypingSentRef.current >= 2200) {
      lastTypingSentRef.current = now;
      void updateSupportTypingState(ticket.id, viewerRole, true);
    } else if (!val.trim() && lastTypingSentRef.current > 0) {
      lastTypingSentRef.current = 0;
      void updateSupportTypingState(ticket.id, viewerRole, false);
    }
  };

  const handleSelectFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const accepted: typeof pendingAttachments = [];
    for (const file of files) {
      if (pendingAttachments.length + accepted.length >= 4) {
        showToast?.('Up to 4 attachments allowed per message.');
        break;
      }
      const check = validateSupportAttachmentFile(file);
      if (!check.valid || !check.kind) {
        showToast?.(check.error || 'Unsupported file selected.');
        continue;
      }
      accepted.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        kind: check.kind,
      });
    }
    if (accepted.length > 0) {
      setPendingAttachments((prev) => [...prev, ...accepted]);
    }
  };

  const removePendingAttachment = (id: string) => {
    setPendingAttachments((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleSendMessage = async (overrideText?: string) => {
    if (!canReply) {
      showToast?.('Your support role has read-only viewer access.');
      return;
    }
    const textToSend = (overrideText ?? draftText).trim();
    const filesToUpload = overrideText ? [] : [...pendingAttachments];
    if (!textToSend && filesToUpload.length === 0) return;
    if (sending) return;

    setSending(true);
    setUploadProgress(filesToUpload.length > 0 ? 5 : null);
    lastTypingSentRef.current = 0;

    const uploaded: SupportMessageAttachment[] = [];
    try {
      for (let i = 0; i < filesToUpload.length; i += 1) {
        const item = filesToUpload[i];
        const att = await uploadSupportAttachmentFile({
          ticketId: ticket.id,
          ticketUserId: ticket.userId,
          uploaderUid: viewerUid,
          uploaderRole: viewerRole,
          file: item.file,
          onProgress: (pct) => {
            const overall = Math.round(((i + pct / 100) / filesToUpload.length) * 100);
            setUploadProgress(overall);
          },
        });
        uploaded.push(att);
      }

      await sendSupportChatMessage({
        ticket,
        senderUid: viewerUid,
        senderRole: viewerRole,
        senderName: viewerName,
        senderEmail: viewerEmail,
        text: textToSend,
        attachments: uploaded,
        actor: viewerRole === 'admin' ? adminActor : undefined,
      });

      if (!overrideText) {
        setDraftText('');
        filesToUpload.forEach((p) => {
          if (p.previewUrl.startsWith('blob:')) URL.revokeObjectURL(p.previewUrl);
        });
        setPendingAttachments([]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Message failed to send.';
      showToast?.(msg);
      if (!overrideText) {
        setOptimisticFailed((prev) => [
          ...prev,
          {
            id: `failed_${Date.now()}`,
            ticketId: ticket.id,
            ticketNumber,
            userId: ticket.userId,
            senderUid: viewerUid,
            senderRole: viewerRole,
            senderName: viewerName,
            text: textToSend || '(Attachment)',
            deliveryStatus: 'failed',
            errorText: msg,
            createdAtMs: Date.now(),
            _failedFiles: filesToUpload.map((f) => f.file),
          },
        ]);
      }
    } finally {
      setSending(false);
      setUploadProgress(null);
    }
  };

  const handleRetryFailed = async (failedItem: OptimisticMessage) => {
    setOptimisticFailed((prev) => prev.filter((item) => item.id !== failedItem.id));
    setDraftText(failedItem.text === '(Attachment)' ? '' : failedItem.text);
    if (failedItem._failedFiles && failedItem._failedFiles.length > 0) {
      const restored = failedItem._failedFiles.map((file, idx) => ({
        id: `retry_${Date.now()}_${idx}`,
        file,
        previewUrl: URL.createObjectURL(file),
        kind: (file.type.startsWith('video/') ? 'video' : 'image') as 'image' | 'video',
      }));
      setPendingAttachments(restored);
    }
  };

  const handleReopen = async () => {
    if (!playerProfile) return;
    setReopening(true);
    try {
      await reopenSupportConversation(ticket, playerProfile);
      showToast?.('Conversation reopened. You can continue chatting.');
    } catch (err) {
      showToast?.(err instanceof Error ? err.message : 'Could not reopen ticket');
    } finally {
      setReopening(false);
    }
  };

  const handleRateExperience = async () => {
    if (!playerProfile || ratingScore < 1) {
      return showToast?.('Please select 1 to 5 stars first.');
    }
    setSubmittingRating(true);
    try {
      await submitSupportRating({
        ticket,
        profile: playerProfile,
        score: ratingScore,
        comment: ratingComment,
      });
      showToast?.('Thank you for rating AG BATTLE Support!');
    } catch (err) {
      showToast?.(err instanceof Error ? err.message : 'Could not submit rating');
    } finally {
      setSubmittingRating(false);
    }
  };

  const isAdminOnline = Boolean(presence?.anyOnline);

  return (
    <div className="flex flex-col rounded-2xl border border-[#1d315c] bg-[#070e21] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 bg-[#0b1530] border-b border-[#1d315c] flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/30 text-[11px] font-black font-mono text-sky-300">
              {ticketNumber}
            </span>
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-extrabold uppercase ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-extrabold uppercase ${priorityMeta.badgeClass}`}
            >
              {priorityMeta.label}
            </span>
            <span className="text-[11px] text-[#94a3b8] font-semibold">
              {getSupportCategoryLabel(ticket.category)}
            </span>
          </div>
          <h3 className="text-sm font-extrabold text-white truncate">{ticket.subject}</h3>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {viewerRole === 'user' ? (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold ${
                isAdminOnline
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-slate-800/70 border-slate-700 text-slate-300'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isAdminOnline ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                }`}
              />
              {isAdminOnline ? 'Support Online' : 'Support Offline'}
            </span>
          ) : (
            <span className="text-[11px] font-mono text-[#94a3b8]">
              {ticket.assignedAdminName
                ? `Assigned: ${ticket.assignedAdminName}`
                : 'Unassigned'}
            </span>
          )}
        </div>
      </div>

      {/* Message Stream */}
      <div className="p-4 space-y-3 max-h-[430px] min-h-[260px] overflow-y-auto bg-[#060d1f]">
        {hasMore ? (
          <div className="flex justify-center pb-1">
            <button
              type="button"
              onClick={() => {
                suppressAutoScrollRef.current = true;
                setVisibleLimit((prev) => prev + 40);
              }}
              className="px-3 py-1.5 rounded-lg bg-[#101c3d] hover:bg-[#172854] border border-[#22396e] text-[11px] font-bold text-sky-300 inline-flex items-center gap-1.5 transition-colors"
            >
              <History className="w-3.5 h-3.5" />
              <span>Load Older Messages</span>
            </button>
          </div>
        ) : null}

        {loadingMessages ? (
          <div className="py-10 text-center text-xs text-[#7d8db0]">
            Loading live conversation...
          </div>
        ) : messages.length === 0 ? (
          <div className="rounded-xl border border-[#1d315c] bg-[#0b1530] p-3 text-xs text-[#cbd5e1] space-y-1">
            <p className="font-bold text-white">{ticket.subject}</p>
            <p className="whitespace-pre-line text-[#94a3b8]">{ticket.description}</p>
          </div>
        ) : (
          messages.map((m) => {
            if (m.senderRole === 'system') {
              return (
                <div key={m.id} className="flex justify-center py-1">
                  <span className="px-3 py-1 rounded-lg bg-[#0d1936] border border-[#1e315d] text-[11px] text-[#94a3b8] text-center">
                    {m.text} · {formatMessageDateTime(m.createdAtMs)}
                  </span>
                </div>
              );
            }

            const isMine =
              (viewerRole === 'user' && m.senderRole === 'user') ||
              (viewerRole === 'admin' && m.senderRole === 'admin');

            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 border space-y-2 ${
                    isMine
                      ? 'bg-[#122a5c] border-[#2954a6] text-white rounded-br-sm'
                      : 'bg-[#0e1936] border-[#1f3466] text-slate-100 rounded-bl-sm'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 text-[10px] font-bold">
                    <span className={m.senderRole === 'admin' ? 'text-amber-300' : 'text-sky-300'}>
                      {m.senderRole === 'admin' ? `${m.senderName} (Support)` : m.senderName}
                    </span>
                    <span className="text-[#7d8db0] font-mono">
                      {formatMessageTime(m.createdAtMs)}
                    </span>
                  </div>

                  {m.text ? (
                    <p className="text-xs leading-relaxed whitespace-pre-line break-words">
                      {m.text}
                    </p>
                  ) : null}

                  {Array.isArray(m.attachments) && m.attachments.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {m.attachments.map((att) => {
                        const attUrl = (att.url || '').trim();
                        if (!attUrl) return null;
                        return att.kind === 'video' ? (
                          <div
                            key={att.id}
                            className="rounded-xl overflow-hidden border border-[#243d75] bg-black"
                          >
                            <video
                              src={attUrl}
                              controls
                              playsInline
                              preload="metadata"
                              className="w-full max-h-52 object-contain"
                            />
                            <div className="px-2 py-1 text-[10px] text-[#94a3b8] truncate bg-[#081024] flex items-center gap-1">
                              <FileVideo className="w-3 h-3 text-sky-400 shrink-0" />
                              <span className="truncate">{att.fileName}</span>
                            </div>
                          </div>
                        ) : (
                          <button
                            key={att.id}
                            type="button"
                            onClick={() => setLightboxImage(attUrl)}
                            className="rounded-xl overflow-hidden border border-[#243d75] bg-black/50 text-left group"
                          >
                            <img
                              src={attUrl}
                              alt={att.fileName}
                              loading="lazy"
                              className="w-full max-h-52 object-cover group-hover:opacity-90 transition-opacity"
                            />
                            <div className="px-2 py-1 text-[10px] text-[#94a3b8] truncate bg-[#081024]">
                              {att.fileName}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {isMine ? (
                    <div className="flex items-center justify-end gap-1 text-[10px] font-semibold">
                      {m.deliveryStatus === 'read' ? (
                        <span className="text-sky-300 inline-flex items-center gap-0.5">
                          <CheckCheck className="w-3 h-3" /> Read
                        </span>
                      ) : m.deliveryStatus === 'delivered' ? (
                        <span className="text-slate-300 inline-flex items-center gap-0.5">
                          <CheckCheck className="w-3 h-3" /> Delivered
                        </span>
                      ) : m.deliveryStatus === 'failed' ? (
                        <span className="text-rose-400 inline-flex items-center gap-0.5">
                          <AlertCircle className="w-3 h-3" /> Failed
                        </span>
                      ) : (
                        <span className="text-[#7d8db0] inline-flex items-center gap-0.5">
                          <Check className="w-3 h-3" /> Sent
                        </span>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })
        )}

        {/* Optimistic failed sends with instant retry */}
        {optimisticFailed.map((f) => (
          <div key={f.id} className="flex flex-col items-end">
            <div className="max-w-[85%] rounded-2xl px-3.5 py-2.5 border border-rose-500/40 bg-rose-950/30 text-rose-100 space-y-1.5">
              <p className="text-xs whitespace-pre-line">{f.text}</p>
              <div className="flex items-center justify-between gap-3 text-[10px]">
                <span className="text-rose-300">{f.errorText || 'Failed to deliver'}</span>
                <button
                  type="button"
                  onClick={() => void handleRetryFailed(f)}
                  className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 font-bold inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" /> Retry
                </button>
              </div>
            </div>
          </div>
        ))}

        {isOtherTyping ? (
          <div className="flex items-center gap-2 text-[11px] text-sky-300 font-semibold pl-1">
            <span className="inline-flex gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce" />
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce [animation-delay:120ms]" />
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce [animation-delay:240ms]" />
            </span>
            <span>{viewerRole === 'user' ? 'Support team is typing...' : 'Player is typing...'}</span>
          </div>
        ) : null}

        <div ref={scrollEndRef} />
      </div>

      {/* User Post-Resolution Rating Card */}
      {viewerRole === 'user' && (normStatus === 'resolved' || normStatus === 'closed') ? (
        <div className="px-4 py-3 bg-[#0a142d] border-t border-[#1d315c] space-y-2.5">
          {ticket.ratingScore ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-emerald-300 font-bold">
                <span>Your Rating:</span>
                <span className="inline-flex items-center gap-0.5 text-amber-400">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      className={`w-4 h-4 ${
                        s <= (ticket.ratingScore || 0) ? 'fill-amber-400 text-amber-400' : 'text-slate-600'
                      }`}
                    />
                  ))}
                </span>
              </div>
              {ticket.ratingComment ? (
                <span className="text-[11px] text-[#94a3b8] italic">&ldquo;{ticket.ratingComment}&rdquo;</span>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-extrabold text-white">
                  How was your support experience?
                </p>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = star <= (ratingHover || ratingScore);
                    return (
                      <button
                        key={star}
                        type="button"
                        onMouseEnter={() => setRatingHover(star)}
                        onMouseLeave={() => setRatingHover(0)}
                        onClick={() => setRatingScore(star)}
                        className="p-1 transition-transform hover:scale-110"
                        aria-label={`Rate ${star} stars`}
                      >
                        <Star
                          className={`w-5 h-5 ${
                            active ? 'fill-amber-400 text-amber-400' : 'text-slate-600'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={ratingComment}
                  onChange={(e) => setRatingComment(e.target.value)}
                  maxLength={500}
                  placeholder="Optional feedback comment..."
                  className="flex-1 h-9 rounded-xl border border-[#223666] bg-[#060d1f] px-3 text-xs text-white placeholder-[#64748b] outline-none"
                />
                <button
                  type="button"
                  disabled={submittingRating || ratingScore < 1}
                  onClick={() => void handleRateExperience()}
                  className="h-9 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-xs font-black text-slate-950 transition-colors shrink-0"
                >
                  {submittingRating ? 'Submitting...' : 'Submit Rating'}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* Admin Quick Reply Strip */}
      {viewerRole === 'admin' && quickReplies.length > 0 && canReply ? (
        <div className="px-3 py-2 bg-[#0a142d] border-t border-[#1d315c] flex items-center gap-1.5 overflow-x-auto">
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-sky-400 inline-flex items-center gap-1 shrink-0 mr-1">
            <Zap className="w-3 h-3" /> Quick Replies:
          </span>
          {quickReplies
            .filter((q) => q.active)
            .map((qr) => (
              <button
                key={qr.id}
                type="button"
                onClick={() => handleDraftChange(qr.body)}
                title={qr.body}
                className="px-2.5 py-1 rounded-lg bg-[#13234b] hover:bg-[#1a2f63] border border-[#264180] text-[11px] font-bold text-sky-200 whitespace-nowrap shrink-0 transition-colors"
              >
                {qr.title}
              </button>
            ))}
        </div>
      ) : null}

      {/* Pending Attachment Preview Strip */}
      {pendingAttachments.length > 0 ? (
        <div className="px-3 py-2 bg-[#0a142d] border-t border-[#1d315c] flex flex-wrap gap-2">
          {pendingAttachments.map((att) => (
            <div
              key={att.id}
              className="relative w-20 h-16 rounded-lg overflow-hidden border border-[#2a4582] bg-black"
            >
              {att.kind === 'video' ? (
                <div className="w-full h-full flex flex-col items-center justify-center text-[10px] text-sky-300 px-1 text-center">
                  <FileVideo className="w-4 h-4 mb-0.5" />
                  <span className="truncate w-full">{att.file.name}</span>
                </div>
              ) : att.previewUrl?.trim() ? (
                <img
                  src={att.previewUrl.trim()}
                  alt={att.file.name}
                  className="w-full h-full object-cover"
                />
              ) : null}
              <button
                type="button"
                onClick={() => removePendingAttachment(att.id)}
                className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/80 text-white flex items-center justify-center"
                aria-label="Remove attachment"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {/* Composer / Reopen Footer */}
      {viewerRole === 'user' && isClosedOrResolved ? (
        <div className="p-3 bg-[#0b1530] border-t border-[#1d315c] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[#94a3b8]">
            {ticket.reopenAllowed === false ? (
              <Lock className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <Clock className="w-4 h-4 text-sky-400 shrink-0" />
            )}
            <span>
              {ticket.reopenAllowed === false
                ? 'This conversation has been closed and locked by Support.'
                : `Ticket ${ticketNumber} is marked ${statusMeta.label}. Need more help?`}
            </span>
          </div>
          {ticket.reopenAllowed !== false ? (
            <button
              type="button"
              disabled={reopening}
              onClick={() => void handleReopen()}
              className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-xs font-extrabold text-slate-950 inline-flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{reopening ? 'Reopening...' : 'Reopen Conversation'}</span>
            </button>
          ) : null}
        </div>
      ) : viewerRole === 'user' && !acceptingChat ? (
        <div className="p-3 bg-[#0b1530] border-t border-[#1d315c] text-xs text-amber-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>Live chat replies are currently paused by administrator. Existing history remains visible above.</span>
        </div>
      ) : (
        <div className="p-3 bg-[#0b1530] border-t border-[#1d315c] space-y-2">
          {uploadProgress !== null ? (
            <div className="w-full h-1.5 rounded-full bg-[#132248] overflow-hidden">
              <div
                className="h-full bg-sky-400 transition-all"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          ) : null}
          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
              className="hidden"
              onChange={handleSelectFiles}
            />
            <button
              type="button"
              disabled={!canReply || sending}
              onClick={() => fileInputRef.current?.click()}
              title="Attach screenshot or video"
              className="h-10 w-10 rounded-xl border border-[#223666] bg-[#060d1f] hover:bg-[#101e40] text-sky-300 flex items-center justify-center shrink-0 transition-colors disabled:opacity-50"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <textarea
              rows={1}
              disabled={!canReply}
              value={draftText}
              onChange={(e) => handleDraftChange(e.target.value)}
              onBlur={() => {
                if (lastTypingSentRef.current > 0) {
                  lastTypingSentRef.current = 0;
                  void updateSupportTypingState(ticket.id, viewerRole, false);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSendMessage();
                }
              }}
              placeholder={
                canReply
                  ? 'Type your message... (Enter to send, Shift+Enter for new line)'
                  : 'Read-only viewer role'
              }
              className="flex-1 min-h-[40px] max-h-28 rounded-xl border border-[#223666] bg-[#060d1f] px-3 py-2 text-xs text-white placeholder-[#64748b] outline-none resize-y"
            />
            <button
              type="button"
              disabled={!canReply || sending || (!draftText.trim() && pendingAttachments.length === 0)}
              onClick={() => void handleSendMessage()}
              className="h-10 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-45 text-xs font-black text-slate-950 inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sending ? 'Sending...' : 'Send'}</span>
            </button>
          </div>
          <p className="text-[10px] text-[#64748b] flex items-center gap-1">
            <ImageIcon className="w-3 h-3" />
            <span>
              Attach screenshots (JPG/PNG/WEBP/GIF up to 5 MB) or videos (MP4/WEBM/MOV up to 25 MB).
            </span>
          </p>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {lightboxImage?.trim() ? (
        <div
          className="fixed inset-0 z-[120] bg-black/90 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-slate-900 border border-slate-700 text-white flex items-center justify-center"
            aria-label="Close image preview"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxImage.trim()}
            alt="Support attachment preview"
            className="max-w-full max-h-[88vh] rounded-xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      ) : null}
    </div>
  );
}

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import {
  ADMIN_EMAIL,
  auth,
  db,
  handleFirestoreError,
  OperationType,
  storage,
} from '../firebase';
import { AdminActorMeta, writeAdminActivityLog } from './adminManagementService';
import {
  SupportAdminAssignment,
  SupportAuditLog,
  SupportFaqItem,
  SupportInternalNote,
  SupportMessage,
  SupportMessageAttachment,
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
import { resolveApiUrl } from '../utils/capacitorBridge';

export const SUPPORT_WELCOME_HEADING = 'Welcome to AG BATTLE Support!';
export const SUPPORT_WELCOME_SUBTEXT = 'How can we help you today?';

export interface SupportCategoryOption {
  value: SupportTicketCategory;
  label: string;
  hint: string;
  requiresSuspectField?: boolean;
}

export const SUPPORT_SELECTABLE_CATEGORIES: SupportCategoryOption[] = [
  {
    value: 'ag_coins',
    label: 'AG Coins Issue',
    hint: 'Missing coins, match reward credit, daily spin or Watch & Earn coins.',
  },
  {
    value: 'tournament',
    label: 'Tournament Issue',
    hint: 'Room ID/password, slot issue, match result dispute, or Fair-Play report.',
  },
  {
    value: 'payment',
    label: 'Payment Issue',
    hint: 'UPI UTR deposit verification, pending top-up, or payment mismatch.',
  },
  {
    value: 'withdrawal',
    label: 'Withdrawal Issue',
    hint: 'UPI payout or Google Play redeem code status and settlement timing.',
  },
  {
    value: 'account',
    label: 'Account/Login Issue',
    hint: 'Google/Email/Phone login recovery, profile edit, or account status.',
  },
  {
    value: 'registration',
    label: 'Registration Issue',
    hint: 'Signup failure, FF UID / IGN validation, or referral code application.',
  },
  {
    value: 'bug_report',
    label: 'Bug Report',
    hint: 'Screen layout glitches, crash reports, or broken buttons in the app.',
  },
  {
    value: 'technical',
    label: 'Technical Issue',
    hint: 'Screen recording, live camera check, push notifications, or sync errors.',
  },
  {
    value: 'app_update',
    label: 'App Update Issue',
    hint: 'APK download failures, install permission prompt, or version mismatch.',
  },
  {
    value: 'other',
    label: 'Other Issues',
    hint: 'General questions, partnership inquiries, or other feedback.',
  },
];

export function getSupportCategoryLabel(category: SupportTicketCategory | string): string {
  if (category === 'cheat_report') return 'Cheat / Fraud Report';
  const match = SUPPORT_SELECTABLE_CATEGORIES.find((c) => c.value === category);
  if (match) return match.label;
  return String(category || 'Other')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function normalizeTicketStatus(status: SupportTicketStatus | string | undefined): SupportTicketStatus {
  if (status === 'pending' || !status) return 'open';
  if (
    status === 'open' ||
    status === 'in_progress' ||
    status === 'waiting_for_user' ||
    status === 'resolved' ||
    status === 'closed' ||
    status === 'rejected'
  ) {
    return status;
  }
  return 'open';
}

export function getSupportStatusMeta(status: SupportTicketStatus | string | undefined): {
  key: SupportTicketStatus;
  label: string;
  badgeClass: string;
} {
  const norm = normalizeTicketStatus(status);
  switch (norm) {
    case 'in_progress':
      return {
        key: 'in_progress',
        label: 'In Progress',
        badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/35',
      };
    case 'waiting_for_user':
      return {
        key: 'waiting_for_user',
        label: 'Waiting for User',
        badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/35',
      };
    case 'resolved':
      return {
        key: 'resolved',
        label: 'Resolved',
        badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/35',
      };
    case 'closed':
      return {
        key: 'closed',
        label: 'Closed',
        badgeClass: 'bg-slate-600/30 text-slate-300 border-slate-500/35',
      };
    case 'rejected':
      return {
        key: 'rejected',
        label: 'Rejected',
        badgeClass: 'bg-red-500/20 text-red-300 border-red-500/35',
      };
    case 'open':
    default:
      return {
        key: 'open',
        label: 'Open',
        badgeClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/35',
      };
  }
}

export function getSupportPriorityMeta(priority: SupportTicketPriority | undefined): {
  key: SupportTicketPriority;
  label: string;
  badgeClass: string;
} {
  switch (priority) {
    case 'urgent':
      return {
        key: 'urgent',
        label: 'Urgent',
        badgeClass: 'bg-rose-500/25 text-rose-300 border-rose-500/40',
      };
    case 'high':
      return {
        key: 'high',
        label: 'High',
        badgeClass: 'bg-orange-500/20 text-orange-300 border-orange-500/35',
      };
    case 'low':
      return {
        key: 'low',
        label: 'Low',
        badgeClass: 'bg-slate-700/40 text-slate-300 border-slate-600/40',
      };
    case 'medium':
    default:
      return {
        key: 'medium',
        label: 'Medium',
        badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
      };
  }
}

export function formatTicketNumber(seqNumber: number): string {
  const safeNum = Math.max(10001, Math.floor(Number(seqNumber) || 10001));
  return `AG-${safeNum}`;
}

export function getTicketDisplayNumber(ticket: Pick<SupportTicket, 'id' | 'ticketNumber'>): string {
  if (ticket.ticketNumber && /^AG-\d{5,8}$/.test(ticket.ticketNumber)) {
    return ticket.ticketNumber;
  }
  return `AG-${ticket.id.slice(0, 5).toUpperCase()}`;
}

export const SUPPORT_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const SUPPORT_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

export const MAX_SUPPORT_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_SUPPORT_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB

export function validateSupportAttachmentFile(file: File): {
  valid: boolean;
  kind?: 'image' | 'video';
  error?: string;
} {
  if (!file || typeof file.name !== 'string') {
    return { valid: false, error: 'Select a valid image or video file.' };
  }
  const mime = (file.type || '').toLowerCase().trim();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  if (mime === 'image/svg+xml' || ext === 'svg' || ext === 'html' || ext === 'js' || ext === 'exe' || ext === 'apk') {
    return { valid: false, error: 'This file format is blocked for security reasons.' };
  }

  if (SUPPORT_IMAGE_MIME_TYPES.has(mime) || (!mime && ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext))) {
    if (file.size <= 0) return { valid: false, error: 'Selected image file is empty.' };
    if (file.size > MAX_SUPPORT_IMAGE_BYTES) {
      return { valid: false, error: 'Image size must be 5 MB or less.' };
    }
    return { valid: true, kind: 'image' };
  }

  if (SUPPORT_VIDEO_MIME_TYPES.has(mime) || (!mime && ['mp4', 'webm', 'mov'].includes(ext))) {
    if (file.size <= 0) return { valid: false, error: 'Selected video file is empty.' };
    if (file.size > MAX_SUPPORT_VIDEO_BYTES) {
      return { valid: false, error: 'Video size must be 25 MB or less.' };
    }
    return { valid: true, kind: 'video' };
  }

  return {
    valid: false,
    error: 'Supported formats: JPG, PNG, WEBP, GIF (max 5 MB) and MP4, WEBM, MOV (max 25 MB).',
  };
}

function readCompressedImageAsDataUrl(file: File, maxBytes = 270_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.onload = () => {
      const raw = String(reader.result || '');
      if (!raw.startsWith('data:image/')) {
        reject(new Error('Unsupported image payload'));
        return;
      }
      if (raw.length <= maxBytes && !raw.startsWith('data:image/svg')) {
        resolve(raw);
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode image'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 1280;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Image processor unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        for (const q of [0.82, 0.68, 0.52, 0.38]) {
          const out = canvas.toDataURL('image/jpeg', q);
          if (out.length <= maxBytes) {
            resolve(out);
            return;
          }
        }
        reject(new Error('Image too large after compression. Please use an image under 3 MB.'));
      };
      img.src = raw;
    };
    reader.readAsDataURL(file);
  });
}

function buildSafeDocId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export async function notifySupportPush(input: {
  type: 'user_new_ticket' | 'user_message' | 'admin_reply' | 'status_update' | 'ticket_assigned';
  ticketId: string;
  ticketNumber?: string;
  title?: string;
  message?: string;
  assignedAdminUid?: string;
}): Promise<void> {
  try {
    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!idToken) return;
    await fetch(resolveApiUrl('/api/support/notify'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(input),
    });
  } catch {
    // Non-blocking remote push dispatch
  }
}

export async function uploadSupportAttachmentFile(params: {
  ticketId: string;
  ticketUserId: string;
  uploaderUid: string;
  uploaderRole: 'user' | 'admin';
  file: File;
  messageId?: string;
  onProgress?: (pct: number) => void;
}): Promise<SupportMessageAttachment> {
  const check = validateSupportAttachmentFile(params.file);
  if (!check.valid || !check.kind) {
    throw new Error(check.error || 'Unsupported attachment file.');
  }

  const attId = buildSafeDocId('att');
  const extRaw = params.file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || '';
  const ext = extRaw || (check.kind === 'video' ? 'mp4' : 'jpg');
  const cleanName = params.file.name.replace(/[^\w.\- ()]/g, '_').slice(0, 140) || `attachment.${ext}`;
  const mimeType =
    params.file.type || (check.kind === 'video' ? 'video/mp4' : 'image/jpeg');
  const storagePath = `supportAttachments/${params.ticketId}/${params.uploaderUid}/${attId}.${ext}`;

  let downloadUrl = '';
  let usedStoragePath: string | undefined = storagePath;

  try {
    const sRef = ref(storage, storagePath);
    await new Promise<void>((resolve, reject) => {
      const task = uploadBytesResumable(sRef, params.file, { contentType: mimeType });
      task.on(
        'state_changed',
        (snap) => {
          if (snap.totalBytes > 0) {
            params.onProgress?.(Math.min(95, Math.round((snap.bytesTransferred / snap.totalBytes) * 100)));
          }
        },
        (err) => reject(err),
        () => resolve()
      );
    });
    downloadUrl = await getDownloadURL(sRef);
  } catch {
    if (check.kind === 'video') {
      throw new Error(
        'Video upload failed. Check your internet connection or upload an MP4/WEBM file under 25 MB.'
      );
    }
    usedStoragePath = undefined;
    downloadUrl = await readCompressedImageAsDataUrl(params.file);
  }

  params.onProgress?.(100);
  const nowMs = Date.now();
  const recordPayload: Record<string, unknown> = {
    ticketId: params.ticketId,
    userId: params.ticketUserId,
    uploaderUid: params.uploaderUid,
    uploaderRole: params.uploaderRole,
    fileName: cleanName,
    mimeType: mimeType.slice(0, 80),
    sizeBytes: params.file.size,
    kind: check.kind,
    downloadUrl,
    createdAtMs: nowMs,
    createdAt: serverTimestamp(),
  };
  if (params.messageId) recordPayload.messageId = params.messageId;
  if (usedStoragePath) recordPayload.storagePath = usedStoragePath;

  await setDoc(doc(db, 'support_attachments', attId), recordPayload).catch(() => {});

  return {
    id: attId,
    fileName: cleanName,
    mimeType: mimeType.slice(0, 80),
    sizeBytes: params.file.size,
    kind: check.kind,
    url: downloadUrl,
    storagePath: usedStoragePath,
  };
}

export async function allocateNextSupportTicketNumber(): Promise<string> {
  const counterRef = doc(db, 'counters', 'supportTicketSeq');
  const assignedNumber = await runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef);
    if (!snap.exists()) {
      tx.set(counterRef, {
        nextNumber: 10002,
        updatedAt: serverTimestamp(),
      });
      return 10001;
    }
    const data = snap.data() as { nextNumber?: number };
    const current =
      typeof data.nextNumber === 'number' && Number.isFinite(data.nextNumber) && data.nextNumber >= 10001
        ? Math.floor(data.nextNumber)
        : 10002;
    tx.update(counterRef, {
      nextNumber: current + 1,
      updatedAt: serverTimestamp(),
    });
    return current;
  });
  return formatTicketNumber(assignedNumber);
}

export async function createSupportTicketWithChat(
  profile: UserProfile,
  input: {
    category: SupportTicketCategory;
    subject: string;
    description: string;
    priority?: SupportTicketPriority;
    reportedIgnOrUid?: string;
    relatedTournamentId?: string;
    attachments?: SupportMessageAttachment[];
  }
): Promise<{ ticketId: string; ticketNumber: string }> {
  const subject = input.subject.trim().slice(0, 120);
  const description = input.description.trim().slice(0, 2500);
  if (subject.length < 3) {
    throw new Error('Enter a clear subject (at least 3 characters).');
  }
  if (description.length < 5) {
    throw new Error('Describe your issue with at least 5 characters.');
  }

  const ticketRef = doc(collection(db, 'supportTickets'));
  let ticketNumber = '';
  try {
    ticketNumber = await allocateNextSupportTicketNumber();
  } catch {
    ticketNumber = `AG-${Math.floor(10000 + (Date.now() % 89999))}`;
  }

  const nowMs = Date.now();
  const preview = description.slice(0, 160);
  const ticketPayload: Record<string, unknown> = {
    ticketNumber,
    userId: profile.uid,
    username: (profile.name || profile.ign || 'Player').slice(0, 60),
    userIgn: (profile.ign || profile.name || 'Player').slice(0, 60),
    userEmail: profile.email.slice(0, 120),
    category: input.category,
    subject,
    description,
    status: 'open',
    priority: input.priority || (input.category === 'payment' || input.category === 'withdrawal' ? 'high' : 'medium'),
    lastMessagePreview: preview,
    lastMessageAtMs: nowMs,
    lastSenderRole: 'user',
    unreadAdminCount: 1,
    unreadUserCount: 0,
    reopenAllowed: true,
    reopenedCount: 0,
    createdAtMs: nowMs,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.reportedIgnOrUid?.trim()) {
    ticketPayload.reportedIgnOrUid = input.reportedIgnOrUid.trim().slice(0, 80);
  }
  if (input.relatedTournamentId?.trim()) {
    ticketPayload.relatedTournamentId = input.relatedTournamentId.trim().slice(0, 128);
  }

  try {
    await setDoc(ticketRef, ticketPayload);

    const firstMsgId = buildSafeDocId('msg');
    const firstMsgPayload: Record<string, unknown> = {
      ticketId: ticketRef.id,
      ticketNumber,
      userId: profile.uid,
      senderUid: profile.uid,
      senderRole: 'user',
      senderName: (profile.ign || profile.name || 'Player').slice(0, 80),
      senderEmail: profile.email.slice(0, 120),
      text: description,
      deliveryStatus: 'sent',
      clientNonce: firstMsgId,
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    };
    if (input.attachments && input.attachments.length > 0) {
      firstMsgPayload.attachments = input.attachments.slice(0, 5);
    }
    await setDoc(doc(db, 'support_messages', firstMsgId), firstMsgPayload);

    const notifId = buildSafeDocId('sn');
    await setDoc(doc(db, 'support_notifications', notifId), {
      ticketId: ticketRef.id,
      ticketNumber,
      userId: profile.uid,
      recipientRole: 'admin',
      type: 'new_ticket',
      title: `New Ticket ${ticketNumber}`,
      body: `${profile.ign || profile.name}: ${subject}`.slice(0, 480),
      read: false,
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    void notifySupportPush({
      type: 'user_new_ticket',
      ticketId: ticketRef.id,
      ticketNumber,
      title: `New Support Ticket ${ticketNumber}`,
      message: `${profile.ign || profile.name}: ${subject}`,
    });

    return { ticketId: ticketRef.id, ticketNumber };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `supportTickets/${ticketRef.id}`);
  }
}

export function subscribeSupportMessages(
  ticketId: string,
  ticketUserId: string,
  viewerRole: 'user' | 'admin',
  visibleLimit: number,
  onData: (messages: SupportMessage[], hasMore: boolean) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!ticketId) {
    onData([], false);
    return () => {};
  }
  const fetchLimit = Math.max(60, visibleLimit + 20);
  const colRef = collection(db, 'support_messages');
  const q =
    viewerRole === 'user' && ticketUserId
      ? query(
          colRef,
          where('userId', '==', ticketUserId),
          where('ticketId', '==', ticketId),
          limit(fetchLimit)
        )
      : query(colRef, where('ticketId', '==', ticketId), limit(fetchLimit));

  return onSnapshot(
    q,
    (snap) => {
      const all = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<SupportMessage, 'id'>),
        }))
        .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
      const hasMore = all.length > visibleLimit;
      const sliced = hasMore ? all.slice(-visibleLimit) : all;
      onData(sliced, hasMore);
    },
    (err) => onError?.(err)
  );
}

export async function sendSupportChatMessage(params: {
  ticket: SupportTicket;
  senderUid: string;
  senderRole: 'user' | 'admin';
  senderName: string;
  senderEmail?: string;
  text: string;
  attachments?: SupportMessageAttachment[];
  actor?: AdminActorMeta;
  messageIdOverride?: string;
}): Promise<SupportMessage> {
  const cleanText = params.text.trim().slice(0, 2500);
  const attachments = (params.attachments || []).slice(0, 5);
  if (!cleanText && attachments.length === 0) {
    throw new Error('Enter a message or attach a file before sending.');
  }

  const msgId = params.messageIdOverride || buildSafeDocId('msg');
  const nowMs = Date.now();
  const ticketNumber = getTicketDisplayNumber(params.ticket);
  const preview = (
    cleanText || (attachments[0]?.kind === 'video' ? '[Video Attachment]' : '[Image Attachment]')
  ).slice(0, 180);

  const msgPayload: Record<string, unknown> = {
    ticketId: params.ticket.id,
    ticketNumber,
    userId: params.ticket.userId,
    senderUid: params.senderUid,
    senderRole: params.senderRole,
    senderName: params.senderName.trim().slice(0, 80) || (params.senderRole === 'admin' ? 'AG BATTLE Support' : 'Player'),
    text: cleanText || (attachments[0]?.kind === 'video' ? 'Sent a video attachment' : 'Sent an image attachment'),
    deliveryStatus: 'sent',
    clientNonce: msgId,
    createdAtMs: nowMs,
    createdAt: serverTimestamp(),
  };
  if (params.senderEmail) {
    msgPayload.senderEmail = params.senderEmail.slice(0, 120);
  }
  if (attachments.length > 0) {
    msgPayload.attachments = attachments;
  }

  await setDoc(doc(db, 'support_messages', msgId), msgPayload);

  if (params.senderRole === 'user') {
    const nextAdminUnread = (params.ticket.unreadAdminCount || 0) + 1;
    const ticketPatch: Record<string, unknown> = {
      lastMessagePreview: preview,
      lastMessageAtMs: nowMs,
      lastSenderRole: 'user',
      unreadAdminCount: nextAdminUnread,
      userTypingAtMs: 0,
      updatedAt: serverTimestamp(),
    };
    if (normalizeTicketStatus(params.ticket.status) === 'waiting_for_user') {
      ticketPatch.status = 'open';
    }
    await updateDoc(doc(db, 'supportTickets', params.ticket.id), ticketPatch).catch(() => {});

    await setDoc(doc(db, 'support_notifications', buildSafeDocId('sn')), {
      ticketId: params.ticket.id,
      ticketNumber,
      userId: params.ticket.userId,
      recipientRole: 'admin',
      type: 'user_message',
      title: `Reply on ${ticketNumber}`,
      body: `${params.senderName}: ${preview}`.slice(0, 480),
      read: false,
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    void notifySupportPush({
      type: 'user_message',
      ticketId: params.ticket.id,
      ticketNumber,
      title: `${ticketNumber} · ${params.senderName}`,
      message: preview,
    });
  } else {
    const nextUserUnread = (params.ticket.unreadUserCount || 0) + 1;
    const currentNorm = normalizeTicketStatus(params.ticket.status);
    const nextStatus: SupportTicketStatus =
      currentNorm === 'open' ? 'in_progress' : params.ticket.status;
    const ticketPatch: Record<string, unknown> = {
      lastMessagePreview: preview,
      lastMessageAtMs: nowMs,
      lastSenderRole: 'admin',
      unreadUserCount: nextUserUnread,
      adminTypingAtMs: 0,
      replyText: cleanText || preview,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    };
    if (!params.ticket.firstResponseAtMs) {
      ticketPatch.firstResponseAtMs = nowMs;
    }
    if (!params.ticket.assignedAdminUid) {
      ticketPatch.assignedAdminUid = params.senderUid;
      ticketPatch.assignedAdminName = params.senderName.slice(0, 80);
      if (params.senderEmail) ticketPatch.assignedAdminEmail = params.senderEmail.slice(0, 120);
    }
    await updateDoc(doc(db, 'supportTickets', params.ticket.id), ticketPatch).catch(() => {});

    await setDoc(doc(db, 'support_notifications', buildSafeDocId('sn')), {
      ticketId: params.ticket.id,
      ticketNumber,
      userId: params.ticket.userId,
      recipientRole: 'user',
      type: 'admin_reply',
      title: 'AG BATTLE Support',
      body: `Our support team has replied to your ticket ${ticketNumber}.`,
      read: false,
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    void notifySupportPush({
      type: 'admin_reply',
      ticketId: params.ticket.id,
      ticketNumber,
      title: 'AG BATTLE Support',
      message: cleanText.slice(0, 160),
    });

    if (params.actor) {
      void writeSupportAuditLog({
        ticketId: params.ticket.id,
        ticketNumber,
        action: 'Live Chat Reply Sent',
        actor: params.actor,
        details: preview.slice(0, 200),
      });
    }
  }

  return {
    id: msgId,
    ticketId: params.ticket.id,
    ticketNumber,
    userId: params.ticket.userId,
    senderUid: params.senderUid,
    senderRole: params.senderRole,
    senderName: params.senderName,
    senderEmail: params.senderEmail,
    text: msgPayload.text as string,
    attachments: attachments.length > 0 ? attachments : undefined,
    deliveryStatus: 'sent',
    createdAtMs: nowMs,
  };
}

export async function markMessagesDeliveredAndRead(params: {
  ticket: SupportTicket;
  messages: SupportMessage[];
  viewerRole: 'user' | 'admin';
}): Promise<void> {
  const incomingSender = params.viewerRole === 'user' ? 'admin' : 'user';
  const nowMs = Date.now();
  const toRead = params.messages.filter(
    (m) => m.senderRole === incomingSender && m.deliveryStatus !== 'read'
  );

  if (toRead.length > 0) {
    await Promise.allSettled(
      toRead.slice(-15).map((m) =>
        updateDoc(doc(db, 'support_messages', m.id), {
          deliveryStatus: 'read',
          deliveredAtMs: m.deliveredAtMs || nowMs,
          readAtMs: nowMs,
        })
      )
    );
  }

  if (params.viewerRole === 'user' && (params.ticket.unreadUserCount || 0) > 0) {
    await updateDoc(doc(db, 'supportTickets', params.ticket.id), {
      unreadUserCount: 0,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  } else if (params.viewerRole === 'admin' && (params.ticket.unreadAdminCount || 0) > 0) {
    await updateDoc(doc(db, 'supportTickets', params.ticket.id), {
      unreadAdminCount: 0,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

export async function updateSupportTypingState(
  ticketId: string,
  role: 'user' | 'admin',
  active: boolean
): Promise<void> {
  const val = active ? Date.now() : 0;
  const field = role === 'user' ? 'userTypingAtMs' : 'adminTypingAtMs';
  await updateDoc(doc(db, 'supportTickets', ticketId), {
    [field]: val,
    updatedAt: serverTimestamp(),
  }).catch(() => {});
}

export async function reopenSupportConversation(
  ticket: SupportTicket,
  profile: UserProfile
): Promise<void> {
  if (ticket.reopenAllowed === false) {
    throw new Error('This conversation is locked by administrators and cannot be reopened.');
  }
  const nowMs = Date.now();
  const ticketNumber = getTicketDisplayNumber(ticket);
  await updateDoc(doc(db, 'supportTickets', ticket.id), {
    status: 'open',
    reopenedCount: (ticket.reopenedCount || 0) + 1,
    lastMessagePreview: 'Conversation reopened by player',
    lastMessageAtMs: nowMs,
    lastSenderRole: 'user',
    unreadAdminCount: (ticket.unreadAdminCount || 0) + 1,
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'support_messages', buildSafeDocId('msg')), {
    ticketId: ticket.id,
    ticketNumber,
    userId: ticket.userId,
    senderUid: profile.uid,
    senderRole: 'system',
    senderName: 'System',
    text: 'Conversation reopened by user.',
    deliveryStatus: 'delivered',
    createdAtMs: nowMs,
    createdAt: serverTimestamp(),
  }).catch(() => {});

  void notifySupportPush({
    type: 'user_message',
    ticketId: ticket.id,
    ticketNumber,
    title: `Reopened ${ticketNumber}`,
    message: `${profile.ign || profile.name} reopened ticket ${ticketNumber}.`,
  });
}

export async function submitSupportRating(params: {
  ticket: SupportTicket;
  profile: UserProfile;
  score: number;
  comment?: string;
}): Promise<void> {
  const normStatus = normalizeTicketStatus(params.ticket.status);
  if (normStatus !== 'resolved' && normStatus !== 'closed') {
    throw new Error('Ratings can be submitted once the ticket is resolved or closed.');
  }
  if (params.ticket.ratingScore) {
    throw new Error('You have already rated this support conversation.');
  }
  const cleanScore = Math.max(1, Math.min(5, Math.round(params.score)));
  const cleanComment = (params.comment || '').trim().slice(0, 500);
  const nowMs = Date.now();
  const ticketNumber = getTicketDisplayNumber(params.ticket);

  const ratingRef = doc(db, 'support_ratings', params.ticket.id);
  const ticketRef = doc(db, 'supportTickets', params.ticket.id);

  await runTransaction(db, async (tx) => {
    const existing = await tx.get(ratingRef);
    if (existing.exists()) {
      throw new Error('Rating already submitted for this ticket.');
    }
    const ratingPayload: Record<string, unknown> = {
      ticketId: params.ticket.id,
      ticketNumber,
      userId: params.profile.uid,
      username: (params.profile.ign || params.profile.name || 'Player').slice(0, 60),
      score: cleanScore,
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    };
    if (params.ticket.assignedAdminUid) ratingPayload.assignedAdminUid = params.ticket.assignedAdminUid;
    if (params.ticket.assignedAdminEmail) ratingPayload.assignedAdminEmail = params.ticket.assignedAdminEmail;
    if (cleanComment) ratingPayload.comment = cleanComment;

    tx.set(ratingRef, ratingPayload);
    const ticketPatch: Record<string, unknown> = {
      ratingScore: cleanScore,
      ratedAtMs: nowMs,
      updatedAt: serverTimestamp(),
    };
    if (cleanComment) ticketPatch.ratingComment = cleanComment;
    tx.update(ticketRef, ticketPatch);
  });
}

/* ==================== ADMIN STATUS, ASSIGNMENT, STAFF & QUICK REPLIES ==================== */

export async function adminUpdateSupportTicketFull(params: {
  ticket: SupportTicket;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  reopenAllowed?: boolean;
  replyText?: string;
  actor: AdminActorMeta;
}): Promise<void> {
  const nowMs = Date.now();
  const ticketNumber = getTicketDisplayNumber(params.ticket);
  const patch: Record<string, unknown> = {
    status: params.status,
    priority: params.priority,
    updatedAt: serverTimestamp(),
  };
  if (typeof params.reopenAllowed === 'boolean') {
    patch.reopenAllowed = params.reopenAllowed;
  }
  if (typeof params.replyText === 'string' && params.replyText.trim()) {
    patch.replyText = params.replyText.trim().slice(0, 2500);
  }
  if ((params.status === 'resolved' || params.status === 'closed') && !params.ticket.resolvedAtMs) {
    patch.resolvedAtMs = nowMs;
  }

  await updateDoc(doc(db, 'supportTickets', params.ticket.id), patch);

  if (normalizeTicketStatus(params.ticket.status) !== normalizeTicketStatus(params.status)) {
    const statusLabel = getSupportStatusMeta(params.status).label;
    await setDoc(doc(db, 'support_messages', buildSafeDocId('msg')), {
      ticketId: params.ticket.id,
      ticketNumber,
      userId: params.ticket.userId,
      senderUid: params.actor.uid,
      senderRole: 'system',
      senderName: 'AG BATTLE Support',
      text: `Ticket status changed to ${statusLabel} by ${params.actor.email}.`,
      deliveryStatus: 'delivered',
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    await setDoc(doc(db, 'support_notifications', buildSafeDocId('sn')), {
      ticketId: params.ticket.id,
      ticketNumber,
      userId: params.ticket.userId,
      recipientRole: 'user',
      type: 'status_change',
      title: `Ticket ${ticketNumber} · ${statusLabel}`,
      body: `Your support ticket ${ticketNumber} is now ${statusLabel}.`,
      read: false,
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    }).catch(() => {});

    void notifySupportPush({
      type: 'status_update',
      ticketId: params.ticket.id,
      ticketNumber,
      title: 'AG BATTLE Support',
      message: `Ticket ${ticketNumber} is now ${statusLabel}.`,
    });
  }

  await writeSupportAuditLog({
    ticketId: params.ticket.id,
    ticketNumber,
    action: `Updated Ticket (${getSupportStatusMeta(params.status).label} · ${params.priority})`,
    actor: params.actor,
    details: `Status=${params.status}, Priority=${params.priority}`,
  });

  void writeAdminActivityLog(
    {
      action: `Support Ticket ${params.status.toUpperCase()}`,
      category: 'support',
      targetType: 'supportTicket',
      targetId: params.ticket.id,
      targetLabel: `${ticketNumber} · ${params.ticket.userIgn}`,
      details: `Status: ${params.status} · Priority: ${params.priority}`,
    },
    params.actor
  );
}

export async function assignSupportTicketAgent(params: {
  ticket: SupportTicket;
  agentUid: string;
  agentEmail: string;
  agentName: string;
  actor: AdminActorMeta;
}): Promise<void> {
  const nowMs = Date.now();
  const ticketNumber = getTicketDisplayNumber(params.ticket);
  await updateDoc(doc(db, 'supportTickets', params.ticket.id), {
    assignedAdminUid: params.agentUid.slice(0, 128),
    assignedAdminEmail: params.agentEmail.slice(0, 120),
    assignedAdminName: params.agentName.slice(0, 80),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'support_admin_assignments', buildSafeDocId('asg')), {
    ticketId: params.ticket.id,
    ticketNumber,
    userId: params.ticket.userId,
    assignedAdminUid: params.agentUid.slice(0, 128),
    assignedAdminEmail: params.agentEmail.slice(0, 120),
    assignedAdminName: params.agentName.slice(0, 80),
    assignedByUid: params.actor.uid,
    assignedByEmail: params.actor.email.slice(0, 120),
    createdAtMs: nowMs,
    createdAt: serverTimestamp(),
  }).catch(() => {});

  await setDoc(doc(db, 'support_messages', buildSafeDocId('msg')), {
    ticketId: params.ticket.id,
    ticketNumber,
    userId: params.ticket.userId,
    senderUid: params.actor.uid,
    senderRole: 'system',
    senderName: 'System',
    text: `Assigned to ${params.agentName} (${params.agentEmail}).`,
    deliveryStatus: 'delivered',
    createdAtMs: nowMs,
    createdAt: serverTimestamp(),
  }).catch(() => {});

  void notifySupportPush({
    type: 'ticket_assigned',
    ticketId: params.ticket.id,
    ticketNumber,
    assignedAdminUid: params.agentUid,
  });

  await writeSupportAuditLog({
    ticketId: params.ticket.id,
    ticketNumber,
    action: 'Assigned Support Ticket',
    actor: params.actor,
    details: `Assigned to ${params.agentName} (${params.agentEmail})`,
  });
}

export async function addSupportInternalNoteRecord(
  ticket: SupportTicket,
  note: string,
  actor: AdminActorMeta
): Promise<void> {
  const cleanNote = note.trim().slice(0, 1500);
  if (!cleanNote) throw new Error('Enter an internal note first.');
  const nowMs = Date.now();
  const payload = {
    ticketId: ticket.id,
    note: cleanNote,
    adminId: actor.uid,
    adminEmail: actor.email.slice(0, 120),
    adminName: actor.email.split('@')[0].slice(0, 80),
    createdAtMs: nowMs,
    createdAt: serverTimestamp(),
  };
  await Promise.all([
    setDoc(doc(collection(db, 'supportTickets', ticket.id, 'internalNotes')), payload),
    setDoc(doc(db, 'support_internal_notes', buildSafeDocId('note')), payload).catch(() => {}),
  ]);
  await writeSupportAuditLog({
    ticketId: ticket.id,
    ticketNumber: getTicketDisplayNumber(ticket),
    action: 'Added Internal Note',
    actor,
    details: cleanNote.slice(0, 180),
  });
}

export async function fetchSupportInternalNotes(ticketId: string): Promise<SupportInternalNote[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'supportTickets', ticketId, 'internalNotes'), orderBy('createdAt', 'desc'))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<SupportInternalNote, 'id'>),
    }));
  } catch {
    return [];
  }
}

export async function fetchTicketAssignmentHistory(ticketId: string): Promise<SupportAdminAssignment[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'support_admin_assignments'), where('ticketId', '==', ticketId), limit(25))
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportAdminAssignment, 'id'>) }))
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  } catch {
    return [];
  }
}

/* ==================== PRESENCE HEARTBEAT ==================== */

export async function pingAdminSupportPresence(agent: {
  uid: string;
  name: string;
  online: boolean;
}): Promise<void> {
  const presRef = doc(db, 'support_presence', 'global');
  const nowMs = Date.now();
  try {
    const snap = await getDoc(presRef);
    const prevAgents: Array<{ uid: string; name: string; lastSeenMs: number }> = snap.exists()
      ? Array.isArray((snap.data() as SupportPresenceState).activeAgents)
        ? ((snap.data() as SupportPresenceState).activeAgents || [])
        : []
      : [];
    const filtered = prevAgents.filter(
      (a) => a.uid && a.uid !== agent.uid && nowMs - (a.lastSeenMs || 0) < 120_000
    );
    if (agent.online) {
      filtered.unshift({
        uid: agent.uid,
        name: agent.name.slice(0, 60) || 'Support Agent',
        lastSeenMs: nowMs,
      });
    }
    const capped = filtered.slice(0, 15);
    await setDoc(presRef, {
      id: 'global',
      onlineCount: capped.length,
      anyOnline: capped.length > 0,
      lastUpdatedMs: nowMs,
      activeAgents: capped,
    });
  } catch {
    // Non-blocking presence update
  }
}

export function subscribeSupportPresence(
  onData: (state: SupportPresenceState | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'support_presence', 'global'),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const raw = snap.data() as SupportPresenceState;
      const nowMs = Date.now();
      const freshAgents = (raw.activeAgents || []).filter(
        (a) => a.uid && nowMs - (a.lastSeenMs || 0) < 150_000
      );
      onData({
        ...raw,
        onlineCount: freshAgents.length,
        anyOnline: freshAgents.length > 0,
        activeAgents: freshAgents,
      });
    },
    () => onData(null)
  );
}

/* ==================== QUICK REPLIES, FAQS, RATINGS, NOTIFS, STAFF & AUDIT ==================== */

export const DEFAULT_QUICK_REPLIES: Array<{ title: string; category: string; body: string }> = [
  {
    title: 'Thank you',
    category: 'general',
    body: 'Thank you for reaching out to AG BATTLE Support! An agent is reviewing your ticket and will update you shortly.',
  },
  {
    title: 'Under Review',
    category: 'general',
    body: 'Your request is currently under review by our verification team. Please keep your match details handy while we check our logs.',
  },
  {
    title: 'Request Screenshot',
    category: 'payment',
    body: 'To process this faster, please attach a clear screenshot showing your UPI Transaction ID / UTR reference or match scoreboard.',
  },
  {
    title: 'AG Coins Issue Resolved',
    category: 'ag_coins',
    body: 'We have verified and credited the eligible AG Coins to your wallet ledger. Please refresh your Wallet screen to view your updated balance.',
  },
  {
    title: 'Payment Escalated',
    category: 'payment',
    body: 'Your payment reference has been escalated to our Finance Desk for priority reconciliation. We will notify you here once verified.',
  },
  {
    title: 'Ticket Resolved',
    category: 'general',
    body: 'Your issue has been resolved. We are marking this ticket as resolved—feel free to rate your experience or reopen if you need anything else.',
  },
];

export function subscribeQuickReplies(
  onData: (items: SupportQuickReply[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'support_quick_replies'), limit(100)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportQuickReply, 'id'>) }))
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
      onData(list);
    },
    () => onData([])
  );
}

export async function seedDefaultQuickReplies(actor: AdminActorMeta): Promise<void> {
  const existing = await getDocs(query(collection(db, 'support_quick_replies'), limit(1)));
  if (!existing.empty) return;
  const nowMs = Date.now();
  await Promise.all(
    DEFAULT_QUICK_REPLIES.map((qr, idx) =>
      setDoc(doc(db, 'support_quick_replies', `qr_default_${idx + 1}`), {
        title: qr.title,
        category: qr.category,
        body: qr.body,
        active: true,
        sortOrder: idx + 1,
        createdByEmail: actor.email.slice(0, 120),
        updatedAtMs: nowMs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    )
  );
}

export async function saveSupportQuickReply(
  input: { id?: string; title: string; category?: string; body: string; active?: boolean; sortOrder?: number },
  actor: AdminActorMeta
): Promise<void> {
  const title = input.title.trim().slice(0, 80);
  const body = input.body.trim().slice(0, 1500);
  if (!title || !body) throw new Error('Enter both a title and reply message.');
  const docId = input.id || buildSafeDocId('qr');
  const nowMs = Date.now();
  if (input.id) {
    await updateDoc(doc(db, 'support_quick_replies', docId), {
      title,
      category: (input.category || 'general').slice(0, 40),
      body,
      active: input.active !== false,
      sortOrder: Math.max(0, Math.min(1000, Math.floor(input.sortOrder ?? 10))),
      updatedAtMs: nowMs,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(doc(db, 'support_quick_replies', docId), {
      title,
      category: (input.category || 'general').slice(0, 40),
      body,
      active: input.active !== false,
      sortOrder: Math.max(0, Math.min(1000, Math.floor(input.sortOrder ?? 10))),
      createdByEmail: actor.email.slice(0, 120),
      updatedAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}

export async function deleteSupportQuickReply(replyId: string): Promise<void> {
  await deleteDoc(doc(db, 'support_quick_replies', replyId));
}

export function subscribeSupportFaqs(
  onlyPublished: boolean,
  onData: (items: SupportFaqItem[]) => void
): () => void {
  const q = onlyPublished
    ? query(collection(db, 'support_faqs'), where('published', '==', true), limit(120))
    : query(collection(db, 'support_faqs'), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportFaqItem, 'id'>) }))
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
      onData(list);
    },
    () => onData([])
  );
}

export async function saveSupportFaqItem(input: {
  id?: string;
  question: string;
  answer: string;
  category: SupportTicketCategory | 'general';
  published?: boolean;
  sortOrder?: number;
}): Promise<void> {
  const question = input.question.trim().slice(0, 200);
  const answer = input.answer.trim().slice(0, 3000);
  if (question.length < 3 || answer.length < 5) {
    throw new Error('Enter a clear question (3+ chars) and answer (5+ chars).');
  }
  const faqId = input.id || buildSafeDocId('faq');
  const nowMs = Date.now();
  if (input.id) {
    await updateDoc(doc(db, 'support_faqs', faqId), {
      question,
      answer,
      category: input.category || 'general',
      published: input.published !== false,
      sortOrder: Math.max(0, Math.min(1000, Math.floor(input.sortOrder ?? 10))),
      updatedAtMs: nowMs,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(doc(db, 'support_faqs', faqId), {
      question,
      answer,
      category: input.category || 'general',
      published: input.published !== false,
      sortOrder: Math.max(0, Math.min(1000, Math.floor(input.sortOrder ?? 10))),
      updatedAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}

export async function deleteSupportFaqItem(faqId: string): Promise<void> {
  await deleteDoc(doc(db, 'support_faqs', faqId));
}

export function subscribeSupportNotifications(
  role: 'user' | 'admin',
  userId: string,
  onData: (items: SupportNotificationItem[]) => void
): () => void {
  const q =
    role === 'user'
      ? query(
          collection(db, 'support_notifications'),
          where('userId', '==', userId),
          where('recipientRole', '==', 'user'),
          limit(60)
        )
      : query(
          collection(db, 'support_notifications'),
          where('recipientRole', '==', 'admin'),
          limit(80)
        );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportNotificationItem, 'id'>) }))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    () => onData([])
  );
}

export async function markSupportNotificationRead(notifId: string): Promise<void> {
  await updateDoc(doc(db, 'support_notifications', notifId), {
    read: true,
    readAtMs: Date.now(),
  }).catch(() => {});
}

export function subscribeSupportRatings(onData: (items: SupportRating[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'support_ratings'), limit(200)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportRating, 'id'>) }))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    () => onData([])
  );
}

export function subscribeSupportStaff(onData: (items: SupportStaffMember[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'support_staff'), limit(100)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportStaffMember, 'id'>) }))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    () => onData([])
  );
}

export async function upsertSupportStaffMember(
  input: {
    id?: string;
    uid?: string;
    email: string;
    displayName: string;
    role: SupportStaffRole;
    active: boolean;
    canReply: boolean;
    canAssign: boolean;
    canCloseTickets: boolean;
    canManageFaqs: boolean;
    canManageQuickReplies: boolean;
  },
  actor: AdminActorMeta
): Promise<void> {
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const displayName = input.displayName.trim().slice(0, 80);
  if (!email.includes('@') || !displayName) {
    throw new Error('Enter a valid support agent email and display name.');
  }
  const staffId = input.id || (input.uid?.trim() ? input.uid.trim().slice(0, 128) : buildSafeDocId('staff'));
  const nowMs = Date.now();
  if (input.id) {
    const patch: Record<string, unknown> = {
      email,
      displayName,
      role: input.role,
      active: input.active,
      canReply: input.canReply,
      canAssign: input.canAssign,
      canCloseTickets: input.canCloseTickets,
      canManageFaqs: input.canManageFaqs,
      canManageQuickReplies: input.canManageQuickReplies,
      updatedAt: serverTimestamp(),
    };
    if (input.uid?.trim()) patch.uid = input.uid.trim().slice(0, 128);
    await updateDoc(doc(db, 'support_staff', staffId), patch);
  } else {
    const payload: Record<string, unknown> = {
      email,
      displayName,
      role: input.role,
      active: input.active,
      online: false,
      canReply: input.canReply,
      canAssign: input.canAssign,
      canCloseTickets: input.canCloseTickets,
      canManageFaqs: input.canManageFaqs,
      canManageQuickReplies: input.canManageQuickReplies,
      addedByEmail: actor.email.slice(0, 120),
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.uid?.trim()) payload.uid = input.uid.trim().slice(0, 128);
    await setDoc(doc(db, 'support_staff', staffId), payload);
  }

  // Also ensure scoped RBAC entry exists when UID is provided and not Owner,
  // granting ONLY support capability (never financial/system/user-delete rights)
  if (input.uid?.trim() && email !== ADMIN_EMAIL.toLowerCase()) {
    const adminRef = doc(db, 'admins', input.uid.trim());
    const adminSnap = await getDoc(adminRef).catch(() => null);
    if (!adminSnap || !adminSnap.exists()) {
      await setDoc(adminRef, {
        email,
        role: 'support_manager',
        displayName,
        active: input.active,
        customPermissions: ['dashboard', 'support'],
        restrictedViews: ['payments', 'withdrawals', 'coins', 'tournaments', 'settings', 'rbac'],
        addedBy: actor.email.slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }

  await writeSupportAuditLog({
    action: `${input.id ? 'Updated' : 'Added'} Support Agent`,
    actor,
    details: `${displayName} (${email}) · Role: ${input.role}`,
  });
}

export async function removeSupportStaffMember(staffId: string, actor: AdminActorMeta): Promise<void> {
  await deleteDoc(doc(db, 'support_staff', staffId));
  await writeSupportAuditLog({
    action: 'Removed Support Agent',
    actor,
    details: `Removed support_staff/${staffId}`,
  });
}

export async function writeSupportAuditLog(params: {
  ticketId?: string;
  ticketNumber?: string;
  action: string;
  actor: AdminActorMeta;
  details: string;
}): Promise<void> {
  const payload: Record<string, unknown> = {
    action: params.action.slice(0, 100),
    actorUid: params.actor.uid.slice(0, 128),
    actorEmail: params.actor.email.slice(0, 120),
    actorRole: params.actor.role.slice(0, 40),
    details: params.details.slice(0, 600),
    createdAtMs: Date.now(),
    createdAt: serverTimestamp(),
  };
  if (params.ticketId) payload.ticketId = params.ticketId.slice(0, 128);
  if (params.ticketNumber) payload.ticketNumber = params.ticketNumber.slice(0, 24);
  await setDoc(doc(db, 'support_audit_logs', buildSafeDocId('sal')), payload).catch(() => {});
}

export function subscribeSupportAuditLogs(onData: (items: SupportAuditLog[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'support_audit_logs'), orderBy('createdAtMs', 'desc'), limit(150)),
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupportAuditLog, 'id'>) })));
    },
    () => onData([])
  );
}

/* ==================== METRICS CALCULATION ==================== */

export interface SupportKpiSummary {
  total: number;
  openNew: number;
  pendingWait: number;
  inProgress: number;
  resolvedClosed: number;
  urgentCount: number;
  unreadAdminMessages: number;
  avgRating: number;
  ratingCount: number;
  avgFirstResponseMin: number;
  avgResolutionMin: number;
}

export function computeSupportMetrics(
  tickets: SupportTicket[],
  ratings: SupportRating[] = []
): SupportKpiSummary {
  let openNew = 0;
  let pendingWait = 0;
  let inProgress = 0;
  let resolvedClosed = 0;
  let urgentCount = 0;
  let unreadAdminMessages = 0;

  let firstRespSumMs = 0;
  let firstRespCount = 0;
  let resolutionSumMs = 0;
  let resolutionCount = 0;

  for (const t of tickets) {
    const norm = normalizeTicketStatus(t.status);
    if (norm === 'open') openNew += 1;
    else if (norm === 'waiting_for_user') pendingWait += 1;
    else if (norm === 'in_progress') inProgress += 1;
    else if (norm === 'resolved' || norm === 'closed') resolvedClosed += 1;

    if (t.priority === 'urgent') urgentCount += 1;
    if ((t.unreadAdminCount || 0) > 0) unreadAdminMessages += t.unreadAdminCount || 0;

    const createdMs = t.createdAtMs || (t.createdAt?.toMillis ? t.createdAt.toMillis() : 0);
    if (createdMs > 0 && t.firstResponseAtMs && t.firstResponseAtMs >= createdMs) {
      firstRespSumMs += t.firstResponseAtMs - createdMs;
      firstRespCount += 1;
    }
    if (createdMs > 0 && t.resolvedAtMs && t.resolvedAtMs >= createdMs) {
      resolutionSumMs += t.resolvedAtMs - createdMs;
      resolutionCount += 1;
    }
  }

  let ratingSum = 0;
  let ratingCount = 0;
  if (ratings.length > 0) {
    for (const r of ratings) {
      if (typeof r.score === 'number' && r.score >= 1 && r.score <= 5) {
        ratingSum += r.score;
        ratingCount += 1;
      }
    }
  } else {
    for (const t of tickets) {
      if (typeof t.ratingScore === 'number' && t.ratingScore >= 1 && t.ratingScore <= 5) {
        ratingSum += t.ratingScore;
        ratingCount += 1;
      }
    }
  }

  return {
    total: tickets.length,
    openNew,
    pendingWait,
    inProgress,
    resolvedClosed,
    urgentCount,
    unreadAdminMessages,
    avgRating: ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(2)) : 0,
    ratingCount,
    avgFirstResponseMin:
      firstRespCount > 0 ? Math.round(firstRespSumMs / firstRespCount / 60_000) : 0,
    avgResolutionMin:
      resolutionCount > 0 ? Math.round(resolutionSumMs / resolutionCount / 60_000) : 0,
  };
}

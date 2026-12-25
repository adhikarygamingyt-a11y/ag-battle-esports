import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  ChevronRight,
  Loader2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { isCapacitorNative } from '../utils/capacitorBridge';
import { formatRelativeTimeAgo } from '../utils/imageUtils';
import { useAppPreferences } from '../utils/i18n';
import { getKindBadgeMeta, HeadsUpKind } from './HeadsUpNotificationBanner';

export type ActivityDestination =
  | 'contests'
  | 'wallet'
  | 'support'
  | 'announcements'
  | 'update';

export interface ActivityFeedItem {
  id: string;
  title: string;
  body: string;
  senderLabel: string;
  timestampMs: number;
  kind: HeadsUpKind;
  destination: ActivityDestination;
  url?: string;
  category?: string;
  priority?: 'normal' | 'urgent';
  imageUrl?: string;
  actionLabel?: string;
  actionUrl?: string;
  source?: 'inbox' | 'broadcast' | 'live';
}

export type NotificationFilterId =
  | 'all'
  | 'unread'
  | 'read'
  | 'tournament'
  | 'room'
  | 'results'
  | 'ag_coins'
  | 'ads'
  | 'payment'
  | 'admin'
  | 'app_update'
  | 'security';

const FILTER_OPTIONS: { id: NotificationFilterId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'read', label: 'Read' },
  { id: 'tournament', label: 'Tournament' },
  { id: 'room', label: 'Room ID & Pass' },
  { id: 'results', label: 'Results' },
  { id: 'ag_coins', label: 'AG Coins' },
  { id: 'ads', label: 'Rewarded Ads' },
  { id: 'payment', label: 'Payments' },
  { id: 'admin', label: 'Announcements' },
  { id: 'app_update', label: 'App Updates' },
  { id: 'security', label: 'Security' },
];

export function matchesNotificationFilter(
  item: ActivityFeedItem,
  filter: NotificationFilterId,
  readIds: Set<string>
): boolean {
  const isRead = readIds.has(item.id);
  const cat = (item.category || '').toLowerCase();
  const kind = (item.kind || '').toLowerCase();
  const text = `${item.title} ${item.body}`.toLowerCase();
  if (filter === 'all') return true;
  if (filter === 'unread') return !isRead;
  if (filter === 'read') return isRead;
  if (filter === 'tournament') {
    return cat === 'tournament' || kind === 'tournament';
  }
  if (filter === 'room') {
    return cat === 'room' || cat === 'match_update' || kind === 'room' || /room\s*id|room\s*pass/.test(text);
  }
  if (filter === 'results') {
    return cat === 'result' || cat === 'results' || /result|winner|booyah|prize pool/.test(text);
  }
  if (filter === 'ads') {
    return cat === 'rewarded_ad' || cat === 'ads' || /rewarded ad|watch & earn|ad reward/.test(text);
  }
  if (filter === 'payment') {
    return (
      cat === 'payment' ||
      cat === 'wallet' ||
      cat === 'withdrawal' ||
      kind === 'wallet'
    );
  }
  if (filter === 'ag_coins') {
    return cat === 'coins' || cat === 'ag_coins' || cat === 'reward' || kind === 'reward';
  }
  if (filter === 'admin') {
    return (
      cat === 'announcement' ||
      cat === 'push' ||
      cat === 'personal' ||
      cat === 'support' ||
      kind === 'announcement' ||
      kind === 'support'
    );
  }
  if (filter === 'app_update') {
    return cat === 'app_update' || cat === 'update' || item.destination === 'update' || /new version|update available/.test(text);
  }
  if (filter === 'security') {
    return (
      cat === 'security' ||
      cat === 'maintenance' ||
      cat === 'system' ||
      item.priority === 'urgent' ||
      /security|password|login|banned|suspended|alert/.test(text)
    );
  }
  return true;
}

export function NotificationActivitySheet({
  open,
  onClose,
  items,
  readIds,
  appName,
  logoSrc,
  pushPermission,
  pushSupported,
  onEnablePush,
  onTestHeadsUp,
  onSelectItem,
  onMarkRead,
  onMarkAllRead,
  onDeleteItem,
  onClearHistory,
  hasMore,
  loadingMore,
  onLoadMore,
  onOpenAnnouncementsPage,
}: {
  open: boolean;
  onClose: () => void;
  items: ActivityFeedItem[];
  readIds: Set<string>;
  appName: string;
  logoSrc: string;
  pushPermission: NotificationPermission | 'unsupported';
  pushSupported: boolean;
  onEnablePush: () => void;
  onTestHeadsUp: () => void;
  onSelectItem: (item: ActivityFeedItem) => void;
  onMarkRead?: (item: ActivityFeedItem) => void;
  onMarkAllRead: () => void;
  onDeleteItem?: (item: ActivityFeedItem) => void;
  onClearHistory?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onOpenAnnouncementsPage: () => void;
}) {
  const { t } = useAppPreferences();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [activeFilter, setActiveFilter] = useState<NotificationFilterId>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmClear(false);
      return undefined;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [open]);

  const unreadCount = useMemo(
    () => items.filter((item) => !readIds.has(item.id)).length,
    [items, readIds]
  );

  const filteredItems = useMemo(
    () => items.filter((item) => matchesNotificationFilter(item, activeFilter, readIds)),
    [items, activeFilter, readIds]
  );

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[70] h-dvh w-full overflow-hidden ag-safe-top bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ y: 48, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 48, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-[#223564] bg-white dark:bg-[#0a132a] text-slate-900 dark:text-white max-h-[85dvh] min-h-0 flex flex-col shadow-2xl overflow-hidden ag-safe-bottom"
          >
            {/* Mobile Sheet Drag Handle */}
            <div className="shrink-0 w-10 h-1.5 rounded-full bg-slate-300 dark:bg-white/15 mx-auto mt-3 mb-1 sm:hidden" />

            {/* Sheet Header */}
            <div className="shrink-0 px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-[#1c2d54] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-2xl bg-amber-500/15 dark:bg-[#132248] text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                    {t('notif.title')}
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}
                    <span aria-hidden="true"> · </span>
                    <span>{items.length} total</span>
                    <span aria-hidden="true"> · </span>
                    <span>{appName}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {unreadCount > 0 ? (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="min-h-[38px] px-2.5 rounded-xl text-[11px] font-bold text-sky-600 dark:text-sky-300 hover:bg-slate-100 dark:hover:bg-[#132248] flex items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    Mark all
                  </button>
                ) : null}
                {onClearHistory && items.length > 0 ? (
                  confirmClear ? (
                    <div className="flex items-center gap-1 bg-rose-950/60 border border-rose-500/40 rounded-xl px-1.5 py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmClear(false);
                          onClearHistory();
                        }}
                        className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-[10.5px] font-extrabold text-white whitespace-nowrap"
                      >
                        Confirm Clear
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClear(false)}
                        className="px-1.5 py-1 rounded-lg text-[10.5px] font-bold text-slate-300 hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClear(true)}
                      className="min-h-[38px] px-2.5 rounded-xl text-[11px] font-bold text-rose-300 hover:bg-rose-950/40 flex items-center gap-1 transition-colors whitespace-nowrap"
                      aria-label="Clear notification history"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear
                    </button>
                  )
                ) : null}
                <button
                  type="button"
                  onClick={onClose}
                  className="min-w-[40px] min-h-[40px] rounded-full hover:bg-[#132248] text-slate-300 hover:text-white flex items-center justify-center transition-colors"
                  aria-label="Close notifications"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Category & Read Filter Tabs with per-category unread counts */}
            <div className="shrink-0 px-3.5 py-2.5 bg-slate-50 dark:bg-[#081024] border-b border-slate-200 dark:border-[#1c2d54] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {FILTER_OPTIONS.map((opt) => {
                const selected = activeFilter === opt.id;
                const count =
                  opt.id === 'all'
                    ? items.length
                    : opt.id === 'read'
                    ? items.length - unreadCount
                    : items.filter(
                        (it) => !readIds.has(it.id) && matchesNotificationFilter(it, opt.id, readIds)
                      ).length;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setActiveFilter(opt.id)}
                    className={`shrink-0 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors whitespace-nowrap ${
                      selected
                        ? 'bg-[#2563eb] border-[#60a5fa] text-white'
                        : 'bg-white dark:bg-[#0e1936] border-slate-200 dark:border-[#1f3466] text-slate-700 dark:text-slate-300 hover:border-[#3b82f6]'
                    }`}
                  >
                    {opt.label}
                    {count > 0 ? ` (${count})` : ''}
                  </button>
                );
              })}
            </div>

            {/* Mobile Tray Alert Controls */}
            <div className="shrink-0 px-4 py-2.5 bg-[#0e1936] border-b border-[#1c2d54] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <BellRing
                  className={`w-4 h-4 shrink-0 ${
                    pushPermission === 'granted' ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                />
                <p className="text-[11px] text-slate-300 leading-snug">
                  {pushPermission === 'granted'
                    ? 'Device tray alerts active — real-time push arrives even when closed or minimized.'
                    : pushPermission === 'denied'
                    ? 'Phone tray alerts are blocked in device Settings; unread alerts still appear here.'
                    : 'Enable device tray alerts for real-time match, room, and payment updates.'}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {pushSupported &&
                (pushPermission === 'default' ||
                  (isCapacitorNative() && pushPermission === 'denied')) ? (
                  <button
                    type="button"
                    onClick={onEnablePush}
                    className="min-h-[34px] px-3 rounded-lg bg-[#1ea1ff] hover:bg-[#168ce0] text-[11px] font-extrabold text-white transition-colors whitespace-nowrap"
                  >
                    {pushPermission === 'denied' ? 'Settings' : 'Turn On Alerts'}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onTestHeadsUp}
                  className="min-h-[34px] px-2.5 rounded-lg bg-[#162752] hover:bg-[#1e346b] border border-[#2a4585] text-[11px] font-bold text-sky-200 flex items-center gap-1 transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                  Test Push
                </button>
              </div>
            </div>

            {/* Feed List */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-[#17254a]">
              {filteredItems.length === 0 ? (
                <div className="py-12 px-6 text-center space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-[#132248] text-slate-400 flex items-center justify-center mx-auto">
                    <Bell className="w-5 h-5" />
                  </div>
                  <p className="text-sm font-bold text-white">
                    {activeFilter === 'all'
                      ? 'No notifications yet'
                      : `No ${FILTER_OPTIONS.find((f) => f.id === activeFilter)?.label.toLowerCase()} notifications`}
                  </p>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto">
                    Tournament drops, room alerts, payment confirmations, AG Coin updates, and admin notices will appear here.
                  </p>
                </div>
              ) : (
                filteredItems.map((item) => {
                  const isUnread = !readIds.has(item.id);
                  const isUrgent = item.priority === 'urgent';
                  const badge = getKindBadgeMeta(item.kind);
                  const ago =
                    item.timestampMs > 0
                      ? formatRelativeTimeAgo(item.timestampMs, nowMs)
                      : 'Just now';

                  return (
                    <div
                      key={item.id}
                      className={`px-4 py-3.5 flex items-start gap-3 transition-colors ${
                        isUnread
                          ? isUrgent
                            ? 'bg-rose-950/25 hover:bg-rose-950/35'
                            : 'bg-[#122146]/80 hover:bg-[#162856]'
                          : 'bg-transparent hover:bg-[#101c3b]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectItem(item)}
                        className="flex items-start gap-3 flex-1 min-w-0 text-left"
                      >
                        {/* Avatar + Mini Activity Icon */}
                        <div className="relative shrink-0 mt-0.5">
                          <img
                            src={logoSrc}
                            alt={appName}
                            referrerPolicy="no-referrer"
                            className="w-11 h-11 rounded-2xl object-cover border border-white/10 bg-slate-900"
                          />
                          <span
                            className={`absolute -bottom-1 -right-1 w-5 h-5 rounded-full border-2 border-[#0a132a] flex items-center justify-center ${badge.bg}`}
                          >
                            {badge.icon}
                          </span>
                        </div>

                        {/* Message */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-400 flex-wrap">
                            <span className="font-bold text-sky-300 truncate">{item.senderLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span className="shrink-0">{ago}</span>
                            {isUrgent ? (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-extrabold uppercase text-[9.5px]">
                                <AlertTriangle className="w-2.5 h-2.5" />
                                Urgent
                              </span>
                            ) : null}
                            {item.category ? (
                              <span className="px-1.5 py-0.5 rounded bg-[#152447] text-sky-200/90 font-semibold uppercase text-[9.5px]">
                                {item.category.replace(/_/g, ' ')}
                              </span>
                            ) : null}
                          </div>
                          <p className="text-[13px] font-extrabold text-white leading-snug mt-0.5 break-words">
                            {item.title}
                          </p>
                          <p className="text-xs text-slate-300 whitespace-pre-line leading-snug mt-0.5 break-words">
                            {item.body}
                          </p>
                          {item.imageUrl && /^https:\/\//i.test(item.imageUrl) ? (
                            <img
                              src={item.imageUrl}
                              alt=""
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="mt-2 w-full max-h-40 rounded-xl object-cover border border-white/10"
                            />
                          ) : null}
                          {item.actionLabel ? (
                            <span className="inline-flex items-center gap-1 mt-2 text-[11px] font-extrabold text-sky-300">
                              <span>{item.actionLabel}</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </span>
                          ) : null}
                        </div>
                      </button>

                      {/* Right actions: Unread dot, Mark Read, Delete */}
                      <div className="flex flex-col items-center gap-1.5 shrink-0 pt-0.5">
                        {isUnread ? (
                          <span
                            className={`w-2.5 h-2.5 rounded-full ${
                              isUrgent ? 'bg-rose-400' : 'bg-sky-400'
                            }`}
                            aria-label="Unread"
                          />
                        ) : null}
                        {isUnread && onMarkRead ? (
                          <button
                            type="button"
                            onClick={() => onMarkRead(item)}
                            className="p-1.5 rounded-lg text-sky-300 hover:bg-[#1a2f63] transition-colors"
                            aria-label="Mark notification as read"
                            title="Mark as read"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        ) : null}
                        {onDeleteItem ? (
                          <button
                            type="button"
                            onClick={() => onDeleteItem(item)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-950/40 transition-colors"
                            aria-label="Delete notification"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}

              {hasMore && onLoadMore ? (
                <div className="p-3 flex justify-center">
                  <button
                    type="button"
                    onClick={onLoadMore}
                    disabled={loadingMore}
                    className="min-h-[38px] px-4 rounded-xl bg-[#132248] hover:bg-[#1b3063] border border-[#243d75] text-xs font-bold text-sky-200 inline-flex items-center gap-2 transition-colors"
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Loading older...
                      </>
                    ) : (
                      'Load Older Notifications'
                    )}
                  </button>
                </div>
              ) : null}
            </div>

            {/* Footer Action */}
            <div className="p-3.5 border-t border-[#1c2d54] bg-[#080f22]">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAnnouncementsPage();
                }}
                className="w-full min-h-[44px] rounded-xl bg-[#132248] hover:bg-[#192d5e] border border-[#243d75] text-xs font-extrabold text-white transition-colors"
              >
                Open Rules, Announcements &amp; Alert Settings
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

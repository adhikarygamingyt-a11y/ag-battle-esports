import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, BellRing, CheckCheck, ChevronRight, Sparkles, X } from 'lucide-react';
import { isCapacitorNative } from '../utils/capacitorBridge';
import { formatRelativeTimeAgo } from '../utils/imageUtils';
import { getKindBadgeMeta, HeadsUpKind } from './HeadsUpNotificationBanner';

export interface ActivityFeedItem {
  id: string;
  title: string;
  body: string;
  senderLabel: string;
  timestampMs: number;
  kind: HeadsUpKind;
  destination: 'contests' | 'wallet' | 'support' | 'announcements';
  url?: string;
  category?: string;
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
  onMarkAllRead,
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
  onMarkAllRead: () => void;
  onOpenAnnouncementsPage: () => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return undefined;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [open]);

  const unreadCount = items.filter((item) => !readIds.has(item.id)).length;

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ y: 48, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 48, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-[#223564] bg-[#0a132a] text-white max-h-[86vh] flex flex-col shadow-2xl overflow-hidden"
          >
            {/* Mobile Sheet Drag Handle */}
            <div className="w-10 h-1.5 rounded-full bg-white/15 mx-auto mt-3 mb-1 sm:hidden" />

            {/* Sheet Header */}
            <div className="px-5 py-3.5 border-b border-[#1c2d54] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-2xl bg-[#132248] text-amber-300 flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-base font-extrabold text-white leading-tight truncate">
                    Activity &amp; Notifications
                  </h2>
                  <p className="text-[11px] text-slate-400 truncate">
                    {unreadCount > 0 ? `${unreadCount} unread updates` : 'All caught up'}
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
                    className="min-h-[40px] px-3 rounded-xl text-xs font-bold text-sky-300 hover:bg-[#132248] flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    Mark read
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onClose}
                  className="min-w-[44px] min-h-[44px] rounded-full hover:bg-[#132248] text-slate-300 hover:text-white flex items-center justify-center transition-colors"
                  aria-label="Close notifications"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Mobile Tray Alert Controls */}
            <div className="px-4 py-3 bg-[#0e1936] border-b border-[#1c2d54] flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <BellRing
                  className={`w-4 h-4 shrink-0 ${
                    pushPermission === 'granted' ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                />
                <p className="text-xs text-slate-300 leading-snug">
                  {pushPermission === 'granted'
                    ? 'Device tray alerts active — notifications arrive on your phone tray when AG BATTLE is closed or minimized, like Facebook & Instagram.'
                    : pushPermission === 'denied'
                    ? 'Phone tray alerts are blocked in browser/device Settings; unread alerts still appear here.'
                    : 'Enable device tray alerts so notifications appear on your phone tray when AG BATTLE is closed or in the background.'}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {pushSupported &&
                (pushPermission === 'default' ||
                  (isCapacitorNative() && pushPermission === 'denied')) ? (
                  <button
                    type="button"
                    onClick={onEnablePush}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#1ea1ff] hover:bg-[#168ce0] text-xs font-extrabold text-white transition-colors whitespace-nowrap"
                  >
                    {pushPermission === 'denied' ? 'Settings' : 'Turn On Alerts'}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onTestHeadsUp}
                  className="min-h-[38px] px-3 rounded-xl bg-[#162752] hover:bg-[#1e346b] border border-[#2a4585] text-xs font-bold text-sky-200 flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                  Test Background Push
                </button>
              </div>
            </div>

            {/* Feed List */}
            <div className="flex-1 overflow-y-auto divide-y divide-[#17254a]">
              {items.length === 0 ? (
                <div className="py-12 px-6 text-center space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-[#132248] text-slate-400 flex items-center justify-center mx-auto">
                    <Bell className="w-5 h-5" />
                  </div>
                  <p className="text-sm font-bold text-white">No notifications yet</p>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto">
                    Room ID drops, wallet approvals, support replies, and admin broadcasts will pop up right here.
                  </p>
                </div>
              ) : (
                items.map((item) => {
                  const isUnread = !readIds.has(item.id);
                  const badge = getKindBadgeMeta(item.kind);
                  const ago =
                    item.timestampMs > 0
                      ? formatRelativeTimeAgo(item.timestampMs, nowMs)
                      : 'Just now';

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectItem(item)}
                      className={`w-full text-left px-4 py-3.5 flex items-start gap-3 transition-colors ${
                        isUnread
                          ? 'bg-[#122146]/80 hover:bg-[#162856]'
                          : 'bg-transparent hover:bg-[#101c3b]'
                      }`}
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
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                          <span className="font-bold text-sky-300 truncate">{item.senderLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0">{ago}</span>
                        </div>
                        <p className="text-[13px] font-extrabold text-white leading-snug mt-0.5">
                          {item.title}
                        </p>
                        <p className="text-xs text-slate-300 whitespace-pre-line leading-snug mt-0.5 line-clamp-2">
                          {item.body}
                        </p>
                      </div>

                      {/* Unread dot + Chevron */}
                      <div className="flex items-center gap-1.5 shrink-0 self-center">
                        {isUnread ? (
                          <span
                            className="w-2.5 h-2.5 rounded-full bg-sky-400"
                            aria-label="Unread"
                          />
                        ) : null}
                        <ChevronRight className="w-4 h-4 text-slate-500" />
                      </div>
                    </button>
                  );
                })
              )}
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

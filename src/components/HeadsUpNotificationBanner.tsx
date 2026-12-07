import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell,
  Coins,
  KeyRound,
  Megaphone,
  MessageCircle,
  Trophy,
  Wallet,
  X,
} from 'lucide-react';

export type HeadsUpKind =
  | 'room'
  | 'wallet'
  | 'reward'
  | 'support'
  | 'tournament'
  | 'announcement'
  | 'push';

export interface HeadsUpAlertItem {
  id: string;
  title: string;
  body: string;
  senderLabel: string;
  timeLabel: string;
  kind?: HeadsUpKind;
  url?: string;
  category?: string;
  destination?: 'contests' | 'wallet' | 'support' | 'announcements';
}

let sharedAudioCtx: AudioContext | null = null;

export function playNotificationCue(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([70, 40, 70]);
    }
  } catch {
    // Ignore vibration errors
  }

  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    if (sharedAudioCtx.state !== 'running') return;

    const now = sharedAudioCtx.currentTime;
    const gain = sharedAudioCtx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.075, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    gain.connect(sharedAudioCtx.destination);

    const osc1 = sharedAudioCtx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(784, now); // G5
    osc1.frequency.setValueAtTime(1046.5, now + 0.09); // C6
    osc1.connect(gain);
    osc1.start(now);
    osc1.stop(now + 0.29);
  } catch {
    // Browser autoplay policy may block audio before first user gesture
  }
}

export function getKindBadgeMeta(kind?: HeadsUpKind): {
  bg: string;
  icon: React.ReactNode;
} {
  switch (kind) {
    case 'room':
      return {
        bg: 'bg-amber-500 text-slate-950',
        icon: <KeyRound className="w-3 h-3" />,
      };
    case 'wallet':
      return {
        bg: 'bg-emerald-500 text-slate-950',
        icon: <Wallet className="w-3 h-3" />,
      };
    case 'reward':
      return {
        bg: 'bg-yellow-400 text-slate-950',
        icon: <Coins className="w-3 h-3" />,
      };
    case 'support':
      return {
        bg: 'bg-violet-500 text-white',
        icon: <MessageCircle className="w-3 h-3" />,
      };
    case 'tournament':
      return {
        bg: 'bg-sky-500 text-white',
        icon: <Trophy className="w-3 h-3" />,
      };
    case 'announcement':
      return {
        bg: 'bg-rose-500 text-white',
        icon: <Megaphone className="w-3 h-3" />,
      };
    default:
      return {
        bg: 'bg-[#1ea1ff] text-white',
        icon: <Bell className="w-3 h-3" />,
      };
  }
}

export function HeadsUpNotificationBanner({
  current,
  queuedCount,
  appName,
  logoSrc,
  onTap,
  onDismiss,
}: {
  current: HeadsUpAlertItem | null;
  queuedCount: number;
  appName: string;
  logoSrc: string;
  onTap: (item: HeadsUpAlertItem) => void;
  onDismiss: () => void;
}) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!current || paused) return undefined;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [current?.id, paused, onDismiss]);

  const badge = getKindBadgeMeta(current?.kind);

  return (
    <div
      className="fixed top-2.5 left-1/2 -translate-x-1/2 z-[75] w-[94%] max-w-md px-1 pointer-events-none"
      aria-live="polite"
      aria-atomic="true"
    >
      <AnimatePresence mode="wait">
        {current ? (
          <motion.div
            key={current.id}
            initial={{ opacity: 0, y: -84, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -84, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }}
            drag="y"
            dragConstraints={{ top: -90, bottom: 8 }}
            dragElastic={0.25}
            onDragEnd={(_e, info) => {
              if (info.offset.y < -28 || info.velocity.y < -250) {
                onDismiss();
              }
            }}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onTouchStart={() => setPaused(true)}
            onTouchEnd={() => setPaused(false)}
            className="pointer-events-auto rounded-[22px] bg-[#0b1328]/95 backdrop-blur-xl text-white p-3.5 shadow-[0_20px_50px_rgba(0,0,0,0.68)] border border-white/15 select-none touch-pan-x"
          >
            <div className="flex items-start gap-3">
              {/* App / Sender Avatar with Instagram-style mini activity badge */}
              <div className="relative shrink-0 mt-0.5">
                <img
                  src={logoSrc}
                  alt={appName}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-2xl object-cover border border-white/15 bg-slate-900"
                />
                <span
                  className={`absolute -bottom-1 -right-1 w-5 h-5 rounded-full border-2 border-[#0b1328] flex items-center justify-center shadow ${badge.bg}`}
                >
                  {badge.icon}
                </span>
              </div>

              {/* Tap-to-open notification content */}
              <button
                type="button"
                onClick={() => onTap(current)}
                className="flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-lg"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="font-bold text-sky-300 truncate">{current.senderLabel}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {queuedCount > 0 ? (
                      <>
                        <span className="text-amber-300 font-semibold">+{queuedCount} more</span>
                        <span aria-hidden="true">·</span>
                      </>
                    ) : null}
                    <span>{current.timeLabel}</span>
                  </div>
                </div>
                <p className="text-[13.5px] font-extrabold text-white leading-snug mt-0.5 line-clamp-1">
                  {current.title}
                </p>
                <p className="text-[12px] text-slate-200 whitespace-pre-line leading-snug mt-0.5 line-clamp-2">
                  {current.body}
                </p>
              </button>

              {/* Dismiss button with >= 44px touch hitbox */}
              <button
                type="button"
                onClick={onDismiss}
                className="min-w-[36px] min-h-[36px] -mt-1 -mr-1 rounded-full hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center shrink-0 transition-colors"
                aria-label="Dismiss notification"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Subtle swipe-up pill handle (like Instagram/iOS/Android heads-up banner) */}
            <div className="w-8 h-1 rounded-full bg-white/20 mx-auto mt-2.5" aria-hidden="true" />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

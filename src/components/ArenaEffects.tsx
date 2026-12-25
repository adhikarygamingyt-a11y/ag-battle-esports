import type { CSSProperties } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';

const PARTICLE_SPECS: ReadonlyArray<{
  left: string;
  top: string;
  size: number;
  color: string;
  dur: string;
  delay: string;
  driftX: string;
}> = [
  { left: '8%', top: '26%', size: 4, color: 'rgba(34, 197, 94, 0.75)', dur: '6.5s', delay: '0s', driftX: '8px' },
  { left: '22%', top: '74%', size: 3, color: 'rgba(250, 204, 21, 0.7)', dur: '8.2s', delay: '1.1s', driftX: '-6px' },
  { left: '41%', top: '18%', size: 3, color: 'rgba(56, 189, 248, 0.7)', dur: '7.4s', delay: '0.6s', driftX: '10px' },
  { left: '63%', top: '80%', size: 4, color: 'rgba(168, 85, 247, 0.75)', dur: '9s', delay: '1.8s', driftX: '-9px' },
  { left: '78%', top: '32%', size: 3, color: 'rgba(34, 197, 94, 0.65)', dur: '6.8s', delay: '0.3s', driftX: '7px' },
  { left: '90%', top: '62%', size: 4, color: 'rgba(250, 204, 21, 0.6)', dur: '7.9s', delay: '1.4s', driftX: '-7px' },
];

/**
 * Lightweight CSS-only floating gaming particles (zero canvas overhead for Android).
 */
export function ArenaParticles() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div
        className="ag-arena-orb w-40 h-40 -top-12 -right-10"
        style={{ background: 'rgba(124, 58, 237, 0.48)' }}
      />
      <div
        className="ag-arena-orb w-32 h-32 -bottom-12 -left-8"
        style={{ background: 'rgba(34, 197, 94, 0.34)', animationDelay: '-4s' }}
      />
      {PARTICLE_SPECS.map((p, idx) => (
        <span
          key={idx}
          className="ag-arena-particle"
          style={
            {
              left: p.left,
              top: p.top,
              width: p.size,
              height: p.size,
              backgroundColor: p.color,
              boxShadow: `0 0 8px ${p.color}`,
              '--dur': p.dur,
              '--delay': p.delay,
              '--drift-x': p.driftX,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/**
 * Smooth compositor-friendly count-up number for KPIs, XP, and points.
 */
export function AnimatedNumber({
  value,
  durationMs = 550,
  className = '',
  prefix = '',
  suffix = '',
}: {
  value: number;
  durationMs?: number;
  className?: string;
  prefix?: string;
  suffix?: string;
}) {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [display, setDisplay] = useState(safeTarget);
  const prevRef = useRef(safeTarget);

  useEffect(() => {
    const startVal = prevRef.current;
    prevRef.current = safeTarget;
    if (startVal === safeTarget) {
      setDisplay(safeTarget);
      return;
    }
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      setDisplay(safeTarget);
      return;
    }
    let rafId = 0;
    const startTime = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(startVal + (safeTarget - startVal) * eased));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      }
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [safeTarget, durationMs]);

  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {display.toLocaleString('en-IN')}
      {suffix}
    </span>
  );
}

/**
 * Shimmer skeleton placeholder for loading cards.
 */
export function ArenaSkeletonCard({ className = 'h-28' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-2xl border border-[#1d315c]/60 ag-shimmer ${className}`}
    />
  );
}

const CONFETTI_PIECES = Array.from({ length: 14 }, (_, idx) => {
  const angle = (idx / 14) * Math.PI * 2;
  const radius = 58 + (idx % 3) * 26;
  const colors = ['#facc15', '#22c55e', '#38bdf8', '#a855f7', '#fb7185'];
  return {
    cx: `${Math.round(Math.cos(angle) * radius)}px`,
    cy: `${Math.round(Math.sin(angle) * radius - 22)}px`,
    cr: `${(idx % 2 === 0 ? 1 : -1) * (180 + idx * 18)}deg`,
    color: colors[idx % colors.length],
    w: idx % 2 === 0 ? 7 : 5,
    h: idx % 3 === 0 ? 7 : 10,
  };
});

/**
 * Non-blocking celebration burst displayed briefly after claiming rewards or winning a spin.
 */
export function RewardCelebrationOverlay({
  amount,
  label,
  triggerKey,
  onDone,
}: {
  amount: number | null;
  label?: string;
  triggerKey: number;
  onDone?: () => void;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!triggerKey || amount === null) return;
    setVisible(true);
    const id = window.setTimeout(() => {
      setVisible(false);
      onDone?.();
    }, 1400);
    return () => window.clearTimeout(id);
  }, [triggerKey, amount, onDone]);

  if (!visible || amount === null) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center p-4"
    >
      <div className="relative flex flex-col items-center">
        {CONFETTI_PIECES.map((c, idx) => (
          <span
            key={`${triggerKey}-${idx}`}
            className="ag-confetti-piece"
            style={
              {
                width: c.w,
                height: c.h,
                backgroundColor: c.color,
                '--cx': c.cx,
                '--cy': c.cy,
                '--cr': c.cr,
              } as CSSProperties
            }
          />
        ))}
        <div className="ag-modal-slide-up rounded-2xl border border-[#facc15]/60 bg-[#091229]/95 px-5 py-3.5 shadow-[0_14px_38px_rgba(250,204,21,0.28)] flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-[#facc15]/20 text-[#facc15] flex items-center justify-center">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
              {label || 'Reward Claimed'}
            </p>
            <p className="text-xl font-black text-[#facc15] tabular-nums leading-tight">
              {amount > 0 ? `+${amount} AG Coins` : '2X Boost Active!'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

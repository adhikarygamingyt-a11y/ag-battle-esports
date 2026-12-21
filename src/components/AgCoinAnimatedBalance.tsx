import { useEffect, useRef, useState } from 'react';

interface ParticleSpec {
  id: number;
  dx: number;
  dy: number;
  delayMs: number;
  size: number;
  rotation: number;
}

interface BurstState {
  id: number;
  delta: number;
  direction: 'credit' | 'deduct';
  particles: ParticleSpec[];
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function buildParticles(direction: 'credit' | 'deduct', count: number, seed: number): ParticleSpec[] {
  const list: ParticleSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    const spread = count > 1 ? i / (count - 1) - 0.5 : 0;
    const jitter = (((seed + i * 37) % 19) - 9) / 18;
    if (direction === 'credit') {
      list.push({
        id: i,
        dx: Math.round((spread * 86 + jitter * 18) * 10) / 10,
        dy: -Math.round((34 + ((i * 17 + seed) % 34)) * 10) / 10,
        delayMs: (i % 4) * 35,
        size: 6 + ((i + seed) % 4) * 2,
        rotation: ((i % 2 === 0 ? 1 : -1) * (120 + ((i * 45) % 160))),
      });
    } else {
      list.push({
        id: i,
        dx: Math.round((spread * 70 + jitter * 16) * 10) / 10,
        dy: Math.round((28 + ((i * 13 + seed) % 28)) * 10) / 10,
        delayMs: (i % 3) * 30,
        size: 5 + ((i + seed) % 3) * 2,
        rotation: ((i % 2 === 0 ? -1 : 1) * (90 + ((i * 35) % 120))),
      });
    }
  }
  return list;
}

export function useAnimatedCoinValue(targetValue: number, durationMs = 680) {
  const safeTarget = Number.isFinite(targetValue) ? Math.max(0, Math.round(targetValue)) : 0;
  const [displayValue, setDisplayValue] = useState(safeTarget);
  const [burst, setBurst] = useState<BurstState | null>(null);
  const prevTargetRef = useRef<number | null>(null);
  const displayRef = useRef(safeTarget);
  const burstIdRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const clearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    displayRef.current = displayValue;
  }, [displayValue]);

  useEffect(() => {
    if (prevTargetRef.current === null) {
      prevTargetRef.current = safeTarget;
      setDisplayValue(safeTarget);
      displayRef.current = safeTarget;
      return;
    }

    const previous = prevTargetRef.current;
    if (previous === safeTarget) return;
    prevTargetRef.current = safeTarget;

    const delta = safeTarget - previous;
    const direction: 'credit' | 'deduct' = delta > 0 ? 'credit' : 'deduct';
    const reduced = prefersReducedMotion();

    burstIdRef.current += 1;
    const currentBurstId = burstIdRef.current;
    const particleCount = Math.min(12, Math.max(6, Math.round(Math.abs(delta) / 5) + 5));

    setBurst({
      id: currentBurstId,
      delta,
      direction,
      particles: reduced ? [] : buildParticles(direction, particleCount, currentBurstId),
    });

    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
    }
    clearTimerRef.current = window.setTimeout(() => {
      setBurst((curr) => (curr && curr.id === currentBurstId ? null : curr));
      clearTimerRef.current = null;
    }, reduced ? 900 : 1200);

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (reduced) {
      setDisplayValue(safeTarget);
      displayRef.current = safeTarget;
      return;
    }

    const startValue = displayRef.current;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      // easeOutCubic
      const eased = 1 - Math.pow(1 - t, 3);
      const nextVal = Math.round(startValue + (safeTarget - startValue) * eased);
      setDisplayValue(nextVal);
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        setDisplayValue(safeTarget);
        rafRef.current = null;
      }
    };

    rafRef.current = window.requestAnimationFrame(step);
  }, [safeTarget, durationMs]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
      }
    };
  }, []);

  return { displayValue, burst };
}

interface AnimatedAgCoinBalanceProps {
  value: number;
  className?: string;
  showParticles?: boolean;
  showDeltaBadge?: boolean;
  particleAnchor?: 'center' | 'right';
}

export function AnimatedAgCoinBalance({
  value,
  className = '',
  showParticles = true,
  showDeltaBadge = true,
  particleAnchor = 'center',
}: AnimatedAgCoinBalanceProps) {
  const { displayValue, burst } = useAnimatedCoinValue(value);

  const pulseClass =
    burst?.direction === 'credit'
      ? 'ag-coin-pulse-credit text-emerald-300'
      : burst?.direction === 'deduct'
      ? 'ag-coin-pulse-deduct text-rose-300'
      : '';

  const anchorClass =
    particleAnchor === 'right'
      ? 'right-0 top-1/2'
      : 'left-1/2 top-1/2 -translate-x-1/2';

  return (
    <span className="relative inline-flex items-center overflow-visible">
      <span
        className={`tabular-nums transition-colors duration-200 inline-block ${className} ${pulseClass}`}
      >
        {displayValue}
      </span>

      {burst && showDeltaBadge ? (
        <span
          key={`delta-${burst.id}`}
          aria-live="polite"
          className={`pointer-events-none select-none absolute z-50 whitespace-nowrap text-xs font-extrabold tracking-tight ${anchorClass} ${
            burst.direction === 'credit'
              ? 'ag-coin-delta-up text-[#fde047] drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]'
              : 'ag-coin-delta-down text-rose-400 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]'
          }`}
        >
          {burst.delta > 0 ? `+${burst.delta}` : burst.delta}
        </span>
      ) : null}

      {burst && showParticles && burst.particles.length > 0 ? (
        <span
          key={`burst-${burst.id}`}
          aria-hidden="true"
          className={`pointer-events-none select-none absolute z-40 w-0 h-0 ${anchorClass}`}
        >
          {burst.particles.map((p) => (
            <span
              key={p.id}
              className={`absolute rounded-full ${
                burst.direction === 'credit'
                  ? 'ag-coin-particle bg-gradient-to-br from-[#fef08a] via-[#f5b727] to-[#d97706] border border-amber-100/80 shadow-[0_0_8px_rgba(245,183,39,0.7)]'
                  : 'ag-coin-particle bg-gradient-to-br from-rose-300 via-rose-500 to-red-700 border border-rose-200/70 shadow-[0_0_6px_rgba(244,63,94,0.5)]'
              }`}
              style={{
                width: `${p.size}px`,
                height: `${p.size}px`,
                marginLeft: `${-p.size / 2}px`,
                marginTop: `${-p.size / 2}px`,
                animationDelay: `${p.delayMs}ms`,
                ['--dx' as string]: `${p.dx}px`,
                ['--dy' as string]: `${p.dy}px`,
                ['--rot' as string]: `${p.rotation}deg`,
              }}
            />
          ))}
        </span>
      ) : null}
    </span>
  );
}

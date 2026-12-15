import { Crown } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_LOGO_URL } from '../firebase';

interface LoginSplashAnimationProps {
  appName?: string;
  logoUrl?: string;
  statusText?: string;
  durationMs?: number;
  onComplete?: () => void;
}

const EMBER_PARTICLES = [
  { left: '14%', delay: 0, duration: 2.8, size: 4 },
  { left: '26%', delay: 0.5, duration: 3.2, size: 3 },
  { left: '39%', delay: 0.2, duration: 2.5, size: 5 },
  { left: '61%', delay: 0.7, duration: 3.0, size: 4 },
  { left: '74%', delay: 0.3, duration: 2.7, size: 3 },
  { left: '86%', delay: 0.9, duration: 3.1, size: 5 },
];

function StadiumFloodlights({ side }: { side: 'left' | 'right' }) {
  const dots = Array.from({ length: 16 });
  return (
    <motion.div
      initial={{ opacity: 0.25 }}
      animate={{ opacity: [0.45, 0.95, 0.55] }}
      transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
      className={`absolute top-24 sm:top-28 ${
        side === 'left' ? '-left-3 rotate-[18deg]' : '-right-3 -rotate-[18deg]'
      } grid grid-cols-4 gap-1.5 p-2 rounded-xl bg-sky-500/15 blur-[0.4px] pointer-events-none`}
    >
      {dots.map((_, idx) => (
        <span
          key={idx}
          className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-sky-200 shadow-[0_0_12px_#38bdf8]"
        />
      ))}
    </motion.div>
  );
}

export function LoginSplashAnimation({
  appName = 'AG BATTLE',
  logoUrl,
  statusText = 'LOADING...',
  durationMs = 2000,
  onComplete,
}: LoginSplashAnimationProps) {
  const logoSrc = logoUrl || DEFAULT_LOGO_URL;
  const [progress, setProgress] = useState(12);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const pct = Math.min(100, Math.round(12 + (elapsed / Math.max(600, durationMs)) * 88));
      setProgress(pct);
      if (elapsed < durationMs) {
        rafId = requestAnimationFrame(tick);
      } else {
        onCompleteRef.current?.();
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [durationMs]);

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-[#030816] text-white flex flex-col items-center justify-between px-4 sm:px-5 pt-[max(1.5rem,env(safe-area-inset-top,0px))] pb-[max(1.75rem,env(safe-area-inset-bottom,0px))] select-none">
      {/* Generated Esports Arena Splash Backdrop */}
      <img
        src="/src/assets/images/ag_battle_splash_1797002754870.jpg"
        alt=""
        aria-hidden="true"
        className="absolute inset-0 w-full h-full object-cover object-center opacity-55 pointer-events-none"
        referrerPolicy="no-referrer"
      />

      {/* Deep Stadium Radial Atmosphere */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 40%, rgba(14, 165, 233, 0.24) 0%, rgba(12, 34, 84, 0.56) 42%, rgba(3, 8, 22, 0.94) 82%)',
        }}
      />

      {/* Left & Right Floodlight Matrices */}
      <StadiumFloodlights side="left" />
      <StadiumFloodlights side="right" />

      {/* Subtle Battle-Royale Horizon & Parachutes SVG */}
      <svg
        viewBox="0 0 400 260"
        className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-xl opacity-20 pointer-events-none"
        aria-hidden="true"
      >
        <path
          d="M38 56 L108 42 L116 49 L92 54 L84 67 L74 66 L78 56 L48 61 Z"
          fill="#7dd3fc"
        />
        <path
          d="M78 106 Q102 74 126 106 L102 126 Z"
          fill="#38bdf8"
        />
        <line x1="102" y1="126" x2="102" y2="144" stroke="#7dd3fc" strokeWidth="1.5" />
        <path
          d="M312 72 Q342 36 372 72 L342 96 Z"
          fill="#38bdf8"
        />
        <line x1="342" y1="96" x2="342" y2="118" stroke="#7dd3fc" strokeWidth="1.5" />
      </svg>

      {/* Rising Ember Sparks */}
      {EMBER_PARTICLES.map((p, idx) => (
        <motion.span
          key={idx}
          initial={{ y: '92vh', opacity: 0 }}
          animate={{ y: '18vh', opacity: [0, 0.95, 0] }}
          transition={{
            duration: p.duration,
            delay: p.delay,
            repeat: Infinity,
            ease: 'easeOut',
          }}
          style={{ left: p.left, width: p.size, height: p.size }}
          className="absolute rounded-full bg-amber-400 shadow-[0_0_10px_#f59e0b] pointer-events-none"
        />
      ))}

      {/* Top Spacer */}
      <div className="h-4" />

      {/* Center Emblem + Crystal Wings + Stadium Podium */}
      <div className="relative z-10 flex flex-col items-center w-full max-w-md">
        {/* Crystalline Blue & Gold Arena Wings */}
        <motion.svg
          viewBox="0 0 400 280"
          initial={{ scale: 0.72, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.65, ease: 'easeOut' }}
          className="w-80 sm:w-96 h-60 sm:h-72 pointer-events-none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="wingBlue" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.9" />
              <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.25" />
            </linearGradient>
            <linearGradient id="wingGold" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.15" />
              <stop offset="100%" stopColor="#fde047" stopOpacity="0.95" />
            </linearGradient>
          </defs>

          {/* Left Crystal Shards */}
          <polygon points="180,210 24,52 108,184" fill="url(#wingBlue)" stroke="#7dd3fc" strokeWidth="1.5" />
          <polygon points="175,215 62,112 135,205" fill="url(#wingGold)" />
          {/* Right Crystal Shards */}
          <polygon points="220,210 376,52 292,184" fill="url(#wingBlue)" stroke="#7dd3fc" strokeWidth="1.5" />
          <polygon points="225,215 338,112 265,205" fill="url(#wingGold)" />
        </motion.svg>

        {/* Central Glowing Crown & AG BATTLE Shield Crest */}
        <motion.div
          initial={{ scale: 0.45, y: 24, opacity: 0 }}
          animate={{ scale: 1, y: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 170, damping: 14, delay: 0.12 }}
          className="absolute top-3 sm:top-6 flex flex-col items-center"
        >
          <motion.div
            animate={{ y: [0, -4, 0] }}
            transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
            className="mb-1 text-[#38bdf8] drop-shadow-[0_0_16px_rgba(56,189,248,0.85)]"
          >
            <Crown className="w-8 h-8 sm:w-9 sm:h-9 fill-sky-400/25" />
          </motion.div>

          <div className="relative flex items-center justify-center">
            <motion.div
              animate={{ scale: [1, 1.09, 1], opacity: [0.55, 0.95, 0.55] }}
              transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute -inset-3 rounded-full bg-sky-500/35 blur-xl"
            />
            <div className="relative w-36 h-36 sm:w-44 sm:h-44 rounded-3xl p-1.5 bg-gradient-to-b from-sky-300 via-sky-500 to-blue-800 shadow-[0_0_40px_rgba(30,161,255,0.6)]">
              <div className="w-full h-full rounded-[20px] overflow-hidden bg-[#06112b] border border-sky-200/30 flex items-center justify-center">
                <img
                  src={logoSrc}
                  alt={appName}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
            </div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.35, duration: 0.4 }}
            className="mt-2 px-4 py-0.5 rounded-md bg-[#061026]/90 border border-sky-400/50 shadow-[0_0_18px_rgba(56,189,248,0.45)]"
          >
            <span className="text-sm sm:text-base font-black tracking-[0.22em] text-white uppercase">
              {appName} 🇮🇳
            </span>
          </motion.div>
        </motion.div>

        {/* Glowing 3D Stadium Podium Base */}
        <motion.div
          initial={{ scaleX: 0.5, opacity: 0 }}
          animate={{ scaleX: 1, opacity: 1 }}
          transition={{ duration: 0.55, delay: 0.15 }}
          className="relative -mt-5 w-72 sm:w-80 flex flex-col items-center pointer-events-none"
        >
          <div className="w-full h-6 rounded-[100%] bg-gradient-to-b from-slate-800 to-slate-950 border-2 border-sky-400/80 shadow-[0_0_32px_rgba(56,189,248,0.65)]" />
          <div className="w-[88%] h-3 -mt-1.5 rounded-b-full bg-gradient-to-r from-sky-600/30 via-amber-400/70 to-sky-600/30 blur-[1px]" />
        </motion.div>

        {/* Esports Tagline + Crown Divider */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.45, duration: 0.45 }}
          className="mt-7 text-center space-y-1.5 w-full"
        >
          <div className="flex items-center justify-center gap-3 text-xs sm:text-sm font-bold tracking-[0.28em] text-slate-200 uppercase">
            <span className="h-px w-8 bg-gradient-to-r from-transparent to-slate-400" />
            <span>WATCH ADS</span>
            <span className="h-px w-8 bg-gradient-to-l from-transparent to-slate-400" />
          </div>

          <h2 className="text-2xl sm:text-3xl font-black italic tracking-tight uppercase text-white drop-shadow-[0_3px_14px_rgba(0,0,0,0.85)]">
            PLAY <span className="text-[#38bdf8]">FREE</span> TOURNAMENT
          </h2>

          <div className="flex items-center justify-center gap-2.5 pt-1">
            <span className="h-[1.5px] w-20 bg-gradient-to-r from-transparent via-amber-400/80 to-amber-300" />
            <Crown className="w-4 h-4 text-amber-400 fill-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.8)]" />
            <span className="h-[1.5px] w-20 bg-gradient-to-l from-transparent via-amber-400/80 to-amber-300" />
          </div>
        </motion.div>
      </div>

      {/* Bottom Glowing Progress Bar & Attribution */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.4, duration: 0.4 }}
        className="relative z-10 w-full max-w-xs flex flex-col items-center space-y-2.5 pb-2"
      >
        <div className="w-full h-3.5 rounded-full bg-[#061126] border border-sky-400/50 p-0.5 shadow-[0_0_20px_rgba(14,165,233,0.28)] overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-sky-400 via-cyan-300 to-blue-500 shadow-[0_0_16px_#38bdf8] transition-[width] duration-75"
            style={{ width: `${progress}%` }}
          />
        </div>

        <p className="text-[11px] font-bold tracking-[0.36em] text-slate-300 uppercase animate-pulse">
          {statusText}
        </p>

        <p className="text-[11px] font-semibold text-slate-400 pt-2">
          {appName} 🇮🇳 Official Esports Arena
        </p>
      </motion.div>
    </div>
  );
}

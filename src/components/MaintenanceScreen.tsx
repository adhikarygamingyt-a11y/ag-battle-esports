import { LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { BrandHeader } from './BrandHeader';

interface MaintenanceScreenProps {
  appName: string;
  logoUrl?: string;
  message?: string;
  announcement?: string;
  showLogout?: boolean;
  onLogout?: () => void;
  onCheckStatus?: () => Promise<void> | void;
}

export function MaintenanceScreen({
  appName,
  logoUrl,
  message,
  announcement,
  showLogout = false,
  onLogout,
  onCheckStatus,
}: MaintenanceScreenProps) {
  const [checking, setChecking] = useState(false);

  const handleCheck = async () => {
    setChecking(true);
    try {
      await Promise.resolve(onCheckStatus?.());
    } finally {
      window.setTimeout(() => setChecking(false), 350);
    }
  };

  return (
    <div className="relative h-dvh w-full overflow-y-auto overflow-x-hidden ag-safe-top ag-safe-bottom bg-[#04060b] text-[#e9eefb] flex flex-col items-center justify-center px-4 py-10">
      {/* Animated Architectural Background */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        {/* Base atmospheric luminance */}
        <div
          className="ag-maint-atmosphere absolute -top-[28%] left-1/2 -translate-x-1/2 w-[120vw] max-w-[1100px] h-[68vh]"
          style={{
            background:
              'radial-gradient(ellipse at 50% 45%, rgba(47, 123, 255, 0.16) 0%, rgba(56, 189, 248, 0.06) 38%, transparent 72%)',
          }}
        />

        {/* Seamless drifting coordinate grid masked smoothly at viewport edges */}
        <div className="ag-maint-grid-mask absolute inset-0 overflow-hidden">
          <div className="ag-maint-grid absolute -top-12 -bottom-12 inset-x-0" />
        </div>

        {/* Diagonal architectural light plane */}
        <div
          className="ag-maint-sweep absolute -inset-y-1/3 left-1/2 -translate-x-1/2 w-[78vw] max-w-[780px]"
          style={{
            background:
              'linear-gradient(90deg, transparent 0%, rgba(47, 123, 255, 0.045) 38%, rgba(56, 189, 248, 0.085) 50%, rgba(47, 123, 255, 0.045) 62%, transparent 100%)',
          }}
        />

        {/* Centered precision concentric architectural ring geometry */}
        <div className="absolute inset-0 flex items-center justify-center">
          <svg
            viewBox="0 0 800 800"
            className="w-[min(92vw,720px)] h-[min(92vw,720px)] opacity-80"
          >
            <defs>
              <radialGradient id="agMaintRingFade" cx="50%" cy="50%" r="50%">
                <stop offset="55%" stopColor="#ffffff" stopOpacity="1" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </radialGradient>
              <mask id="agMaintRingMask">
                <rect width="800" height="800" fill="url(#agMaintRingFade)" />
              </mask>
            </defs>

            <g mask="url(#agMaintRingMask)">
              {/* Static hairline axes */}
              <line x1="400" y1="60" x2="400" y2="740" stroke="rgba(148,163,184,0.08)" strokeWidth="1" />
              <line x1="60" y1="400" x2="740" y2="400" stroke="rgba(148,163,184,0.08)" strokeWidth="1" />

              {/* Outer slow clockwise arc ring */}
              <g className="ag-maint-orbit-cw">
                <circle
                  cx="400"
                  cy="400"
                  r="330"
                  fill="none"
                  stroke="rgba(56,189,248,0.12)"
                  strokeWidth="1"
                  strokeDasharray="12 18 42 18"
                />
                <circle
                  cx="400"
                  cy="400"
                  r="292"
                  fill="none"
                  stroke="rgba(148,163,184,0.09)"
                  strokeWidth="1"
                  strokeDasharray="2 14"
                />
              </g>

              {/* Inner counter-rotating arc ring */}
              <g className="ag-maint-orbit-ccw">
                <circle
                  cx="400"
                  cy="400"
                  r="236"
                  fill="none"
                  stroke="rgba(47,123,255,0.18)"
                  strokeWidth="1"
                  strokeDasharray="84 36 28 36"
                />
                <circle
                  cx="400"
                  cy="400"
                  r="192"
                  fill="none"
                  stroke="rgba(148,163,184,0.08)"
                  strokeWidth="1"
                />
              </g>
            </g>
          </svg>
        </div>

        {/* Bottom horizon vignette for crisp card contrast */}
        <div
          className="absolute inset-x-0 bottom-0 h-48"
          style={{
            background: 'linear-gradient(180deg, transparent 0%, rgba(4, 6, 11, 0.92) 100%)',
          }}
        />
      </div>

      {/* Foreground Content */}
      <main className="relative z-10 w-full max-w-[460px] flex flex-col items-center">
        <div className="mb-7 text-center">
          <BrandHeader appName={appName} logoUrl={logoUrl} size="lg" />
        </div>

        <section
          aria-labelledby="maintenance-heading"
          className="relative w-full overflow-hidden rounded-2xl border border-[#1a2947] bg-[#0a0f1b]/90 backdrop-blur-md p-6 sm:p-7 shadow-[0_24px_64px_rgba(0,0,0,0.68)] text-center"
        >
          {/* Top precision hairline horizon light trace */}
          <div className="absolute inset-x-0 top-0 h-px bg-[#1b2b4b] overflow-hidden" aria-hidden="true">
            <div
              className="ag-maint-horizon-trace h-full w-40"
              style={{
                background:
                  'linear-gradient(90deg, transparent 0%, rgba(56, 189, 248, 0.85) 50%, transparent 100%)',
              }}
            />
          </div>

          <div className="flex items-center justify-center gap-2 text-xs font-medium text-[#7d8db0]">
            <span>Scheduled Maintenance</span>
            <span aria-hidden="true">·</span>
            <span>{appName}</span>
          </div>

          <h1
            id="maintenance-heading"
            className="mt-2.5 text-2xl sm:text-[26px] font-bold tracking-tight text-slate-100"
            style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
          >
            Under maintenance
          </h1>

          <p className="mt-3 text-sm sm:text-[15px] leading-relaxed text-[#94a3b8]">
            {message || `${appName} is being updated. Please check back soon.`}
          </p>

          {announcement ? (
            <div className="mt-5 rounded-xl border border-[#1e325c] bg-[#0d162c]/80 p-3.5 text-left text-[13px] leading-relaxed text-slate-200">
              {announcement}
            </div>
          ) : null}

          <div className="mt-6 pt-5 border-t border-[#18243f] flex flex-col sm:flex-row items-stretch gap-2.5">
            <button
              type="button"
              onClick={handleCheck}
              disabled={checking}
              className="flex-1 min-h-[44px] rounded-xl bg-[#2f7bff] hover:bg-[#236be6] active:scale-[0.99] text-white text-sm font-semibold px-4 py-2.5 inline-flex items-center justify-center gap-2 transition-[background-color,transform] duration-150 whitespace-nowrap cursor-pointer disabled:opacity-70"
            >
              <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Checking...' : 'Refresh status'}</span>
            </button>

            {showLogout && onLogout ? (
              <button
                type="button"
                onClick={onLogout}
                className="min-h-[44px] rounded-xl border border-[#22345c] bg-transparent hover:bg-[#10192e] text-slate-200 text-sm font-semibold px-4 py-2.5 inline-flex items-center justify-center gap-2 transition-colors duration-150 whitespace-nowrap cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Logout</span>
              </button>
            ) : null}
          </div>
        </section>

        <div className="mt-5 flex items-center justify-center gap-2 text-xs text-[#64748b] text-center">
          <ShieldCheck className="w-4 h-4 text-[#38bdf8]/80 shrink-0" />
          <span>Player balances, coins, and booked match slots remain secure.</span>
        </div>
      </main>
    </div>
  );
}

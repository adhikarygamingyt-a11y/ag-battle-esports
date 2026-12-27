import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
  durationMs: number;
}

export interface ToastBarProps {
  message: string | null;
  tone?: ToastTone;
  toastKey?: number;
  onDismiss?: () => void;
}

/**
 * Unwraps JSON error payloads like {"error":"..."} into clean display text.
 */
export function normalizeToastMessage(raw: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim();
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      // Keep original text when payload is not valid JSON.
    }
  }
  return trimmed;
}

/**
 * Infers a semantic notification tone when callers pass only a message string.
 */
export function inferToastTone(message: string): ToastTone {
  const text = normalizeToastMessage(message).toLowerCase();
  if (!text) return 'info';

  if (/\b(could not sync|verify permissions)\b/.test(text)) {
    return 'warning';
  }

  if (
    /\b(failed|failure|error|invalid|not found|denied|unauthorized|forbidden|permission|unavailable|could not|unable to|exception|crash|missing)\b/.test(
      text
    )
  ) {
    return 'error';
  }

  if (
    /\b(warning|warn|required|check |enter |fill |select |cannot |limit|expired|flagged|rejected|cancelled|canceled|refunded|reversed|already|not enough|closed|full|minimum)\b/.test(
      text
    )
  ) {
    return 'warning';
  }

  if (
    /\b(saved|created|updated|published|approved|sent|dispatched|deleted|downloaded|exported|copied|restored|cleared|verified|delivered|completed|success|welcome|added|credited|marked|revoked)\b/.test(
      text
    )
  ) {
    return 'success';
  }

  return 'info';
}

export function getToastDurationMs(tone: ToastTone, customDurationMs?: number): number {
  if (typeof customDurationMs === 'number' && Number.isFinite(customDurationMs) && customDurationMs >= 800) {
    return Math.round(customDurationMs);
  }
  switch (tone) {
    case 'error':
      return 4600;
    case 'warning':
      return 3800;
    case 'success':
      return 2800;
    default:
      return 3000;
  }
}

const TONE_CONFIG: Record<
  ToastTone,
  {
    containerClass: string;
    iconClass: string;
    Icon: typeof CheckCircle2;
  }
> = {
  success: {
    containerClass:
      'border-[var(--ok)]/65 bg-[#091c16]/95 text-[#ecfdf5] shadow-[0_12px_32px_rgba(0,0,0,0.48)]',
    iconClass: 'text-[var(--ok)]',
    Icon: CheckCircle2,
  },
  error: {
    containerClass:
      'border-[var(--bad)]/70 bg-[#230c10]/95 text-[#fef2f2] shadow-[0_12px_32px_rgba(0,0,0,0.52)]',
    iconClass: 'text-[var(--bad)]',
    Icon: AlertCircle,
  },
  warning: {
    containerClass:
      'border-[var(--warn)]/68 bg-[#241807]/95 text-[#fffbeb] shadow-[0_12px_32px_rgba(0,0,0,0.48)]',
    iconClass: 'text-[var(--warn)]',
    Icon: AlertTriangle,
  },
  info: {
    containerClass:
      'border-[var(--blue)]/68 bg-[#0b1b3a]/95 text-[#eff6ff] shadow-[0_12px_32px_rgba(0,0,0,0.48)]',
    iconClass: 'text-[var(--blue)]',
    Icon: Info,
  },
};

export function ToastBar({ message, tone, toastKey, onDismiss }: ToastBarProps) {
  if (!message) return null;

  const cleanMessage = normalizeToastMessage(message);
  if (!cleanMessage) return null;

  const resolvedTone: ToastTone = tone ?? inferToastTone(cleanMessage);
  const { containerClass, iconClass, Icon } = TONE_CONFIG[resolvedTone];
  const isAssertive = resolvedTone === 'error';

  return (
    <div
      key={toastKey ?? `${resolvedTone}:${cleanMessage}`}
      className="pointer-events-none fixed inset-x-3 z-[120] flex justify-center top-[calc(env(safe-area-inset-top,0px)+14px)]"
    >
      <div
        id="toast"
        data-tone={resolvedTone}
        role={isAssertive ? 'alert' : 'status'}
        aria-live={isAssertive ? 'assertive' : 'polite'}
        aria-atomic="true"
        className={`ag-toast-enter pointer-events-auto flex w-auto max-w-[min(100%,460px)] items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13px] font-semibold leading-snug backdrop-blur-md ${containerClass}`}
      >
        <Icon className={`h-4 w-4 shrink-0 ${iconClass}`} aria-hidden="true" />
        <span className="min-w-0 break-words">{cleanMessage}</span>
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-current/70 transition-colors hover:bg-white/10 hover:text-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

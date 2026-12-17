interface ToastBarProps {
  message: string | null;
}

export function ToastBar({ message }: ToastBarProps) {
  if (!message) return null;
  return (
    <div
      id="toast"
      role="status"
      aria-live="polite"
      className="fixed left-1/2 -translate-x-1/2 z-50 max-w-[90%] rounded-lg bg-[#2f7bff] px-4 py-2.5 text-[13px] font-semibold text-white shadow-[0_8px_24px_rgba(0,0,0,0.45)] top-[calc(env(safe-area-inset-top,0px)+16px)]"
    >
      {message}
    </div>
  );
}

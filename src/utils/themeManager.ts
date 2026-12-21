import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';

export type AppThemeMode = 'light' | 'dark' | 'system' | 'amoled';
export type ResolvedAppTheme = 'light' | 'dark' | 'amoled';

export const THEME_STORAGE_KEY = 'ag_battle_theme_mode_v1';

export const THEME_META_COLORS: Record<ResolvedAppTheme, string> = {
  light: '#f4f7fb',
  dark: '#04060b',
  amoled: '#000000',
};

const VALID_MODES = new Set<AppThemeMode>(['light', 'dark', 'system', 'amoled']);

export function isValidThemeMode(value: unknown): value is AppThemeMode {
  return typeof value === 'string' && VALID_MODES.has(value as AppThemeMode);
}

export function getStoredThemeMode(): AppThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemeMode(raw)) return raw;
  } catch {
    // Ignore storage read errors in restricted WebViews.
  }
  return 'dark';
}

export function saveThemeMode(mode: AppThemeMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return true;
  }
}

export function resolveThemeMode(mode: AppThemeMode, systemPrefersDark = getSystemPrefersDark()): ResolvedAppTheme {
  if (mode === 'system') {
    return systemPrefersDark ? 'dark' : 'light';
  }
  return mode;
}

export function updateThemeColorMetaTags(resolved: ResolvedAppTheme): void {
  if (typeof document === 'undefined') return;
  const color = THEME_META_COLORS[resolved];
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  if (metas.length > 0) {
    metas.forEach((meta) => meta.setAttribute('content', color));
  } else {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', color);
    document.head.appendChild(meta);
  }
  const appleMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (appleMeta) {
    appleMeta.setAttribute('content', resolved === 'light' ? 'default' : 'black-translucent');
  }
}

export function syncNativeStatusBar(resolved: ResolvedAppTheme): void {
  try {
    if (!Capacitor.isNativePlatform()) return;
    const bgColor = THEME_META_COLORS[resolved];
    const barStyle = resolved === 'light' ? Style.Light : Style.Dark;
    void StatusBar.setStyle({ style: barStyle }).catch(() => {});
    void StatusBar.setBackgroundColor({ color: bgColor }).catch(() => {});
  } catch {
    // Safe no-op on web or when StatusBar plugin is unavailable.
  }
}

let transitionClearTimer: number | null = null;

export function applyThemeMode(
  mode: AppThemeMode,
  options?: { animate?: boolean; persist?: boolean; systemPrefersDark?: boolean }
): ResolvedAppTheme {
  const resolved = resolveThemeMode(mode, options?.systemPrefersDark);
  if (options?.persist) {
    saveThemeMode(mode);
  }

  if (typeof document === 'undefined') return resolved;
  const root = document.documentElement;

  if (options?.animate) {
    root.classList.add('ag-theme-transition');
    if (transitionClearTimer !== null) {
      window.clearTimeout(transitionClearTimer);
    }
    transitionClearTimer = window.setTimeout(() => {
      root.classList.remove('ag-theme-transition');
      transitionClearTimer = null;
    }, 260);
  }

  root.classList.toggle('dark', resolved !== 'light');
  root.classList.toggle('ag-theme-light', resolved === 'light');
  root.classList.toggle('ag-theme-amoled', resolved === 'amoled');
  root.setAttribute('data-theme', resolved);
  root.setAttribute('data-theme-mode', mode);
  root.style.colorScheme = resolved === 'light' ? 'light' : 'dark';

  updateThemeColorMetaTags(resolved);
  syncNativeStatusBar(resolved);

  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent('ag-theme-changed', {
          detail: { mode, resolved },
        })
      );
    } catch {
      // Ignore environments without CustomEvent constructor.
    }
  }

  return resolved;
}

export function subscribeSystemThemeChanges(callback: (prefersDark: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const handler = (event: MediaQueryListEvent) => {
    callback(event.matches);
  };
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }
  // Legacy WebView fallback
  mq.addListener(handler);
  return () => mq.removeListener(handler);
}

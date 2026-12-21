import React from 'react';
import {
  Check,
  Contrast,
  Globe,
  MonitorSmartphone,
  Moon,
  Sparkles,
  Sun,
  Trophy,
} from 'lucide-react';
import { useAppPreferences, type AppLanguage } from '../utils/i18n';
import type { AppThemeMode } from '../utils/themeManager';
import { AgCoinIcon } from './AgCoinIcon';

interface ThemeLanguageSettingsProps {
  onNotify?: (message: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
  compact?: boolean;
}

const THEME_OPTIONS: {
  id: AppThemeMode;
  labelKey: string;
  descKey: string;
  icon: React.ComponentType<{ className?: string }>;
  swatches: [string, string, string];
}[] = [
  {
    id: 'light',
    labelKey: 'theme.light',
    descKey: 'theme.lightDesc',
    icon: Sun,
    swatches: ['#f4f7fb', '#ffffff', '#2f6bff'],
  },
  {
    id: 'dark',
    labelKey: 'theme.dark',
    descKey: 'theme.darkDesc',
    icon: Moon,
    swatches: ['#04060b', '#0b1530', '#4f86ff'],
  },
  {
    id: 'system',
    labelKey: 'theme.system',
    descKey: 'theme.systemDesc',
    icon: MonitorSmartphone,
    swatches: ['#f4f7fb', '#0b1530', '#2f6bff'],
  },
  {
    id: 'amoled',
    labelKey: 'theme.amoled',
    descKey: 'theme.amoledDesc',
    icon: Contrast,
    swatches: ['#000000', '#060a14', '#6366f1'],
  },
];

const LANGUAGE_OPTIONS: {
  code: AppLanguage;
  nativeLabel: string;
  subtitle: string;
}[] = [
  { code: 'en', nativeLabel: 'English', subtitle: 'Default' },
  { code: 'bn', nativeLabel: 'বাংলা', subtitle: 'Bengali' },
  { code: 'hi', nativeLabel: 'हिन्दी', subtitle: 'Hindi' },
];

export const ThemeLanguageSettings: React.FC<ThemeLanguageSettingsProps> = ({
  onNotify,
  compact = false,
}) => {
  const { themeMode, resolvedTheme, setThemeMode, language, setLanguage, t } =
    useAppPreferences();

  const handleSelectTheme = (mode: AppThemeMode) => {
    if (mode === themeMode) return;
    setThemeMode(mode);
    onNotify?.(t('theme.saved'), 'success');
  };

  const handleSelectLanguage = (code: AppLanguage) => {
    if (code === language) return;
    setLanguage(code);
    // Use the newly selected language immediately via short fallback label
    const labels: Record<AppLanguage, string> = {
      en: 'Language updated to English',
      bn: 'ভাষা বাংলায় পরিবর্তিত হয়েছে',
      hi: 'भाषा हिन्दी में अपडेट हो गई है',
    };
    onNotify?.(labels[code], 'success');
  };

  const previewShellClass =
    resolvedTheme === 'light'
      ? 'bg-[#f4f7fb] border-slate-200 text-slate-900'
      : resolvedTheme === 'amoled'
      ? 'bg-black border-[#1c2842] text-white'
      : 'bg-[#04060b] border-[#1c2e59] text-[#e9eefb]';

  const previewCardClass =
    resolvedTheme === 'light'
      ? 'bg-white border-slate-200 shadow-sm'
      : resolvedTheme === 'amoled'
      ? 'bg-[#060911] border-[#1e2d4d]'
      : 'bg-[#0b1530] border-[#21386b]';

  const previewMutedClass =
    resolvedTheme === 'light' ? 'text-slate-600' : 'text-[#9cb2d8]';

  const activeModeLabel =
    resolvedTheme === 'light'
      ? t('theme.light')
      : resolvedTheme === 'amoled'
      ? t('theme.amoled')
      : t('theme.dark');

  return (
    <div className={compact ? 'space-y-4' : 'space-y-5'}>
      {/* Theme Selection */}
      <section className="rounded-2xl border border-slate-200/90 dark:border-[#1c2e59] bg-white dark:bg-[#0b1530]/95 p-4 shadow-sm dark:shadow-none transition-colors">
        <div className="flex items-start justify-between gap-3 mb-3.5">
          <div className="min-w-0">
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#2f6bff] dark:text-[#6ea2ff] shrink-0" />
              <span>{t('theme.title')}</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-[#96add6] mt-0.5 leading-relaxed">
              {t('theme.subtitle')}
            </p>
          </div>
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border border-[#2f6bff]/30 bg-[#2f6bff]/10 text-[#1d4ed8] dark:text-[#93b9ff]">
            {t('theme.activePrefix')}: {activeModeLabel}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {THEME_OPTIONS.map((option) => {
            const Icon = option.icon;
            const selected = themeMode === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => handleSelectTheme(option.id)}
                aria-pressed={selected}
                className={`relative min-h-[96px] rounded-xl border p-3 text-left transition-all active:scale-[0.98] cursor-pointer flex flex-col justify-between ${
                  selected
                    ? 'border-[#2f6bff] bg-[#2f6bff]/10 dark:bg-[#2f6bff]/18 ring-1 ring-[#2f6bff]/50'
                    : 'border-slate-200 dark:border-[#1d315c] bg-slate-50/80 dark:bg-[#081024] hover:border-slate-300 dark:hover:border-[#2e4b87]'
                }`}
              >
                <div className="flex items-start justify-between gap-2 w-full">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center border ${
                      selected
                        ? 'bg-[#2f6bff] border-[#4f86ff] text-white'
                        : 'bg-white dark:bg-[#101c3b] border-slate-200 dark:border-[#22396a] text-slate-700 dark:text-[#a8bee4]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="flex items-center gap-1">
                    {option.swatches.map((hex, i) => (
                      <span
                        key={i}
                        className="w-2.5 h-2.5 rounded-full border border-slate-400/40"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>

                <div className="mt-2.5 flex items-end justify-between gap-1.5">
                  <div className="min-w-0">
                    <div
                      className={`text-xs font-bold leading-snug ${
                        selected
                          ? 'text-[#1d4ed8] dark:text-white'
                          : 'text-slate-900 dark:text-[#e6edfc]'
                      }`}
                    >
                      {t(option.labelKey)}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-[#88a0ca] leading-tight mt-0.5 line-clamp-2">
                      {t(option.descKey)}
                    </div>
                  </div>
                  {selected && (
                    <span className="w-5 h-5 rounded-full bg-[#2f6bff] text-white flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Live Theme Preview */}
        <div className="mt-4 pt-3.5 border-t border-slate-200 dark:border-[#1a2b52]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-[#96add6]">
              {t('theme.preview')}
            </span>
            <span className="text-[10px] font-semibold text-slate-500 dark:text-[#7f96bf]">
              {themeMode === 'system'
                ? `${t('theme.system')} → ${activeModeLabel}`
                : activeModeLabel}
            </span>
          </div>

          <div className={`rounded-xl border p-3 transition-colors ${previewShellClass}`}>
            <div className={`rounded-lg border p-3 ${previewCardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#2f6bff]/15 border border-[#2f6bff]/35 flex items-center justify-center text-[#2f6bff] dark:text-[#6ea2ff] shrink-0">
                    <Trophy className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">
                      {t('theme.previewMatchTitle')}
                    </div>
                    <div className={`text-[10px] truncate ${previewMutedClass}`}>
                      {t('theme.previewMatchMeta')}
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={`text-[9px] font-bold uppercase tracking-wide ${previewMutedClass}`}>
                    {t('theme.previewPrizeLabel')}
                  </div>
                  <div className="text-xs font-extrabold text-amber-500 flex items-center gap-1 justify-end">
                    <AgCoinIcon size="xs" />
                    <span>500</span>
                  </div>
                </div>
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold text-emerald-500">
                  ● 38 / 48 {t('theme.previewSlots')}
                </span>
                <span className="text-[10px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-lg bg-[#2f6bff] text-white">
                  {t('theme.previewJoinBtn')}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Language Selection */}
      <section className="rounded-2xl border border-slate-200/90 dark:border-[#1c2e59] bg-white dark:bg-[#0b1530]/95 p-4 shadow-sm dark:shadow-none transition-colors">
        <div className="mb-3">
          <h3 className="font-display font-bold text-base text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
            <Globe className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{t('lang.title')}</span>
          </h3>
          <p className="text-xs text-slate-600 dark:text-[#96add6] mt-0.5 leading-relaxed">
            {t('lang.subtitle')}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {LANGUAGE_OPTIONS.map((opt) => {
            const selected = language === opt.code;
            return (
              <button
                key={opt.code}
                type="button"
                onClick={() => handleSelectLanguage(opt.code)}
                aria-pressed={selected}
                className={`min-h-[60px] rounded-xl border px-2.5 py-2.5 text-center transition-all active:scale-[0.98] cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                  selected
                    ? 'border-emerald-500 bg-emerald-500/10 dark:bg-emerald-500/15 ring-1 ring-emerald-500/40'
                    : 'border-slate-200 dark:border-[#1d315c] bg-slate-50/80 dark:bg-[#081024] hover:border-slate-300 dark:hover:border-[#2e4b87]'
                }`}
              >
                <div className="flex items-center gap-1">
                  <span
                    className={`text-sm font-bold leading-snug ${
                      selected
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-slate-900 dark:text-[#e6edfc]'
                    }`}
                  >
                    {opt.nativeLabel}
                  </span>
                  {selected && (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 stroke-[3]" />
                  )}
                </div>
                <span className="text-[10px] font-medium text-slate-500 dark:text-[#869fc9]">
                  {opt.subtitle}
                </span>
              </button>
            );
          })}
        </div>

        <p className="text-[11px] text-slate-500 dark:text-[#839bc6] mt-3 leading-relaxed">
          {t('lang.note')}
        </p>
      </section>
    </div>
  );
};

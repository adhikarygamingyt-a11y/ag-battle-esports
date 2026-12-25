import { doc, onSnapshot } from 'firebase/firestore';
import { ArrowLeft, FileText, HelpCircle, Info, Shield } from 'lucide-react';
import { useEffect, useState } from 'react';
import { db, DEFAULT_LOGO_URL } from '../firebase';
import {
  DEFAULT_ABOUT_TEXT,
  DEFAULT_FAQ_TEXT,
  DEFAULT_PRIVACY_POLICY,
  DEFAULT_PUBLIC_SETTINGS,
  DEFAULT_TERMS_CONDITIONS,
  resolvePublicSettings,
} from '../services/agBattleService';
import { PublicSettings } from '../types/ag';

export type StandalonePageMode = 'about' | 'faq' | 'privacy' | 'terms';

interface StandaloneLegalPageProps {
  mode: StandalonePageMode;
}

const PAGE_LINKS: { mode: StandalonePageMode; label: string; href: string }[] = [
  { mode: 'about', label: 'About Us', href: '/about-us' },
  { mode: 'faq', label: 'FAQ', href: '/faq' },
  { mode: 'privacy', label: 'Privacy Policy', href: '/privacy-policy' },
  { mode: 'terms', label: 'Terms & Conditions', href: '/terms-and-conditions' },
];

export function StandaloneLegalPage({ mode }: StandaloneLegalPageProps) {
  const [pubSet, setPubSet] = useState<PublicSettings>(DEFAULT_PUBLIC_SETTINGS);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'public'),
      (snap) => {
        if (snap.exists()) {
          setPubSet(resolvePublicSettings(snap.data() as Partial<PublicSettings>));
        }
      },
      () => {
        // Keep defaults if offline or unavailable
      }
    );
    return () => unsub();
  }, []);

  const appName = pubSet.appName || 'AG BATTLE';
  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;

  const pageMeta = {
    about: {
      title: 'About Us',
      subtitle: `About ${appName} · Platform Overview & Fair-Play Standards`,
      icon: <Info className="w-5 h-5" />,
      content: pubSet.aboutText || DEFAULT_ABOUT_TEXT,
    },
    faq: {
      title: 'FAQ',
      subtitle: `Frequently Asked Questions · ${appName} Support: ${pubSet.supportEmail}`,
      icon: <HelpCircle className="w-5 h-5" />,
      content: pubSet.faqText || DEFAULT_FAQ_TEXT,
    },
    privacy: {
      title: 'Privacy Policy',
      subtitle: `Official ${appName} Privacy Policy · Support: ${pubSet.supportEmail}`,
      icon: <Shield className="w-5 h-5" />,
      content: pubSet.privacyText || DEFAULT_PRIVACY_POLICY,
    },
    terms: {
      title: 'Terms & Conditions',
      subtitle: `Official ${appName} Terms & Conditions · Support: ${pubSet.supportEmail}`,
      icon: <FileText className="w-5 h-5" />,
      content: pubSet.termsText || DEFAULT_TERMS_CONDITIONS,
    },
  }[mode];

  useEffect(() => {
    document.title = `${pageMeta.title} · ${appName}`;
  }, [pageMeta.title, appName]);

  return (
    <div className="h-dvh w-full overflow-y-auto overflow-x-hidden ag-safe-top ag-safe-bottom bg-[#040917] text-white">
      <header className="sticky top-0 z-20 border-b border-[#16264a] bg-[#070f24]/95 backdrop-blur-md">
        <div className="max-w-3xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={logoSrc}
              alt={appName}
              className="w-9 h-9 rounded-full object-cover border border-white/20 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-sky-400 truncate">
                {appName}
              </p>
              <h1 className="text-sm sm:text-base font-extrabold text-white truncate">
                {pageMeta.title}
              </h1>
            </div>
          </div>

          <a
            href="/"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1ea1ff] hover:bg-[#0f8ce8] text-xs font-extrabold text-white transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to App</span>
          </a>
        </div>

        <nav
          aria-label="Legal and support pages"
          className="max-w-3xl mx-auto px-4 pb-3 flex flex-wrap items-center gap-2"
        >
          {PAGE_LINKS.map((item) => {
            const active = item.mode === mode;
            return (
              <a
                key={item.mode}
                href={item.href}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-colors ${
                  active
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-[#0d1836] border-[#243d75] text-slate-300 hover:border-sky-400/60 hover:text-white'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 sm:py-8">
        <div className="rounded-3xl border border-[#1d315c] bg-[#0b1530] p-5 sm:p-7 shadow-2xl space-y-5">
          <div className="flex items-center gap-3 pb-4 border-b border-[#18294f]">
            <div className="w-11 h-11 rounded-2xl bg-sky-500/15 border border-sky-400/30 text-sky-400 flex items-center justify-center shrink-0">
              {pageMeta.icon}
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold text-white">{pageMeta.title}</h2>
              <p className="text-xs text-[#94a3b8]">{pageMeta.subtitle}</p>
            </div>
          </div>

          <article className="text-xs sm:text-sm text-[#dbe7ff] leading-relaxed whitespace-pre-wrap break-words">
            {pageMeta.content}
          </article>
        </div>
      </main>
    </div>
  );
}

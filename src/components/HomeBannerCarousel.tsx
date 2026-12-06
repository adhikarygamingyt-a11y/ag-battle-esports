import { Headphones, MessageCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AG_PROMO_BANNER, getDefaultModeImage } from '../assets/modeArtwork';
import { DEFAULT_LOGO_URL } from '../firebase';
import {
  DEFAULT_WHATSAPP_CHANNEL_URL,
  normalizeInstagramUrl,
} from '../services/agBattleService';
import { PublicSettings } from '../types/ag';

interface HomeBannerCarouselProps {
  pubSet: PublicSettings;
  onOpenSupport: () => void;
}

export function HomeBannerCarousel({ pubSet, onOpenSupport }: HomeBannerCarouselProps) {
  const logoSrc = pubSet.logoUrl || DEFAULT_LOGO_URL;
  const appLabel = pubSet.appName || '𝐀𝐆 𝐁𝐀𝐓𝐓𝐋𝐄';
  const whatsappHref = pubSet.whatsappUrl?.trim() || DEFAULT_WHATSAPP_CHANNEL_URL;
  const instagramHref = normalizeInstagramUrl(pubSet.instagramUrl);
  const youtubeHref = pubSet.youtubeUrl?.trim() || '';

  const slides = useMemo(() => {
    const base: {
      id: string;
      badge: string;
      headlineTop: string;
      headlineBottom: string;
      subtitle: string;
      bg: string;
      gradient: string;
      accentBorder: string;
      badgeColor: string;
      href: string | null;
      kind: 'support' | 'whatsapp' | 'instagram' | 'youtube';
    }[] = [
      {
        id: 'support',
        badge: 'ACTIVE TIME : 24/7 HOURS',
        headlineTop: 'CUSTOMER',
        headlineBottom: 'SUPPORT',
        subtitle: 'Instant help for matches, coins & payouts',
        bg: AG_PROMO_BANNER,
        gradient: 'from-[#071530]/95 via-[#0a224d]/80 to-[#0e4280]/45',
        accentBorder: 'border-sky-400/40',
        badgeColor: 'bg-sky-500/20 text-sky-300 border-sky-400/40',
        href: null,
        kind: 'support',
      },
    ];

    if (pubSet.whatsappBannerEnabled !== false) {
      base.push({
        id: 'whatsapp',
        badge: 'FOR DAILY UPDATES',
        headlineTop: 'JOIN OUR OFFICIAL',
        headlineBottom: 'WHATSAPP CHANNEL',
        subtitle: pubSet.promoSubtitle || 'Daily Free Fire custom rooms & instant results',
        bg: pubSet.whatsappBannerUrl?.trim() || getDefaultModeImage('Clash Squad'),
        gradient: 'from-[#041f18]/95 via-[#064e3b]/80 to-[#16a34a]/45',
        accentBorder: 'border-emerald-400/40',
        badgeColor: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40',
        href: whatsappHref,
        kind: 'whatsapp',
      });
    }

    if (pubSet.instagramBannerEnabled !== false) {
      base.push({
        id: 'instagram',
        badge: 'DAILY HIGHLIGHTS & CLIPS',
        headlineTop: 'FOLLOW OUR',
        headlineBottom: 'INSTAGRAM PAGE',
        subtitle: `Official ${appLabel} Reels, MVP & giveaways`,
        bg: pubSet.instagramBannerUrl?.trim() || getDefaultModeImage('CS Headshot'),
        gradient: 'from-[#1f0826]/95 via-[#581c87]/80 to-[#db2777]/45',
        accentBorder: 'border-pink-400/40',
        badgeColor: 'bg-pink-500/20 text-pink-200 border-pink-400/40',
        href: instagramHref,
        kind: 'instagram',
      });
    }

    if (pubSet.promoBannerUrl?.trim()) {
      base.unshift({
        id: 'custom_promo',
        badge: 'FEATURED PROMO',
        headlineTop: appLabel,
        headlineBottom: pubSet.promoTitle || 'OFFICIAL TOURNAMENTS',
        subtitle: pubSet.promoSubtitle || 'Daily custom rooms & instant prize payouts',
        bg: pubSet.promoBannerUrl.trim(),
        gradient: 'from-[#071530]/90 via-[#0a224d]/65 to-transparent',
        accentBorder: 'border-amber-400/45',
        badgeColor: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
        href: whatsappHref,
        kind: 'whatsapp',
      });
    }

    if (pubSet.youtubeBannerEnabled !== false && (youtubeHref || pubSet.youtubeBannerUrl?.trim())) {
      base.push({
        id: 'youtube',
        badge: 'OFFICIAL STREAMS',
        headlineTop: 'SUBSCRIBE OUR',
        headlineBottom: 'YOUTUBE CHANNEL',
        subtitle: `${appLabel} live tournaments & highlights`,
        bg: pubSet.youtubeBannerUrl?.trim() || getDefaultModeImage('Full Map'),
        gradient: 'from-[#23070b]/95 via-[#7f1d1d]/80 to-[#dc2626]/45',
        accentBorder: 'border-red-400/40',
        badgeColor: 'bg-red-500/20 text-red-200 border-red-400/40',
        href: youtubeHref || 'https://www.youtube.com',
        kind: 'youtube',
      });
    }
    return base;
  }, [
    appLabel,
    instagramHref,
    pubSet.instagramBannerEnabled,
    pubSet.instagramBannerUrl,
    pubSet.promoBannerUrl,
    pubSet.promoSubtitle,
    pubSet.promoTitle,
    pubSet.whatsappBannerEnabled,
    pubSet.whatsappBannerUrl,
    pubSet.youtubeBannerEnabled,
    pubSet.youtubeBannerUrl,
    whatsappHref,
    youtubeHref,
  ]);

  const [activeIndex, setActiveIndex] = useState(0);
  const pausedRef = useRef(false);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!pausedRef.current) {
        setActiveIndex((prev) => (prev + 1) % slides.length);
      }
    }, 3500);
    return () => clearInterval(timer);
  }, [slides.length]);

  const safeIndex = activeIndex % slides.length;

  return (
    <div
      className="space-y-2"
      onMouseEnter={() => {
        pausedRef.current = true;
      }}
      onMouseLeave={() => {
        pausedRef.current = false;
      }}
      onTouchStart={(e) => {
        pausedRef.current = true;
        touchStartX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const start = touchStartX.current;
        const end = e.changedTouches[0]?.clientX ?? null;
        if (start !== null && end !== null) {
          const diff = start - end;
          if (Math.abs(diff) > 36) {
            setActiveIndex((prev) =>
              diff > 0 ? (prev + 1) % slides.length : (prev - 1 + slides.length) % slides.length
            );
          }
        }
        touchStartX.current = null;
        pausedRef.current = false;
      }}
    >
      <div className="rounded-2xl overflow-hidden border border-[#22396e] bg-[#0b132b] shadow-lg relative">
        <div
          className="flex transition-transform duration-500 ease-out"
          style={{ transform: `translateX(-${safeIndex * 100}%)` }}
        >
          {slides.map((slide) => {
            const inner = (
              <div className="relative w-full h-40 sm:h-44 overflow-hidden select-none">
                <img
                  src={slide.bg}
                  alt={`${slide.headlineTop} ${slide.headlineBottom}`}
                  className="w-full h-full object-cover scale-105"
                  referrerPolicy="no-referrer"
                />
                <div
                  className={`absolute inset-0 bg-gradient-to-r ${slide.gradient} px-4 sm:px-6 flex items-center justify-between gap-3`}
                >
                  {/* Left Typography */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded border text-[9.5px] font-black tracking-widest uppercase ${slide.badgeColor}`}
                    >
                      {slide.badge}
                    </span>
                    <div className="leading-none">
                      <p className="text-sm sm:text-base font-black tracking-wide text-white uppercase drop-shadow">
                        {slide.headlineTop}
                      </p>
                      <p className="text-xl sm:text-2xl font-black tracking-tight text-white uppercase drop-shadow mt-0.5">
                        {slide.headlineBottom}
                      </p>
                    </div>
                    <p className="text-[11px] text-slate-200/90 truncate max-w-[260px] sm:max-w-sm">
                      {slide.subtitle}
                    </p>
                  </div>

                  {/* Right Official Logo + Channel Icon */}
                  <div className="flex flex-col items-center gap-1.5 shrink-0">
                    <div className="relative">
                      <img
                        src={logoSrc}
                        alt={appLabel}
                        className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full object-cover border-2 ${slide.accentBorder} shadow-xl bg-[#070d1d]`}
                        referrerPolicy="no-referrer"
                      />
                      <span
                        className={`absolute -bottom-1 -right-1 w-7 h-7 rounded-full flex items-center justify-center shadow-lg border border-white/25 ${
                          slide.kind === 'whatsapp'
                            ? 'bg-emerald-500 text-white'
                            : slide.kind === 'instagram'
                            ? 'bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 text-white'
                            : slide.kind === 'youtube'
                            ? 'bg-red-600 text-white'
                            : 'bg-sky-500 text-white'
                        }`}
                      >
                        {slide.kind === 'whatsapp' ? (
                          <MessageCircle className="w-4 h-4" />
                        ) : slide.kind === 'instagram' ? (
                          <svg
                            viewBox="0 0 24 24"
                            className="w-4 h-4"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
                            <circle cx="12" cy="12" r="4" />
                            <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
                          </svg>
                        ) : slide.kind === 'youtube' ? (
                          <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                            <path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2C0 8.1 0 12 0 12s0 3.9.5 5.8a3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1c.5-1.9.5-5.8.5-5.8s0-3.9-.5-5.8zM9.6 15.6V8.4l6.3 3.6-6.3 3.6z" />
                          </svg>
                        ) : (
                          <Headphones className="w-4 h-4" />
                        )}
                      </span>
                    </div>
                    <span className="text-[9px] font-black tracking-wider text-white/90 uppercase">
                      {appLabel}
                    </span>
                  </div>
                </div>
              </div>
            );

            return (
              <div key={slide.id} className="w-full shrink-0">
                {slide.href ? (
                  <a
                    href={slide.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block w-full focus:outline-none"
                  >
                    {inner}
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenSupport}
                    className="block w-full text-left focus:outline-none"
                  >
                    {inner}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Carousel Dots */}
      <div className="flex items-center justify-center gap-1.5">
        {slides.map((s, idx) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setActiveIndex(idx)}
            aria-label={`Show ${s.headlineBottom} banner`}
            className={`h-1.5 rounded-full transition-all ${
              safeIndex === idx ? 'w-5 bg-[#38bdf8]' : 'w-1.5 bg-[#253b6e] hover:bg-[#3b5998]'
            }`}
          />
        ))}
      </div>
    </div>
  );
}

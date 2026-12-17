import { useEffect, useRef, useState } from 'react';
import { PublicSettings } from '../types/ag';
import {
  AdMobPlacement,
  AGAdMob,
  ensureAdMobReady,
  resolveAdMobUnitId,
} from '../utils/admobBridge';
import { isCapacitorNative } from '../utils/capacitorBridge';

function parseBannerPlacements(csv: string | undefined): Set<string> {
  const raw = (csv || 'home,tournaments,results,free_match,earn').toLowerCase();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

interface AdMobBannerSlotProps {
  pubSet: PublicSettings;
  placement: AdMobPlacement;
  suppressAds?: boolean;
}

export function AdMobBannerSlot({
  pubSet,
  placement,
  suppressAds = false,
}: AdMobBannerSlotProps) {
  const [bannerHeightDp, setBannerHeightDp] = useState(0);
  const isNative = isCapacitorNative();
  const placements = parseBannerPlacements(pubSet.admobBannerPositionsCsv);
  const bannerUnitId = resolveAdMobUnitId(pubSet, 'banner');
  const enabled =
    isNative &&
    !suppressAds &&
    pubSet.admobEnabled !== false &&
    pubSet.admobBannerEnabled !== false &&
    Boolean(bannerUnitId) &&
    placements.has(placement);

  useEffect(() => {
    if (!enabled) {
      setBannerHeightDp(0);
      if (isNative) {
        void AGAdMob.removeBanner().catch(() => {});
      }
      return undefined;
    }

    let cancelled = false;
    void (async () => {
      const ready = await ensureAdMobReady(pubSet);
      if (!ready || cancelled) return;
      try {
        const res = await AGAdMob.showBanner({
          adUnitId: bannerUnitId,
          position: 'bottom',
          marginDp: 68,
        });
        if (!cancelled && res?.shown) {
          setBannerHeightDp(Math.max(50, res.heightDp || 60));
        }
      } catch {
        if (!cancelled) setBannerHeightDp(0);
      }
    })();

    return () => {
      cancelled = true;
      void AGAdMob.removeBanner().catch(() => {});
    };
  }, [enabled, isNative, bannerUnitId, pubSet.admobTestMode, pubSet.admobEnabled]);

  if (!enabled || bannerHeightDp <= 0) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="w-full shrink-0"
      style={{ height: `${bannerHeightDp + 8}px` }}
    />
  );
}

interface AdMobNativeCardProps {
  pubSet: PublicSettings;
  adId: string;
  isAppPromo?: boolean;
  suppressAds?: boolean;
  className?: string;
}

export function AdMobNativeCard({
  pubSet,
  adId,
  isAppPromo = false,
  suppressAds = false,
  className = '',
}: AdMobNativeCardProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'loaded' | 'failed'>('idle');
  const [nativeHeightDp, setNativeHeightDp] = useState<number>(220);
  const heightRef = useRef<number>(220);
  const isNative = isCapacitorNative();

  const formatEnabled = isAppPromo
    ? pubSet.admobAppPromoEnabled !== false
    : pubSet.admobNativeEnabled !== false;
  const bannerReserveActive =
    pubSet.admobEnabled !== false && pubSet.admobBannerEnabled !== false;
  const unitId = resolveAdMobUnitId(pubSet, isAppPromo ? 'app_promo' : 'native');
  const enabled =
    isNative &&
    !suppressAds &&
    pubSet.admobEnabled !== false &&
    formatEnabled &&
    Boolean(unitId);

  useEffect(() => {
    heightRef.current = nativeHeightDp;
  }, [nativeHeightDp]);

  useEffect(() => {
    const el = containerRef.current;
    if (!enabled || !el) {
      setStatus('idle');
      if (isNative) {
        void AGAdMob.destroyNativeAd({ adId }).catch(() => {});
      }
      return undefined;
    }

    let cancelled = false;
    let rafId = 0;
    setStatus('loading');

    const getSafeRect = (expectedHeightDp?: number) => {
      const rect = el.getBoundingClientRect();
      const headerEl = document.querySelector('header');
      const navEl = document.querySelector('nav[aria-label="Primary Navigation"]');
      const topSafe = headerEl
        ? Math.ceil(headerEl.getBoundingClientRect().bottom) + 4
        : 68;
      const navHeight = navEl ? Math.ceil(navEl.getBoundingClientRect().height) : 64;
      const bottomMargin = navHeight + (bannerReserveActive ? 72 : 10);
      const bottomSafe = window.innerHeight - bottomMargin;

      const effectiveWidth = Math.max(200, Math.round(rect.width));
      const effectiveHeight = Math.max(
        100,
        Math.round(expectedHeightDp ?? (rect.height > 20 ? rect.height : heightRef.current))
      );
      const computedBottom = rect.top + effectiveHeight;

      const visible =
        rect.width >= 200 &&
        rect.left >= 0 &&
        rect.right <= window.innerWidth + 1 &&
        rect.top >= topSafe &&
        computedBottom <= bottomSafe;

      return {
        x: Math.max(0, Math.round(rect.left)),
        y: Math.max(0, Math.round(rect.top)),
        width: effectiveWidth,
        height: effectiveHeight,
        visible,
      };
    };

    const syncRect = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (cancelled) return;
        const r = getSafeRect(heightRef.current);
        void AGAdMob.updateNativeAdRect({ adId, ...r })
          .then((res) => {
            if (
              !cancelled &&
              res &&
              typeof res.heightDp === 'number' &&
              res.heightDp >= 100 &&
              res.heightDp !== heightRef.current
            ) {
              heightRef.current = res.heightDp;
              setNativeHeightDp(res.heightDp);
            }
          })
          .catch(() => {});
      });
    };

    void (async () => {
      const ready = await ensureAdMobReady(pubSet);
      if (!ready || cancelled) {
        if (!cancelled) setStatus('failed');
        return;
      }
      const rect = getSafeRect();
      try {
        const res = await AGAdMob.showNativeAdOverlay({
          adId,
          adUnitId: unitId,
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          isAppPromo,
          visible: rect.visible,
        });
        if (!cancelled && res?.loaded) {
          const measured =
            typeof res.heightDp === 'number' && res.heightDp >= 100
              ? res.heightDp
              : 220;
          heightRef.current = measured;
          setNativeHeightDp(measured);
          setStatus('loaded');
          requestAnimationFrame(() => {
            if (!cancelled) syncRect();
          });
        } else if (!cancelled) {
          setStatus('failed');
        }
      } catch {
        if (!cancelled) setStatus('failed');
      }
    })();

    window.addEventListener('scroll', syncRect, { passive: true, capture: true });
    window.addEventListener('resize', syncRect, { passive: true });
    const obs =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncRect()) : null;
    obs?.observe(el);

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', syncRect, true);
      window.removeEventListener('resize', syncRect);
      obs?.disconnect();
      void AGAdMob.destroyNativeAd({ adId }).catch(() => {});
    };
  }, [
    enabled,
    isNative,
    adId,
    unitId,
    isAppPromo,
    bannerReserveActive,
    pubSet.admobEnabled,
    pubSet.admobTestMode,
  ]);

  if (!enabled || status === 'failed') {
    return null;
  }

  return (
    <div
      ref={containerRef}
      aria-label={isAppPromo ? 'Recommended app promotion' : 'Sponsored advertisement'}
      style={status === 'loaded' ? { height: `${nativeHeightDp}px` } : undefined}
      className={`w-full rounded-2xl border transition-all ${
        status === 'loaded'
          ? 'border-[#1d315c] bg-[#0b1530]/40 opacity-100'
          : 'h-[140px] border-[#1d315c]/60 bg-[#0b1530]/50 animate-pulse'
      } ${className}`}
    />
  );
}

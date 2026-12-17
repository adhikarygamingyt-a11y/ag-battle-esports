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
  const [loaded, setLoaded] = useState(false);
  const isNative = isCapacitorNative();

  const formatEnabled = isAppPromo
    ? pubSet.admobAppPromoEnabled !== false
    : pubSet.admobNativeEnabled !== false;
  const unitId = resolveAdMobUnitId(pubSet, isAppPromo ? 'app_promo' : 'native');
  const enabled =
    isNative &&
    !suppressAds &&
    pubSet.admobEnabled !== false &&
    formatEnabled &&
    Boolean(unitId);

  useEffect(() => {
    const el = containerRef.current;
    if (!enabled || !el) {
      setLoaded(false);
      if (isNative) {
        void AGAdMob.destroyNativeAd({ adId }).catch(() => {});
      }
      return undefined;
    }

    let cancelled = false;
    let rafId = 0;

    const getSafeRect = () => {
      const rect = el.getBoundingClientRect();
      const topSafe = 68;
      const bottomSafe = window.innerHeight - 74;
      const visible =
        rect.width >= 200 &&
        rect.height >= 120 &&
        rect.top >= topSafe &&
        rect.bottom <= bottomSafe;
      return {
        x: Math.max(0, Math.round(rect.left)),
        y: Math.max(0, Math.round(rect.top)),
        width: Math.max(200, Math.round(rect.width)),
        height: Math.max(120, Math.round(rect.height)),
        visible,
      };
    };

    const syncRect = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (cancelled) return;
        const r = getSafeRect();
        void AGAdMob.updateNativeAdRect({ adId, ...r }).catch(() => {});
      });
    };

    void (async () => {
      const ready = await ensureAdMobReady(pubSet);
      if (!ready || cancelled) return;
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
        });
        if (!cancelled && res?.loaded) {
          setLoaded(true);
          syncRect();
        }
      } catch {
        if (!cancelled) setLoaded(false);
      }
    })();

    window.addEventListener('scroll', syncRect, { passive: true });
    window.addEventListener('resize', syncRect, { passive: true });
    const obs =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncRect()) : null;
    if (obs) obs.observe(el);

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', syncRect);
      window.removeEventListener('resize', syncRect);
      obs?.disconnect();
      void AGAdMob.destroyNativeAd({ adId }).catch(() => {});
    };
  }, [enabled, isNative, adId, unitId, isAppPromo, pubSet.admobEnabled, pubSet.admobTestMode]);

  if (!enabled) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      aria-label={isAppPromo ? 'Recommended app promotion' : 'Sponsored advertisement'}
      className={`w-full rounded-2xl border border-[#1d315c] bg-[#0b1530]/60 transition-opacity ${
        loaded ? 'h-[196px] opacity-100' : 'h-0 overflow-hidden opacity-0 border-transparent'
      } ${className}`}
    />
  );
}

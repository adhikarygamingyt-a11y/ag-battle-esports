import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { auth } from '../firebase';
import { PublicSettings } from '../types/ag';
import { isCapacitorNative, resolveApiUrl } from './capacitorBridge';

export type AdMobFormat =
  | 'banner'
  | 'interstitial'
  | 'rewarded'
  | 'rewarded_interstitial'
  | 'native'
  | 'app_promo';

export type AdMobPlacement = 'home' | 'tournaments' | 'results' | 'free_match' | 'earn';

export const ADMOB_TEST_APP_ID = 'ca-app-pub-3940256099942544~3347511713';

export const ADMOB_TEST_UNIT_IDS: Record<AdMobFormat, string> = {
  banner: 'ca-app-pub-3940256099942544/9214589741',
  interstitial: 'ca-app-pub-3940256099942544/1033173712',
  rewarded: 'ca-app-pub-3940256099942544/5224354917',
  rewarded_interstitial: 'ca-app-pub-3940256099942544/5354046379',
  native: 'ca-app-pub-3940256099942544/2247696110',
  app_promo: 'ca-app-pub-3940256099942544/2247696110',
};

interface AGAdMobPlugin {
  requestConsentInfo(options?: {
    tagForUnderAgeOfConsent?: boolean;
  }): Promise<{
    canRequestAds: boolean;
    consentStatus: number;
    privacyOptionsRequired: boolean;
    formError?: string;
    error?: string;
  }>;
  showPrivacyOptionsForm(): Promise<{ shown: boolean }>;
  initialize(options: {
    testMode?: boolean;
    testDeviceIds?: string[];
  }): Promise<{ initialized: boolean; testMode: boolean }>;
  showBanner(options: {
    adUnitId: string;
    position?: 'bottom' | 'top';
    marginDp?: number;
  }): Promise<{ shown: boolean; heightDp: number }>;
  hideBanner(): Promise<void>;
  removeBanner(): Promise<void>;
  loadInterstitial(options: { adUnitId: string }): Promise<{ loaded: boolean }>;
  showInterstitial(): Promise<{ shown: boolean; dismissed: boolean }>;
  loadRewarded(options: {
    adUnitId: string;
    userId?: string;
    customData?: string;
  }): Promise<{ loaded: boolean }>;
  showRewarded(): Promise<{ rewarded: boolean; type?: string; amount?: number }>;
  loadRewardedInterstitial(options: {
    adUnitId: string;
    userId?: string;
    customData?: string;
  }): Promise<{ loaded: boolean }>;
  showRewardedInterstitial(): Promise<{ rewarded: boolean; type?: string; amount?: number }>;
  showNativeAdOverlay(options: {
    adId: string;
    adUnitId: string;
    x: number;
    y: number;
    width: number;
    height?: number;
    isAppPromo?: boolean;
    visible?: boolean;
  }): Promise<{
    loaded: boolean;
    adId: string;
    heightDp?: number;
    headline?: string;
    callToAction?: string;
    advertiser?: string;
    hasMedia?: boolean;
  }>;
  updateNativeAdRect(options: {
    adId: string;
    x: number;
    y: number;
    width: number;
    height?: number;
    visible: boolean;
  }): Promise<{ heightDp?: number } | void>;
  destroyNativeAd(options: { adId: string }): Promise<void>;
  addListener(
    eventName: 'adMobLoaded' | 'adMobFailed' | 'adMobImpression' | 'adMobClicked',
    listenerFunc: (event: {
      format?: string;
      adId?: string;
      adUnitId?: string;
      heightDp?: number;
      code?: number;
      message?: string;
    }) => void
  ): Promise<PluginListenerHandle>;
}

export const AGAdMob = registerPlugin<AGAdMobPlugin>('AGAdMob');

let readyPromise: Promise<boolean> | null = null;
let listenersBound = false;
let privacyOptionsRequired = false;
let navStepCounter = 0;
let lastInterstitialAtMs = 0;

export function isGoogleTestAdId(id?: string): boolean {
  return (id || '').trim().includes('3940256099942544');
}

export function resolveAdMobUnitId(pubSet: PublicSettings, format: AdMobFormat): string {
  if (pubSet.admobTestMode !== false) {
    return ADMOB_TEST_UNIT_IDS[format];
  }
  const map: Record<AdMobFormat, string | undefined> = {
    banner: pubSet.admobBannerUnitId,
    interstitial: pubSet.admobInterstitialUnitId,
    rewarded: pubSet.admobRewardedUnitId,
    rewarded_interstitial: pubSet.admobRewardedInterstitialUnitId,
    native: pubSet.admobNativeUnitId,
    app_promo: pubSet.admobAppPromoUnitId || pubSet.admobNativeUnitId,
  };
  const custom = (map[format] || '').trim();
  if (!custom || isGoogleTestAdId(custom)) {
    return '';
  }
  return custom;
}

export async function trackAdMobEvent(input: {
  eventType: 'impression' | 'click' | 'loaded' | 'failed' | 'rewarded';
  format: string;
  placement?: string;
  coins?: number;
}): Promise<void> {
  try {
    const user = auth.currentUser;
    if (!user) return;
    const token = await user.getIdToken().catch(() => null);
    if (!token) return;
    await fetch(resolveApiUrl('/api/admob/events'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    }).catch(() => {});
  } catch {
    // Non-blocking analytics
  }
}

export function isPrivacyOptionsAvailable(): boolean {
  return isCapacitorNative() && privacyOptionsRequired;
}

export async function openAdMobPrivacyOptions(): Promise<boolean> {
  if (!isCapacitorNative()) return false;
  try {
    const res = await AGAdMob.showPrivacyOptionsForm();
    return Boolean(res?.shown);
  } catch {
    return false;
  }
}

export async function ensureAdMobReady(pubSet: PublicSettings): Promise<boolean> {
  if (!isCapacitorNative()) return false;
  if (pubSet.admobEnabled === false) return false;
  if (readyPromise) return readyPromise;

  readyPromise = (async () => {
    try {
      if (!listenersBound) {
        listenersBound = true;
        await AGAdMob.addListener('adMobImpression', (ev) => {
          void trackAdMobEvent({
            eventType: 'impression',
            format: ev.format || 'banner',
            placement: ev.adId || undefined,
          });
        }).catch(() => {});
        await AGAdMob.addListener('adMobClicked', (ev) => {
          void trackAdMobEvent({
            eventType: 'click',
            format: ev.format || 'banner',
            placement: ev.adId || undefined,
          });
        }).catch(() => {});
        await AGAdMob.addListener('adMobLoaded', (ev) => {
          void trackAdMobEvent({
            eventType: 'loaded',
            format: ev.format || 'banner',
            placement: ev.adId || undefined,
          });
        }).catch(() => {});
        await AGAdMob.addListener('adMobFailed', (ev) => {
          void trackAdMobEvent({
            eventType: 'failed',
            format: ev.format || 'banner',
            placement: ev.adId || undefined,
          });
        }).catch(() => {});
      }

      const consent = await AGAdMob.requestConsentInfo({ tagForUnderAgeOfConsent: false }).catch(
        () => ({ canRequestAds: true, consentStatus: 0, privacyOptionsRequired: false })
      );
      privacyOptionsRequired = Boolean(consent.privacyOptionsRequired);
      if (!consent.canRequestAds) {
        return false;
      }

      const initRes = await AGAdMob.initialize({
        testMode: pubSet.admobTestMode !== false,
      });
      return Boolean(initRes?.initialized);
    } catch {
      readyPromise = null;
      return false;
    }
  })();

  return readyPromise;
}

export async function showInterstitialIfEligible(
  pubSet: PublicSettings,
  suppressAds: boolean
): Promise<boolean> {
  if (!isCapacitorNative()) return false;
  if (suppressAds) return false;
  if (pubSet.admobEnabled === false || pubSet.admobInterstitialEnabled === false) return false;

  const freq = Math.max(1, Math.min(20, Number(pubSet.admobInterstitialFrequency ?? 3)));
  navStepCounter += 1;
  if (navStepCounter % freq !== 0) return false;
  if (Date.now() - lastInterstitialAtMs < 45_000) return false;

  try {
    const adUnitId = resolveAdMobUnitId(pubSet, 'interstitial');
    if (!adUnitId) return false;
    const ready = await ensureAdMobReady(pubSet);
    if (!ready) return false;
    await AGAdMob.loadInterstitial({ adUnitId });
    lastInterstitialAtMs = Date.now();
    await AGAdMob.showInterstitial();
    return true;
  } catch {
    return false;
  }
}

export async function prepareAdMobRewardSession(
  format: 'rewarded' | 'rewarded_interstitial',
  expectedCoins: number
): Promise<{
  nonce: string;
  signature: string;
  customData: string;
  expectedCoins: number;
}> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in first to watch a rewarded ad.');
  }
  const token = await user.getIdToken();
  const resp = await fetch(resolveApiUrl('/api/admob/reward/session'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ format, expectedCoins }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    nonce?: string;
    signature?: string;
    customData?: string;
    expectedCoins?: number;
    error?: string;
  };
  if (!resp.ok || !data.nonce || !data.signature || !data.customData) {
    throw new Error(data.error || 'Could not initialize ad reward session.');
  }
  return {
    nonce: data.nonce,
    signature: data.signature,
    customData: data.customData,
    expectedCoins: data.expectedCoins ?? expectedCoins,
  };
}

export async function verifyAdMobRewardClaim(input: {
  nonce: string;
  signature: string;
  format: 'rewarded' | 'rewarded_interstitial';
  nativeRewarded: boolean;
}): Promise<{ verified: boolean; coinsApproved: number; verificationMethod: string }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in required to verify ad reward.');
  }
  const token = await user.getIdToken();
  const resp = await fetch(resolveApiUrl('/api/admob/reward/verify'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ...input,
      isNativeAndroid: isCapacitorNative(),
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    verified?: boolean;
    coinsApproved?: number;
    verificationMethod?: string;
    error?: string;
  };
  if (!resp.ok || !data.verified) {
    throw new Error(data.error || 'Ad reward verification failed.');
  }
  return {
    verified: true,
    coinsApproved: data.coinsApproved ?? 0,
    verificationMethod: data.verificationMethod || 'native_signed_session',
  };
}

export async function watchVerifiedAdMobRewardedAd(
  pubSet: PublicSettings,
  uid: string,
  format: 'rewarded' | 'rewarded_interstitial',
  expectedCoins: number
): Promise<{ coinsApproved: number; verificationMethod: string }> {
  if (!isCapacitorNative()) {
    throw new Error(
      'Google AdMob Rewarded Video Ads run inside the official AG BATTLE Android APK.'
    );
  }
  if (pubSet.admobEnabled === false) {
    throw new Error('Advertisements are currently paused by the administrator.');
  }
  if (format === 'rewarded' && pubSet.admobRewardedEnabled === false) {
    throw new Error('Rewarded ads are currently disabled.');
  }
  if (
    format === 'rewarded_interstitial' &&
    pubSet.admobRewardedInterstitialEnabled === false
  ) {
    throw new Error('Rewarded interstitial ads are currently disabled.');
  }

  const adUnitId = resolveAdMobUnitId(pubSet, format);
  if (!adUnitId) {
    throw new Error(
      `Production ${format === 'rewarded_interstitial' ? 'Rewarded Interstitial' : 'Rewarded Video'} Ad Unit ID is not configured yet in Admin → AdMob Control.`
    );
  }

  const ready = await ensureAdMobReady(pubSet);
  if (!ready) {
    throw new Error('AdMob SDK is not ready or consent was declined.');
  }

  const session = await prepareAdMobRewardSession(format, expectedCoins);

  let showResult: { rewarded: boolean; type?: string; amount?: number };
  if (format === 'rewarded_interstitial') {
    await AGAdMob.loadRewardedInterstitial({
      adUnitId,
      userId: uid,
      customData: session.customData,
    });
    showResult = await AGAdMob.showRewardedInterstitial();
  } else {
    await AGAdMob.loadRewarded({
      adUnitId,
      userId: uid,
      customData: session.customData,
    });
    showResult = await AGAdMob.showRewarded();
  }

  if (!showResult.rewarded) {
    throw new Error('Ad closed before completion. Watch the full ad to earn AG Coins.');
  }

  const verified = await verifyAdMobRewardClaim({
    nonce: session.nonce,
    signature: session.signature,
    format,
    nativeRewarded: true,
  });

  return {
    coinsApproved: verified.coinsApproved,
    verificationMethod: verified.verificationMethod,
  };
}

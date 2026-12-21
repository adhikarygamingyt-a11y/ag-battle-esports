import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { auth } from '../firebase';
import { PublicSettings } from '../types/ag';
import { isCapacitorNative, resolveApiUrl, safeParseJsonResponse } from './capacitorBridge';

export type AdMobFormat =
  | 'banner'
  | 'interstitial'
  | 'rewarded'
  | 'rewarded_interstitial'
  | 'native'
  | 'app_promo'
  | 'app_open';

export type AdMobPlacement = 'home' | 'tournaments' | 'results' | 'free_match' | 'earn';

export const ADMOB_TEST_APP_ID = 'ca-app-pub-3940256099942544~3347511713';
export const ADMOB_PROD_APP_ID = 'ca-app-pub-1024293863647092~1122755107';
export const ADMOB_PROD_REWARDED_UNIT_ID = 'ca-app-pub-1024293863647092/2458044195';
export const ADMOB_REWARDED_ONLY_MODE = true;

export const ADMOB_TEST_UNIT_IDS: Record<AdMobFormat, string> = {
  banner: 'ca-app-pub-3940256099942544/9214589741',
  interstitial: 'ca-app-pub-3940256099942544/1033173712',
  rewarded: 'ca-app-pub-3940256099942544/5224354917',
  rewarded_interstitial: 'ca-app-pub-3940256099942544/5354046379',
  native: 'ca-app-pub-3940256099942544/2247696110',
  app_promo: 'ca-app-pub-3940256099942544/2247696110',
  app_open: 'ca-app-pub-3940256099942544/9257395921',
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
  }): Promise<{ loaded: boolean; cached?: boolean; ready?: boolean; loadTimeMs?: number }>;
  showRewarded(): Promise<{ rewarded: boolean; type?: string; amount?: number }>;
  isRewardedReady?(): Promise<{
    ready: boolean;
    loading: boolean;
    loadTimeMs?: number;
    adUnitId?: string;
  }>;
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
  loadAppOpen?(options: { adUnitId: string }): Promise<{ loaded: boolean }>;
  showAppOpen?(): Promise<{ shown: boolean; dismissed?: boolean }>;
  isAppOpenAvailable?(): Promise<{ available: boolean }>;
  destroyNativeAd(options: { adId: string }): Promise<void>;
  addListener(
    eventName:
      | 'adMobLoaded'
      | 'adMobFailed'
      | 'adMobImpression'
      | 'adMobClicked'
      | 'adMobOpened'
      | 'adMobClosed'
      | 'adMobRewardEarned',
    listenerFunc: (event: {
      format?: string;
      adId?: string;
      adUnitId?: string;
      heightDp?: number;
      code?: number;
      message?: string;
      isNoFill?: boolean;
      rewarded?: boolean;
      type?: string;
      amount?: number;
    }) => void
  ): Promise<PluginListenerHandle>;
}

export const AGAdMob = registerPlugin<AGAdMobPlugin>('AGAdMob');

let readyPromise: Promise<boolean> | null = null;
let listenersBound = false;
let privacyOptionsRequired = false;

export type AdMobRewardPurpose =
  | 'watch_and_earn'
  | 'watch_and_join_free'
  | 'watch_and_join_paid';

const DEFAULT_AUTO_TIMER_MINUTES = 5;
const USER_IDLE_THRESHOLD_MS = 90_000;

let smartTimerActiveUsageMs = 0;
let smartTimerDue = false;
let smartTimerLastTickMs = 0;
let smartTimerLastActivityMs = Date.now();
let smartTimerForegroundActive = typeof document !== 'undefined' ? !document.hidden : true;
let smartTimerLastInterstitialEndMs = 0;
let smartTimerInFlight = false;

export function getSmartAutoTimerIntervalMs(pubSet?: Partial<PublicSettings>): number {
  const raw = Number(pubSet?.admobAutoTimerMinutes ?? DEFAULT_AUTO_TIMER_MINUTES);
  const mins = Number.isFinite(raw)
    ? Math.max(1, Math.min(60, Math.floor(raw)))
    : DEFAULT_AUTO_TIMER_MINUTES;
  return mins * 60_000;
}

export function getSmartAutoTimerCooldownMs(intervalMs: number): number {
  return Math.max(45_000, Math.min(90_000, Math.floor(intervalMs * 0.5)));
}

export function recordSmartAdUserActivity(nowMs = Date.now()): void {
  smartTimerLastActivityMs = nowMs;
}

export function setSmartAutoAdAppActive(active: boolean, nowMs = Date.now()): void {
  smartTimerForegroundActive = active;
  if (active) {
    smartTimerLastTickMs = nowMs;
    smartTimerLastActivityMs = nowMs;
  } else {
    smartTimerLastTickMs = 0;
  }
}

export function resetSmartAutoAdTimer(nowMs = Date.now()): void {
  smartTimerActiveUsageMs = 0;
  smartTimerDue = false;
  smartTimerLastTickMs = nowMs;
  smartTimerLastInterstitialEndMs = nowMs;
}

export function getSmartAutoAdState() {
  return {
    activeUsageMs: smartTimerActiveUsageMs,
    due: smartTimerDue,
    foregroundActive: smartTimerForegroundActive,
    lastActivityMs: smartTimerLastActivityMs,
    lastInterstitialEndMs: smartTimerLastInterstitialEndMs,
    inFlight: smartTimerInFlight,
  };
}

export function tickSmartAutoAdTimer(
  pubSet: Partial<PublicSettings>,
  options?: {
    nowMs?: number;
    suppressAds?: boolean;
    isForeground?: boolean;
  }
): { activeUsageMs: number; intervalMs: number; due: boolean } {
  const now = options?.nowMs ?? Date.now();
  const intervalMs = getSmartAutoTimerIntervalMs(pubSet);

  if (
    pubSet.admobEnabled === false ||
    pubSet.admobInterstitialEnabled === false ||
    pubSet.admobAutoTimerEnabled === false
  ) {
    smartTimerLastTickMs = 0;
    smartTimerDue = false;
    return { activeUsageMs: smartTimerActiveUsageMs, intervalMs, due: false };
  }

  const fg =
    options?.isForeground ??
    (smartTimerForegroundActive && (typeof document === 'undefined' || !document.hidden));
  if (!fg || smartTimerInFlight || Boolean(activeRewardedWatchPromise)) {
    smartTimerLastTickMs = 0;
    return { activeUsageMs: smartTimerActiveUsageMs, intervalMs, due: smartTimerDue };
  }

  if (now - smartTimerLastActivityMs > USER_IDLE_THRESHOLD_MS) {
    smartTimerLastTickMs = 0;
    return { activeUsageMs: smartTimerActiveUsageMs, intervalMs, due: smartTimerDue };
  }

  if (smartTimerLastTickMs > 0 && now > smartTimerLastTickMs) {
    const delta = Math.min(15_000, now - smartTimerLastTickMs);
    smartTimerActiveUsageMs += delta;
    if (smartTimerActiveUsageMs >= intervalMs) {
      smartTimerDue = true;
    }
  }
  smartTimerLastTickMs = now;

  return {
    activeUsageMs: smartTimerActiveUsageMs,
    intervalMs,
    due: smartTimerDue,
  };
}

export function isGoogleTestAdId(id?: string): boolean {
  return (id || '').trim().includes('3940256099942544');
}

export function resolveAdMobUnitId(pubSet: PublicSettings, format: AdMobFormat): string {
  if (ADMOB_REWARDED_ONLY_MODE) {
    if (format !== 'rewarded') {
      return '';
    }
    const customRewarded = (pubSet.admobRewardedUnitId || '').trim();
    if (!customRewarded || isGoogleTestAdId(customRewarded)) {
      return ADMOB_PROD_REWARDED_UNIT_ID;
    }
    return customRewarded;
  }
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
    app_open: pubSet.admobAppOpenUnitId,
  };
  const custom = (map[format] || '').trim();
  if (!custom || isGoogleTestAdId(custom)) {
    if (format === 'rewarded') {
      return ADMOB_PROD_REWARDED_UNIT_ID;
    }
    return '';
  }
  return custom;
}

export function formatFriendlyAdError(err: unknown, fallback = 'No rewarded ad is available right now. Please try again shortly.'): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const msg = raw.trim();
  if (!msg) return fallback;
  const lower = msg.toLowerCase();
  if (
    lower.includes('publisher data not found') ||
    lower.includes('no fill') ||
    lower.includes('code=3') ||
    lower.includes('ad unit') && lower.includes('not found')
  ) {
    return 'No rewarded ad is available right now. Please try again shortly, or continue without watching an ad.';
  }
  if (
    lower.includes('network error') ||
    lower.includes('code=2') ||
    lower.includes('timeout') ||
    lower.includes('unable to resolve host')
  ) {
    return 'Unable to reach the ad server right now. Check your internet connection and retry.';
  }
  if (lower.includes('internal error') || lower.includes('code=0')) {
    return 'The ad could not load right now. Please retry in a moment.';
  }
  if (lower.includes('invalid request') || lower.includes('code=1')) {
    return 'Ad configuration is still updating. Please try again later.';
  }
  // Strip raw Google support URLs and SDK metadata brackets if any remain
  const cleaned = msg
    .replace(/<https?:\/\/[^>]+>/gi, '')
    .replace(/https?:\/\/support\.google\.com\/\S+/gi, '')
    .replace(/\[code=\d+[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export async function trackAdMobEvent(input: {
  eventType: 'impression' | 'click' | 'loaded' | 'failed' | 'rewarded';
  format: string;
  placement?: string;
  coins?: number;
  errorCode?: number;
  errorMessage?: string;
  isNoFill?: boolean;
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
            errorCode: typeof ev.code === 'number' ? ev.code : undefined,
            errorMessage: typeof ev.message === 'string' ? ev.message.slice(0, 200) : undefined,
            isNoFill: Boolean(ev.isNoFill || ev.code === 3),
          });
        }).catch(() => {});
      }

      const consent = await Promise.race([
        AGAdMob.requestConsentInfo({ tagForUnderAgeOfConsent: false }).catch(() => ({
          canRequestAds: true,
          consentStatus: 0,
          privacyOptionsRequired: false,
        })),
        new Promise<{
          canRequestAds: boolean;
          consentStatus: number;
          privacyOptionsRequired: boolean;
        }>((resolve) => {
          window.setTimeout(
            () => resolve({ canRequestAds: true, consentStatus: 0, privacyOptionsRequired: false }),
            5000
          );
        }),
      ]);
      privacyOptionsRequired = Boolean(consent.privacyOptionsRequired);
      if (!consent.canRequestAds) {
        readyPromise = null;
        return false;
      }

      const initRes = await AGAdMob.initialize({
        testMode: ADMOB_REWARDED_ONLY_MODE ? false : pubSet.admobTestMode !== false,
      });
      const initialized = Boolean(initRes?.initialized);
      if (!initialized) {
        readyPromise = null;
      }
      return initialized;
    } catch {
      readyPromise = null;
      return false;
    }
  })();

  return readyPromise;
}

export async function notifyNaturalScreenTransition(
  pubSet: PublicSettings,
  suppressAds: boolean,
  transitionName = 'screen_transition'
): Promise<boolean> {
  if (ADMOB_REWARDED_ONLY_MODE) return false;
  const status = tickSmartAutoAdTimer(pubSet, { suppressAds });
  if (!isCapacitorNative()) return false;
  if (suppressAds) return false;
  if (
    pubSet.admobEnabled === false ||
    pubSet.admobInterstitialEnabled === false ||
    pubSet.admobAutoTimerEnabled === false
  ) {
    return false;
  }
  if (!status.due) return false;
  if (smartTimerInFlight || activeRewardedWatchPromise) return false;

  const cooldownMs = getSmartAutoTimerCooldownMs(status.intervalMs);
  if (
    smartTimerLastInterstitialEndMs > 0 &&
    Date.now() - smartTimerLastInterstitialEndMs < cooldownMs
  ) {
    return false;
  }

  smartTimerInFlight = true;
  try {
    const adUnitId = resolveAdMobUnitId(pubSet, 'interstitial');
    if (!adUnitId) {
      void trackAdMobEvent({
        eventType: 'failed',
        format: 'interstitial',
        placement: `auto_timer_${transitionName}`.slice(0, 48),
      });
      smartTimerLastInterstitialEndMs = Date.now();
      return false;
    }
    const ready = await ensureAdMobReady(pubSet);
    if (!ready) return false;
    await AGAdMob.loadInterstitial({ adUnitId });
    const showRes = await AGAdMob.showInterstitial();
    resetSmartAutoAdTimer(Date.now());
    return Boolean(showRes?.shown ?? true);
  } catch {
    void trackAdMobEvent({
      eventType: 'failed',
      format: 'interstitial',
      placement: `auto_timer_${transitionName}`.slice(0, 48),
    });
    smartTimerLastInterstitialEndMs = Date.now();
    return false;
  } finally {
    smartTimerInFlight = false;
    smartTimerLastTickMs = Date.now();
  }
}

export async function showInterstitialIfEligible(
  pubSet: PublicSettings,
  suppressAds: boolean
): Promise<boolean> {
  return notifyNaturalScreenTransition(pubSet, suppressAds, 'navigation');
}

const APP_OPEN_LAST_SHOWN_KEY = 'ag_app_open_last_shown_ms_v1';
let appOpenInFlight = false;
let appOpenLastShownMemoryMs = 0;

export function getAppOpenCooldownMs(pubSet?: Partial<PublicSettings>): number {
  const raw = Number(pubSet?.admobAppOpenCooldownMinutes ?? 10);
  const mins = Number.isFinite(raw) ? Math.max(1, Math.min(120, Math.floor(raw))) : 10;
  return mins * 60_000;
}

export async function showAppOpenIfEligible(
  pubSet: PublicSettings,
  suppressAds: boolean
): Promise<boolean> {
  if (ADMOB_REWARDED_ONLY_MODE) return false;
  if (!isCapacitorNative() || suppressAds) return false;
  if (pubSet.admobEnabled === false || !pubSet.admobAppOpenEnabled) return false;
  if (appOpenInFlight || smartTimerInFlight || activeRewardedWatchPromise) return false;

  const cooldownMs = getAppOpenCooldownMs(pubSet);
  let lastShown = appOpenLastShownMemoryMs;
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = Number(localStorage.getItem(APP_OPEN_LAST_SHOWN_KEY) || 0);
      if (Number.isFinite(stored) && stored > lastShown) lastShown = stored;
    }
  } catch {
    // ignore storage errors
  }
  if (lastShown > 0 && Date.now() - lastShown < cooldownMs) {
    return false;
  }

  const adUnitId = resolveAdMobUnitId(pubSet, 'app_open');
  if (!adUnitId) {
    void trackAdMobEvent({
      eventType: 'failed',
      format: 'app_open',
      placement: 'app_open_launch',
      errorMessage: 'Production App Open Ad Unit ID missing or uses test ID',
      isNoFill: false,
    });
    return false;
  }
  if (typeof AGAdMob.loadAppOpen !== 'function' || typeof AGAdMob.showAppOpen !== 'function') {
    return false;
  }

  appOpenInFlight = true;
  try {
    const ready = await ensureAdMobReady(pubSet);
    if (!ready) return false;
    const avail = typeof AGAdMob.isAppOpenAvailable === 'function'
      ? await AGAdMob.isAppOpenAvailable().catch(() => ({ available: false }))
      : { available: false };
    if (!avail?.available) {
      await AGAdMob.loadAppOpen({ adUnitId });
    }
    const res = await AGAdMob.showAppOpen();
    if (res?.shown) {
      const now = Date.now();
      appOpenLastShownMemoryMs = now;
      try {
        localStorage.setItem(APP_OPEN_LAST_SHOWN_KEY, String(now));
      } catch {
        // ignore
      }
      void AGAdMob.loadAppOpen({ adUnitId }).catch(() => {});
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    appOpenInFlight = false;
  }
}

const REWARD_API_TIMEOUT_MS = 12_000;
const PRELOAD_NO_FILL_COOLDOWN_MS = 30_000;
const PENDING_VERIFY_KEY_PREFIX = 'ag_admob_pending_verify_v1_';

let preloadNoFillCooldownUntilMs = 0;
let activeRewardedPreloadPromise: Promise<boolean> | null = null;

export interface VerifiedAdMobWatchResult {
  nonce: string;
  coinsApproved: number;
  verificationMethod: string;
  transactionId?: string;
}

export interface PendingAdMobVerification {
  nonce: string;
  signature: string;
  format: 'rewarded' | 'rewarded_interstitial';
  purpose: AdMobRewardPurpose;
  expectedCoins: number;
  watchedAtMs: number;
}

export class RewardVerificationDeferredError extends Error {
  public readonly nonce: string;
  public readonly expectedCoins: number;

  constructor(message: string, nonce: string, expectedCoins: number) {
    super(message);
    this.name = 'RewardVerificationDeferredError';
    this.nonce = nonce;
    this.expectedCoins = expectedCoins;
  }
}

export async function checkRewardedAdReady(): Promise<{
  ready: boolean;
  loading: boolean;
  loadTimeMs?: number;
  adUnitId?: string;
}> {
  if (!isCapacitorNative() || typeof AGAdMob.isRewardedReady !== 'function') {
    return { ready: false, loading: false };
  }
  try {
    const res = await AGAdMob.isRewardedReady();
    return {
      ready: Boolean(res?.ready),
      loading: Boolean(res?.loading),
      loadTimeMs: res?.loadTimeMs,
      adUnitId: res?.adUnitId,
    };
  } catch {
    return { ready: false, loading: false };
  }
}

export async function preloadRewardedAd(
  pubSet: PublicSettings,
  uid: string,
  format: 'rewarded' | 'rewarded_interstitial' = 'rewarded',
  options?: { force?: boolean }
): Promise<boolean> {
  if (!isCapacitorNative()) return false;
  if (pubSet.admobEnabled === false) return false;
  if (format === 'rewarded' && pubSet.admobRewardedEnabled === false) return false;
  if (format === 'rewarded_interstitial' && pubSet.admobRewardedInterstitialEnabled === false) {
    return false;
  }
  if (!options?.force && Date.now() < preloadNoFillCooldownUntilMs) {
    return false;
  }
  if (activeRewardedWatchPromise) return false;
  if (activeRewardedPreloadPromise) return activeRewardedPreloadPromise;

  const adUnitId = resolveAdMobUnitId(pubSet, format);
  if (!adUnitId) return false;

  activeRewardedPreloadPromise = (async () => {
    try {
      const ready = await ensureAdMobReady(pubSet);
      if (!ready) return false;

      if (format === 'rewarded') {
        const status = await checkRewardedAdReady();
        if (status.ready && (!status.adUnitId || status.adUnitId === adUnitId)) {
          return true;
        }
        await AGAdMob.loadRewarded({ adUnitId, userId: uid, customData: '' });
      } else {
        await AGAdMob.loadRewardedInterstitial({ adUnitId, userId: uid, customData: '' });
      }
      preloadNoFillCooldownUntilMs = 0;
      return true;
    } catch (err) {
      const raw = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      if (
        raw.includes('no fill') ||
        raw.includes('publisher data not found') ||
        raw.includes('code=3')
      ) {
        preloadNoFillCooldownUntilMs = Date.now() + PRELOAD_NO_FILL_COOLDOWN_MS;
      }
      return false;
    } finally {
      activeRewardedPreloadPromise = null;
    }
  })();

  return activeRewardedPreloadPromise;
}

function getPendingVerifyStorageKey(uid: string): string {
  return `${PENDING_VERIFY_KEY_PREFIX}${uid}`;
}

export function readPendingAdMobVerifications(uid: string): PendingAdMobVerification[] {
  if (!uid || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getPendingVerifyStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const maxAgeMs = 24 * 60 * 60 * 1000;
    const now = Date.now();
    return parsed.filter(
      (item): item is PendingAdMobVerification =>
        Boolean(
          item &&
            typeof item.nonce === 'string' &&
            typeof item.signature === 'string' &&
            (item.format === 'rewarded' || item.format === 'rewarded_interstitial') &&
            typeof item.watchedAtMs === 'number' &&
            now - item.watchedAtMs < maxAgeMs
        )
    );
  } catch {
    return [];
  }
}

export function savePendingAdMobVerification(
  uid: string,
  item: PendingAdMobVerification
): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    const existing = readPendingAdMobVerifications(uid).filter((x) => x.nonce !== item.nonce);
    existing.push(item);
    localStorage.setItem(getPendingVerifyStorageKey(uid), JSON.stringify(existing.slice(-10)));
  } catch {
    // ignore storage errors
  }
}

export function clearPendingAdMobVerification(uid: string, nonce: string): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    const next = readPendingAdMobVerifications(uid).filter((x) => x.nonce !== nonce);
    if (next.length === 0) {
      localStorage.removeItem(getPendingVerifyStorageKey(uid));
    } else {
      localStorage.setItem(getPendingVerifyStorageKey(uid), JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
}

function isTransientVerifyFailure(err: unknown, status?: number): boolean {
  if (typeof status === 'number' && (status === 408 || status === 429 || status >= 500)) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('temporarily unavailable') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed')
  );
}

export async function retryPendingAdMobVerifications(
  uid: string
): Promise<VerifiedAdMobWatchResult[]> {
  const pending = readPendingAdMobVerifications(uid);
  if (pending.length === 0) return [];
  const resolved: VerifiedAdMobWatchResult[] = [];
  for (const item of pending) {
    try {
      const verified = await verifyAdMobRewardClaim({
        nonce: item.nonce,
        signature: item.signature,
        format: item.format,
        nativeRewarded: true,
        purpose: item.purpose,
      });
      clearPendingAdMobVerification(uid, item.nonce);
      resolved.push({
        nonce: item.nonce,
        coinsApproved: verified.coinsApproved || item.expectedCoins,
        verificationMethod: verified.verificationMethod,
        transactionId: verified.transactionId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (
        msg.includes('already claimed') ||
        msg.includes('already used') ||
        msg.includes('expired') ||
        msg.includes('invalid') ||
        msg.includes('mismatch')
      ) {
        clearPendingAdMobVerification(uid, item.nonce);
      }
      // Keep transient failures for the next reconnect/retry cycle
    }
  }
  return resolved;
}

let activeRewardedWatchPromise: Promise<VerifiedAdMobWatchResult> | null = null;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = REWARD_API_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function postRewardApiJson<T extends { error?: string }>(
  endpoint: string,
  payload: Record<string, unknown>,
  signInPrompt: string
): Promise<{ status: number; ok: boolean; data: T | null }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error(signInPrompt);
  }

  let token = await user.getIdToken();
  const makeRequest = (authToken: string) =>
    fetchWithTimeout(resolveApiUrl(endpoint), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

  let resp: Response;
  try {
    resp = await makeRequest(token);
  } catch {
    // One transient network/timeout retry
    resp = await makeRequest(token);
  }

  if (resp.status === 401) {
    token = await user.getIdToken(true);
    resp = await makeRequest(token);
  } else if (resp.status === 502 || resp.status === 503 || resp.status === 504) {
    await new Promise((resolve) => globalThis.setTimeout(resolve, 600));
    resp = await makeRequest(token);
  }

  const data = await safeParseJsonResponse<T>(resp);
  return { status: resp.status, ok: resp.ok, data };
}

export async function prepareAdMobRewardSession(
  format: 'rewarded' | 'rewarded_interstitial',
  expectedCoins: number,
  purpose: AdMobRewardPurpose = 'watch_and_earn'
): Promise<{
  nonce: string;
  signature: string;
  customData: string;
  expectedCoins: number;
  purpose: AdMobRewardPurpose;
}> {
  const { ok, status, data } = await postRewardApiJson<{
    nonce?: string;
    signature?: string;
    customData?: string;
    expectedCoins?: number;
    purpose?: AdMobRewardPurpose;
    error?: string;
  }>(
    '/api/admob/reward/session',
    { format, expectedCoins, purpose },
    'Please sign in first to watch a rewarded ad.'
  );

  if (!ok || !data?.nonce || !data?.signature || !data?.customData) {
    if (!data && status >= 500) {
      throw new Error('Reward server is temporarily unavailable. Please try again shortly.');
    }
    if (!data && status === 404) {
      throw new Error('Reward session service unreachable (404). Please update AG BATTLE or retry.');
    }
    throw new Error(data?.error || 'Could not initialize ad reward session.');
  }

  return {
    nonce: data.nonce,
    signature: data.signature,
    customData: data.customData,
    expectedCoins: data.expectedCoins ?? expectedCoins,
    purpose: data.purpose || purpose,
  };
}

export async function verifyAdMobRewardClaim(input: {
  nonce: string;
  signature: string;
  format: 'rewarded' | 'rewarded_interstitial';
  nativeRewarded: boolean;
  purpose?: AdMobRewardPurpose;
}): Promise<{
  verified: boolean;
  coinsApproved: number;
  verificationMethod: string;
  transactionId?: string;
  purpose?: AdMobRewardPurpose;
}> {
  const { ok, status, data } = await postRewardApiJson<{
    verified?: boolean;
    coinsApproved?: number;
    verificationMethod?: string;
    transactionId?: string;
    purpose?: AdMobRewardPurpose;
    error?: string;
  }>(
    '/api/admob/reward/verify',
    {
      ...input,
      isNativeAndroid: isCapacitorNative(),
    },
    'Sign in required to verify ad reward.'
  );

  if (!ok || !data?.verified) {
    if (!data && status >= 500) {
      throw new Error('Reward verification service temporarily unavailable. Please retry.');
    }
    throw new Error(data?.error || 'Ad reward verification failed.');
  }

  return {
    verified: true,
    coinsApproved: data.coinsApproved ?? 0,
    verificationMethod: data.verificationMethod || 'native_signed_session',
    transactionId: data.transactionId,
    purpose: data.purpose,
  };
}

export async function watchVerifiedAdMobRewardedAd(
  pubSet: PublicSettings,
  uid: string,
  format: 'rewarded' | 'rewarded_interstitial',
  expectedCoins: number
): Promise<VerifiedAdMobWatchResult> {
  if (activeRewardedWatchPromise) {
    return activeRewardedWatchPromise;
  }

  const run = async (): Promise<VerifiedAdMobWatchResult> => {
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
      void trackAdMobEvent({
        eventType: 'failed',
        format,
        placement: 'watch_and_earn',
      });
      throw new Error(
        `Production ${
          format === 'rewarded_interstitial' ? 'Rewarded Interstitial' : 'Rewarded Video'
        } Ad Unit ID is not configured yet in Admin → AdMob Control.`
      );
    }

    const ready = await ensureAdMobReady(pubSet);
    if (!ready) {
      void trackAdMobEvent({
        eventType: 'failed',
        format,
        placement: 'watch_and_earn',
      });
      throw new Error('AdMob SDK is not ready or consent was declined.');
    }

    const session = await prepareAdMobRewardSession(format, expectedCoins, 'watch_and_earn');

    let showResult: { rewarded: boolean; type?: string; amount?: number };
    try {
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
    } catch (err) {
      void trackAdMobEvent({
        eventType: 'failed',
        format,
        placement: 'watch_and_earn',
      });
      throw err;
    }

    if (!showResult.rewarded) {
      throw new Error('Ad closed before completion. Watch the full ad to earn AG Coins.');
    }

    try {
      const verified = await verifyAdMobRewardClaim({
        nonce: session.nonce,
        signature: session.signature,
        format,
        nativeRewarded: true,
        purpose: 'watch_and_earn',
      });

      return {
        nonce: session.nonce,
        coinsApproved: verified.coinsApproved,
        verificationMethod: verified.verificationMethod,
        transactionId: verified.transactionId,
      };
    } catch (err) {
      if (isTransientVerifyFailure(err)) {
        savePendingAdMobVerification(uid, {
          nonce: session.nonce,
          signature: session.signature,
          format,
          purpose: 'watch_and_earn',
          expectedCoins: session.expectedCoins ?? expectedCoins,
          watchedAtMs: Date.now(),
        });
        throw new RewardVerificationDeferredError(
          'Reward verification is temporarily pending. Your completed ad is saved and will verify automatically when the reward server reconnects.',
          session.nonce,
          session.expectedCoins ?? expectedCoins
        );
      }
      throw err;
    }
  };

  activeRewardedWatchPromise = run().finally(() => {
    activeRewardedWatchPromise = null;
    smartTimerLastInterstitialEndMs = Date.now();
  });

  return activeRewardedWatchPromise;
}

export async function watchJoinAdMobRewardedAd(
  pubSet: PublicSettings,
  uid: string,
  purpose: 'watch_and_join_free' | 'watch_and_join_paid'
): Promise<{ nonce: string; coinsApproved: number; verificationMethod: string }> {
  if (activeRewardedWatchPromise) {
    return activeRewardedWatchPromise;
  }

  const run = async () => {
    if (!isCapacitorNative()) {
      throw new Error(
        'Google AdMob Rewarded Ads play inside the official AG BATTLE Android app.'
      );
    }
    if (pubSet.admobEnabled === false || pubSet.admobRewardedEnabled === false) {
      throw new Error('Rewarded ads are currently unavailable.');
    }
    if (pubSet.admobWatchJoinEnabled === false) {
      throw new Error('Watch & Join ads are currently disabled.');
    }
    if (purpose === 'watch_and_join_free' && pubSet.admobWatchJoinFreeEnabled === false) {
      throw new Error('Watch & Join ads for free matches are currently disabled.');
    }
    if (purpose === 'watch_and_join_paid' && pubSet.admobWatchJoinPaidEnabled === false) {
      throw new Error('Watch & Join ads for paid matches are currently disabled.');
    }

    const adUnitId = resolveAdMobUnitId(pubSet, 'rewarded');
    if (!adUnitId) {
      void trackAdMobEvent({
        eventType: 'failed',
        format: 'rewarded',
        placement: purpose,
      });
      throw new Error(
        'Rewarded Ad Unit ID is not configured yet. You can continue without watching an ad.'
      );
    }

    const ready = await ensureAdMobReady(pubSet);
    if (!ready) {
      void trackAdMobEvent({
        eventType: 'failed',
        format: 'rewarded',
        placement: purpose,
      });
      throw new Error('AdMob SDK is unavailable right now. Please retry or continue without ad.');
    }

    let session: {
      nonce: string;
      signature: string;
      customData: string;
      expectedCoins: number;
      purpose: AdMobRewardPurpose;
    } | null = null;
    try {
      session = await prepareAdMobRewardSession('rewarded', 0, purpose);
    } catch {
      // Watch & Join awards 0 coins — never block the real Google AdMob Rewarded Ad
      // if the reward session endpoint is temporarily unreachable.
      session = null;
    }

    let showResult: { rewarded: boolean; type?: string; amount?: number };
    try {
      await AGAdMob.loadRewarded({
        adUnitId,
        userId: uid,
        customData: session?.customData || '',
      });
      showResult = await AGAdMob.showRewarded();
    } catch (err) {
      void trackAdMobEvent({
        eventType: 'failed',
        format: 'rewarded',
        placement: purpose,
      });
      throw err;
    }

    if (!showResult.rewarded) {
      throw new Error(
        'Ad closed before completion. Watch the full ad to continue, or select Continue Without Ad.'
      );
    }

    if (session) {
      try {
        const verified = await verifyAdMobRewardClaim({
          nonce: session.nonce,
          signature: session.signature,
          format: 'rewarded',
          nativeRewarded: true,
          purpose,
        });

        return {
          nonce: session.nonce,
          coinsApproved: verified.coinsApproved,
          verificationMethod: verified.verificationMethod,
        };
      } catch {
        // Player already completed the native Google AdMob Rewarded Ad for 0 coins.
        // Do not block registration if server verification is temporarily unreachable.
      }
    }

    void trackAdMobEvent({
      eventType: 'rewarded',
      format: 'rewarded',
      placement: purpose,
      coins: 0,
    });

    return {
      nonce: session?.nonce || `native_${Date.now()}`,
      coinsApproved: 0,
      verificationMethod: 'native_rewarded_direct',
    };
  };

  activeRewardedWatchPromise = run().finally(() => {
    activeRewardedWatchPromise = null;
    smartTimerLastInterstitialEndMs = Date.now();
  });

  return activeRewardedWatchPromise;
}

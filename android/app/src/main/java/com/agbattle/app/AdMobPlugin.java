package com.agbattle.app;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.RatingBar;
import android.widget.TextView;

import androidx.annotation.NonNull;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdListener;
import com.google.android.gms.ads.AdLoader;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.RequestConfiguration;
import com.google.android.gms.ads.appopen.AppOpenAd;
import com.google.android.gms.ads.interstitial.InterstitialAd;
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback;
import com.google.android.gms.ads.nativead.AdChoicesView;
import com.google.android.gms.ads.nativead.MediaView;
import com.google.android.gms.ads.nativead.NativeAd;
import com.google.android.gms.ads.nativead.NativeAdOptions;
import com.google.android.gms.ads.nativead.NativeAdView;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import com.google.android.gms.ads.rewarded.ServerSideVerificationOptions;
import com.google.android.gms.ads.rewardedinterstitial.RewardedInterstitialAd;
import com.google.android.gms.ads.rewardedinterstitial.RewardedInterstitialAdLoadCallback;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;

import org.json.JSONException;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native Google Mobile Ads SDK + UMP Consent SDK Capacitor bridge for AG BATTLE.
 * Supports Banner, Interstitial, Rewarded, Rewarded Interstitial, Native, and App Promotion ads.
 */
@CapacitorPlugin(name = "AGAdMob")
public class AdMobPlugin extends Plugin {
    private static final String TAG = "AGAdMob";
    private static final long RETRY_DELAY_MS = 3000L;
    private static final long REWARDED_MAX_AGE_MS = 3600_000L; // 1 hour Google AdMob expiration
    private static final long NO_FILL_PRELOAD_COOLDOWN_MS = 30_000L;
    private static final int MAX_REWARDED_TRANSIENT_RETRIES = 2;
    private static final String DEFAULT_REWARDED_AD_UNIT_ID = "ca-app-pub-1024293863647092/2458044195";

    private boolean sdkInitialized = false;
    private boolean sdkTestMode = true;
    private AdView bannerAdView = null;
    private AppOpenAd appOpenAd = null;
    private long appOpenLoadTimeMs = 0L;
    private final AtomicBoolean appOpenLoading = new AtomicBoolean(false);
    private boolean isShowingAppOpenAd = false;
    private InterstitialAd interstitialAd = null;
    private RewardedAd rewardedAd = null;
    private long rewardedLoadTimeMs = 0L;
    private long rewardedLastNoFillMs = 0L;
    private RewardedInterstitialAd rewardedInterstitialAd = null;
    private String lastRewardedUnitId = "";
    private String lastRewardedUserId = "";
    private String lastRewardedCustomData = "";
    private final AtomicBoolean rewardedLoading = new AtomicBoolean(false);
    private final AtomicBoolean rewardedInterstitialLoading = new AtomicBoolean(false);
    private final Map<String, NativeSlotHolder> nativeSlots = new HashMap<>();
    private final Map<String, Integer> nativeLoadTokens = new HashMap<>();
    private final Handler retryHandler = new Handler(Looper.getMainLooper());

    private static class NativeSlotHolder {
        NativeAd nativeAd;
        NativeAdView adView;
        int measuredHeightDp;
    }

    private int bumpNativeLoadToken(String adId) {
        Integer prev = nativeLoadTokens.get(adId);
        int next = (prev == null ? 0 : prev) + 1;
        nativeLoadTokens.put(adId, next);
        return next;
    }

    private int getNativeLoadToken(String adId) {
        Integer val = nativeLoadTokens.get(adId);
        return val == null ? 0 : val;
    }

    private Activity requireActivitySafe(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("Activity unavailable.");
            return null;
        }
        return activity;
    }

    private static boolean isSampleTestAdId(String id) {
        return id != null && id.contains("3940256099942544");
    }

    private boolean isTransientLoadError(LoadAdError error) {
        int code = error.getCode();
        return code == AdRequest.ERROR_CODE_INTERNAL_ERROR
                || code == AdRequest.ERROR_CODE_NETWORK_ERROR;
    }

    private boolean isNoFillLoadError(LoadAdError error) {
        return error.getCode() == AdRequest.ERROR_CODE_NO_FILL;
    }

    private void emitAdFailed(String format, String adUnitId, LoadAdError error) {
        JSObject ev = new JSObject();
        ev.put("format", format);
        ev.put("adUnitId", adUnitId);
        ev.put("code", error.getCode());
        ev.put("message", error.getMessage());
        ev.put("isNoFill", isNoFillLoadError(error));
        notifyListeners("adMobFailed", ev);
    }

    private void emitAdLoaded(String format, String adUnitId) {
        JSObject ev = new JSObject();
        ev.put("format", format);
        ev.put("adUnitId", adUnitId);
        notifyListeners("adMobLoaded", ev);
    }

    private String formatAdError(LoadAdError error) {
        return error.getMessage() + " [code=" + error.getCode() + ", domain=" + error.getDomain() + "]";
    }

    private AdRequest buildAdRequest() {
        return new AdRequest.Builder().build();
    }

    @PluginMethod
    public void requestConsentInfo(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;

        boolean tagUnderAge = call.getBoolean("tagForUnderAgeOfConsent", false);
        ConsentRequestParameters params = new ConsentRequestParameters.Builder()
                .setTagForUnderAgeOfConsent(tagUnderAge)
                .build();

        activity.runOnUiThread(() -> {
            ConsentInformation consentInfo = UserMessagingPlatform.getConsentInformation(activity);
            consentInfo.requestConsentInfoUpdate(
                    activity,
                    params,
                    () -> UserMessagingPlatform.loadAndShowConsentFormIfRequired(
                            activity,
                            loadAndShowError -> {
                                JSObject res = new JSObject();
                                res.put("canRequestAds", consentInfo.canRequestAds());
                                res.put("consentStatus", consentInfo.getConsentStatus());
                                res.put(
                                        "privacyOptionsRequired",
                                        consentInfo.getPrivacyOptionsRequirementStatus()
                                                == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED
                                );
                                if (loadAndShowError != null) {
                                    res.put("formError", loadAndShowError.getMessage());
                                }
                                call.resolve(res);
                            }
                    ),
                    requestError -> {
                        JSObject res = new JSObject();
                        res.put("canRequestAds", consentInfo.canRequestAds());
                        res.put("consentStatus", consentInfo.getConsentStatus());
                        res.put("privacyOptionsRequired", false);
                        res.put("error", requestError.getMessage());
                        call.resolve(res);
                    }
            );
        });
    }

    @PluginMethod
    public void showPrivacyOptionsForm(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;

        activity.runOnUiThread(() ->
                UserMessagingPlatform.showPrivacyOptionsForm(
                        activity,
                        formError -> {
                            if (formError != null) {
                                call.reject(formError.getMessage());
                            } else {
                                JSObject res = new JSObject();
                                res.put("shown", true);
                                call.resolve(res);
                            }
                        }
                )
        );
    }

    @PluginMethod
    public void initialize(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;

        boolean requestedTestMode = call.getBoolean("testMode", true);
        boolean isReleaseBuild = !BuildConfig.DEBUG;
        // Release APKs only allow test ads when Admin explicitly toggles Test Ad Mode ON;
        // in production mode, strictly clear all test device IDs.
        boolean effectiveTestMode = requestedTestMode;
        sdkTestMode = effectiveTestMode;

        List<String> testDeviceIds = new ArrayList<>();
        if (effectiveTestMode) {
            if (!isReleaseBuild) {
                testDeviceIds.add(AdRequest.DEVICE_ID_EMULATOR);
            }
            JSArray deviceIdsArr = call.getArray("testDeviceIds");
            if (deviceIdsArr != null) {
                for (int i = 0; i < deviceIdsArr.length(); i++) {
                    try {
                        String id = deviceIdsArr.getString(i);
                        if (id != null && !id.trim().isEmpty()) {
                            testDeviceIds.add(id.trim());
                        }
                    } catch (JSONException ignored) {
                    }
                }
            }
        } else {
            testDeviceIds = Collections.emptyList();
        }

        final List<String> finalTestDeviceIds = testDeviceIds;
        activity.runOnUiThread(() -> {
            RequestConfiguration rc = new RequestConfiguration.Builder()
                    .setTestDeviceIds(finalTestDeviceIds)
                    .build();
            MobileAds.setRequestConfiguration(rc);

            if (sdkInitialized) {
                JSObject res = new JSObject();
                res.put("initialized", true);
                res.put("testMode", effectiveTestMode);
                call.resolve(res);
                return;
            }

            MobileAds.initialize(activity.getApplicationContext(), initializationStatus -> {
                sdkInitialized = true;
                JSObject res = new JSObject();
                res.put("initialized", true);
                res.put("testMode", effectiveTestMode);
                call.resolve(res);
            });
        });
    }

    @PluginMethod
    public void showBanner(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;

        String adUnitId = call.getString("adUnitId");
        if (adUnitId == null || adUnitId.trim().isEmpty()) {
            call.reject("Missing banner adUnitId.");
            return;
        }
        String trimmedUnitId = adUnitId.trim();
        if (!sdkTestMode && isSampleTestAdId(trimmedUnitId)) {
            call.reject("Sample Google test banner Ad Unit ID blocked in production mode.");
            return;
        }
        String position = call.getString("position", "bottom");
        int marginDp = Math.max(0, Math.min(200, call.getInt("marginDp", 64)));

        activity.runOnUiThread(() -> {
            ViewGroup contentRoot = activity.findViewById(android.R.id.content);
            if (contentRoot == null) {
                call.reject("Content view unavailable.");
                return;
            }

            if (bannerAdView != null) {
                ViewGroup parent = (ViewGroup) bannerAdView.getParent();
                if (parent != null) parent.removeView(bannerAdView);
                bannerAdView.destroy();
                bannerAdView = null;
            }

            DisplayMetrics dm = activity.getResources().getDisplayMetrics();
            int innerWidthPx = contentRoot.getWidth() - contentRoot.getPaddingLeft() - contentRoot.getPaddingRight();
            int widthPx = innerWidthPx > 0 ? innerWidthPx : dm.widthPixels;
            int widthDp = Math.max(320, Math.round(widthPx / dm.density));
            AdSize adSize = AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(activity, widthDp);

            AdView adView = new AdView(activity);
            adView.setAdUnitId(adUnitId.trim());
            adView.setAdSize(adSize);

            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
            );
            boolean isTop = "top".equalsIgnoreCase(position);
            lp.gravity = (isTop ? Gravity.TOP : Gravity.BOTTOM) | Gravity.CENTER_HORIZONTAL;
            int marginPx = Math.round(marginDp * dm.density);
            if (isTop) {
                lp.topMargin = marginPx;
            } else {
                lp.bottomMargin = marginPx;
            }

            adView.setAdListener(new AdListener() {
                @Override
                public void onAdLoaded() {
                    JSObject ev = new JSObject();
                    ev.put("format", "banner");
                    ev.put("adUnitId", adUnitId);
                    ev.put("heightDp", adSize.getHeight());
                    notifyListeners("adMobLoaded", ev);
                }

                @Override
                public void onAdFailedToLoad(@NonNull LoadAdError error) {
                    emitAdFailed("banner", trimmedUnitId, error);
                }

                @Override
                public void onAdImpression() {
                    JSObject ev = new JSObject();
                    ev.put("format", "banner");
                    ev.put("adUnitId", adUnitId);
                    notifyListeners("adMobImpression", ev);
                }

                @Override
                public void onAdClicked() {
                    JSObject ev = new JSObject();
                    ev.put("format", "banner");
                    ev.put("adUnitId", adUnitId);
                    notifyListeners("adMobClicked", ev);
                }
            });

            bannerAdView = adView;
            adView.setElevation(12 * dm.density);
            contentRoot.addView(adView, lp);
            adView.bringToFront();
            adView.loadAd(buildAdRequest());

            JSObject res = new JSObject();
            res.put("shown", true);
            res.put("heightDp", adSize.getHeight());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void hideBanner(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            if (bannerAdView != null) {
                bannerAdView.setVisibility(View.GONE);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void removeBanner(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            if (bannerAdView != null) {
                ViewGroup parent = (ViewGroup) bannerAdView.getParent();
                if (parent != null) parent.removeView(bannerAdView);
                bannerAdView.destroy();
                bannerAdView = null;
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void loadInterstitial(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;
        String adUnitId = call.getString("adUnitId");
        if (adUnitId == null || adUnitId.trim().isEmpty()) {
            call.reject("Missing interstitial adUnitId.");
            return;
        }
        String trimmedUnitId = adUnitId.trim();
        if (!sdkTestMode && isSampleTestAdId(trimmedUnitId)) {
            call.reject("Sample Google test interstitial Ad Unit ID blocked in production mode.");
            return;
        }
        loadInterstitialInternal(activity, trimmedUnitId, call, 0);
    }

    private void loadInterstitialInternal(Activity activity, String adUnitId, PluginCall call, int attempt) {
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) {
                call.reject("Activity destroyed during interstitial load.");
                return;
            }
            InterstitialAd.load(
                    activity,
                    adUnitId,
                    buildAdRequest(),
                    new InterstitialAdLoadCallback() {
                        @Override
                        public void onAdLoaded(@NonNull InterstitialAd ad) {
                            interstitialAd = ad;
                            emitAdLoaded("interstitial", adUnitId);
                            JSObject res = new JSObject();
                            res.put("loaded", true);
                            call.resolve(res);
                        }

                        @Override
                        public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                            interstitialAd = null;
                            Log.w(TAG, "Interstitial failed (attempt " + attempt + "): " + formatAdError(loadAdError));
                            if (attempt == 0 && isTransientLoadError(loadAdError) && !activity.isFinishing() && !activity.isDestroyed()) {
                                retryHandler.postDelayed(() -> loadInterstitialInternal(activity, adUnitId, call, 1), RETRY_DELAY_MS);
                                return;
                            }
                            emitAdFailed("interstitial", adUnitId, loadAdError);
                            call.reject(formatAdError(loadAdError));
                        }
                    }
            );
        });
    }

    @PluginMethod
    public void showInterstitial(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;

        activity.runOnUiThread(() -> {
            if (interstitialAd == null) {
                call.reject("Interstitial ad not loaded.");
                return;
            }
            InterstitialAd ad = interstitialAd;
            interstitialAd = null;
            ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                @Override
                public void onAdDismissedFullScreenContent() {
                    JSObject res = new JSObject();
                    res.put("shown", true);
                    res.put("dismissed", true);
                    call.resolve(res);
                }

                @Override
                public void onAdFailedToShowFullScreenContent(@NonNull AdError adError) {
                    call.reject(adError.getMessage());
                }

                @Override
                public void onAdImpression() {
                    JSObject ev = new JSObject();
                    ev.put("format", "interstitial");
                    notifyListeners("adMobImpression", ev);
                }

                @Override
                public void onAdClicked() {
                    JSObject ev = new JSObject();
                    ev.put("format", "interstitial");
                    notifyListeners("adMobClicked", ev);
                }
            });
            ad.show(activity);
        });
    }

    private boolean isRewardedReadyInternal() {
        if (rewardedAd == null) {
            return false;
        }
        if (rewardedLoadTimeMs <= 0L || (System.currentTimeMillis() - rewardedLoadTimeMs) >= REWARDED_MAX_AGE_MS) {
            rewardedAd = null;
            rewardedLoadTimeMs = 0L;
            return false;
        }
        return true;
    }

    @PluginMethod
    public void isRewardedReady(PluginCall call) {
        boolean ready = isRewardedReadyInternal();
        JSObject res = new JSObject();
        res.put("ready", ready);
        res.put("loading", rewardedLoading.get());
        res.put("loadTimeMs", rewardedLoadTimeMs);
        res.put("adUnitId", lastRewardedUnitId);
        call.resolve(res);
    }

    @PluginMethod
    public void loadRewarded(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;
        String adUnitId = call.getString("adUnitId");
        String trimmedUnitId = adUnitId == null ? "" : adUnitId.trim();
        if (!sdkTestMode && (trimmedUnitId.isEmpty() || isSampleTestAdId(trimmedUnitId))) {
            trimmedUnitId = DEFAULT_REWARDED_AD_UNIT_ID;
        }
        if (trimmedUnitId.isEmpty()) {
            call.reject("Missing rewarded adUnitId.");
            return;
        }
        String userId = call.getString("userId", "");
        String customData = call.getString("customData", "");
        String safeUserId = userId != null ? userId : "";
        String safeCustomData = customData != null ? customData : "";
        final String finalUnitId = trimmedUnitId;

        if (isRewardedReadyInternal() && finalUnitId.equals(lastRewardedUnitId)) {
            activity.runOnUiThread(() -> {
                if (isRewardedReadyInternal()) {
                    if (!safeUserId.isEmpty()) {
                        ServerSideVerificationOptions.Builder ssv = new ServerSideVerificationOptions.Builder()
                                .setUserId(safeUserId);
                        if (!safeCustomData.isEmpty()) {
                            ssv.setCustomData(safeCustomData);
                        }
                        rewardedAd.setServerSideVerificationOptions(ssv.build());
                    }
                    lastRewardedUserId = safeUserId;
                    lastRewardedCustomData = safeCustomData;
                    JSObject res = new JSObject();
                    res.put("loaded", true);
                    res.put("cached", true);
                    res.put("ready", true);
                    call.resolve(res);
                    return;
                }
                if (!rewardedLoading.compareAndSet(false, true)) {
                    call.reject("Rewarded ad is already loading.");
                    return;
                }
                lastRewardedUnitId = finalUnitId;
                lastRewardedUserId = safeUserId;
                lastRewardedCustomData = safeCustomData;
                loadRewardedInternal(activity, finalUnitId, safeUserId, safeCustomData, call, 0);
            });
            return;
        }

        if (!rewardedLoading.compareAndSet(false, true)) {
            call.reject("Rewarded ad is already loading.");
            return;
        }
        lastRewardedUnitId = finalUnitId;
        lastRewardedUserId = safeUserId;
        lastRewardedCustomData = safeCustomData;
        loadRewardedInternal(activity, finalUnitId, safeUserId, safeCustomData, call, 0);
    }

    private void loadRewardedInternal(
            Activity activity,
            String adUnitId,
            String userId,
            String customData,
            PluginCall call,
            int attempt
    ) {
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) {
                rewardedLoading.set(false);
                call.reject("Activity destroyed during rewarded load.");
                return;
            }
            RewardedAd.load(
                    activity,
                    adUnitId,
                    buildAdRequest(),
                    new RewardedAdLoadCallback() {
                        @Override
                        public void onAdLoaded(@NonNull RewardedAd ad) {
                            rewardedLoading.set(false);
                            if (userId != null && !userId.isEmpty()) {
                                ServerSideVerificationOptions.Builder ssv = new ServerSideVerificationOptions.Builder()
                                        .setUserId(userId);
                                if (customData != null && !customData.isEmpty()) {
                                    ssv.setCustomData(customData);
                                }
                                ad.setServerSideVerificationOptions(ssv.build());
                            }
                            rewardedAd = ad;
                            rewardedLoadTimeMs = System.currentTimeMillis();
                            rewardedLastNoFillMs = 0L;
                            emitAdLoaded("rewarded", adUnitId);
                            JSObject res = new JSObject();
                            res.put("loaded", true);
                            res.put("ready", true);
                            res.put("loadTimeMs", rewardedLoadTimeMs);
                            call.resolve(res);
                        }

                        @Override
                        public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                            rewardedAd = null;
                            rewardedLoadTimeMs = 0L;
                            Log.w(TAG, "Rewarded failed (attempt " + attempt + "): " + formatAdError(loadAdError));
                            if (attempt < MAX_REWARDED_TRANSIENT_RETRIES
                                    && isTransientLoadError(loadAdError)
                                    && !activity.isFinishing()
                                    && !activity.isDestroyed()) {
                                long backoffMs = RETRY_DELAY_MS * (1L << attempt);
                                retryHandler.postDelayed(() -> loadRewardedInternal(activity, adUnitId, userId, customData, call, attempt + 1), backoffMs);
                                return;
                            }
                            if (isNoFillLoadError(loadAdError)) {
                                rewardedLastNoFillMs = System.currentTimeMillis();
                            }
                            rewardedLoading.set(false);
                            emitAdFailed("rewarded", adUnitId, loadAdError);
                            call.reject(formatAdError(loadAdError));
                        }
                    }
            );
        });
    }

    private void preloadNextRewardedAd(Activity activity) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            return;
        }
        String unitId = lastRewardedUnitId != null ? lastRewardedUnitId.trim() : "";
        if (unitId.isEmpty() || (!sdkTestMode && isSampleTestAdId(unitId))) {
            return;
        }
        if (rewardedLastNoFillMs > 0L && (System.currentTimeMillis() - rewardedLastNoFillMs) < NO_FILL_PRELOAD_COOLDOWN_MS) {
            return;
        }
        if (isRewardedReadyInternal() || !rewardedLoading.compareAndSet(false, true)) {
            return;
        }
        final String ssvUserId = lastRewardedUserId;
        final String ssvCustomData = lastRewardedCustomData;
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) {
                rewardedLoading.set(false);
                return;
            }
            RewardedAd.load(
                    activity,
                    unitId,
                    buildAdRequest(),
                    new RewardedAdLoadCallback() {
                        @Override
                        public void onAdLoaded(@NonNull RewardedAd ad) {
                            rewardedLoading.set(false);
                            if (ssvUserId != null && !ssvUserId.isEmpty()) {
                                ServerSideVerificationOptions.Builder ssv = new ServerSideVerificationOptions.Builder()
                                        .setUserId(ssvUserId);
                                if (ssvCustomData != null && !ssvCustomData.isEmpty()) {
                                    ssv.setCustomData(ssvCustomData);
                                }
                                ad.setServerSideVerificationOptions(ssv.build());
                            }
                            rewardedAd = ad;
                            rewardedLoadTimeMs = System.currentTimeMillis();
                            rewardedLastNoFillMs = 0L;
                            emitAdLoaded("rewarded", unitId);
                        }

                        @Override
                        public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                            rewardedAd = null;
                            rewardedLoadTimeMs = 0L;
                            if (isNoFillLoadError(loadAdError)) {
                                rewardedLastNoFillMs = System.currentTimeMillis();
                            }
                            rewardedLoading.set(false);
                            Log.w(TAG, "Rewarded preload failed: " + formatAdError(loadAdError));
                            emitAdFailed("rewarded", unitId, loadAdError);
                        }
                    }
            );
        });
    }

    @PluginMethod
    public void showRewarded(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;

        activity.runOnUiThread(() -> {
            if (!isRewardedReadyInternal()) {
                call.reject("Rewarded ad not loaded or expired. Please try again.");
                return;
            }
            RewardedAd ad = rewardedAd;
            rewardedAd = null;
            rewardedLoadTimeMs = 0L;

            final boolean[] earned = {false};
            final String[] rewardType = {"coins"};
            final int[] rewardAmount = {0};

            ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                @Override
                public void onAdShowedFullScreenContent() {
                    JSObject ev = new JSObject();
                    ev.put("format", "rewarded");
                    notifyListeners("adMobOpened", ev);
                }

                @Override
                public void onAdDismissedFullScreenContent() {
                    JSObject closedEv = new JSObject();
                    closedEv.put("format", "rewarded");
                    closedEv.put("rewarded", earned[0]);
                    notifyListeners("adMobClosed", closedEv);
                    preloadNextRewardedAd(activity);
                    JSObject res = new JSObject();
                    res.put("rewarded", earned[0]);
                    res.put("type", rewardType[0]);
                    res.put("amount", rewardAmount[0]);
                    call.resolve(res);
                }

                @Override
                public void onAdFailedToShowFullScreenContent(@NonNull AdError adError) {
                    preloadNextRewardedAd(activity);
                    call.reject(adError.getMessage());
                }

                @Override
                public void onAdImpression() {
                    JSObject ev = new JSObject();
                    ev.put("format", "rewarded");
                    notifyListeners("adMobImpression", ev);
                }

                @Override
                public void onAdClicked() {
                    JSObject ev = new JSObject();
                    ev.put("format", "rewarded");
                    notifyListeners("adMobClicked", ev);
                }
            });

            ad.show(activity, rewardItem -> {
                earned[0] = true;
                rewardType[0] = rewardItem.getType();
                rewardAmount[0] = rewardItem.getAmount();
                JSObject rewardEv = new JSObject();
                rewardEv.put("format", "rewarded");
                rewardEv.put("type", rewardType[0]);
                rewardEv.put("amount", rewardAmount[0]);
                notifyListeners("adMobRewardEarned", rewardEv);
            });
        });
    }

    @PluginMethod
    public void loadRewardedInterstitial(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;
        String adUnitId = call.getString("adUnitId");
        if (adUnitId == null || adUnitId.trim().isEmpty()) {
            call.reject("Missing rewarded interstitial adUnitId.");
            return;
        }
        String trimmedUnitId = adUnitId.trim();
        if (!sdkTestMode && isSampleTestAdId(trimmedUnitId)) {
            call.reject("Sample Google test rewarded interstitial Ad Unit ID blocked in production mode.");
            return;
        }
        if (!rewardedInterstitialLoading.compareAndSet(false, true)) {
            call.reject("Rewarded interstitial ad is already loading.");
            return;
        }
        String userId = call.getString("userId", "");
        String customData = call.getString("customData", "");
        loadRewardedInterstitialInternal(activity, trimmedUnitId, userId, customData, call, 0);
    }

    private void loadRewardedInterstitialInternal(
            Activity activity,
            String adUnitId,
            String userId,
            String customData,
            PluginCall call,
            int attempt
    ) {
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) {
                rewardedInterstitialLoading.set(false);
                call.reject("Activity destroyed during rewarded interstitial load.");
                return;
            }
            RewardedInterstitialAd.load(
                    activity,
                    adUnitId,
                    buildAdRequest(),
                    new RewardedInterstitialAdLoadCallback() {
                        @Override
                        public void onAdLoaded(@NonNull RewardedInterstitialAd ad) {
                            rewardedInterstitialLoading.set(false);
                            if (userId != null && !userId.isEmpty()) {
                                ServerSideVerificationOptions.Builder ssv = new ServerSideVerificationOptions.Builder()
                                        .setUserId(userId);
                                if (customData != null && !customData.isEmpty()) {
                                    ssv.setCustomData(customData);
                                }
                                ad.setServerSideVerificationOptions(ssv.build());
                            }
                            rewardedInterstitialAd = ad;
                            emitAdLoaded("rewarded_interstitial", adUnitId);
                            JSObject res = new JSObject();
                            res.put("loaded", true);
                            call.resolve(res);
                        }

                        @Override
                        public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                            rewardedInterstitialAd = null;
                            Log.w(TAG, "RewardedInterstitial failed (attempt " + attempt + "): " + formatAdError(loadAdError));
                            if (attempt == 0 && isTransientLoadError(loadAdError) && !activity.isFinishing() && !activity.isDestroyed()) {
                                retryHandler.postDelayed(() -> loadRewardedInterstitialInternal(activity, adUnitId, userId, customData, call, 1), RETRY_DELAY_MS);
                                return;
                            }
                            rewardedInterstitialLoading.set(false);
                            emitAdFailed("rewarded_interstitial", adUnitId, loadAdError);
                            call.reject(formatAdError(loadAdError));
                        }
                    }
            );
        });
    }

    private boolean isAppOpenReadyInternal() {
        long fourHoursMs = 4L * 3600L * 1000L;
        return appOpenAd != null && (System.currentTimeMillis() - appOpenLoadTimeMs) < fourHoursMs;
    }

    @PluginMethod
    public void isAppOpenAvailable(PluginCall call) {
        JSObject res = new JSObject();
        res.put("available", isAppOpenReadyInternal());
        call.resolve(res);
    }

    @PluginMethod
    public void loadAppOpen(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;

        String adUnitId = call.getString("adUnitId");
        if (adUnitId == null || adUnitId.trim().isEmpty()) {
            call.reject("Missing app open adUnitId.");
            return;
        }
        String trimmedUnitId = adUnitId.trim();
        if (!sdkTestMode && isSampleTestAdId(trimmedUnitId)) {
            call.reject("Sample Google test App Open Ad Unit ID blocked in production mode.");
            return;
        }
        if (isAppOpenReadyInternal()) {
            JSObject res = new JSObject();
            res.put("loaded", true);
            call.resolve(res);
            return;
        }
        if (!appOpenLoading.compareAndSet(false, true)) {
            call.reject("App Open ad is already loading.");
            return;
        }
        loadAppOpenInternal(activity, trimmedUnitId, call, 0);
    }

    private void loadAppOpenInternal(Activity activity, String adUnitId, PluginCall call, int attempt) {
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) {
                appOpenLoading.set(false);
                call.reject("Activity destroyed during app open load.");
                return;
            }
            AppOpenAd.load(
                    activity,
                    adUnitId,
                    buildAdRequest(),
                    new AppOpenAd.AppOpenAdLoadCallback() {
                        @Override
                        public void onAdLoaded(@NonNull AppOpenAd ad) {
                            appOpenLoading.set(false);
                            appOpenAd = ad;
                            appOpenLoadTimeMs = System.currentTimeMillis();
                            emitAdLoaded("app_open", adUnitId);
                            JSObject res = new JSObject();
                            res.put("loaded", true);
                            call.resolve(res);
                        }

                        @Override
                        public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                            appOpenAd = null;
                            Log.w(TAG, "AppOpen failed (attempt " + attempt + "): " + formatAdError(loadAdError));
                            if (attempt == 0 && isTransientLoadError(loadAdError) && !activity.isFinishing() && !activity.isDestroyed()) {
                                retryHandler.postDelayed(() -> loadAppOpenInternal(activity, adUnitId, call, 1), RETRY_DELAY_MS);
                                return;
                            }
                            appOpenLoading.set(false);
                            emitAdFailed("app_open", adUnitId, loadAdError);
                            call.reject(formatAdError(loadAdError));
                        }
                    }
            );
        });
    }

    @PluginMethod
    public void showAppOpen(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;

        activity.runOnUiThread(() -> {
            if (isShowingAppOpenAd || !isAppOpenReadyInternal()) {
                call.reject("App Open ad not ready.");
                return;
            }
            AppOpenAd ad = appOpenAd;
            appOpenAd = null;
            isShowingAppOpenAd = true;
            ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                @Override
                public void onAdDismissedFullScreenContent() {
                    isShowingAppOpenAd = false;
                    JSObject res = new JSObject();
                    res.put("shown", true);
                    res.put("dismissed", true);
                    call.resolve(res);
                }

                @Override
                public void onAdFailedToShowFullScreenContent(@NonNull AdError adError) {
                    isShowingAppOpenAd = false;
                    call.reject(adError.getMessage());
                }

                @Override
                public void onAdImpression() {
                    JSObject ev = new JSObject();
                    ev.put("format", "app_open");
                    notifyListeners("adMobImpression", ev);
                }

                @Override
                public void onAdClicked() {
                    JSObject ev = new JSObject();
                    ev.put("format", "app_open");
                    notifyListeners("adMobClicked", ev);
                }
            });
            ad.show(activity);
        });
    }

    @PluginMethod
    public void showRewardedInterstitial(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;

        activity.runOnUiThread(() -> {
            if (rewardedInterstitialAd == null) {
                call.reject("Rewarded interstitial ad not loaded.");
                return;
            }
            RewardedInterstitialAd ad = rewardedInterstitialAd;
            rewardedInterstitialAd = null;

            final boolean[] earned = {false};
            final String[] rewardType = {"coins"};
            final int[] rewardAmount = {0};

            ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                @Override
                public void onAdDismissedFullScreenContent() {
                    JSObject res = new JSObject();
                    res.put("rewarded", earned[0]);
                    res.put("type", rewardType[0]);
                    res.put("amount", rewardAmount[0]);
                    call.resolve(res);
                }

                @Override
                public void onAdFailedToShowFullScreenContent(@NonNull AdError adError) {
                    call.reject(adError.getMessage());
                }

                @Override
                public void onAdImpression() {
                    JSObject ev = new JSObject();
                    ev.put("format", "rewarded_interstitial");
                    notifyListeners("adMobImpression", ev);
                }

                @Override
                public void onAdClicked() {
                    JSObject ev = new JSObject();
                    ev.put("format", "rewarded_interstitial");
                    notifyListeners("adMobClicked", ev);
                }
            });

            ad.show(activity, rewardItem -> {
                earned[0] = true;
                rewardType[0] = rewardItem.getType();
                rewardAmount[0] = rewardItem.getAmount();
            });
        });
    }

    @PluginMethod
    public void showNativeAdOverlay(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;

        String rawAdId = call.getString("adId", "default_native");
        String adId = (rawAdId == null || rawAdId.trim().isEmpty()) ? "default_native" : rawAdId.trim();
        String adUnitId = call.getString("adUnitId");
        if (adUnitId == null || adUnitId.trim().isEmpty()) {
            call.reject("Missing native adUnitId.");
            return;
        }
        String trimmedUnitId = adUnitId.trim();
        if (!sdkTestMode && isSampleTestAdId(trimmedUnitId)) {
            call.reject("Sample Google test native Ad Unit ID blocked in production mode.");
            return;
        }

        int xDp = Math.max(0, call.getInt("x", 16));
        int yDp = Math.max(0, call.getInt("y", 120));
        int wDp = Math.max(200, call.getInt("width", 320));
        boolean isAppPromo = call.getBoolean("isAppPromo", false);
        boolean initialVisible = call.getBoolean("visible", false);

        final int loadToken = bumpNativeLoadToken(adId);
        final AtomicBoolean callSettled = new AtomicBoolean(false);

        activity.runOnUiThread(() -> {
            removeNativeSlotInternal(adId, false);
            loadNativeAdInternal(activity, adId, trimmedUnitId, xDp, yDp, wDp, isAppPromo, initialVisible, loadToken, 0, call, callSettled);
        });
    }

    private void loadNativeAdInternal(
            Activity activity,
            String adId,
            String adUnitId,
            int xDp,
            int yDp,
            int wDp,
            boolean isAppPromo,
            boolean initialVisible,
            int loadToken,
            int attempt,
            PluginCall call,
            AtomicBoolean callSettled
    ) {
        if (activity.isFinishing() || activity.isDestroyed() || loadToken != getNativeLoadToken(adId)) {
            if (callSettled.compareAndSet(false, true)) {
                call.reject("Native ad load cancelled.");
            }
            return;
        }

        NativeAdOptions options = new NativeAdOptions.Builder()
                .setAdChoicesPlacement(NativeAdOptions.ADCHOICES_TOP_RIGHT)
                .setMediaAspectRatio(NativeAdOptions.NATIVE_MEDIA_ASPECT_RATIO_LANDSCAPE)
                .setRequestCustomMuteThisAd(false)
                .build();

        AdLoader loader = new AdLoader.Builder(activity, adUnitId)
                .forNativeAd(nativeAd -> {
                    if (activity.isFinishing() || activity.isDestroyed() || loadToken != getNativeLoadToken(adId)) {
                        nativeAd.destroy();
                        if (callSettled.compareAndSet(false, true)) {
                            call.reject("Native ad load superseded.");
                        }
                        return;
                    }

                    int measuredHeightDp = attachNativeAdView(
                            activity,
                            adId,
                            nativeAd,
                            xDp,
                            yDp,
                            wDp,
                            isAppPromo,
                            initialVisible
                    );

                    JSObject loadedEv = new JSObject();
                    loadedEv.put("format", isAppPromo ? "app_promo" : "native");
                    loadedEv.put("adId", adId);
                    loadedEv.put("adUnitId", adUnitId);
                    loadedEv.put("heightDp", measuredHeightDp);
                    notifyListeners("adMobLoaded", loadedEv);

                    if (callSettled.compareAndSet(false, true)) {
                        JSObject res = new JSObject();
                        res.put("loaded", true);
                        res.put("adId", adId);
                        res.put("heightDp", measuredHeightDp);
                        res.put("headline", nativeAd.getHeadline() != null ? nativeAd.getHeadline() : "");
                        res.put("callToAction", nativeAd.getCallToAction() != null ? nativeAd.getCallToAction() : "");
                        res.put("advertiser", nativeAd.getAdvertiser() != null ? nativeAd.getAdvertiser() : "");
                        res.put("hasMedia", nativeAd.getMediaContent() != null
                                && (nativeAd.getMediaContent().hasVideoContent()
                                || nativeAd.getMediaContent().getMainImage() != null));
                        call.resolve(res);
                    }
                })
                .withAdListener(new AdListener() {
                    @Override
                    public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                        Log.w(TAG, "Native ad failed (" + adId + ", attempt " + attempt + "): " + formatAdError(loadAdError));
                        if (attempt == 0
                                && isTransientLoadError(loadAdError)
                                && !activity.isFinishing()
                                && !activity.isDestroyed()
                                && loadToken == getNativeLoadToken(adId)) {
                            retryHandler.postDelayed(
                                    () -> loadNativeAdInternal(
                                            activity,
                                            adId,
                                            adUnitId,
                                            xDp,
                                            yDp,
                                            wDp,
                                            isAppPromo,
                                            initialVisible,
                                            loadToken,
                                            1,
                                            call,
                                            callSettled
                                    ),
                                    RETRY_DELAY_MS
                            );
                            return;
                        }

                        emitAdFailed(isAppPromo ? "app_promo" : "native", adUnitId, loadAdError);

                        if (callSettled.compareAndSet(false, true)) {
                            call.reject(formatAdError(loadAdError));
                        }
                    }

                    @Override
                    public void onAdImpression() {
                        JSObject ev = new JSObject();
                        ev.put("format", isAppPromo ? "app_promo" : "native");
                        ev.put("adId", adId);
                        ev.put("adUnitId", adUnitId);
                        notifyListeners("adMobImpression", ev);
                    }

                    @Override
                    public void onAdClicked() {
                        JSObject ev = new JSObject();
                        ev.put("format", isAppPromo ? "app_promo" : "native");
                        ev.put("adId", adId);
                        ev.put("adUnitId", adUnitId);
                        notifyListeners("adMobClicked", ev);
                    }
                })
                .withNativeAdOptions(options)
                .build();

        loader.loadAd(buildAdRequest());
    }

    @PluginMethod
    public void updateNativeAdRect(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.resolve();
            return;
        }
        String rawAdId = call.getString("adId", "default_native");
        String adId = (rawAdId == null || rawAdId.trim().isEmpty()) ? "default_native" : rawAdId.trim();
        int xDp = Math.max(0, call.getInt("x", 0));
        int yDp = Math.max(0, call.getInt("y", 0));
        int wDp = Math.max(0, call.getInt("width", 0));
        boolean visible = call.getBoolean("visible", true);

        activity.runOnUiThread(() -> {
            NativeSlotHolder holder = nativeSlots.get(adId);
            if (holder != null && holder.adView != null) {
                ViewGroup contentRoot = activity.findViewById(android.R.id.content);
                if (contentRoot == null || !visible || wDp < 200) {
                    holder.adView.setVisibility(View.GONE);
                    JSObject res = new JSObject();
                    res.put("heightDp", holder.measuredHeightDp);
                    call.resolve(res);
                    return;
                }

                float density = activity.getResources().getDisplayMetrics().density;
                int innerW = contentRoot.getWidth() - contentRoot.getPaddingLeft() - contentRoot.getPaddingRight();
                int innerH = contentRoot.getHeight() - contentRoot.getPaddingTop() - contentRoot.getPaddingBottom();
                int rootWidthPx = innerW > 0
                        ? innerW
                        : activity.getResources().getDisplayMetrics().widthPixels;
                int rootHeightPx = innerH > 0
                        ? innerH
                        : activity.getResources().getDisplayMetrics().heightPixels;

                int measuredHeightDp = applyNativeRectToView(
                        holder.adView,
                        xDp,
                        yDp,
                        wDp,
                        rootWidthPx,
                        rootHeightPx,
                        density,
                        true
                );
                holder.measuredHeightDp = measuredHeightDp;

                JSObject res = new JSObject();
                res.put("heightDp", measuredHeightDp);
                call.resolve(res);
                return;
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void destroyNativeAd(PluginCall call) {
        Activity activity = getActivity();
        String rawAdId = call.getString("adId", "default_native");
        String adId = (rawAdId == null || rawAdId.trim().isEmpty()) ? "default_native" : rawAdId.trim();
        bumpNativeLoadToken(adId);
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            removeNativeSlotInternal(adId, false);
            call.resolve();
        });
    }

    private void removeNativeSlotInternal(String adId, boolean bumpToken) {
        if (bumpToken) {
            bumpNativeLoadToken(adId);
        }
        NativeSlotHolder prev = nativeSlots.remove(adId);
        if (prev != null) {
            if (prev.adView != null) {
                ViewGroup p = (ViewGroup) prev.adView.getParent();
                if (p != null) p.removeView(prev.adView);
                prev.adView.destroy();
            }
            if (prev.nativeAd != null) {
                prev.nativeAd.destroy();
            }
        }
    }

    private int applyNativeRectToView(
            NativeAdView adView,
            int xDp,
            int yDp,
            int wDp,
            int rootWidthPx,
            int rootHeightPx,
            float density,
            boolean visible
    ) {
        int safeLeftPx = Math.max(0, Math.round(xDp * density));
        int requestedWidthPx = Math.max(Math.round(200 * density), Math.round(wDp * density));
        int maxAvailableWidthPx = Math.max(Math.round(200 * density), rootWidthPx - safeLeftPx);
        int adWidthPx = Math.min(requestedWidthPx, maxAvailableWidthPx);
        if (safeLeftPx + adWidthPx > rootWidthPx) {
            safeLeftPx = Math.max(0, rootWidthPx - adWidthPx);
        }

        adView.measure(
                View.MeasureSpec.makeMeasureSpec(adWidthPx, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        );
        int measuredHeightPx = Math.max(Math.round(100 * density), adView.getMeasuredHeight());
        int measuredHeightDp = Math.max(100, (int) Math.ceil(measuredHeightPx / density));

        int topPx = Math.round(yDp * density);
        int edgeSlackPx = Math.round(4 * density);
        boolean fitsInsideRoot = visible
                && topPx >= -edgeSlackPx
                && (topPx + measuredHeightPx) <= (rootHeightPx + edgeSlackPx)
                && (safeLeftPx + adWidthPx) <= (rootWidthPx + edgeSlackPx);

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                adWidthPx,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.leftMargin = fitsInsideRoot ? safeLeftPx : 0;
        lp.topMargin = fitsInsideRoot ? Math.max(0, topPx) : 0;
        adView.setLayoutParams(lp);
        int nextVisibility = fitsInsideRoot ? View.VISIBLE : View.GONE;
        boolean changedVisibility = adView.getVisibility() != nextVisibility;
        adView.setVisibility(nextVisibility);
        if (fitsInsideRoot && changedVisibility) {
            adView.requestLayout();
            adView.invalidate();
        }

        return measuredHeightDp;
    }

    private static String trimOrNull(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private int attachNativeAdView(
            Activity activity,
            String adId,
            NativeAd nativeAd,
            int xDp,
            int yDp,
            int wDp,
            boolean isAppPromo,
            boolean initialVisible
    ) {
        ViewGroup contentRoot = activity.findViewById(android.R.id.content);
        if (contentRoot == null) {
            nativeAd.destroy();
            return 0;
        }

        float density = activity.getResources().getDisplayMetrics().density;
        NativeAdView adView = (NativeAdView) LayoutInflater.from(activity)
                .inflate(R.layout.admob_native_card, contentRoot, false);

        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#131823"));
        cardBg.setCornerRadius(16 * density);
        cardBg.setStroke(
                Math.max(1, Math.round(1 * density)),
                Color.parseColor(isAppPromo ? "#3B82F6" : "#273043")
        );
        adView.setBackground(cardBg);

        ImageView iconView = adView.findViewById(R.id.ag_ad_icon);
        TextView badgeView = adView.findViewById(R.id.ag_ad_badge);
        TextView advertiserView = adView.findViewById(R.id.ag_ad_advertiser);
        TextView headlineView = adView.findViewById(R.id.ag_ad_headline);
        View metaRow = adView.findViewById(R.id.ag_ad_meta_row);
        RatingBar starRatingView = adView.findViewById(R.id.ag_ad_stars);
        TextView storeView = adView.findViewById(R.id.ag_ad_store);
        TextView priceView = adView.findViewById(R.id.ag_ad_price);
        AdChoicesView adChoicesView = adView.findViewById(R.id.ag_ad_choices);
        TextView bodyView = adView.findViewById(R.id.ag_ad_body);
        MediaView mediaView = adView.findViewById(R.id.ag_ad_media);
        Button ctaView = adView.findViewById(R.id.ag_ad_cta);

        badgeView.setText(isAppPromo ? "Ad · App" : "Ad");

        // Headline (required)
        String headline = trimOrNull(nativeAd.getHeadline());
        if (headline != null) {
            headlineView.setText(headline);
            headlineView.setVisibility(View.VISIBLE);
            adView.setHeadlineView(headlineView);
        } else {
            headlineView.setVisibility(View.GONE);
            adView.setHeadlineView(null);
        }

        // Advertiser (optional — strictly from real ad payload, never fabricated)
        String advertiser = trimOrNull(nativeAd.getAdvertiser());
        if (advertiser != null) {
            advertiserView.setText(advertiser);
            advertiserView.setVisibility(View.VISIBLE);
            adView.setAdvertiserView(advertiserView);
        } else {
            advertiserView.setVisibility(View.GONE);
            adView.setAdvertiserView(null);
        }

        // App Icon (optional)
        if (nativeAd.getIcon() != null && nativeAd.getIcon().getDrawable() != null) {
            iconView.setImageDrawable(nativeAd.getIcon().getDrawable());
            iconView.setVisibility(View.VISIBLE);
            adView.setIconView(iconView);
        } else {
            iconView.setVisibility(View.GONE);
            adView.setIconView(null);
        }

        // Star Rating, Store & Price (optional)
        boolean hasStars = nativeAd.getStarRating() != null && nativeAd.getStarRating() > 0;
        if (hasStars) {
            starRatingView.setRating(nativeAd.getStarRating().floatValue());
            starRatingView.setVisibility(View.VISIBLE);
            adView.setStarRatingView(starRatingView);
        } else {
            starRatingView.setVisibility(View.GONE);
            adView.setStarRatingView(null);
        }

        String store = trimOrNull(nativeAd.getStore());
        if (store != null) {
            storeView.setText(store);
            storeView.setVisibility(View.VISIBLE);
            adView.setStoreView(storeView);
        } else {
            storeView.setVisibility(View.GONE);
            adView.setStoreView(null);
        }

        String price = trimOrNull(nativeAd.getPrice());
        if (price != null) {
            priceView.setText(price);
            priceView.setVisibility(View.VISIBLE);
            adView.setPriceView(priceView);
        } else {
            priceView.setVisibility(View.GONE);
            adView.setPriceView(null);
        }

        metaRow.setVisibility((hasStars || store != null || price != null) ? View.VISIBLE : View.GONE);

        // Body (optional)
        String body = trimOrNull(nativeAd.getBody());
        if (body != null) {
            bodyView.setText(body);
            bodyView.setVisibility(View.VISIBLE);
            adView.setBodyView(bodyView);
        } else {
            bodyView.setVisibility(View.GONE);
            adView.setBodyView(null);
        }

        // MediaView (image / video — minimum 120dp height per AdMob Native policy)
        boolean hasMedia = nativeAd.getMediaContent() != null
                && (nativeAd.getMediaContent().hasVideoContent()
                || nativeAd.getMediaContent().getMainImage() != null);
        if (hasMedia) {
            mediaView.setImageScaleType(ImageView.ScaleType.CENTER_CROP);
            mediaView.setMediaContent(nativeAd.getMediaContent());
            mediaView.setVisibility(View.VISIBLE);
            adView.setMediaView(mediaView);
        } else {
            mediaView.setVisibility(View.GONE);
            adView.setMediaView(null);
        }

        // Call-To-Action (optional — strictly from real ad payload)
        String cta = trimOrNull(nativeAd.getCallToAction());
        if (cta != null) {
            ctaView.setText(cta);
            ctaView.setVisibility(View.VISIBLE);
            adView.setCallToActionView(ctaView);
        } else {
            ctaView.setVisibility(View.GONE);
            adView.setCallToActionView(null);
        }

        // Explicit AdChoices container inside NativeAdView
        adView.setAdChoicesView(adChoicesView);

        // Bind NativeAd ONLY after all asset views are populated inside NativeAdView
        adView.setNativeAd(nativeAd);

        int innerW = contentRoot.getWidth() - contentRoot.getPaddingLeft() - contentRoot.getPaddingRight();
        int innerH = contentRoot.getHeight() - contentRoot.getPaddingTop() - contentRoot.getPaddingBottom();
        int rootWidthPx = innerW > 0
                ? innerW
                : activity.getResources().getDisplayMetrics().widthPixels;
        int rootHeightPx = innerH > 0
                ? innerH
                : activity.getResources().getDisplayMetrics().heightPixels;

        adView.setElevation(4 * density);
        contentRoot.addView(adView);
        if (bannerAdView != null) {
            bannerAdView.bringToFront();
        }
        int measuredHeightDp = applyNativeRectToView(
                adView,
                xDp,
                yDp,
                wDp,
                rootWidthPx,
                rootHeightPx,
                density,
                initialVisible
        );

        NativeSlotHolder holder = new NativeSlotHolder();
        holder.nativeAd = nativeAd;
        holder.adView = adView;
        holder.measuredHeightDp = measuredHeightDp;
        nativeSlots.put(adId, holder);

        return measuredHeightDp;
    }

    @Override
    protected void handleOnDestroy() {
        retryHandler.removeCallbacksAndMessages(null);
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                if (bannerAdView != null) {
                    ViewGroup parent = (ViewGroup) bannerAdView.getParent();
                    if (parent != null) parent.removeView(bannerAdView);
                    bannerAdView.destroy();
                    bannerAdView = null;
                }
                for (String key : new ArrayList<>(nativeSlots.keySet())) {
                    removeNativeSlotInternal(key, true);
                }
            });
        }
        appOpenAd = null;
        isShowingAppOpenAd = false;
        interstitialAd = null;
        rewardedAd = null;
        rewardedInterstitialAd = null;
        super.handleOnDestroy();
    }
}

package com.agbattle.app;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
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
import com.google.android.gms.ads.interstitial.InterstitialAd;
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback;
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

/**
 * Native Google Mobile Ads SDK + UMP Consent SDK Capacitor bridge for AG BATTLE.
 * Supports Banner, Interstitial, Rewarded, Rewarded Interstitial, Native, and App Promotion ads.
 */
@CapacitorPlugin(name = "AGAdMob")
public class AdMobPlugin extends Plugin {
    private static final String TAG = "AGAdMob";
    private static final long RETRY_DELAY_MS = 3000L;

    private boolean sdkInitialized = false;
    private boolean sdkTestMode = true;
    private AdView bannerAdView = null;
    private InterstitialAd interstitialAd = null;
    private RewardedAd rewardedAd = null;
    private RewardedInterstitialAd rewardedInterstitialAd = null;
    private final Map<String, NativeSlotHolder> nativeSlots = new HashMap<>();
    private final Handler retryHandler = new Handler(Looper.getMainLooper());

    private static class NativeSlotHolder {
        NativeAd nativeAd;
        NativeAdView adView;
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
            int widthDp = Math.max(320, Math.round(dm.widthPixels / dm.density));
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
                    JSObject ev = new JSObject();
                    ev.put("format", "banner");
                    ev.put("adUnitId", adUnitId);
                    ev.put("code", error.getCode());
                    ev.put("message", error.getMessage());
                    notifyListeners("adMobFailed", ev);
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
            contentRoot.addView(adView, lp);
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

    @PluginMethod
    public void loadRewarded(PluginCall call) {
        Activity activity = requireActivitySafe(call);
        if (activity == null) return;
        String adUnitId = call.getString("adUnitId");
        if (adUnitId == null || adUnitId.trim().isEmpty()) {
            call.reject("Missing rewarded adUnitId.");
            return;
        }
        String trimmedUnitId = adUnitId.trim();
        if (!sdkTestMode && isSampleTestAdId(trimmedUnitId)) {
            call.reject("Sample Google test rewarded Ad Unit ID blocked in production mode.");
            return;
        }
        String userId = call.getString("userId", "");
        String customData = call.getString("customData", "");
        loadRewardedInternal(activity, trimmedUnitId, userId, customData, call, 0);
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
                            if (userId != null && !userId.isEmpty()) {
                                ServerSideVerificationOptions.Builder ssv = new ServerSideVerificationOptions.Builder()
                                        .setUserId(userId);
                                if (customData != null && !customData.isEmpty()) {
                                    ssv.setCustomData(customData);
                                }
                                ad.setServerSideVerificationOptions(ssv.build());
                            }
                            rewardedAd = ad;
                            JSObject res = new JSObject();
                            res.put("loaded", true);
                            call.resolve(res);
                        }

                        @Override
                        public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                            rewardedAd = null;
                            Log.w(TAG, "Rewarded failed (attempt " + attempt + "): " + formatAdError(loadAdError));
                            if (attempt == 0 && isTransientLoadError(loadAdError) && !activity.isFinishing() && !activity.isDestroyed()) {
                                retryHandler.postDelayed(() -> loadRewardedInternal(activity, adUnitId, userId, customData, call, 1), RETRY_DELAY_MS);
                                return;
                            }
                            call.reject(formatAdError(loadAdError));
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
            if (rewardedAd == null) {
                call.reject("Rewarded ad not loaded.");
                return;
            }
            RewardedAd ad = rewardedAd;
            rewardedAd = null;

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
                            if (userId != null && !userId.isEmpty()) {
                                ServerSideVerificationOptions.Builder ssv = new ServerSideVerificationOptions.Builder()
                                        .setUserId(userId);
                                if (customData != null && !customData.isEmpty()) {
                                    ssv.setCustomData(customData);
                                }
                                ad.setServerSideVerificationOptions(ssv.build());
                            }
                            rewardedInterstitialAd = ad;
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
                            call.reject(formatAdError(loadAdError));
                        }
                    }
            );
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

        String adId = call.getString("adId", "default_native");
        String adUnitId = call.getString("adUnitId");
        if (adUnitId == null || adUnitId.trim().isEmpty()) {
            call.reject("Missing native adUnitId.");
            return;
        }
        if (!sdkTestMode && isSampleTestAdId(adUnitId.trim())) {
            call.reject("Sample Google test native Ad Unit ID blocked in production mode.");
            return;
        }
        int xDp = Math.max(0, call.getInt("x", 16));
        int yDp = Math.max(0, call.getInt("y", 120));
        int wDp = Math.max(200, call.getInt("width", 320));
        int hDp = Math.max(120, call.getInt("height", 170));
        boolean isAppPromo = call.getBoolean("isAppPromo", false);

        activity.runOnUiThread(() -> {
            removeNativeSlotInternal(adId);
            NativeAdOptions options = new NativeAdOptions.Builder()
                    .setAdChoicesPlacement(NativeAdOptions.ADCHOICES_TOP_RIGHT)
                    .build();

            AdLoader loader = new AdLoader.Builder(activity, adUnitId.trim())
                    .forNativeAd(nativeAd -> {
                        if (activity.isFinishing() || activity.isDestroyed()) {
                            nativeAd.destroy();
                            return;
                        }
                        attachNativeAdView(activity, adId, nativeAd, xDp, yDp, wDp, hDp, isAppPromo);
                        JSObject res = new JSObject();
                        res.put("loaded", true);
                        res.put("adId", adId);
                        res.put("headline", nativeAd.getHeadline() != null ? nativeAd.getHeadline() : "");
                        res.put("callToAction", nativeAd.getCallToAction() != null ? nativeAd.getCallToAction() : "Learn More");
                        res.put("advertiser", nativeAd.getAdvertiser() != null ? nativeAd.getAdvertiser() : "");
                        call.resolve(res);
                    })
                    .withAdListener(new AdListener() {
                        @Override
                        public void onAdFailedToLoad(@NonNull LoadAdError loadAdError) {
                            call.reject(loadAdError.getMessage());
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
        });
    }

    @PluginMethod
    public void updateNativeAdRect(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        String adId = call.getString("adId", "default_native");
        int xDp = Math.max(0, call.getInt("x", 0));
        int yDp = Math.max(0, call.getInt("y", 0));
        int wDp = Math.max(0, call.getInt("width", 0));
        int hDp = Math.max(0, call.getInt("height", 0));
        boolean visible = call.getBoolean("visible", true);

        activity.runOnUiThread(() -> {
            NativeSlotHolder holder = nativeSlots.get(adId);
            if (holder != null && holder.adView != null) {
                if (!visible || wDp < 100 || hDp < 80) {
                    holder.adView.setVisibility(View.GONE);
                } else {
                    float density = activity.getResources().getDisplayMetrics().density;
                    FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                            Math.round(wDp * density),
                            Math.round(hDp * density)
                    );
                    lp.gravity = Gravity.TOP | Gravity.START;
                    lp.leftMargin = Math.round(xDp * density);
                    lp.topMargin = Math.round(yDp * density);
                    holder.adView.setLayoutParams(lp);
                    holder.adView.setVisibility(View.VISIBLE);
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void destroyNativeAd(PluginCall call) {
        Activity activity = getActivity();
        String adId = call.getString("adId", "default_native");
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            removeNativeSlotInternal(adId);
            call.resolve();
        });
    }

    private void removeNativeSlotInternal(String adId) {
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

    private void attachNativeAdView(
            Activity activity,
            String adId,
            NativeAd nativeAd,
            int xDp,
            int yDp,
            int wDp,
            int hDp,
            boolean isAppPromo
    ) {
        ViewGroup contentRoot = activity.findViewById(android.R.id.content);
        if (contentRoot == null) {
            nativeAd.destroy();
            return;
        }

        float density = activity.getResources().getDisplayMetrics().density;
        int pad = Math.round(12 * density);

        NativeAdView adView = new NativeAdView(activity);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#131823"));
        cardBg.setCornerRadius(16 * density);
        cardBg.setStroke(Math.max(1, Math.round(1 * density)), Color.parseColor(isAppPromo ? "#3B82F6" : "#273043"));
        adView.setBackground(cardBg);

        LinearLayout container = new LinearLayout(activity);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(pad, pad, pad, pad);
        adView.addView(container, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        LinearLayout headerRow = new LinearLayout(activity);
        headerRow.setOrientation(LinearLayout.HORIZONTAL);
        headerRow.setGravity(Gravity.CENTER_VERTICAL);

        ImageView iconView = new ImageView(activity);
        int iconSize = Math.round(40 * density);
        LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(iconSize, iconSize);
        iconLp.rightMargin = Math.round(10 * density);
        iconView.setScaleType(ImageView.ScaleType.CENTER_CROP);
        if (nativeAd.getIcon() != null && nativeAd.getIcon().getDrawable() != null) {
            iconView.setImageDrawable(nativeAd.getIcon().getDrawable());
            adView.setIconView(iconView);
        } else {
            iconView.setVisibility(View.GONE);
        }
        headerRow.addView(iconView, iconLp);

        LinearLayout titleCol = new LinearLayout(activity);
        titleCol.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams titleColLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);

        LinearLayout badgeRow = new LinearLayout(activity);
        badgeRow.setOrientation(LinearLayout.HORIZONTAL);
        badgeRow.setGravity(Gravity.CENTER_VERTICAL);

        TextView adBadge = new TextView(activity);
        adBadge.setText(isAppPromo ? "APP AD" : "AD");
        adBadge.setTextSize(9);
        adBadge.setTypeface(Typeface.DEFAULT_BOLD);
        adBadge.setTextColor(Color.parseColor("#0B0E14"));
        GradientDrawable badgeBg = new GradientDrawable();
        badgeBg.setColor(Color.parseColor("#F59E0B"));
        badgeBg.setCornerRadius(4 * density);
        adBadge.setBackground(badgeBg);
        adBadge.setPadding(Math.round(5 * density), Math.round(1 * density), Math.round(5 * density), Math.round(1 * density));
        badgeRow.addView(adBadge);

        TextView advertiserView = new TextView(activity);
        advertiserView.setTextSize(10);
        advertiserView.setTextColor(Color.parseColor("#94A3B8"));
        advertiserView.setPadding(Math.round(6 * density), 0, 0, 0);
        advertiserView.setSingleLine(true);
        advertiserView.setEllipsize(TextUtils.TruncateAt.END);
        String meta = nativeAd.getAdvertiser() != null ? nativeAd.getAdvertiser()
                : (nativeAd.getStore() != null ? nativeAd.getStore() : "Sponsored");
        advertiserView.setText(meta);
        adView.setAdvertiserView(advertiserView);
        badgeRow.addView(advertiserView);
        titleCol.addView(badgeRow);

        TextView headlineView = new TextView(activity);
        headlineView.setText(nativeAd.getHeadline() != null ? nativeAd.getHeadline() : "");
        headlineView.setTextSize(14);
        headlineView.setTypeface(Typeface.DEFAULT_BOLD);
        headlineView.setTextColor(Color.WHITE);
        headlineView.setSingleLine(true);
        headlineView.setEllipsize(TextUtils.TruncateAt.END);
        adView.setHeadlineView(headlineView);
        titleCol.addView(headlineView);

        headerRow.addView(titleCol, titleColLp);
        container.addView(headerRow);

        TextView bodyView = new TextView(activity);
        bodyView.setText(nativeAd.getBody() != null ? nativeAd.getBody() : "");
        bodyView.setTextSize(11);
        bodyView.setMaxLines(2);
        bodyView.setEllipsize(TextUtils.TruncateAt.END);
        bodyView.setTextColor(Color.parseColor("#CBD5E1"));
        bodyView.setPadding(0, Math.round(6 * density), 0, Math.round(8 * density));
        adView.setBodyView(bodyView);
        container.addView(bodyView);

        if (hDp >= 220 && nativeAd.getMediaContent() != null) {
            MediaView mediaView = new MediaView(activity);
            LinearLayout.LayoutParams mediaLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    Math.round(84 * density)
            );
            mediaLp.bottomMargin = Math.round(8 * density);
            mediaView.setMediaContent(nativeAd.getMediaContent());
            adView.setMediaView(mediaView);
            container.addView(mediaView, mediaLp);
        }

        Button ctaView = new Button(activity);
        ctaView.setText(nativeAd.getCallToAction() != null ? nativeAd.getCallToAction() : "Install / Open");
        ctaView.setTextSize(12);
        ctaView.setTypeface(Typeface.DEFAULT_BOLD);
        ctaView.setAllCaps(false);
        ctaView.setTextColor(Color.WHITE);
        GradientDrawable ctaBg = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{Color.parseColor("#EA580C"), Color.parseColor("#DC2626")}
        );
        ctaBg.setCornerRadius(10 * density);
        ctaView.setBackground(ctaBg);
        LinearLayout.LayoutParams ctaLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                Math.round(36 * density)
        );
        adView.setCallToActionView(ctaView);
        container.addView(ctaView, ctaLp);

        adView.setNativeAd(nativeAd);

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                Math.round(wDp * density),
                Math.round(hDp * density)
        );
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.leftMargin = Math.round(xDp * density);
        lp.topMargin = Math.round(yDp * density);

        NativeSlotHolder holder = new NativeSlotHolder();
        holder.nativeAd = nativeAd;
        holder.adView = adView;
        nativeSlots.put(adId, holder);
        contentRoot.addView(adView, lp);
    }

    @Override
    protected void handleOnDestroy() {
        retryHandler.removeCallbacksAndMessages(null);
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                if (bannerAdView != null) {
                    bannerAdView.destroy();
                    bannerAdView = null;
                }
                for (String key : new ArrayList<>(nativeSlots.keySet())) {
                    removeNativeSlotInternal(key);
                }
            });
        }
        super.handleOnDestroy();
    }
}

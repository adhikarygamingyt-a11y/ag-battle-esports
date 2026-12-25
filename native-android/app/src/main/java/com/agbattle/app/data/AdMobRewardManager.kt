package com.agbattle.app.data

import android.app.Activity
import android.content.Context
import com.agbattle.app.BuildConfig
import com.google.android.gms.ads.AdError
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.FullScreenContentCallback
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.rewarded.RewardedAd
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback
import com.google.android.gms.ads.rewarded.ServerSideVerificationOptions
import com.google.android.ump.ConsentInformation
import com.google.android.ump.ConsentRequestParameters
import com.google.android.ump.UserMessagingPlatform
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Real Google Mobile Ads SDK Rewarded Ad manager with UMP consent and
 * server-side session creation / verification against the AG-BATTLE backend.
 *
 * No simulated ads or fake rewards are ever issued.
 */
class AdMobRewardManager(private val appContext: Context) {

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private val _state = MutableStateFlow(RewardAdUiState())
    val state: StateFlow<RewardAdUiState> = _state.asStateFlow()

    @Volatile
    private var loadedAd: RewardedAd? = null

    @Volatile
    private var activeSession: RewardSession? = null

    @Volatile
    private var rewardEarnedForCurrentShow: Boolean = false

    @Volatile
    private var claimInFlight: Boolean = false

    private data class RewardSession(
        val nonce: String,
        val signature: String,
        val customData: String,
        val expectedCoins: Long
    )

    fun resolveUnitId(settings: PublicSettings): String {
        if (BuildConfig.USE_TEST_ADS || settings.admobTestMode) {
            return BuildConfig.ADMOB_TEST_REWARDED_UNIT_ID
        }
        return settings.admobRewardedUnitId.trim()
            .ifBlank { BuildConfig.ADMOB_REWARDED_UNIT_ID }
    }

    fun requestConsent(activity: Activity, onComplete: (Boolean) -> Unit = {}) {
        val consentInfo: ConsentInformation = UserMessagingPlatform.getConsentInformation(activity)
        val params = ConsentRequestParameters.Builder()
            .setTagForUnderAgeOfConsent(false)
            .build()

        consentInfo.requestConsentInfoUpdate(
            activity,
            params,
            {
                UserMessagingPlatform.loadAndShowConsentFormIfRequired(activity) {
                    val canRequest = consentInfo.canRequestAds()
                    _state.value = _state.value.copy(consentResolved = true)
                    onComplete(canRequest)
                }
            },
            {
                val canRequest = consentInfo.canRequestAds()
                _state.value = _state.value.copy(consentResolved = true)
                onComplete(canRequest)
            }
        )
    }

    fun clearFeedback() {
        _state.value = _state.value.copy(errorMessage = null, statusMessage = null)
    }

    private suspend fun createRewardSession(expectedCoins: Long): Result<RewardSession> =
        withContext(Dispatchers.IO) {
            runCatching {
                val user = FirebaseProvider.auth.currentUser
                    ?: throw IllegalStateException("Sign in required to watch rewarded ads.")
                val idToken = user.getIdToken(false).await().token
                    ?: throw IllegalStateException("Unable to authenticate reward session.")

                val payload = JSONObject().apply {
                    put("format", "rewarded")
                    put("purpose", "watch_and_earn")
                    put("expectedCoins", expectedCoins)
                }
                val request = Request.Builder()
                    .url("${BuildConfig.API_BASE_URL}/api/admob/reward/session")
                    .addHeader("Authorization", "Bearer $idToken")
                    .post(payload.toString().toRequestBody(jsonMediaType))
                    .build()

                httpClient.newCall(request).execute().use { resp ->
                    val raw = resp.body?.string().orEmpty()
                    val json = runCatching { JSONObject(raw) }.getOrNull()
                    if (!resp.isSuccessful) {
                        val err = json?.optString("error").orEmpty()
                            .ifBlank { "Reward session error (HTTP ${resp.code})." }
                        throw IllegalStateException(err)
                    }
                    val nonce = json?.optString("nonce").orEmpty()
                    val sig = json?.optString("signature").orEmpty()
                    val customData = json?.optString("customData").orEmpty()
                        .ifBlank { "$nonce:$sig" }
                    val coins = json?.optLong("expectedCoins", expectedCoins) ?: expectedCoins
                    if (nonce.isBlank() || sig.isBlank()) {
                        throw IllegalStateException("Invalid reward session response from server.")
                    }
                    RewardSession(nonce, sig, customData, coins)
                }
            }
        }

    private suspend fun verifyRewardSession(session: RewardSession, nativeRewarded: Boolean): Result<Long> =
        withContext(Dispatchers.IO) {
            runCatching {
                val user = FirebaseProvider.auth.currentUser
                    ?: throw IllegalStateException("Sign in required to verify reward.")
                val idToken = user.getIdToken(false).await().token
                    ?: throw IllegalStateException("Unable to authenticate reward verification.")

                val payload = JSONObject().apply {
                    put("nonce", session.nonce)
                    put("signature", session.signature)
                    put("format", "rewarded")
                    put("nativeRewarded", nativeRewarded)
                }
                val request = Request.Builder()
                    .url("${BuildConfig.API_BASE_URL}/api/admob/reward/verify")
                    .addHeader("Authorization", "Bearer $idToken")
                    .post(payload.toString().toRequestBody(jsonMediaType))
                    .build()

                httpClient.newCall(request).execute().use { resp ->
                    val raw = resp.body?.string().orEmpty()
                    val json = runCatching { JSONObject(raw) }.getOrNull()
                    if (!resp.isSuccessful || json?.optBoolean("verified", false) != true) {
                        val err = json?.optString("error").orEmpty()
                            .ifBlank { "Reward verification failed (HTTP ${resp.code})." }
                        throw IllegalStateException(err)
                    }
                    json.optLong("coins", session.expectedCoins)
                }
            }
        }

    suspend fun loadAndShowRewardedAd(
        activity: Activity,
        settings: PublicSettings,
        onVerifiedReward: suspend (Long) -> Unit
    ) {
        if (claimInFlight || _state.value.isLoading || _state.value.isShowing || _state.value.isVerifying) {
            return
        }
        if (!settings.admobEnabled || !settings.admobRewardedEnabled || !settings.watchAdsEnabled) {
            _state.value = _state.value.copy(
                errorMessage = "Rewarded video ads are currently disabled by admin."
            )
            return
        }
        val uid = FirebaseProvider.auth.currentUser?.uid
        if (uid.isNullOrBlank()) {
            _state.value = _state.value.copy(errorMessage = "Please sign in first.")
            return
        }

        claimInFlight = true
        rewardEarnedForCurrentShow = false
        _state.value = RewardAdUiState(
            isLoading = true,
            consentResolved = _state.value.consentResolved,
            statusMessage = "Preparing verified reward session…"
        )

        val expectedCoins = settings.admobRewardedCoins.coerceAtLeast(1L)
        val sessionResult = createRewardSession(expectedCoins)
        val session = sessionResult.getOrElse { err ->
            claimInFlight = false
            _state.value = _state.value.copy(
                isLoading = false,
                statusMessage = null,
                errorMessage = err.message ?: "Could not start reward session."
            )
            return
        }
        activeSession = session

        val unitId = resolveUnitId(settings)
        _state.value = _state.value.copy(statusMessage = "Loading rewarded video…")

        withContext(Dispatchers.Main) {
            RewardedAd.load(
                appContext,
                unitId,
                AdRequest.Builder().build(),
                object : RewardedAdLoadCallback() {
                    override fun onAdLoaded(ad: RewardedAd) {
                        loadedAd = ad
                        val ssv = ServerSideVerificationOptions.Builder()
                            .setUserId(uid)
                            .setCustomData(session.customData)
                            .build()
                        ad.setServerSideVerificationOptions(ssv)

                        ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                            override fun onAdShowedFullScreenContent() {
                                _state.value = _state.value.copy(
                                    isLoading = false,
                                    isShowing = true,
                                    isReady = false,
                                    statusMessage = null
                                )
                            }

                            override fun onAdFailedToShowFullScreenContent(error: AdError) {
                                loadedAd = null
                                activeSession = null
                                claimInFlight = false
                                _state.value = _state.value.copy(
                                    isLoading = false,
                                    isShowing = false,
                                    isReady = false,
                                    errorMessage = "Unable to display ad: ${error.message}"
                                )
                            }

                            override fun onAdDismissedFullScreenContent() {
                                loadedAd = null
                                val earned = rewardEarnedForCurrentShow
                                val currentSession = activeSession
                                activeSession = null
                                _state.value = _state.value.copy(isShowing = false)

                                if (!earned || currentSession == null) {
                                    claimInFlight = false
                                    _state.value = _state.value.copy(
                                        statusMessage = null,
                                        errorMessage = "Watch the full video to earn coins."
                                    )
                                }
                            }
                        }

                        _state.value = _state.value.copy(
                            isLoading = false,
                            isReady = true,
                            statusMessage = "Opening rewarded ad…"
                        )
                        ad.show(activity) {
                            // Fired by Google Mobile Ads SDK only after full reward criteria met.
                            if (!rewardEarnedForCurrentShow) {
                                rewardEarnedForCurrentShow = true
                                _state.value = _state.value.copy(
                                    isVerifying = true,
                                    statusMessage = "Verifying reward with server…"
                                )
                                CoroutineScope(Dispatchers.Main).launchVerify(
                                    currentSession = session,
                                    onVerifiedReward = onVerifiedReward
                                )
                            }
                        }
                    }

                    override fun onAdFailedToLoad(error: LoadAdError) {
                        loadedAd = null
                        activeSession = null
                        claimInFlight = false
                        val friendly = if (error.code == AdRequest.ERROR_CODE_NO_FILL) {
                            "No video ads available right now. Please try again shortly."
                        } else {
                            "Ad failed to load: ${error.message}"
                        }
                        _state.value = _state.value.copy(
                            isLoading = false,
                            isReady = false,
                            statusMessage = null,
                            errorMessage = friendly
                        )
                    }
                }
            )
        }
    }

    private fun CoroutineScope.launchVerify(
        currentSession: RewardSession,
        onVerifiedReward: suspend (Long) -> Unit
    ) {
        launch(Dispatchers.Main) {
            val verified = verifyRewardSession(currentSession, nativeRewarded = true)
            verified.fold(
                onSuccess = { coins ->
                    onVerifiedReward(coins)
                    _state.value = _state.value.copy(
                        isVerifying = false,
                        isShowing = false,
                        lastRewardCoins = coins,
                        statusMessage = "+$coins AG Coins verified & credited!",
                        errorMessage = null
                    )
                },
                onFailure = { err ->
                    _state.value = _state.value.copy(
                        isVerifying = false,
                        isShowing = false,
                        statusMessage = null,
                        errorMessage = err.message ?: "Server could not verify reward."
                    )
                }
            )
            claimInFlight = false
        }
    }
}

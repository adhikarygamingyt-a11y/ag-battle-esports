package com.agbattle.app.data

import com.google.firebase.Timestamp

enum class ThemeMode(val key: String, val label: String, val description: String) {
    DARK("dark", "Dark", "Deep navy esports default"),
    AMOLED("amoled", "AMOLED", "True pitch-black OLED"),
    LIGHT("light", "Light", "Clean daytime slate"),
    SYSTEM("system", "System", "Follow Android device theme");

    companion object {
        fun fromKey(value: String?): ThemeMode =
            entries.firstOrNull { it.key == value } ?: DARK
    }
}

enum class TournamentStatus(val key: String, val label: String) {
    UPCOMING("upcoming", "Upcoming"),
    OPEN("open", "Open"),
    ONGOING("ongoing", "Live"),
    CLOSED("closed", "Closed"),
    DONE("done", "Completed"),
    CANCELLED("cancelled", "Cancelled");

    companion object {
        fun fromKey(value: String?): TournamentStatus =
            entries.firstOrNull { it.key.equals(value, ignoreCase = true) } ?: OPEN
    }
}

data class PublicSettings(
    val appName: String = "AG-BATTLE",
    val tagline: String = "INDIA ESPORTS ARENA",
    val announcement: String = "",
    val maintenance: Boolean = false,
    val maintenanceMessage: String = "We are upgrading servers. Check back shortly.",
    val registration: Boolean = true,
    val google: Boolean = true,
    val coinRate: Double = 1.0,
    val withdrawCoinRate: Double = 1.0,
    val minTopup: Long = 10,
    val minWithdraw: Long = 10,
    val refUser: Long = 10,
    val refRef: Long = 20,
    val earnEnabled: Boolean = true,
    val dailyTasksEnabled: Boolean = true,
    val spinEnabled: Boolean = true,
    val watchAdsEnabled: Boolean = true,
    val leaderboardEnabled: Boolean = true,
    val referralEnabled: Boolean = true,
    val dailyCheckInCoins: Long = 5,
    val watchAdCoins: Long = 2,
    val watchAdsDailyLimit: Long = 10,
    val spinsDailyLimit: Long = 3,
    val spinSlices: List<Long> = listOf(1, 2, 5, 10, 0, 3, 2, 15),
    val admobEnabled: Boolean = true,
    val admobTestMode: Boolean = false,
    val admobRewardedEnabled: Boolean = true,
    val admobRewardedUnitId: String = "",
    val admobRewardedCoins: Long = 2,
    val promoTitle: String = "INDIA'S PREMIER FREE FIRE ARENA",
    val promoSubtitle: String = "Daily custom rooms, instant prizes & fair play",
    val promoBannerUrl: String = "",
    val rulesText: String = "1. No hacks, scripts, or panel users.\n2. Join the room 10 minutes before match start.\n3. Emulator players are not allowed unless specified.\n4. Prize pool is distributed after screenshot verification.",
    val supportEmail: String = "",
    val whatsappUrl: String = "",
    val telegramUrl: String = "",
    val youtubeUrl: String = "",
    val instagramUrl: String = "",
    val upiWithdrawTiers: String = "1000,2000,5000",
    val redeemWithdrawTiers: String = "10,20,50,100",
    val upiPayoutEnabled: Boolean = true,
    val redeemPayoutEnabled: Boolean = true,
    val withdrawNoticeText: String = "Withdrawals are reviewed within 24 hours.",
    val privacyText: String = "AG-BATTLE stores only account, match registration, wallet, and reward verification records required to run tournaments securely.",
    val termsText: String = "By joining AG-BATTLE tournaments you agree to fair-play rules, anti-cheat verification, and age-appropriate participation.",
    val upiId: String = "",
    val hiddenModes: Set<String> = emptySet(),
    val appVersion: String = "2.4.0"
)

data class ModeBanner(
    val id: String = "",
    val mode: String = "",
    val imageUrl: String = "",
    val cardImageUrl: String = "",
    val matchBannerUrl: String = ""
)

data class UserProfile(
    val uid: String = "",
    val name: String = "Player",
    val ign: String = "AG Player",
    val ffuid: String = "",
    val email: String = "",
    val bio: String = "",
    val photoUrl: String = "",
    val coins: Long = 0,
    val winningCoins: Long = 0,
    val totalCoinsEarned: Long = 0,
    val totalCoinsSpent: Long = 0,
    val banned: Boolean = false,
    val accountStatus: String = "active",
    val verified: Boolean = false,
    val refCode: String = "",
    val refBy: String = "",
    val selectedFrame: String = "classic",
    val selectedTitle: String = "competitor",
    val matchesPlayed: Long = 0,
    val tournamentsWon: Long = 0,
    val totalKills: Long = 0,
    val rewardsEarned: Long = 0,
    val dailyStreak: Long = 0,
    val lastCheckInDate: String = "",
    val spinsUsedToday: Long = 0,
    val lastSpinDate: String = "",
    val adsWatchedToday: Long = 0,
    val lastAdDate: String = "",
    val createdAt: Timestamp? = null,
    val updatedAt: Timestamp? = null
)

data class Tournament(
    val id: String = "",
    val shortId: String = "",
    val title: String = "",
    val mode: String = "Full Map",
    val map: String = "Bermuda",
    val matchType: String = "Solo",
    val version: String = "TPP",
    val fee: Long = 0,
    val prize: Long = 0,
    val perKill: Long = 0,
    val slots: Int = 48,
    val filledSlots: Int = 0,
    val time: String = "",
    val banner: String = "",
    val cardImageUrl: String = "",
    val matchBannerUrl: String = "",
    val status: TournamentStatus = TournamentStatus.OPEN,
    val rules: String = "",
    val winnerUid: String = "",
    val winnerIgn: String = "",
    val createdAt: Timestamp? = null
) {
    val displayImage: String
        get() = cardImageUrl.ifBlank { matchBannerUrl.ifBlank { banner } }

    val availableSlots: Int
        get() = (slots - filledSlots).coerceAtLeast(0)

    val progressFraction: Float
        get() = if (slots <= 0) 0f else (filledSlots.toFloat() / slots.toFloat()).coerceIn(0f, 1f)
}

data class TournamentSlot(
    val slot: Int = 0,
    val tournamentId: String = "",
    val userId: String = "",
    val ign: String = "",
    val ffuid: String = "",
    val feePaid: Long = 0,
    val approvalStatus: String = "approved"
)

data class MatchCredentials(
    val room: String = "",
    val rpass: String = ""
)

data class RegistrationRecord(
    val tournamentId: String = "",
    val userId: String = "",
    val slot: Int = 0
)

data class PaymentRecord(
    val id: String = "",
    val userId: String = "",
    val userIgn: String = "",
    val userEmail: String = "",
    val amount: Long = 0,
    val utr: String = "",
    val screenshotUrl: String = "",
    val status: String = "pending",
    val createdAt: Timestamp? = null
)

data class WithdrawalRecord(
    val id: String = "",
    val userId: String = "",
    val userIgn: String = "",
    val userEmail: String = "",
    val method: String = "google_play",
    val payoutTarget: String = "",
    val upiId: String = "",
    val redeemCode: String = "",
    val coinsRequested: Long = 0,
    val amountRs: Long = 0,
    val status: String = "pending",
    val createdAt: Timestamp? = null
)

data class InboxNotification(
    val notificationId: String = "",
    val userId: String = "",
    val title: String = "",
    val message: String = "",
    val category: String = "announcement",
    val priority: String = "normal",
    val tournamentId: String = "",
    val read: Boolean = false,
    val deleted: Boolean = false,
    val createdAtMs: Long = 0L
)

data class LeaderboardEntry(
    val uid: String = "",
    val ign: String = "",
    val matchesPlayed: Long = 0,
    val totalKills: Long = 0,
    val rewardsEarned: Long = 0
)

data class RewardAdUiState(
    val isLoading: Boolean = false,
    val isShowing: Boolean = false,
    val isVerifying: Boolean = false,
    val isReady: Boolean = false,
    val consentResolved: Boolean = false,
    val lastRewardCoins: Long? = null,
    val statusMessage: String? = null,
    val errorMessage: String? = null
)

sealed interface JoinResult {
    data class Success(val slot: Int, val feePaid: Long) : JoinResult
    data class Error(val message: String) : JoinResult
}

object DefaultArenaModes {
    val allModes: List<String> = listOf(
        "Full Map",
        "Clash Squad",
        "Lone Wolf",
        "Survival",
        "Free Match",
        "CS Headshot",
        "LW Headshot",
        "Custom Room"
    )
}

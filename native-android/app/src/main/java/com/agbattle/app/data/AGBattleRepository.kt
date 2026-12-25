package com.agbattle.app.data

import com.google.firebase.auth.FirebaseUser
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.Query
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.tasks.await
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.max
import kotlin.math.min

class AGBattleRepository {
    private val auth get() = FirebaseProvider.auth
    private val db get() = FirebaseProvider.firestore

    private fun todayKey(): String {
        val sdf = SimpleDateFormat("yyyy_MM_dd", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("Asia/Kolkata")
        }
        return sdf.format(Date())
    }

    private fun todayIso(): String {
        val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("Asia/Kolkata")
        }
        return sdf.format(Date())
    }

    private fun sanitizeId(raw: String): String =
        raw.replace(Regex("[^a-zA-Z0-9_-]"), "_").take(120).ifBlank { "id_${System.currentTimeMillis()}" }

    private fun generateRefCode(uid: String): String {
        val clean = uid.uppercase(Locale.US).replace(Regex("[^A-Z0-9]"), "")
        return ("AG" + clean.take(6)).padEnd(6, 'X').take(10)
    }

    fun observePublicSettings(): Flow<PublicSettings> = callbackFlow {
        var latestSettings = PublicSettings()
        var latestUpi = ""

        val pubReg: ListenerRegistration = db.collection("settings").document("public")
            .addSnapshotListener { snap, _ ->
                if (snap != null && snap.exists()) {
                    val data = snap.data.orEmpty()
                    val slicesRaw = (data["spinSlicesCsv"] as? String).orEmpty()
                    val parsedSlices = slicesRaw.split(",")
                        .mapNotNull { it.trim().toLongOrNull() }
                        .filter { it in 0..500 }
                        .ifEmpty { listOf(1L, 2L, 5L, 10L, 0L, 3L, 2L, 15L) }
                    val hidden = (data["hiddenModesCsv"] as? String).orEmpty()
                        .split(",").map { it.trim() }.filter { it.isNotEmpty() }.toSet()

                    latestSettings = PublicSettings(
                        appName = (data["appName"] as? String).orEmpty().ifBlank { "AG-BATTLE" },
                        tagline = (data["tagline"] as? String).orEmpty().ifBlank { "INDIA ESPORTS ARENA" },
                        announcement = (data["announcement"] as? String).orEmpty(),
                        maintenance = data["maintenance"] as? Boolean ?: false,
                        maintenanceMessage = (data["maintenanceMessage"] as? String).orEmpty()
                            .ifBlank { "We are upgrading servers. Check back shortly." },
                        registration = data["registration"] as? Boolean ?: true,
                        google = data["google"] as? Boolean ?: true,
                        coinRate = (data["coinRate"] as? Number)?.toDouble() ?: 1.0,
                        withdrawCoinRate = (data["withdrawCoinRate"] as? Number)?.toDouble() ?: 1.0,
                        minTopup = (data["minTopup"] as? Number)?.toLong() ?: 10L,
                        minWithdraw = (data["minWithdraw"] as? Number)?.toLong() ?: 10L,
                        refUser = (data["refUser"] as? Number)?.toLong() ?: 10L,
                        refRef = (data["refRef"] as? Number)?.toLong() ?: 20L,
                        earnEnabled = data["earnEnabled"] as? Boolean ?: true,
                        dailyTasksEnabled = data["dailyTasksEnabled"] as? Boolean ?: true,
                        spinEnabled = data["spinEnabled"] as? Boolean ?: true,
                        watchAdsEnabled = data["watchAdsEnabled"] as? Boolean ?: true,
                        leaderboardEnabled = data["leaderboardEnabled"] as? Boolean ?: true,
                        referralEnabled = data["referralEnabled"] as? Boolean ?: true,
                        dailyCheckInCoins = (data["dailyCheckInCoins"] as? Number)?.toLong() ?: 5L,
                        watchAdCoins = (data["watchAdCoins"] as? Number)?.toLong() ?: 2L,
                        watchAdsDailyLimit = (data["watchAdsDailyLimit"] as? Number)?.toLong() ?: 10L,
                        spinsDailyLimit = (data["spinsDailyLimit"] as? Number)?.toLong() ?: 3L,
                        spinSlices = parsedSlices,
                        admobEnabled = data["admobEnabled"] as? Boolean ?: true,
                        admobTestMode = data["admobTestMode"] as? Boolean ?: false,
                        admobRewardedEnabled = data["admobRewardedEnabled"] as? Boolean ?: true,
                        admobRewardedUnitId = (data["admobRewardedUnitId"] as? String).orEmpty(),
                        admobRewardedCoins = (data["admobRewardedCoins"] as? Number)?.toLong() ?: 2L,
                        promoTitle = (data["promoTitle"] as? String).orEmpty()
                            .ifBlank { "INDIA'S PREMIER FREE FIRE ARENA" },
                        promoSubtitle = (data["promoSubtitle"] as? String).orEmpty()
                            .ifBlank { "Daily custom rooms, instant prizes & fair play" },
                        promoBannerUrl = (data["promoBannerUrl"] as? String).orEmpty(),
                        rulesText = (data["rulesText"] as? String).orEmpty().ifBlank { latestSettings.rulesText },
                        supportEmail = (data["supportEmail"] as? String).orEmpty(),
                        whatsappUrl = (data["whatsappUrl"] as? String).orEmpty(),
                        telegramUrl = (data["telegramUrl"] as? String).orEmpty(),
                        youtubeUrl = (data["youtubeUrl"] as? String).orEmpty(),
                        instagramUrl = (data["instagramUrl"] as? String).orEmpty(),
                        upiWithdrawTiers = (data["upiWithdrawTiers"] as? String).orEmpty().ifBlank { "1000,2000,5000" },
                        redeemWithdrawTiers = (data["redeemWithdrawTiers"] as? String).orEmpty().ifBlank { "10,20,50,100" },
                        upiPayoutEnabled = data["upiPayoutEnabled"] as? Boolean ?: true,
                        redeemPayoutEnabled = data["redeemPayoutEnabled"] as? Boolean ?: true,
                        withdrawNoticeText = (data["withdrawNoticeText"] as? String).orEmpty()
                            .ifBlank { "Withdrawals are reviewed within 24 hours." },
                        privacyText = (data["privacyText"] as? String).orEmpty().ifBlank { latestSettings.privacyText },
                        termsText = (data["termsText"] as? String).orEmpty().ifBlank { latestSettings.termsText },
                        upiId = latestUpi,
                        hiddenModes = hidden,
                        appVersion = (data["appVersion"] as? String).orEmpty().ifBlank { "2.4.0" }
                    )
                    trySend(latestSettings)
                }
            }

        val payReg: ListenerRegistration = db.collection("settings").document("payment")
            .addSnapshotListener { snap, _ ->
                if (snap != null && snap.exists()) {
                    latestUpi = (snap.getString("upi")).orEmpty()
                    latestSettings = latestSettings.copy(upiId = latestUpi)
                    trySend(latestSettings)
                }
            }

        awaitClose {
            pubReg.remove()
            payReg.remove()
        }
    }

    fun observeModeBanners(): Flow<Map<String, ModeBanner>> = callbackFlow {
        val reg = db.collection("modeBanners")
            .addSnapshotListener { snap, _ ->
                val map = mutableMapOf<String, ModeBanner>()
                snap?.documents?.forEach { doc ->
                    val mode = doc.getString("mode").orEmpty()
                    if (mode.isNotBlank()) {
                        map[mode] = ModeBanner(
                            id = doc.id,
                            mode = mode,
                            imageUrl = doc.getString("imageUrl").orEmpty(),
                            cardImageUrl = doc.getString("card_image_url").orEmpty(),
                            matchBannerUrl = doc.getString("match_banner_url").orEmpty()
                        )
                    }
                }
                trySend(map)
            }
        awaitClose { reg.remove() }
    }

    fun observeTournaments(): Flow<List<Tournament>> = callbackFlow {
        val reg = db.collection("tournaments")
            .addSnapshotListener { snap, _ ->
                val items = snap?.documents?.mapNotNull { doc ->
                    val d = doc.data ?: return@mapNotNull null
                    Tournament(
                        id = doc.id,
                        shortId = (d["shortId"] as? String).orEmpty().ifBlank { doc.id.take(6).uppercase(Locale.US) },
                        title = (d["title"] as? String).orEmpty().ifBlank { "AG Battle Match" },
                        mode = (d["mode"] as? String).orEmpty().ifBlank { "Full Map" },
                        map = (d["map"] as? String).orEmpty().ifBlank { "Bermuda" },
                        matchType = (d["matchType"] as? String).orEmpty().ifBlank { "Solo" },
                        version = (d["version"] as? String).orEmpty().ifBlank { "TPP" },
                        fee = (d["fee"] as? Number)?.toLong() ?: 0L,
                        prize = (d["prize"] as? Number)?.toLong() ?: 0L,
                        perKill = (d["perKill"] as? Number)?.toLong() ?: 0L,
                        slots = ((d["slots"] as? Number)?.toInt() ?: 48).coerceIn(2, 100),
                        filledSlots = ((d["filledSlots"] as? Number)?.toInt() ?: 0).coerceAtLeast(0),
                        time = (d["time"] as? String).orEmpty(),
                        banner = (d["banner"] as? String).orEmpty(),
                        cardImageUrl = (d["card_image_url"] as? String).orEmpty(),
                        matchBannerUrl = (d["match_banner_url"] as? String).orEmpty(),
                        status = TournamentStatus.fromKey(d["status"] as? String),
                        rules = (d["rules"] as? String).orEmpty(),
                        winnerUid = (d["winnerUid"] as? String).orEmpty(),
                        winnerIgn = (d["winnerIgn"] as? String).orEmpty(),
                        createdAt = doc.getTimestamp("createdAt")
                    )
                }.orEmpty().sortedByDescending { it.createdAt?.seconds ?: 0L }
                trySend(items)
            }
        awaitClose { reg.remove() }
    }

    fun observeUserProfile(uid: String): Flow<UserProfile?> = callbackFlow {
        val reg = db.collection("users").document(uid)
            .addSnapshotListener { snap, _ ->
                if (snap == null || !snap.exists()) {
                    trySend(null)
                    return@addSnapshotListener
                }
                val d = snap.data.orEmpty()
                trySend(
                    UserProfile(
                        uid = (d["uid"] as? String).orEmpty().ifBlank { uid },
                        name = (d["name"] as? String).orEmpty().ifBlank { "Player" },
                        ign = (d["ign"] as? String).orEmpty().ifBlank { "AG Player" },
                        ffuid = (d["ffuid"] as? String).orEmpty(),
                        email = (d["email"] as? String).orEmpty(),
                        bio = (d["bio"] as? String).orEmpty(),
                        photoUrl = (d["photoUrl"] as? String).orEmpty(),
                        coins = (d["coins"] as? Number)?.toLong() ?: 0L,
                        winningCoins = (d["winningCoins"] as? Number)?.toLong() ?: 0L,
                        totalCoinsEarned = (d["totalCoinsEarned"] as? Number)?.toLong() ?: 0L,
                        totalCoinsSpent = (d["totalCoinsSpent"] as? Number)?.toLong() ?: 0L,
                        banned = d["banned"] as? Boolean ?: false,
                        accountStatus = (d["accountStatus"] as? String).orEmpty().ifBlank { "active" },
                        verified = d["verified"] as? Boolean ?: false,
                        refCode = (d["refCode"] as? String).orEmpty(),
                        refBy = (d["refBy"] as? String).orEmpty(),
                        selectedFrame = (d["selectedFrame"] as? String).orEmpty().ifBlank { "classic" },
                        selectedTitle = (d["selectedTitle"] as? String).orEmpty().ifBlank { "competitor" },
                        matchesPlayed = (d["matchesPlayed"] as? Number)?.toLong() ?: 0L,
                        tournamentsWon = (d["tournamentsWon"] as? Number)?.toLong() ?: 0L,
                        totalKills = (d["totalKills"] as? Number)?.toLong() ?: 0L,
                        rewardsEarned = (d["rewardsEarned"] as? Number)?.toLong() ?: 0L,
                        dailyStreak = (d["dailyStreak"] as? Number)?.toLong() ?: 0L,
                        lastCheckInDate = (d["lastCheckInDate"] as? String).orEmpty(),
                        spinsUsedToday = (d["spinsUsedToday"] as? Number)?.toLong() ?: 0L,
                        lastSpinDate = (d["lastSpinDate"] as? String).orEmpty(),
                        adsWatchedToday = (d["adsWatchedToday"] as? Number)?.toLong() ?: 0L,
                        lastAdDate = (d["lastAdDate"] as? String).orEmpty(),
                        createdAt = snap.getTimestamp("createdAt"),
                        updatedAt = snap.getTimestamp("updatedAt")
                    )
                )
            }
        awaitClose { reg.remove() }
    }

    fun observeAdminAccess(user: FirebaseUser): Flow<Boolean> = callbackFlow {
        if (FirebaseProvider.isOwnerEmail(user.email)) {
            trySend(true)
            awaitClose {}
            return@callbackFlow
        }
        val reg = db.collection("admins").document(user.uid)
            .addSnapshotListener { snap, _ ->
                val active = snap != null && snap.exists() && (snap.getBoolean("active") ?: true)
                trySend(active)
            }
        awaitClose { reg.remove() }
    }

    fun observeSlots(tournamentId: String): Flow<List<TournamentSlot>> = callbackFlow {
        val reg = db.collection("tournaments").document(tournamentId)
            .collection("slots")
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents?.mapNotNull { doc ->
                    val d = doc.data ?: return@mapNotNull null
                    TournamentSlot(
                        slot = (d["slot"] as? Number)?.toInt() ?: doc.id.toIntOrNull() ?: return@mapNotNull null,
                        tournamentId = (d["tournamentId"] as? String).orEmpty().ifBlank { tournamentId },
                        userId = (d["userId"] as? String).orEmpty(),
                        ign = (d["ign"] as? String).orEmpty(),
                        ffuid = (d["ffuid"] as? String).orEmpty(),
                        feePaid = (d["feePaid"] as? Number)?.toLong() ?: 0L,
                        approvalStatus = (d["approvalStatus"] as? String).orEmpty().ifBlank { "approved" }
                    )
                }.orEmpty().sortedBy { it.slot }
                trySend(list)
            }
        awaitClose { reg.remove() }
    }

    fun observeMyRegistration(tournamentId: String, uid: String): Flow<RegistrationRecord?> = callbackFlow {
        val reg = db.collection("tournaments").document(tournamentId)
            .collection("registrations").document(uid)
            .addSnapshotListener { snap, _ ->
                if (snap != null && snap.exists()) {
                    trySend(
                        RegistrationRecord(
                            tournamentId = snap.getString("tournamentId").orEmpty().ifBlank { tournamentId },
                            userId = snap.getString("userId").orEmpty().ifBlank { uid },
                            slot = (snap.getLong("slot") ?: 0L).toInt()
                        )
                    )
                } else {
                    trySend(null)
                }
            }
        awaitClose { reg.remove() }
    }

    fun observeJoinedTournamentIds(uid: String, tournamentIds: List<String>): Flow<Set<String>> = callbackFlow {
        if (tournamentIds.isEmpty()) {
            trySend(emptySet())
            awaitClose {}
            return@callbackFlow
        }
        val joined = mutableSetOf<String>()
        val registrations = tournamentIds.distinct().take(40).map { tourId ->
            db.collection("tournaments").document(tourId)
                .collection("registrations").document(uid)
                .addSnapshotListener { snap, _ ->
                    if (snap != null && snap.exists()) {
                        joined.add(tourId)
                    } else {
                        joined.remove(tourId)
                    }
                    trySend(joined.toSet())
                }
        }
        awaitClose { registrations.forEach { it.remove() } }
    }

    fun observeMatchCredentials(tournamentId: String): Flow<MatchCredentials?> = callbackFlow {
        val reg = db.collection("tournaments").document(tournamentId)
            .collection("private").document("credentials")
            .addSnapshotListener { snap, err ->
                if (err != null || snap == null || !snap.exists()) {
                    trySend(null)
                    return@addSnapshotListener
                }
                trySend(
                    MatchCredentials(
                        room = snap.getString("room").orEmpty(),
                        rpass = snap.getString("rpass").orEmpty()
                    )
                )
            }
        awaitClose { reg.remove() }
    }

    fun observeNotifications(uid: String): Flow<List<InboxNotification>> = callbackFlow {
        val reg = db.collection("users").document(uid)
            .collection("inboxNotifications")
            .orderBy("createdAtMs", Query.Direction.DESCENDING)
            .limit(80)
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents?.mapNotNull { doc ->
                    val d = doc.data ?: return@mapNotNull null
                    val deleted = d["deleted"] as? Boolean ?: false
                    if (deleted) return@mapNotNull null
                    InboxNotification(
                        notificationId = (d["notificationId"] as? String).orEmpty().ifBlank { doc.id },
                        userId = (d["userId"] as? String).orEmpty().ifBlank { uid },
                        title = (d["title"] as? String).orEmpty(),
                        message = (d["message"] as? String).orEmpty(),
                        category = (d["category"] as? String).orEmpty().ifBlank { "announcement" },
                        priority = (d["priority"] as? String).orEmpty().ifBlank { "normal" },
                        tournamentId = (d["tournamentId"] as? String).orEmpty(),
                        read = d["read"] as? Boolean ?: false,
                        deleted = false,
                        createdAtMs = (d["createdAtMs"] as? Number)?.toLong() ?: 0L
                    )
                }.orEmpty()
                trySend(list)
            }
        awaitClose { reg.remove() }
    }

    fun observeUserPayments(uid: String): Flow<List<PaymentRecord>> = callbackFlow {
        val reg = db.collection("payments")
            .whereEqualTo("userId", uid)
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents?.mapNotNull { doc ->
                    PaymentRecord(
                        id = doc.id,
                        userId = doc.getString("userId").orEmpty(),
                        userIgn = doc.getString("userIgn").orEmpty(),
                        userEmail = doc.getString("userEmail").orEmpty(),
                        amount = doc.getLong("amount") ?: 0L,
                        utr = doc.getString("utr").orEmpty(),
                        screenshotUrl = doc.getString("screenshotUrl").orEmpty(),
                        status = doc.getString("status").orEmpty().ifBlank { "pending" },
                        createdAt = doc.getTimestamp("createdAt")
                    )
                }.orEmpty().sortedByDescending { it.createdAt?.seconds ?: 0L }
                trySend(list)
            }
        awaitClose { reg.remove() }
    }

    fun observeAllPayments(): Flow<List<PaymentRecord>> = callbackFlow {
        val reg = db.collection("payments")
            .limit(100)
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents?.mapNotNull { doc ->
                    PaymentRecord(
                        id = doc.id,
                        userId = doc.getString("userId").orEmpty(),
                        userIgn = doc.getString("userIgn").orEmpty(),
                        userEmail = doc.getString("userEmail").orEmpty(),
                        amount = doc.getLong("amount") ?: 0L,
                        utr = doc.getString("utr").orEmpty(),
                        screenshotUrl = doc.getString("screenshotUrl").orEmpty(),
                        status = doc.getString("status").orEmpty().ifBlank { "pending" },
                        createdAt = doc.getTimestamp("createdAt")
                    )
                }.orEmpty().sortedByDescending { it.createdAt?.seconds ?: 0L }
                trySend(list)
            }
        awaitClose { reg.remove() }
    }

    fun observeUserWithdrawals(uid: String): Flow<List<WithdrawalRecord>> = callbackFlow {
        val reg = db.collection("withdrawals")
            .whereEqualTo("userId", uid)
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents?.mapNotNull { doc ->
                    WithdrawalRecord(
                        id = doc.id,
                        userId = doc.getString("userId").orEmpty(),
                        userIgn = doc.getString("userIgn").orEmpty(),
                        userEmail = doc.getString("userEmail").orEmpty(),
                        method = doc.getString("method").orEmpty().ifBlank { "google_play" },
                        payoutTarget = doc.getString("payoutTarget").orEmpty(),
                        upiId = doc.getString("upiId").orEmpty(),
                        redeemCode = doc.getString("redeemCode").orEmpty(),
                        coinsRequested = doc.getLong("coinsRequested") ?: 0L,
                        amountRs = doc.getLong("amountRs") ?: 0L,
                        status = doc.getString("status").orEmpty().ifBlank { "pending" },
                        createdAt = doc.getTimestamp("createdAt")
                    )
                }.orEmpty().sortedByDescending { it.createdAt?.seconds ?: 0L }
                trySend(list)
            }
        awaitClose { reg.remove() }
    }

    fun observeLeaderboard(): Flow<List<LeaderboardEntry>> = callbackFlow {
        val reg = db.collection("leaderboard")
            .orderBy("rewardsEarned", Query.Direction.DESCENDING)
            .limit(25)
            .addSnapshotListener { snap, _ ->
                val list = snap?.documents?.mapNotNull { doc ->
                    LeaderboardEntry(
                        uid = doc.getString("uid").orEmpty().ifBlank { doc.id },
                        ign = doc.getString("ign").orEmpty().ifBlank { "Player" },
                        matchesPlayed = doc.getLong("matchesPlayed") ?: 0L,
                        totalKills = doc.getLong("totalKills") ?: 0L,
                        rewardsEarned = doc.getLong("rewardsEarned") ?: 0L
                    )
                }.orEmpty()
                trySend(list)
            }
        awaitClose { reg.remove() }
    }

    suspend fun ensureUserProfile(user: FirebaseUser, preferredName: String = ""): Result<Unit> = runCatching {
        val userRef = db.collection("users").document(user.uid)
        val snap = userRef.get().await()
        if (!snap.exists()) {
            val safeEmail = user.email?.takeIf { it.length >= 3 } ?: "${user.uid}@player.agbattle"
            val display = preferredName.ifBlank {
                user.displayName.orEmpty().ifBlank { safeEmail.substringBefore("@") }
            }.take(60)
            val payload = hashMapOf<String, Any>(
                "uid" to user.uid,
                "name" to display.take(80),
                "ign" to display.take(60),
                "ffuid" to "",
                "email" to safeEmail.take(120),
                "coins" to 0L,
                "winningCoins" to 0L,
                "totalCoinsEarned" to 0L,
                "totalCoinsSpent" to 0L,
                "banned" to false,
                "accountStatus" to "active",
                "verified" to user.isEmailVerified,
                "refCode" to generateRefCode(user.uid),
                "refBy" to "",
                "lastRefClaimId" to "",
                "matchesPlayed" to 0L,
                "tournamentsWon" to 0L,
                "totalKills" to 0L,
                "rewardsEarned" to 0L,
                "dailyStreak" to 0L,
                "spinsUsedToday" to 0L,
                "adsWatchedToday" to 0L,
                "watchCoins" to 0L,
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            )
            userRef.set(payload).await()
        }
    }

    suspend fun updateProfile(
        uid: String,
        ign: String,
        ffuid: String,
        bio: String
    ): Result<Unit> = runCatching {
        val cleanIgn = ign.trim().take(60)
        val cleanFfuid = ffuid.trim().filter { it.isDigit() }.take(14)
        require(cleanIgn.isNotEmpty()) { "In-game name cannot be empty." }
        if (cleanFfuid.isNotEmpty()) {
            require(cleanFfuid.length in 6..14) { "Free Fire UID must be 6 to 14 digits." }
        }
        val cleanBio = bio.trim().take(160)
        db.collection("users").document(uid).update(
            mapOf(
                "ign" to cleanIgn,
                "ffuid" to cleanFfuid,
                "bio" to cleanBio,
                "updatedAt" to FieldValue.serverTimestamp()
            )
        ).await()
    }

    suspend fun joinTournamentSlot(
        tournamentId: String,
        slotNumber: Int,
        ign: String,
        ffuid: String
    ): JoinResult {
        val user = auth.currentUser ?: return JoinResult.Error("Please sign in to join a match.")
        val cleanIgn = ign.trim().take(60)
        val cleanFfuid = ffuid.trim()
        if (cleanIgn.isEmpty()) return JoinResult.Error("Enter your in-game name.")
        if (!cleanFfuid.matches(Regex("^[0-9]{6,14}$"))) {
            return JoinResult.Error("Free Fire UID must be 6–14 digits.")
        }

        return try {
            val feePaid = db.runTransaction { tx ->
                val tourRef = db.collection("tournaments").document(tournamentId)
                val userRef = db.collection("users").document(user.uid)
                val slotRef = tourRef.collection("slots").document(slotNumber.toString())
                val regRef = tourRef.collection("registrations").document(user.uid)

                val tourSnap = tx.get(tourRef)
                if (!tourSnap.exists()) throw IllegalStateException("Tournament not found.")
                val status = tourSnap.getString("status").orEmpty()
                if (status != "open") throw IllegalStateException("Registrations are closed for this match.")
                val totalSlots = (tourSnap.getLong("slots") ?: 0L).toInt()
                val filledSlots = (tourSnap.getLong("filledSlots") ?: 0L).toInt()
                if (slotNumber !in 1..totalSlots) throw IllegalStateException("Selected slot is out of range.")
                if (filledSlots >= totalSlots) throw IllegalStateException("Match is full.")

                if (tx.get(regRef).exists()) throw IllegalStateException("You already joined this match.")
                if (tx.get(slotRef).exists()) throw IllegalStateException("Slot #$slotNumber was just taken. Pick another.")

                val userSnap = tx.get(userRef)
                if (!userSnap.exists()) throw IllegalStateException("Player profile missing. Please sign in again.")
                val coins = userSnap.getLong("coins") ?: 0L
                val fee = tourSnap.getLong("fee") ?: 0L
                if (coins < fee) throw IllegalStateException("Insufficient AG Coins. Need $fee coins.")

                tx.set(
                    regRef,
                    mapOf(
                        "userId" to user.uid,
                        "tournamentId" to tournamentId,
                        "slot" to slotNumber,
                        "createdAt" to FieldValue.serverTimestamp()
                    )
                )

                tx.set(
                    slotRef,
                    mapOf(
                        "slot" to slotNumber,
                        "tournamentId" to tournamentId,
                        "userId" to user.uid,
                        "ign" to cleanIgn,
                        "ffuid" to cleanFfuid,
                        "feePaid" to fee,
                        "approvalStatus" to "approved",
                        "createdAt" to FieldValue.serverTimestamp()
                    )
                )

                tx.update(
                    tourRef,
                    mapOf(
                        "filledSlots" to filledSlots + 1,
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                )

                val spent = (userSnap.getLong("totalCoinsSpent") ?: 0L) + fee
                val played = (userSnap.getLong("matchesPlayed") ?: 0L) + 1
                tx.update(
                    userRef,
                    mapOf(
                        "coins" to (coins - fee),
                        "totalCoinsSpent" to spent,
                        "matchesPlayed" to played,
                        "ign" to cleanIgn,
                        "ffuid" to cleanFfuid,
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                )
                fee
            }.await()
            JoinResult.Success(slotNumber, feePaid)
        } catch (e: Exception) {
            JoinResult.Error(e.message ?: "Unable to join match. Try again.")
        }
    }

    suspend fun claimDailyCheckIn(uid: String, rewardCoins: Long): Result<Long> = runCatching {
        val dayKey = todayKey()
        val iso = todayIso()
        val logId = "daily_checkin_$dayKey"
        val coinsToAdd = max(0L, min(500L, rewardCoins))

        db.runTransaction { tx ->
            val userRef = db.collection("users").document(uid)
            val logRef = userRef.collection("rewardLogs").document(logId)
            val userSnap = tx.get(userRef)
            if (tx.get(logRef).exists() || userSnap.getString("lastCheckInDate") == iso) {
                throw IllegalStateException("Daily check-in already claimed today.")
            }
            val currentCoins = userSnap.getLong("coins") ?: 0L
            val earned = userSnap.getLong("totalCoinsEarned") ?: 0L
            val streak = (userSnap.getLong("dailyStreak") ?: 0L) + 1L

            tx.set(
                logRef,
                mapOf(
                    "userId" to uid,
                    "type" to "daily_checkin",
                    "amount" to coinsToAdd,
                    "label" to "Daily Check-In",
                    "dayKey" to dayKey,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            )
            tx.update(
                userRef,
                mapOf(
                    "coins" to (currentCoins + coinsToAdd),
                    "totalCoinsEarned" to (earned + coinsToAdd),
                    "dailyStreak" to min(365L, streak),
                    "lastCheckInDate" to iso,
                    "lastRewardLogId" to logId,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            )
        }.await()
        coinsToAdd
    }

    suspend fun recordVerifiedAdReward(uid: String, coins: Long, dailyLimit: Long): Result<Long> = runCatching {
        val dayKey = todayKey()
        val iso = todayIso()
        val safeCoins = max(0L, min(500L, coins))

        db.runTransaction { tx ->
            val userRef = db.collection("users").document(uid)
            val userSnap = tx.get(userRef)
            val sameDay = userSnap.getString("lastAdDate") == iso
            val watchedToday = if (sameDay) (userSnap.getLong("adsWatchedToday") ?: 0L) else 0L
            if (watchedToday >= dailyLimit) {
                throw IllegalStateException("Daily rewarded ad limit reached ($dailyLimit/$dailyLimit).")
            }
            val nextCount = watchedToday + 1L
            val logId = "watch_ad_${dayKey}_$nextCount"
            val logRef = userRef.collection("rewardLogs").document(logId)
            val currentCoins = userSnap.getLong("coins") ?: 0L
            val earned = userSnap.getLong("totalCoinsEarned") ?: 0L

            tx.set(
                logRef,
                mapOf(
                    "userId" to uid,
                    "type" to "watch_ad",
                    "amount" to safeCoins,
                    "label" to "Rewarded Video Ad",
                    "dayKey" to dayKey,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            )
            tx.update(
                userRef,
                mapOf(
                    "coins" to (currentCoins + safeCoins),
                    "totalCoinsEarned" to (earned + safeCoins),
                    "adsWatchedToday" to nextCount,
                    "lastAdDate" to iso,
                    "lastRewardLogId" to logId,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            )
        }.await()
        safeCoins
    }

    suspend fun claimSpinReward(uid: String, slices: List<Long>, dailyLimit: Long): Result<Long> = runCatching {
        val dayKey = todayKey()
        val iso = todayIso()
        val safeSlices = slices.filter { it in 0..500 }.ifEmpty { listOf(1L, 2L, 5L, 10L) }
        val won = safeSlices.random()

        db.runTransaction { tx ->
            val userRef = db.collection("users").document(uid)
            val userSnap = tx.get(userRef)
            val sameDay = userSnap.getString("lastSpinDate") == iso
            val usedToday = if (sameDay) (userSnap.getLong("spinsUsedToday") ?: 0L) else 0L
            if (usedToday >= dailyLimit) {
                throw IllegalStateException("Daily spins exhausted ($dailyLimit/$dailyLimit).")
            }
            val nextCount = usedToday + 1L
            val logId = "spin_${dayKey}_$nextCount"
            val logRef = userRef.collection("rewardLogs").document(logId)
            val currentCoins = userSnap.getLong("coins") ?: 0L
            val earned = userSnap.getLong("totalCoinsEarned") ?: 0L

            tx.set(
                logRef,
                mapOf(
                    "userId" to uid,
                    "type" to "spin_win",
                    "amount" to won,
                    "label" to "Lucky Spin Win",
                    "dayKey" to dayKey,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            )
            tx.update(
                userRef,
                mapOf(
                    "coins" to (currentCoins + won),
                    "totalCoinsEarned" to (earned + won),
                    "spinsUsedToday" to nextCount,
                    "lastSpinDate" to iso,
                    "lastRewardLogId" to logId,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            )
        }.await()
        won
    }

    suspend fun submitTopupRequest(
        profile: UserProfile,
        amountRs: Long,
        utr: String,
        screenshotUrl: String
    ): Result<String> = runCatching {
        val cleanUtr = utr.trim().uppercase(Locale.US)
        require(cleanUtr.matches(Regex("^[A-Z0-9]{10,20}$"))) { "UTR must be 10–20 letters/digits." }
        require(amountRs in 1..100000) { "Enter a valid amount." }
        val cleanShot = screenshotUrl.trim()
        require(cleanShot.length >= 20 && cleanShot.length <= 450000) {
            "Provide a valid payment receipt URL or reference (min 20 characters)."
        }

        val id = sanitizeId("pay_${profile.uid.take(8)}_${System.currentTimeMillis()}")
        db.collection("payments").document(id).set(
            mapOf(
                "userId" to profile.uid,
                "userIgn" to profile.ign.take(60),
                "userEmail" to profile.email.take(120),
                "amount" to amountRs,
                "utr" to cleanUtr,
                "screenshotUrl" to cleanShot,
                "status" to "pending",
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp()
            )
        ).await()
        id
    }

    suspend fun submitWithdrawalRequest(
        profile: UserProfile,
        method: String,
        amountRs: Long,
        target: String,
        coinRate: Double
    ): Result<String> = runCatching {
        val cleanTarget = target.trim()
        require(method == "upi" || method == "google_play") { "Invalid withdrawal method." }
        if (method == "upi") {
            require(amountRs in 1000..5000) { "UPI withdrawal must be ₹1000 to ₹5000." }
            require(cleanTarget.matches(Regex("^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$"))) {
                "Enter a valid UPI ID (example@upi)."
            }
        } else {
            require(amountRs in 10..100) { "Google Play Redeem Code must be ₹10 to ₹100." }
            require(cleanTarget.length >= 3) { "Enter a valid delivery email." }
        }
        val coinsNeeded = max(1L, (amountRs * max(1.0, coinRate)).toLong())
        require(profile.winningCoins >= coinsNeeded) {
            "Insufficient Winning Coins. Need $coinsNeeded winning coins."
        }

        val id = sanitizeId("wd_${profile.uid.take(8)}_${System.currentTimeMillis()}")
        val payload = hashMapOf<String, Any>(
            "userId" to profile.uid,
            "userIgn" to profile.ign.take(60),
            "userEmail" to profile.email.take(120),
            "method" to method,
            "payoutTarget" to cleanTarget.take(120),
            "coinsRequested" to coinsNeeded,
            "amountRs" to amountRs,
            "status" to "pending",
            "createdAt" to FieldValue.serverTimestamp(),
            "updatedAt" to FieldValue.serverTimestamp()
        )
        if (method == "upi") {
            payload["upiId"] = cleanTarget.take(80)
        }
        db.collection("withdrawals").document(id).set(payload).await()
        id
    }

    suspend fun markNotificationRead(uid: String, notifId: String) {
        val now = System.currentTimeMillis()
        runCatching {
            db.collection("users").document(uid)
                .collection("inboxNotifications").document(notifId)
                .update(
                    mapOf(
                        "read" to true,
                        "readAtMs" to now,
                        "updatedAtMs" to now,
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                ).await()
        }
    }

    suspend fun markAllNotificationsRead(uid: String, items: List<InboxNotification>) {
        val unread = items.filter { !it.read }
        if (unread.isEmpty()) return
        val now = System.currentTimeMillis()
        val batch = db.batch()
        unread.take(200).forEach { notif ->
            val ref = db.collection("users").document(uid)
                .collection("inboxNotifications").document(notif.notificationId)
            batch.update(
                ref,
                mapOf(
                    "read" to true,
                    "readAtMs" to now,
                    "updatedAtMs" to now,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            )
        }
        runCatching { batch.commit().await() }
    }

    // Admin actions (enforced by Firestore rules on the backend)
    suspend fun adminUpdateRoomCredentials(
        tournamentId: String,
        roomId: String,
        roomPass: String
    ): Result<Unit> = runCatching {
        db.collection("tournaments").document(tournamentId)
            .collection("private").document("credentials")
            .set(
                mapOf(
                    "room" to roomId.trim().take(40),
                    "rpass" to roomPass.trim().take(40),
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
    }

    suspend fun adminUpdateTournamentStatus(
        tournamentId: String,
        status: TournamentStatus
    ): Result<Unit> = runCatching {
        db.collection("tournaments").document(tournamentId)
            .update(
                mapOf(
                    "status" to status.key,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
    }

    suspend fun adminDecidePayment(
        payment: PaymentRecord,
        approve: Boolean,
        adminEmail: String
    ): Result<Unit> = runCatching {
        db.runTransaction { tx ->
            val payRef = db.collection("payments").document(payment.id)
            val paySnap = tx.get(payRef)
            if (paySnap.getString("status") != "pending") {
                throw IllegalStateException("Payment already processed.")
            }
            val nextStatus = if (approve) "approved" else "rejected"
            tx.update(
                payRef,
                mapOf(
                    "status" to nextStatus,
                    "processedBy" to adminEmail.take(120),
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            )
            if (approve) {
                val userRef = db.collection("users").document(payment.userId)
                val userSnap = tx.get(userRef)
                val coins = userSnap.getLong("coins") ?: 0L
                val earned = userSnap.getLong("totalCoinsEarned") ?: 0L
                tx.update(
                    userRef,
                    mapOf(
                        "coins" to (coins + payment.amount),
                        "totalCoinsEarned" to (earned + payment.amount),
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                )
            }
        }.await()
    }
}

package com.agbattle.app.ui.screens

import android.app.Activity
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Casino
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.agbattle.app.data.AGBattleRepository
import com.agbattle.app.data.AdMobRewardManager
import com.agbattle.app.data.PublicSettings
import com.agbattle.app.data.UserProfile
import com.agbattle.app.ui.components.AGCard
import com.agbattle.app.ui.theme.AGBattleColors
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

@Composable
fun EarnScreen(
    activity: Activity,
    profile: UserProfile,
    settings: PublicSettings,
    repository: AGBattleRepository,
    adManager: AdMobRewardManager
) {
    val adState by adManager.state.collectAsState()
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current

    var actionMsg by remember { mutableStateOf<String?>(null) }
    var actionError by remember { mutableStateOf(false) }
    var busyAction by remember { mutableStateOf(false) }

    val todayIso = remember {
        SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("Asia/Kolkata")
        }.format(Date())
    }
    val checkInDoneToday = profile.lastCheckInDate == todayIso
    val adsUsedToday = if (profile.lastAdDate == todayIso) profile.adsWatchedToday else 0L
    val spinsUsedToday = if (profile.lastSpinDate == todayIso) profile.spinsUsedToday else 0L

    LaunchedEffect(Unit) {
        if (!adState.consentResolved) {
            adManager.requestConsent(activity)
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Column {
                Text(
                    text = "EARN AG COINS",
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Black,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Text(
                    text = "Complete daily rewards and watch verified video ads.",
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        // Feedback banner
        val feedback = adState.errorMessage ?: adState.statusMessage ?: actionMsg
        if (!feedback.isNullOrBlank()) {
            val isErr = adState.errorMessage != null || (adState.statusMessage == null && actionError)
            item {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = (if (isErr) AGBattleColors.EmberRed else AGBattleColors.SuccessGreen).copy(alpha = 0.16f),
                    border = BorderStroke(
                        1.dp,
                        (if (isErr) AGBattleColors.EmberRed else AGBattleColors.SuccessGreen).copy(alpha = 0.5f)
                    ),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = feedback,
                        color = if (isErr) AGBattleColors.EmberRed else AGBattleColors.SuccessGreen,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }
        }

        // Watch & Earn (Real Google Mobile Ads SDK Rewarded Video)
        if (settings.watchAdsEnabled && settings.admobEnabled) {
            item {
                AGCard(borderColor = AGBattleColors.ElectricBlue.copy(alpha = 0.55f)) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(44.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(AGBattleColors.ElectricBlue.copy(alpha = 0.18f)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(Icons.Outlined.PlayCircle, null, tint = AGBattleColors.ElectricBlue, modifier = Modifier.size(26.dp))
                            }
                            Spacer(modifier = Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text("Watch & Earn Video", fontWeight = FontWeight.Black, fontSize = 16.sp, color = MaterialTheme.colorScheme.onSurface)
                                Text(
                                    text = "+${settings.admobRewardedCoins} Coins • Server-Verified • $adsUsedToday/${settings.watchAdsDailyLimit} today",
                                    fontSize = 12.sp,
                                    color = AGBattleColors.Gold,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(12.dp))
                        Button(
                            onClick = {
                                adManager.clearFeedback()
                                actionMsg = null
                                scope.launch {
                                    adManager.loadAndShowRewardedAd(activity, settings) { coins ->
                                        val res = repository.recordVerifiedAdReward(
                                            uid = profile.uid,
                                            coins = coins,
                                            dailyLimit = settings.watchAdsDailyLimit
                                        )
                                        res.onFailure { err ->
                                            actionError = true
                                            actionMsg = err.message ?: "Unable to log reward."
                                        }
                                    }
                                }
                            },
                            enabled = !adState.isLoading && !adState.isShowing && !adState.isVerifying && adsUsedToday < settings.watchAdsDailyLimit,
                            modifier = Modifier.fillMaxWidth().height(46.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = AGBattleColors.ElectricBlue)
                        ) {
                            if (adState.isLoading || adState.isVerifying) {
                                CircularProgressIndicator(Modifier.size(18.dp), color = Color.White, strokeWidth = 2.dp)
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    text = if (adState.isVerifying) "VERIFYING..." else "LOADING AD...",
                                    color = Color.White,
                                    fontWeight = FontWeight.Black
                                )
                            } else {
                                Text(
                                    text = if (adsUsedToday >= settings.watchAdsDailyLimit) "DAILY LIMIT REACHED" else "WATCH VIDEO AD",
                                    color = Color.White,
                                    fontWeight = FontWeight.Black
                                )
                            }
                        }
                    }
                }
            }
        }

        // Daily Check-in
        if (settings.dailyTasksEnabled) {
            item {
                AGCard(borderColor = AGBattleColors.Gold.copy(alpha = 0.45f)) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(16.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(44.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(AGBattleColors.Gold.copy(alpha = 0.16f)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(Icons.Outlined.CalendarToday, null, tint = AGBattleColors.Gold, modifier = Modifier.size(22.dp))
                        }
                        Spacer(modifier = Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Daily Check-In", fontWeight = FontWeight.Black, fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurface)
                            Text(
                                text = "+${settings.dailyCheckInCoins} Coins • Streak: ${profile.dailyStreak} days",
                                fontSize = 12.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Button(
                            onClick = {
                                busyAction = true
                                actionMsg = null
                                scope.launch {
                                    repository.claimDailyCheckIn(profile.uid, settings.dailyCheckInCoins).fold(
                                        onSuccess = { coins ->
                                            actionError = false
                                            actionMsg = "+$coins AG Coins claimed for Daily Check-In!"
                                        },
                                        onFailure = { err ->
                                            actionError = true
                                            actionMsg = err.message ?: "Check-in failed."
                                        }
                                    )
                                    busyAction = false
                                }
                            },
                            enabled = !checkInDoneToday && !busyAction,
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = AGBattleColors.Amber)
                        ) {
                            Text(if (checkInDoneToday) "DONE" else "CLAIM", color = Color(0xFF1A0F00), fontWeight = FontWeight.Black, fontSize = 12.sp)
                        }
                    }
                }
            }
        }

        // Lucky Spin
        if (settings.spinEnabled) {
            item {
                AGCard(borderColor = AGBattleColors.RoyalViolet.copy(alpha = 0.5f)) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(16.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(44.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(AGBattleColors.RoyalViolet.copy(alpha = 0.18f)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(Icons.Outlined.Casino, null, tint = AGBattleColors.RoyalViolet, modifier = Modifier.size(24.dp))
                        }
                        Spacer(modifier = Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Lucky Spin", fontWeight = FontWeight.Black, fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurface)
                            Text(
                                text = "$spinsUsedToday/${settings.spinsDailyLimit} used today • Win up to ${settings.spinSlices.maxOrNull() ?: 15} coins",
                                fontSize = 12.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Button(
                            onClick = {
                                busyAction = true
                                actionMsg = null
                                scope.launch {
                                    repository.claimSpinReward(profile.uid, settings.spinSlices, settings.spinsDailyLimit).fold(
                                        onSuccess = { coins ->
                                            actionError = false
                                            actionMsg = if (coins > 0) "You won +$coins AG Coins on Lucky Spin!" else "Better luck on your next spin!"
                                        },
                                        onFailure = { err ->
                                            actionError = true
                                            actionMsg = err.message ?: "Spin failed."
                                        }
                                    )
                                    busyAction = false
                                }
                            },
                            enabled = spinsUsedToday < settings.spinsDailyLimit && !busyAction,
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = AGBattleColors.RoyalViolet)
                        ) {
                            Text("SPIN", color = Color.White, fontWeight = FontWeight.Black, fontSize = 12.sp)
                        }
                    }
                }
            }
        }

        // Referral card
        if (settings.referralEnabled && profile.refCode.isNotBlank()) {
            item {
                AGCard(borderColor = AGBattleColors.SuccessGreen.copy(alpha = 0.45f)) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Outlined.Share, null, tint = AGBattleColors.SuccessGreen, modifier = Modifier.size(20.dp))
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("Refer & Earn", fontWeight = FontWeight.Black, fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurface)
                        }
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                            text = "Share your code. You earn ${settings.refRef} coins and your friend gets ${settings.refUser} coins!",
                            fontSize = 12.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(modifier = Modifier.height(10.dp))
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = MaterialTheme.colorScheme.surface,
                            border = BorderStroke(1.dp, AGBattleColors.SuccessGreen.copy(alpha = 0.45f)),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(
                                    text = profile.refCode,
                                    color = AGBattleColors.SuccessGreen,
                                    fontWeight = FontWeight.Black,
                                    fontSize = 16.sp,
                                    letterSpacing = 2.sp
                                )
                                IconButton(onClick = {
                                    clipboard.setText(AnnotatedString(profile.refCode))
                                    actionError = false
                                    actionMsg = "Referral code ${profile.refCode} copied!"
                                }) {
                                    Icon(Icons.Outlined.ContentCopy, contentDescription = "Copy code", tint = AGBattleColors.SuccessGreen)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

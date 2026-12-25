package com.agbattle.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.agbattle.app.data.AGBattleRepository
import com.agbattle.app.data.PublicSettings
import com.agbattle.app.data.UserProfile
import com.agbattle.app.ui.components.AGCard
import com.agbattle.app.ui.components.EmptyArenaState
import com.agbattle.app.ui.theme.AGBattleColors
import kotlinx.coroutines.launch

@Composable
fun WalletScreen(
    profile: UserProfile,
    settings: PublicSettings,
    repository: AGBattleRepository
) {
    val payments by remember(profile.uid) { repository.observeUserPayments(profile.uid) }.collectAsState(initial = emptyList())
    val withdrawals by remember(profile.uid) { repository.observeUserWithdrawals(profile.uid) }.collectAsState(initial = emptyList())

    var tab by remember { mutableIntStateOf(0) } // 0=Add Coins, 1=Withdraw, 2=History
    var topupAmount by remember { mutableStateOf(settings.minTopup.toString()) }
    var utr by remember { mutableStateOf("") }
    var receiptRef by remember { mutableStateOf("") }

    var withdrawMethod by remember { mutableStateOf("google_play") }
    var withdrawAmount by remember { mutableStateOf("10") }
    var withdrawTarget by remember { mutableStateOf(profile.email) }

    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<String?>(null) }
    var isError by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        // Balance card
        item {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(18.dp),
                color = Color.Transparent,
                border = BorderStroke(1.dp, AGBattleColors.Gold.copy(alpha = 0.45f))
            ) {
                Column(
                    modifier = Modifier
                        .background(
                            Brush.linearGradient(
                                listOf(AGBattleColors.NavyCard, Color(0xFF192852), Color(0xFF2B2210))
                            )
                        )
                        .padding(18.dp)
                ) {
                    Text("TOTAL AG COINS", color = Color(0xFFC5D5F2), fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    Text("${profile.coins}", color = AGBattleColors.Gold, fontSize = 34.sp, fontWeight = FontWeight.Black)
                    Spacer(modifier = Modifier.height(10.dp))
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column {
                            Text("WINNING COINS", color = Color(0xFFB7C7E6), fontSize = 10.sp, fontWeight = FontWeight.Bold)
                            Text("${profile.winningCoins}", color = AGBattleColors.SuccessGreen, fontSize = 18.sp, fontWeight = FontWeight.Black)
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text("LIFETIME EARNED", color = Color(0xFFB7C7E6), fontSize = 10.sp, fontWeight = FontWeight.Bold)
                            Text("${profile.totalCoinsEarned}", color = AGBattleColors.ElectricBlue, fontSize = 18.sp, fontWeight = FontWeight.Black)
                        }
                    }
                }
            }
        }

        item {
            TabRow(
                selectedTabIndex = tab,
                containerColor = MaterialTheme.colorScheme.surface,
                contentColor = AGBattleColors.ElectricBlue
            ) {
                listOf("Add Coins", "Withdraw", "History").forEachIndexed { idx, label ->
                    Tab(
                        selected = tab == idx,
                        onClick = { tab = idx; msg = null },
                        text = { Text(label, fontWeight = FontWeight.Bold, fontSize = 12.sp) }
                    )
                }
            }
        }

        msg?.let { text ->
            item {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = (if (isError) AGBattleColors.EmberRed else AGBattleColors.SuccessGreen).copy(alpha = 0.16f),
                    border = BorderStroke(1.dp, (if (isError) AGBattleColors.EmberRed else AGBattleColors.SuccessGreen).copy(alpha = 0.5f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = text,
                        color = if (isError) AGBattleColors.EmberRed else AGBattleColors.SuccessGreen,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }
        }

        if (tab == 0) {
            item {
                AGCard {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("UPI TOP-UP REQUEST", fontWeight = FontWeight.Black, fontSize = 13.sp, color = AGBattleColors.ElectricBlue)
                        if (settings.upiId.isNotBlank()) {
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = MaterialTheme.colorScheme.surface,
                                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                            ) {
                                Text(
                                    text = "Pay via UPI to: ${settings.upiId}",
                                    fontWeight = FontWeight.Bold,
                                    color = AGBattleColors.Gold,
                                    fontSize = 13.sp,
                                    modifier = Modifier.fillMaxWidth().padding(10.dp)
                                )
                            }
                        }
                        OutlinedTextField(
                            value = topupAmount,
                            onValueChange = { topupAmount = it.filter(Char::isDigit) },
                            label = { Text("Amount (₹) — Min ₹${settings.minTopup}") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = utr,
                            onValueChange = { utr = it.filter(Char::isLetterOrDigit).take(20) },
                            label = { Text("UTR / Transaction Reference (10–20 chars)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = receiptRef,
                            onValueChange = { receiptRef = it },
                            label = { Text("Receipt Screenshot URL (https://...)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        Button(
                            onClick = {
                                val amt = topupAmount.toLongOrNull() ?: 0L
                                busy = true
                                msg = null
                                scope.launch {
                                    repository.submitTopupRequest(profile, amt, utr, receiptRef).fold(
                                        onSuccess = {
                                            isError = false
                                            msg = "Top-up request submitted! Admin will verify UTR shortly."
                                            utr = ""
                                            receiptRef = ""
                                        },
                                        onFailure = { err ->
                                            isError = true
                                            msg = err.message ?: "Unable to submit top-up."
                                        }
                                    )
                                    busy = false
                                }
                            },
                            enabled = !busy,
                            modifier = Modifier.fillMaxWidth().height(46.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = AGBattleColors.ElectricBlue)
                        ) {
                            if (busy) CircularProgressIndicator(Modifier.size(18.dp), color = Color.White, strokeWidth = 2.dp)
                            else Text("SUBMIT TOP-UP", color = Color.White, fontWeight = FontWeight.Black)
                        }
                    }
                }
            }
        } else if (tab == 1) {
            item {
                AGCard {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("WITHDRAW WINNINGS", fontWeight = FontWeight.Black, fontSize = 13.sp, color = AGBattleColors.SuccessGreen)
                        Text(settings.withdrawNoticeText, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            FilterChip(
                                selected = withdrawMethod == "google_play",
                                onClick = {
                                    withdrawMethod = "google_play"
                                    withdrawAmount = "10"
                                    withdrawTarget = profile.email
                                },
                                label = { Text("Play Redeem") }
                            )
                            FilterChip(
                                selected = withdrawMethod == "upi",
                                onClick = {
                                    withdrawMethod = "upi"
                                    withdrawAmount = "1000"
                                    withdrawTarget = ""
                                },
                                label = { Text("UPI Transfer") }
                            )
                        }
                        OutlinedTextField(
                            value = withdrawAmount,
                            onValueChange = { withdrawAmount = it.filter(Char::isDigit) },
                            label = { Text(if (withdrawMethod == "upi") "Amount (₹1000–₹5000)" else "Amount (₹10–₹100)") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            modifier = Modifier.fillMaxWidth()
                        )
                        OutlinedTextField(
                            value = withdrawTarget,
                            onValueChange = { withdrawTarget = it },
                            label = { Text(if (withdrawMethod == "upi") "Your UPI ID (name@upi)" else "Delivery Email") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        Button(
                            onClick = {
                                val amt = withdrawAmount.toLongOrNull() ?: 0L
                                busy = true
                                msg = null
                                scope.launch {
                                    repository.submitWithdrawalRequest(
                                        profile = profile,
                                        method = withdrawMethod,
                                        amountRs = amt,
                                        target = withdrawTarget,
                                        coinRate = settings.withdrawCoinRate
                                    ).fold(
                                        onSuccess = {
                                            isError = false
                                            msg = "Withdrawal request submitted for review!"
                                        },
                                        onFailure = { err ->
                                            isError = true
                                            msg = err.message ?: "Withdrawal failed."
                                        }
                                    )
                                    busy = false
                                }
                            },
                            enabled = !busy,
                            modifier = Modifier.fillMaxWidth().height(46.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = AGBattleColors.SuccessGreen)
                        ) {
                            if (busy) CircularProgressIndicator(Modifier.size(18.dp), color = Color.White, strokeWidth = 2.dp)
                            else Text("REQUEST WITHDRAWAL", color = Color.White, fontWeight = FontWeight.Black)
                        }
                    }
                }
            }
        } else {
            if (payments.isEmpty() && withdrawals.isEmpty()) {
                item { EmptyArenaState("No transactions yet", "Your deposits and withdrawals will appear here.") }
            } else {
                items(payments, key = { "pay_${it.id}" }) { p ->
                    AGCard {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(12.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text("Top-Up • UTR ${p.utr}", fontWeight = FontWeight.Bold, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurface)
                                Text("Status: ${p.status.uppercase()}", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Text("+₹${p.amount}", fontWeight = FontWeight.Black, color = AGBattleColors.Gold, fontSize = 15.sp)
                        }
                    }
                }
                items(withdrawals, key = { "wd_${it.id}" }) { w ->
                    AGCard {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(12.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text("Withdraw • ${w.method.uppercase()}", fontWeight = FontWeight.Bold, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurface)
                                Text("${w.payoutTarget} • ${w.status.uppercase()}", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Text("-₹${w.amountRs}", fontWeight = FontWeight.Black, color = AGBattleColors.EmberRed, fontSize = 15.sp)
                        }
                    }
                }
            }
        }
    }
}

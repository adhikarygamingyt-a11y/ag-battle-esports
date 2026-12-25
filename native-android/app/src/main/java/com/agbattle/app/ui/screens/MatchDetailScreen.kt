package com.agbattle.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.VpnKey
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.agbattle.app.data.AGBattleRepository
import com.agbattle.app.data.JoinResult
import com.agbattle.app.data.Tournament
import com.agbattle.app.data.TournamentStatus
import com.agbattle.app.data.UserProfile
import com.agbattle.app.ui.components.AGCard
import com.agbattle.app.ui.components.AGSimpleSubScreenHeader
import com.agbattle.app.ui.components.StatusTag
import com.agbattle.app.ui.theme.AGBattleColors
import kotlinx.coroutines.launch

@Composable
fun MatchDetailScreen(
    tournament: Tournament,
    profile: UserProfile,
    repository: AGBattleRepository,
    isAdmin: Boolean,
    onBack: () -> Unit
) {
    val slots by remember(tournament.id) { repository.observeSlots(tournament.id) }.collectAsState(initial = emptyList())
    val myReg by remember(tournament.id, profile.uid) {
        repository.observeMyRegistration(tournament.id, profile.uid)
    }.collectAsState(initial = null)
    val creds by remember(tournament.id, myReg, isAdmin) {
        if (myReg != null || isAdmin) repository.observeMatchCredentials(tournament.id)
        else kotlinx.coroutines.flow.flowOf(null)
    }.collectAsState(initial = null)

    val takenSlotMap = remember(slots) { slots.associateBy { it.slot } }
    var selectedSlot by remember { mutableIntStateOf(0) }
    var showJoinDialog by remember { mutableStateOf(false) }
    var ignInput by remember(profile.ign) { mutableStateOf(profile.ign) }
    var ffuidInput by remember(profile.ffuid) { mutableStateOf(profile.ffuid) }
    var joining by remember { mutableStateOf(false) }
    var feedbackMsg by remember { mutableStateOf<String?>(null) }
    var isError by remember { mutableStateOf(false) }

    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current

    Column(modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        AGSimpleSubScreenHeader(title = tournament.mode, onBack = onBack)

        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(160.dp)
                        .clip(RoundedCornerShape(18.dp))
                        .background(
                            Brush.linearGradient(
                                listOf(AGBattleColors.NavyBg, AGBattleColors.NavyCard, AGBattleColors.ElectricBlue.copy(alpha = 0.25f))
                            )
                        )
                ) {
                    if (tournament.displayImage.isNotBlank()) {
                        AsyncImage(
                            model = tournament.displayImage,
                            contentDescription = tournament.title,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.matchParentSize()
                        )
                        Box(
                            modifier = Modifier
                                .matchParentSize()
                                .background(
                                    Brush.verticalGradient(
                                        listOf(Color.Black.copy(alpha = 0.15f), Color.Black.copy(alpha = 0.88f))
                                    )
                                )
                        )
                    }
                    Column(
                        modifier = Modifier
                            .align(Alignment.BottomStart)
                            .padding(14.dp)
                    ) {
                        StatusTag(tournament.status)
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(tournament.title, color = Color.White, fontWeight = FontWeight.Black, fontSize = 19.sp)
                        Text(
                            text = "${tournament.map} • ${tournament.matchType} • ${tournament.version} • ${tournament.time.ifBlank { "Scheduled Soon" }}",
                            color = Color(0xFFD5E1F8),
                            fontSize = 12.sp
                        )
                    }
                }
            }

            item {
                AGCard {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        StatColumn("PRIZE POOL", "₹${tournament.prize}", AGBattleColors.Gold)
                        StatColumn("PER KILL", "₹${tournament.perKill}", AGBattleColors.Amber)
                        StatColumn(
                            "ENTRY FEE",
                            if (tournament.fee == 0L) "FREE" else "${tournament.fee} Coins",
                            AGBattleColors.ElectricBlue
                        )
                        StatColumn("SLOTS", "${tournament.filledSlots}/${tournament.slots}", MaterialTheme.colorScheme.onSurface)
                    }
                }
            }

            // Room ID & Password card
            item {
                AGCard(
                    borderColor = if (myReg != null || isAdmin) AGBattleColors.SuccessGreen.copy(alpha = 0.55f)
                    else MaterialTheme.colorScheme.outline
                ) {
                    Column(modifier = Modifier.padding(14.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                imageVector = if (myReg != null || isAdmin) Icons.Outlined.VpnKey else Icons.Outlined.Lock,
                                contentDescription = null,
                                tint = if (myReg != null || isAdmin) AGBattleColors.SuccessGreen else AGBattleColors.Amber,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = "ROOM ID & PASSWORD",
                                fontWeight = FontWeight.Black,
                                fontSize = 12.sp,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                        }
                        Spacer(modifier = Modifier.height(8.dp))
                        if (myReg == null && !isAdmin) {
                            Text(
                                text = "Join a slot to unlock Room ID and Password before the match starts.",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                fontSize = 12.sp
                            )
                        } else if (creds == null || creds!!.room.isBlank()) {
                            Text(
                                text = "Slot #${myReg?.slot ?: "-"} confirmed. Room ID & Password will appear here ~10 min before start.",
                                color = AGBattleColors.Amber,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        } else {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column {
                                    Text("Room ID: ${creds!!.room}", fontWeight = FontWeight.Black, color = AGBattleColors.SuccessGreen, fontSize = 15.sp)
                                    Text("Password: ${creds!!.rpass.ifBlank { "None" }}", fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface, fontSize = 14.sp)
                                }
                                IconButton(onClick = {
                                    clipboard.setText(AnnotatedString("Room ID: ${creds!!.room}\nPassword: ${creds!!.rpass}"))
                                    feedbackMsg = "Room credentials copied."
                                    isError = false
                                }) {
                                    Icon(Icons.Outlined.ContentCopy, contentDescription = "Copy", tint = AGBattleColors.ElectricBlue)
                                }
                            }
                        }
                    }
                }
            }

            feedbackMsg?.let { msg ->
                item {
                    Surface(
                        color = (if (isError) AGBattleColors.EmberRed else AGBattleColors.SuccessGreen).copy(alpha = 0.16f),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(
                            1.dp,
                            (if (isError) AGBattleColors.EmberRed else AGBattleColors.SuccessGreen).copy(alpha = 0.5f)
                        ),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = msg,
                            color = if (isError) AGBattleColors.EmberRed else AGBattleColors.SuccessGreen,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }
            }

            // Slot Picker Grid
            item {
                Text(
                    text = if (myReg != null) "YOUR SLOT: #${myReg!!.slot}" else "STEP 1: SELECT YOUR SLOT",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Black,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    letterSpacing = 0.8.sp
                )
            }

            item {
                AGCard {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        val rows = (1..tournament.slots).toList().chunked(4)
                        rows.forEach { rowSlots ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                rowSlots.forEach { slotNo ->
                                    val taken = takenSlotMap[slotNo]
                                    val isMine = taken?.userId == profile.uid
                                    val isSelected = selectedSlot == slotNo && myReg == null
                                    val bg = when {
                                        isMine -> AGBattleColors.SuccessGreen.copy(alpha = 0.25f)
                                        taken != null -> AGBattleColors.EmberRed.copy(alpha = 0.18f)
                                        isSelected -> AGBattleColors.ElectricBlue.copy(alpha = 0.28f)
                                        else -> MaterialTheme.colorScheme.surface
                                    }
                                    val border = when {
                                        isMine -> AGBattleColors.SuccessGreen
                                        taken != null -> AGBattleColors.EmberRed.copy(alpha = 0.5f)
                                        isSelected -> AGBattleColors.ElectricBlue
                                        else -> MaterialTheme.colorScheme.outline
                                    }
                                    Box(
                                        modifier = Modifier
                                            .weight(1f)
                                            .height(48.dp)
                                            .clip(RoundedCornerShape(10.dp))
                                            .background(bg)
                                            .border(1.dp, border, RoundedCornerShape(10.dp))
                                            .clickable(enabled = taken == null && myReg == null && tournament.status == TournamentStatus.OPEN) {
                                                selectedSlot = slotNo
                                            },
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                            Text(
                                                text = "#$slotNo",
                                                color = if (taken != null && !isMine) AGBattleColors.EmberRed else MaterialTheme.colorScheme.onSurface,
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.Black
                                            )
                                            Text(
                                                text = when {
                                                    isMine -> "YOU"
                                                    taken != null -> taken.ign.take(6)
                                                    isSelected -> "PICK"
                                                    else -> "OPEN"
                                                },
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                fontSize = 9.sp,
                                                maxLines = 1,
                                                textAlign = TextAlign.Center
                                            )
                                        }
                                    }
                                }
                                repeat(4 - rowSlots.size) {
                                    Spacer(modifier = Modifier.weight(1f))
                                }
                            }
                        }
                    }
                }
            }

            // Rules card
            if (tournament.rules.isNotBlank()) {
                item {
                    AGCard {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Text("MATCH RULES", fontWeight = FontWeight.Black, fontSize = 12.sp, color = AGBattleColors.Amber)
                            Spacer(modifier = Modifier.height(6.dp))
                            Text(tournament.rules, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }

        // Fixed bottom Join bar
        Surface(
            modifier = Modifier.fillMaxWidth(),
            color = MaterialTheme.colorScheme.surface,
            shadowElevation = 10.dp
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column {
                    Text(
                        text = if (myReg != null) "REGISTERED" else if (selectedSlot > 0) "SLOT #$selectedSlot SELECTED" else "SELECT A SLOT",
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Text(
                        text = if (tournament.fee == 0L) "FREE ENTRY" else "${tournament.fee} AG Coins",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Black,
                        color = AGBattleColors.Gold
                    )
                }
                Button(
                    onClick = { showJoinDialog = true },
                    enabled = myReg == null && selectedSlot > 0 && tournament.status == TournamentStatus.OPEN && !joining,
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = AGBattleColors.ElectricBlue),
                    modifier = Modifier.height(46.dp)
                ) {
                    Text(
                        text = when {
                            myReg != null -> "JOINED #${myReg!!.slot}"
                            tournament.status != TournamentStatus.OPEN -> tournament.status.label.uppercase()
                            else -> "JOIN NOW"
                        },
                        fontWeight = FontWeight.Black,
                        color = Color.White
                    )
                }
            }
        }
    }

    if (showJoinDialog) {
        AlertDialog(
            onDismissRequest = { if (!joining) showJoinDialog = false },
            title = { Text("Confirm Slot #$selectedSlot", fontWeight = FontWeight.Black) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "Entry Fee: ${if (tournament.fee == 0L) "FREE" else "${tournament.fee} AG Coins"} (Balance: ${profile.coins})",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = AGBattleColors.Gold
                    )
                    OutlinedTextField(
                        value = ignInput,
                        onValueChange = { ignInput = it },
                        label = { Text("Free Fire In-Game Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = ffuidInput,
                        onValueChange = { ffuidInput = it.filter(Char::isDigit).take(14) },
                        label = { Text("Free Fire UID (6–14 digits)") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(
                    enabled = !joining,
                    onClick = {
                        joining = true
                        scope.launch {
                            val res = repository.joinTournamentSlot(
                                tournamentId = tournament.id,
                                slotNumber = selectedSlot,
                                ign = ignInput,
                                ffuid = ffuidInput
                            )
                            joining = false
                            showJoinDialog = false
                            when (res) {
                                is JoinResult.Success -> {
                                    isError = false
                                    feedbackMsg = "Successfully joined Slot #${res.slot}!"
                                }
                                is JoinResult.Error -> {
                                    isError = true
                                    feedbackMsg = res.message
                                }
                            }
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = AGBattleColors.ElectricBlue)
                ) {
                    if (joining) CircularProgressIndicator(Modifier.size(16.dp), color = Color.White, strokeWidth = 2.dp)
                    else Text("CONFIRM JOIN", color = Color.White, fontWeight = FontWeight.Black)
                }
            },
            dismissButton = {
                TextButton(enabled = !joining, onClick = { showJoinDialog = false }) { Text("Cancel") }
            }
        )
    }
}

@Composable
private fun StatColumn(label: String, value: String, color: Color) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(label, fontSize = 9.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(modifier = Modifier.height(2.dp))
        Text(value, fontSize = 14.sp, fontWeight = FontWeight.Black, color = color)
    }
}

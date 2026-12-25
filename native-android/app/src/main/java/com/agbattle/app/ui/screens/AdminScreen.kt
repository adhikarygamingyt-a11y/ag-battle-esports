package com.agbattle.app.ui.screens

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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.agbattle.app.data.AGBattleRepository
import com.agbattle.app.data.Tournament
import com.agbattle.app.data.TournamentStatus
import com.agbattle.app.ui.components.AGCard
import com.agbattle.app.ui.components.AGSimpleSubScreenHeader
import com.agbattle.app.ui.components.StatusTag
import com.agbattle.app.ui.theme.AGBattleColors
import kotlinx.coroutines.launch

@Composable
fun AdminScreen(
    adminEmail: String,
    tournaments: List<Tournament>,
    repository: AGBattleRepository,
    onBack: () -> Unit
) {
    val allPayments by remember { repository.observeAllPayments() }.collectAsState(initial = emptyList())
    var tab by remember { mutableIntStateOf(0) } // 0=Rooms, 1=Payments
    var editingTour by remember { mutableStateOf<Tournament?>(null) }
    var roomId by remember { mutableStateOf("") }
    var roomPass by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    val pendingPayments = remember(allPayments) { allPayments.filter { it.status == "pending" } }

    Column(modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        AGSimpleSubScreenHeader(title = "Admin Console", onBack = onBack)

        TabRow(selectedTabIndex = tab, containerColor = MaterialTheme.colorScheme.surface) {
            Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text("Rooms (${tournaments.size})", fontWeight = FontWeight.Bold) })
            Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text("Payments (${pendingPayments.size})", fontWeight = FontWeight.Bold) })
        }

        msg?.let {
            Text(
                text = it,
                color = AGBattleColors.SuccessGreen,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
            )
        }

        if (tab == 0) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                items(tournaments, key = { it.id }) { tour ->
                    AGCard {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(tour.title, fontWeight = FontWeight.Black, fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
                                StatusTag(tour.status)
                            }
                            Text("${tour.mode} • ${tour.filledSlots}/${tour.slots} joined • ₹${tour.prize}", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(modifier = Modifier.height(10.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = { editingTour = tour; roomId = ""; roomPass = "" },
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = AGBattleColors.ElectricBlue)
                                ) {
                                    Text("Set Room ID", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 11.sp)
                                }
                                if (tour.status == TournamentStatus.OPEN) {
                                    OutlinedButton(onClick = {
                                        scope.launch {
                                            repository.adminUpdateTournamentStatus(tour.id, TournamentStatus.ONGOING)
                                            msg = "${tour.title} marked LIVE."
                                        }
                                    }) { Text("Go Live", fontSize = 11.sp) }
                                } else if (tour.status == TournamentStatus.ONGOING) {
                                    OutlinedButton(onClick = {
                                        scope.launch {
                                            repository.adminUpdateTournamentStatus(tour.id, TournamentStatus.DONE)
                                            msg = "${tour.title} marked DONE."
                                        }
                                    }) { Text("Finish", fontSize = 11.sp) }
                                }
                            }
                        }
                    }
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                items(pendingPayments, key = { it.id }) { pay ->
                    AGCard {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(pay.userIgn, fontWeight = FontWeight.Black, fontSize = 15.sp, color = MaterialTheme.colorScheme.onSurface)
                                Text("₹${pay.amount}", fontWeight = FontWeight.Black, color = AGBattleColors.Gold, fontSize = 16.sp)
                            }
                            Text("UTR: ${pay.utr} • ${pay.userEmail}", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(modifier = Modifier.height(10.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = {
                                        scope.launch {
                                            repository.adminDecidePayment(pay, approve = true, adminEmail = adminEmail).fold(
                                                onSuccess = { msg = "Approved ₹${pay.amount} for ${pay.userIgn}." },
                                                onFailure = { msg = it.message ?: "Approval failed." }
                                            )
                                        }
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = AGBattleColors.SuccessGreen)
                                ) { Text("APPROVE", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 11.sp) }
                                Spacer(modifier = Modifier.width(4.dp))
                                OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            repository.adminDecidePayment(pay, approve = false, adminEmail = adminEmail).fold(
                                                onSuccess = { msg = "Rejected payment ${pay.utr}." },
                                                onFailure = { msg = it.message ?: "Reject failed." }
                                            )
                                        }
                                    }
                                ) { Text("REJECT", color = AGBattleColors.EmberRed, fontWeight = FontWeight.Bold, fontSize = 11.sp) }
                            }
                        }
                    }
                }
            }
        }
    }

    editingTour?.let { tour ->
        AlertDialog(
            onDismissRequest = { editingTour = null },
            title = { Text("Room Credentials", fontWeight = FontWeight.Black) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(tour.title, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    OutlinedTextField(value = roomId, onValueChange = { roomId = it }, label = { Text("Room ID") }, singleLine = true)
                    OutlinedTextField(value = roomPass, onValueChange = { roomPass = it }, label = { Text("Password") }, singleLine = true)
                }
            },
            confirmButton = {
                Button(onClick = {
                    scope.launch {
                        repository.adminUpdateRoomCredentials(tour.id, roomId, roomPass).fold(
                            onSuccess = { msg = "Room ID updated for ${tour.title}." },
                            onFailure = { msg = it.message ?: "Failed to update room." }
                        )
                        editingTour = null
                    }
                }) { Text("SAVE") }
            },
            dismissButton = { TextButton(onClick = { editingTour = null }) { Text("Cancel") } }
        )
    }
}

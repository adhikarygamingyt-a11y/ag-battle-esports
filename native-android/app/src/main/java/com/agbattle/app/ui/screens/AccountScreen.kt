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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Logout
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.agbattle.app.data.AGBattleRepository
import com.agbattle.app.data.UserProfile
import com.agbattle.app.ui.components.AGCard
import com.agbattle.app.ui.theme.AGBattleColors
import kotlinx.coroutines.launch

@Composable
fun AccountScreen(
    profile: UserProfile,
    isAdmin: Boolean,
    repository: AGBattleRepository,
    onOpenNotifications: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenAdmin: () -> Unit,
    onSignOut: () -> Unit
) {
    var showEdit by remember { mutableStateOf(false) }
    var ignInput by remember(profile.ign) { mutableStateOf(profile.ign) }
    var ffuidInput by remember(profile.ffuid) { mutableStateOf(profile.ffuid) }
    var bioInput by remember(profile.bio) { mutableStateOf(profile.bio) }
    var saving by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            AGCard(borderColor = AGBattleColors.ElectricBlue.copy(alpha = 0.4f)) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(58.dp)
                            .clip(CircleShape)
                            .background(AGBattleColors.ElectricBlue.copy(alpha = 0.2f))
                            .border(2.dp, AGBattleColors.Gold, CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = profile.ign.take(2).uppercase(),
                            color = AGBattleColors.Gold,
                            fontWeight = FontWeight.Black,
                            fontSize = 20.sp
                        )
                    }
                    Spacer(modifier = Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(profile.ign, fontSize = 18.sp, fontWeight = FontWeight.Black, color = MaterialTheme.colorScheme.onSurface)
                        Text(profile.email, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        if (profile.ffuid.isNotBlank()) {
                            Text("FF UID: ${profile.ffuid}", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = AGBattleColors.ElectricBlue)
                        }
                    }
                    OutlinedButton(
                        onClick = { showEdit = true },
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                    ) {
                        Icon(Icons.Outlined.Edit, contentDescription = "Edit", modifier = Modifier.size(16.dp))
                    }
                }
            }
        }

        feedback?.let {
            item {
                Text(it, color = AGBattleColors.SuccessGreen, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            }
        }

        // Stats row
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ProfileStatCard("MATCHES", profile.matchesPlayed.toString(), AGBattleColors.ElectricBlue, Modifier.weight(1f))
                ProfileStatCard("WINS", profile.tournamentsWon.toString(), AGBattleColors.Gold, Modifier.weight(1f))
                ProfileStatCard("KILLS", profile.totalKills.toString(), AGBattleColors.EmberRed, Modifier.weight(1f))
            }
        }

        // Navigation rows
        item {
            AGCard {
                Column {
                    AccountRow("Notifications", "Room alerts, results & rewards", Icons.Outlined.Notifications, AGBattleColors.Amber, onOpenNotifications)
                    AccountRow("Settings", "Theme, alerts & app preferences", Icons.Outlined.Settings, AGBattleColors.ElectricBlue, onOpenSettings)
                    if (isAdmin) {
                        AccountRow("Admin Console", "Manage rooms & payment approvals", Icons.Outlined.Shield, AGBattleColors.SuccessGreen, onOpenAdmin)
                    }
                }
            }
        }

        item {
            OutlinedButton(
                onClick = onSignOut,
                modifier = Modifier.fillMaxWidth().height(48.dp),
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, AGBattleColors.EmberRed.copy(alpha = 0.6f)),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = AGBattleColors.EmberRed)
            ) {
                Icon(Icons.Outlined.Logout, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text("SIGN OUT", fontWeight = FontWeight.Black)
            }
        }
    }

    if (showEdit) {
        AlertDialog(
            onDismissRequest = { if (!saving) showEdit = false },
            title = { Text("Edit Player Profile", fontWeight = FontWeight.Black) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(value = ignInput, onValueChange = { ignInput = it }, label = { Text("In-Game Name (IGN)") }, singleLine = true)
                    OutlinedTextField(
                        value = ffuidInput,
                        onValueChange = { ffuidInput = it.filter(Char::isDigit).take(14) },
                        label = { Text("Free Fire UID") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                    )
                    OutlinedTextField(value = bioInput, onValueChange = { bioInput = it.take(160) }, label = { Text("Bio") }, maxLines = 3)
                }
            },
            confirmButton = {
                Button(
                    enabled = !saving,
                    onClick = {
                        saving = true
                        scope.launch {
                            repository.updateProfile(profile.uid, ignInput, ffuidInput, bioInput).fold(
                                onSuccess = {
                                    feedback = "Profile updated!"
                                    showEdit = false
                                },
                                onFailure = { feedback = it.message ?: "Update failed." }
                            )
                            saving = false
                        }
                    }
                ) { Text("SAVE") }
            },
            dismissButton = {
                TextButton(enabled = !saving, onClick = { showEdit = false }) { Text("Cancel") }
            }
        )
    }
}

@Composable
private fun ProfileStatCard(label: String, value: String, color: Color, modifier: Modifier) {
    AGCard(modifier = modifier) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(vertical = 14.dp, horizontal = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text(value, color = color, fontWeight = FontWeight.Black, fontSize = 20.sp)
            Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, fontWeight = FontWeight.Bold, fontSize = 9.sp)
        }
    }
}

@Composable
private fun AccountRow(
    title: String,
    subtitle: String,
    icon: ImageVector,
    tint: Color,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .size(38.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(tint.copy(alpha = 0.16f)),
            contentAlignment = Alignment.Center
        ) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
        }
        Spacer(modifier = Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(title, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurface)
            Text(subtitle, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Icon(Icons.Outlined.ChevronRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

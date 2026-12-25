package com.agbattle.app.ui.screens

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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.agbattle.app.data.AGBattleRepository
import com.agbattle.app.data.InboxNotification
import com.agbattle.app.ui.components.AGCard
import com.agbattle.app.ui.components.AGSimpleSubScreenHeader
import com.agbattle.app.ui.components.EmptyArenaState
import com.agbattle.app.ui.theme.AGBattleColors
import kotlinx.coroutines.launch

@Composable
fun NotificationsScreen(
    uid: String,
    notifications: List<InboxNotification>,
    repository: AGBattleRepository,
    onOpenTournament: (String) -> Unit,
    onBack: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val hasUnread = notifications.any { !it.read }

    Column(modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        AGSimpleSubScreenHeader(
            title = "Notifications",
            onBack = onBack,
            trailing = {
                if (hasUnread) {
                    TextButton(onClick = {
                        scope.launch { repository.markAllNotificationsRead(uid, notifications) }
                    }) {
                        Text("Mark all", color = AGBattleColors.ElectricBlue, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                    }
                }
            }
        )

        if (notifications.isEmpty()) {
            EmptyArenaState(
                title = "You're all caught up",
                subtitle = "Room IDs, reward credits, and match updates appear here.",
                icon = Icons.Outlined.NotificationsNone
            )
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                items(notifications, key = { it.notificationId }) { item ->
                    AGCard(
                        borderColor = if (!item.read) AGBattleColors.ElectricBlue.copy(alpha = 0.6f)
                        else MaterialTheme.colorScheme.outline.copy(alpha = 0.55f),
                        onClick = {
                            if (!item.read) {
                                scope.launch { repository.markNotificationRead(uid, item.notificationId) }
                            }
                            if (item.tournamentId.isNotBlank()) {
                                onOpenTournament(item.tournamentId)
                            }
                        }
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(14.dp),
                            verticalAlignment = Alignment.Top
                        ) {
                            if (!item.read) {
                                Box(
                                    modifier = Modifier
                                        .padding(top = 5.dp)
                                        .size(8.dp)
                                        .clip(CircleShape)
                                        .background(AGBattleColors.ElectricBlue)
                                )
                                Spacer(modifier = Modifier.width(10.dp))
                            }
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = item.category.replace("_", " ").uppercase(),
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.Black,
                                    color = if (item.priority == "urgent") AGBattleColors.EmberRed else AGBattleColors.Amber
                                )
                                Spacer(modifier = Modifier.height(2.dp))
                                Text(item.title, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurface)
                                Spacer(modifier = Modifier.height(3.dp))
                                Text(item.message, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
        }
    }
}

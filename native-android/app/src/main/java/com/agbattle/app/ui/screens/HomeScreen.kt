package com.agbattle.app.ui.screens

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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Campaign
import androidx.compose.material.icons.outlined.EmojiEvents
import androidx.compose.material.icons.outlined.LocalFireDepartment
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.SportsEsports
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.agbattle.app.data.DefaultArenaModes
import com.agbattle.app.data.ModeBanner
import com.agbattle.app.data.PublicSettings
import com.agbattle.app.data.Tournament
import com.agbattle.app.data.TournamentStatus
import com.agbattle.app.ui.components.AGCard
import com.agbattle.app.ui.components.TournamentCard
import com.agbattle.app.ui.theme.AGBattleColors

@Composable
fun HomeScreen(
    settings: PublicSettings,
    modeBanners: Map<String, ModeBanner>,
    tournaments: List<Tournament>,
    joinedIds: Set<String>,
    onModeSelected: (String) -> Unit,
    onTournamentClick: (String) -> Unit,
    onOpenEarn: () -> Unit,
    onOpenTournaments: () -> Unit
) {
    val visibleModes = DefaultArenaModes.allModes.filterNot { settings.hiddenModes.contains(it) }
    val featured = tournaments
        .filter { it.status == TournamentStatus.OPEN || it.status == TournamentStatus.ONGOING }
        .take(5)

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // Hero promo banner
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(148.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(
                        Brush.linearGradient(
                            listOf(
                                Color(0xFF0B1F4C),
                                Color(0xFF0A142D),
                                Color(0xFF3E1420)
                            )
                        )
                    )
                    .border(
                        1.dp,
                        AGBattleColors.ElectricBlue.copy(alpha = 0.45f),
                        RoundedCornerShape(18.dp)
                    )
                    .clickable(onClick = onOpenTournaments)
            ) {
                if (settings.promoBannerUrl.isNotBlank()) {
                    AsyncImage(
                        model = settings.promoBannerUrl,
                        contentDescription = settings.promoTitle,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.matchParentSize()
                    )
                    Box(
                        modifier = Modifier
                            .matchParentSize()
                            .background(
                                Brush.horizontalGradient(
                                    listOf(Color.Black.copy(alpha = 0.85f), Color.Black.copy(alpha = 0.2f))
                                )
                            )
                    )
                }

                Column(
                    modifier = Modifier
                        .align(Alignment.CenterStart)
                        .padding(18.dp)
                        .fillMaxWidth(0.86f)
                ) {
                    Text(
                        text = "LIVE ESPORTS ARENA",
                        color = AGBattleColors.Gold,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Black,
                        letterSpacing = 1.sp
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = settings.promoTitle,
                        color = Color.White,
                        fontSize = 19.sp,
                        fontWeight = FontWeight.Black,
                        lineHeight = 23.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = settings.promoSubtitle,
                        color = Color(0xFFD5E1F8),
                        fontSize = 12.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }

        // Announcement ticker card
        if (settings.announcement.isNotBlank()) {
            item {
                AGCard(borderColor = AGBattleColors.Amber.copy(alpha = 0.55f)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Campaign,
                            contentDescription = null,
                            tint = AGBattleColors.Amber,
                            modifier = Modifier.size(20.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = settings.announcement,
                            color = MaterialTheme.colorScheme.onSurface,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
            }
        }

        // Quick action row
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                QuickActionTile(
                    title = "Daily Free Coins",
                    subtitle = "Ads • Check-in • Spin",
                    accent = AGBattleColors.Gold,
                    icon = Icons.Outlined.PlayArrow,
                    onClick = onOpenEarn,
                    modifier = Modifier.weight(1f)
                )
                QuickActionTile(
                    title = "Live Rooms",
                    subtitle = "${featured.size} open matches",
                    accent = AGBattleColors.EmberRed,
                    icon = Icons.Outlined.LocalFireDepartment,
                    onClick = onOpenTournaments,
                    modifier = Modifier.weight(1f)
                )
            }
        }

        // Esports modes grid header
        item {
            Text(
                text = "GAME MODES",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 12.sp,
                fontWeight = FontWeight.Black,
                letterSpacing = 1.sp
            )
        }

        // 2-column mode grid without nested scrollable containers
        val modeRows = visibleModes.chunked(2)
        items(modeRows) { rowModes ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                rowModes.forEach { mode ->
                    val count = tournaments.count {
                        it.mode.equals(mode, ignoreCase = true) && it.status == TournamentStatus.OPEN
                    }
                    val bannerUrl = modeBanners[mode]?.let {
                        it.cardImageUrl.ifBlank { it.imageUrl.ifBlank { it.matchBannerUrl } }
                    }.orEmpty()
                    ModeCard(
                        mode = mode,
                        openCount = count,
                        imageUrl = bannerUrl,
                        onClick = { onModeSelected(mode) },
                        modifier = Modifier.weight(1f)
                    )
                }
                if (rowModes.size == 1) {
                    Spacer(modifier = Modifier.weight(1f))
                }
            }
        }

        // Featured live matches
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "FEATURED MATCHES",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Black,
                    letterSpacing = 1.sp
                )
                Text(
                    text = "View All",
                    color = AGBattleColors.ElectricBlue,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.ExtraBold,
                    modifier = Modifier.clickable(onClick = onOpenTournaments)
                )
            }
        }

        items(featured, key = { it.id }) { tour ->
            TournamentCard(
                tournament = tour,
                isJoined = joinedIds.contains(tour.id),
                onClick = { onTournamentClick(tour.id) }
            )
        }
    }
}

@Composable
private fun QuickActionTile(
    title: String,
    subtitle: String,
    accent: Color,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    AGCard(
        modifier = modifier,
        borderColor = accent.copy(alpha = 0.4f),
        onClick = onClick
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(accent.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.size(20.dp))
            }
            Spacer(modifier = Modifier.width(8.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    color = MaterialTheme.colorScheme.onSurface,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.ExtraBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = subtitle,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 10.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
private fun ModeCard(
    mode: String,
    openCount: Int,
    imageUrl: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .height(92.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(
                Brush.linearGradient(
                    listOf(AGBattleColors.NavyCard, Color(0xFF152957))
                )
            )
            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
    ) {
        if (imageUrl.isNotBlank()) {
            AsyncImage(
                model = imageUrl,
                contentDescription = mode,
                contentScale = ContentScale.Crop,
                modifier = Modifier.matchParentSize()
            )
            Box(
                modifier = Modifier
                    .matchParentSize()
                    .background(
                        Brush.verticalGradient(
                            listOf(Color.Black.copy(alpha = 0.2f), Color.Black.copy(alpha = 0.85f))
                        )
                    )
            )
        } else {
            Icon(
                imageVector = if (mode.contains("CS") || mode.contains("Clash")) Icons.Outlined.SportsEsports
                else Icons.Outlined.EmojiEvents,
                contentDescription = null,
                tint = AGBattleColors.ElectricBlue.copy(alpha = 0.25f),
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(10.dp)
                    .size(34.dp)
            )
        }

        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(10.dp)
        ) {
            Text(
                text = mode,
                color = Color.White,
                fontSize = 14.sp,
                fontWeight = FontWeight.Black,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                text = if (openCount > 0) "$openCount Open" else "View Lobby",
                color = if (openCount > 0) AGBattleColors.Gold else Color(0xFFB7C7E6),
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1
            )
        }
    }
}

package com.agbattle.app.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.TabRowDefaults
import androidx.compose.material3.TabRowDefaults.tabIndicatorOffset
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.agbattle.app.data.DefaultArenaModes
import com.agbattle.app.data.Tournament
import com.agbattle.app.data.TournamentStatus
import com.agbattle.app.ui.components.EmptyArenaState
import com.agbattle.app.ui.components.TournamentCard
import com.agbattle.app.ui.theme.AGBattleColors

@Composable
fun TournamentsScreen(
    tournaments: List<Tournament>,
    joinedIds: Set<String>,
    initialModeFilter: String?,
    onTournamentClick: (String) -> Unit
) {
    var selectedTab by remember { mutableIntStateOf(1) } // 0=Ongoing, 1=Upcoming/Open, 2=Results
    var modeFilter by remember(initialModeFilter) { mutableStateOf(initialModeFilter ?: "All") }

    val tabs = listOf("Ongoing", "Upcoming", "Results")
    val modes = remember { listOf("All") + DefaultArenaModes.allModes }

    val filtered = remember(tournaments, selectedTab, modeFilter) {
        tournaments.filter { t ->
            val tabMatches = when (selectedTab) {
                0 -> t.status == TournamentStatus.ONGOING
                1 -> t.status == TournamentStatus.OPEN || t.status == TournamentStatus.UPCOMING || t.status == TournamentStatus.CLOSED
                else -> t.status == TournamentStatus.DONE || t.status == TournamentStatus.CANCELLED
            }
            val modeMatches = modeFilter == "All" || t.mode.equals(modeFilter, ignoreCase = true)
            tabMatches && modeMatches
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        TabRow(
            selectedTabIndex = selectedTab,
            containerColor = MaterialTheme.colorScheme.surface,
            contentColor = AGBattleColors.ElectricBlue,
            indicator = { positions ->
                TabRowDefaults.SecondaryIndicator(
                    modifier = Modifier.tabIndicatorOffset(positions[selectedTab]),
                    color = AGBattleColors.ElectricBlue
                )
            }
        ) {
            tabs.forEachIndexed { idx, title ->
                Tab(
                    selected = selectedTab == idx,
                    onClick = { selectedTab = idx },
                    text = {
                        Text(
                            text = title.uppercase(),
                            fontWeight = FontWeight.ExtraBold,
                            color = if (selectedTab == idx) AGBattleColors.ElectricBlue
                            else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                )
            }
        }

        LazyRow(
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            items(modes) { mode ->
                FilterChip(
                    selected = modeFilter == mode,
                    onClick = { modeFilter = mode },
                    label = { Text(mode, maxLines = 1) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = AGBattleColors.ElectricBlue.copy(alpha = 0.22f),
                        selectedLabelColor = AGBattleColors.ElectricBlue
                    )
                )
            }
        }

        if (filtered.isEmpty()) {
            EmptyArenaState(
                title = "No ${tabs[selectedTab].lowercase()} matches",
                subtitle = if (modeFilter == "All") "New AG-BATTLE custom rooms drop daily. Check back soon."
                else "No matches found in $modeFilter right now."
            )
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                items(filtered, key = { it.id }) { tour ->
                    TournamentCard(
                        tournament = tour,
                        isJoined = joinedIds.contains(tour.id),
                        onClick = { onTournamentClick(tour.id) }
                    )
                }
            }
        }
    }
}

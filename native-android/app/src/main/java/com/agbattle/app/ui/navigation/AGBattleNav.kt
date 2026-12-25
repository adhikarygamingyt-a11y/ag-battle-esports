package com.agbattle.app.ui.navigation

import android.app.Activity
import android.graphics.Color
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Build
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.agbattle.app.data.AGBattleRepository
import com.agbattle.app.data.AdMobRewardManager
import com.agbattle.app.data.FirebaseProvider
import com.agbattle.app.data.PublicSettings
import com.agbattle.app.data.ThemeMode
import com.agbattle.app.data.ThemePreferences
import com.agbattle.app.data.UserProfile
import com.agbattle.app.ui.components.AGBattleBottomBar
import com.agbattle.app.ui.components.AGBattleTopBar
import com.agbattle.app.ui.components.MainTab
import com.agbattle.app.ui.screens.AccountScreen
import com.agbattle.app.ui.screens.AdminScreen
import com.agbattle.app.ui.screens.AuthScreen
import com.agbattle.app.ui.screens.EarnScreen
import com.agbattle.app.ui.screens.HomeScreen
import com.agbattle.app.ui.screens.MatchDetailScreen
import com.agbattle.app.ui.screens.NotificationsScreen
import com.agbattle.app.ui.screens.SettingsScreen
import com.agbattle.app.ui.screens.TournamentsScreen
import com.agbattle.app.ui.screens.WalletScreen
import com.agbattle.app.ui.theme.AGBattleColors
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import kotlinx.coroutines.flow.flowOf

@Composable
fun AGBattleApp(
    activity: Activity,
    repository: AGBattleRepository,
    adManager: AdMobRewardManager,
    prefs: ThemePreferences,
    themeMode: ThemeMode,
    useDarkBars: Boolean,
    initialTournamentId: String = ""
) {
    // Keep system bar icon contrast synced with user theme choice
    LaunchedEffect(useDarkBars) {
        (activity as? ComponentActivity)?.enableEdgeToEdge(
            statusBarStyle = if (useDarkBars) SystemBarStyle.dark(Color.TRANSPARENT)
            else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = if (useDarkBars) SystemBarStyle.dark(Color.TRANSPARENT)
            else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        )
    }

    var currentUser by remember { mutableStateOf<FirebaseUser?>(FirebaseProvider.auth.currentUser) }
    DisposableEffect(Unit) {
        val listener = FirebaseAuth.AuthStateListener { fbAuth ->
            currentUser = fbAuth.currentUser
        }
        FirebaseProvider.auth.addAuthStateListener(listener)
        onDispose { FirebaseProvider.auth.removeAuthStateListener(listener) }
    }

    val settings by remember { repository.observePublicSettings() }.collectAsState(initial = PublicSettings())
    val modeBanners by remember { repository.observeModeBanners() }.collectAsState(initial = emptyMap())
    val tournaments by remember { repository.observeTournaments() }.collectAsState(initial = emptyList())

    val user = currentUser
    if (user == null) {
        AuthScreen(
            activity = activity,
            repository = repository,
            googleEnabled = settings.google,
            registrationEnabled = settings.registration
        )
        return
    }

    LaunchedEffect(user.uid) {
        repository.ensureUserProfile(user)
    }

    val profile by remember(user.uid) { repository.observeUserProfile(user.uid) }.collectAsState(initial = null)
    val isAdmin by remember(user.uid) { repository.observeAdminAccess(user) }.collectAsState(initial = FirebaseProvider.isOwnerEmail(user.email))
    val notifications by remember(user.uid) { repository.observeNotifications(user.uid) }.collectAsState(initial = emptyList())

    val tournamentIds = remember(tournaments) { tournaments.map { it.id } }
    val joinedIds by remember(tournamentIds, user.uid) {
        if (tournamentIds.isEmpty()) flowOf(emptySet())
        else repository.observeJoinedTournamentIds(user.uid, tournamentIds)
    }.collectAsState(initial = emptySet())

    if (profile == null) {
        Box(
            modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
            contentAlignment = Alignment.Center
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator(color = AGBattleColors.ElectricBlue)
                Spacer(modifier = Modifier.height(12.dp))
                Text(
                    text = "Loading AG-BATTLE Arena…",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
        return
    }

    if (settings.maintenance && !isAdmin) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .padding(32.dp),
            contentAlignment = Alignment.Center
        ) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Icon(Icons.Outlined.Build, null, tint = AGBattleColors.Amber, modifier = Modifier.size(48.dp))
                Text("Maintenance in Progress", fontSize = 22.sp, fontWeight = FontWeight.Black, color = MaterialTheme.colorScheme.onBackground)
                Text(settings.maintenanceMessage, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            }
        }
        return
    }

    val safeProfile: UserProfile = profile!!
    val unreadCount = remember(notifications) { notifications.count { !it.read } }
    val navController = rememberNavController()
    val backStack by navController.currentBackStackEntryAsState()
    val currentRoute = backStack?.destination?.route.orEmpty()
    var modeFilter by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(initialTournamentId) {
        if (initialTournamentId.isNotBlank()) {
            navController.navigate("match/$initialTournamentId")
        }
    }

    val mainTabRoutes = remember { MainTab.entries.map { it.route }.toSet() }
    val showMainChrome = currentRoute in mainTabRoutes

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            if (showMainChrome) {
                AGBattleTopBar(
                    coins = safeProfile.coins,
                    unreadCount = unreadCount,
                    isAdmin = isAdmin,
                    onWalletClick = {
                        navController.navigate(MainTab.WALLET.route) {
                            popUpTo(MainTab.HOME.route) { saveState = true }
                            launchSingleTop = true
                            restoreState = true
                        }
                    },
                    onNotificationsClick = { navController.navigate("notifications") },
                    onAdminClick = { navController.navigate("admin") }
                )
            }
        },
        bottomBar = {
            if (showMainChrome) {
                AGBattleBottomBar(
                    currentRoute = currentRoute,
                    onSelect = { tab ->
                        if (tab != MainTab.TOURNAMENTS) modeFilter = null
                        navController.navigate(tab.route) {
                            popUpTo(MainTab.HOME.route) { saveState = true }
                            launchSingleTop = true
                            restoreState = true
                        }
                    }
                )
            }
        }
    ) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            NavHost(navController = navController, startDestination = MainTab.HOME.route) {
                composable(MainTab.EARN.route) {
                    EarnScreen(
                        activity = activity,
                        profile = safeProfile,
                        settings = settings,
                        repository = repository,
                        adManager = adManager
                    )
                }

                composable(MainTab.HOME.route) {
                    HomeScreen(
                        settings = settings,
                        modeBanners = modeBanners,
                        tournaments = tournaments,
                        joinedIds = joinedIds,
                        onModeSelected = { mode ->
                            modeFilter = mode
                            navController.navigate(MainTab.TOURNAMENTS.route) {
                                popUpTo(MainTab.HOME.route) { saveState = true }
                                launchSingleTop = true
                            }
                        },
                        onTournamentClick = { id -> navController.navigate("match/$id") },
                        onOpenEarn = {
                            navController.navigate(MainTab.EARN.route) {
                                popUpTo(MainTab.HOME.route) { saveState = true }
                                launchSingleTop = true
                                restoreState = true
                            }
                        },
                        onOpenTournaments = {
                            modeFilter = null
                            navController.navigate(MainTab.TOURNAMENTS.route) {
                                popUpTo(MainTab.HOME.route) { saveState = true }
                                launchSingleTop = true
                            }
                        }
                    )
                }

                composable(MainTab.TOURNAMENTS.route) {
                    TournamentsScreen(
                        tournaments = tournaments,
                        joinedIds = joinedIds,
                        initialModeFilter = modeFilter,
                        onTournamentClick = { id -> navController.navigate("match/$id") }
                    )
                }

                composable(MainTab.WALLET.route) {
                    WalletScreen(
                        profile = safeProfile,
                        settings = settings,
                        repository = repository
                    )
                }

                composable(MainTab.ACCOUNT.route) {
                    AccountScreen(
                        profile = safeProfile,
                        isAdmin = isAdmin,
                        repository = repository,
                        onOpenNotifications = { navController.navigate("notifications") },
                        onOpenSettings = { navController.navigate("settings") },
                        onOpenAdmin = { navController.navigate("admin") },
                        onSignOut = { FirebaseProvider.auth.signOut() }
                    )
                }

                composable("notifications") {
                    NotificationsScreen(
                        uid = safeProfile.uid,
                        notifications = notifications,
                        repository = repository,
                        onOpenTournament = { id -> navController.navigate("match/$id") },
                        onBack = { navController.popBackStack() }
                    )
                }

                composable("settings") {
                    SettingsScreen(
                        settings = settings,
                        prefs = prefs,
                        themeMode = themeMode,
                        onBack = { navController.popBackStack() }
                    )
                }

                composable("admin") {
                    if (isAdmin) {
                        AdminScreen(
                            adminEmail = safeProfile.email,
                            tournaments = tournaments,
                            repository = repository,
                            onBack = { navController.popBackStack() }
                        )
                    } else {
                        LaunchedEffect(Unit) { navController.popBackStack() }
                    }
                }

                composable(
                    route = "match/{id}",
                    arguments = listOf(navArgument("id") { type = NavType.StringType })
                ) { entry ->
                    val id = entry.arguments?.getString("id").orEmpty()
                    val tournament = tournaments.firstOrNull { it.id == id }
                    if (tournament != null) {
                        MatchDetailScreen(
                            tournament = tournament,
                            profile = safeProfile,
                            repository = repository,
                            isAdmin = isAdmin,
                            onBack = { navController.popBackStack() }
                        )
                    } else {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Text("Match not found.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}

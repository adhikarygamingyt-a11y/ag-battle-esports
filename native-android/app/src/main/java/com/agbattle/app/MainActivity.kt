package com.agbattle.app

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.core.content.ContextCompat
import com.agbattle.app.data.AGBattleRepository
import com.agbattle.app.data.AdMobRewardManager
import com.agbattle.app.data.ThemeMode
import com.agbattle.app.data.ThemePreferences
import com.agbattle.app.ui.navigation.AGBattleApp
import com.agbattle.app.ui.theme.AGBattleTheme

class MainActivity : ComponentActivity() {

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
        )

        requestPostNotificationsIfNeeded()

        val initialTournamentId = intent?.getStringExtra("tournamentId").orEmpty()

        setContent {
            val prefs = remember { ThemePreferences(applicationContext) }
            val repository = remember { AGBattleRepository() }
            val adManager = remember { AdMobRewardManager(applicationContext) }
            val themeMode by prefs.themeMode.collectAsState()

            val useDarkBars = when (themeMode) {
                ThemeMode.LIGHT -> false
                ThemeMode.SYSTEM -> isSystemInDarkTheme()
                ThemeMode.DARK, ThemeMode.AMOLED -> true
            }

            AGBattleTheme(themeMode = themeMode) {
                AGBattleApp(
                    activity = this,
                    repository = repository,
                    adManager = adManager,
                    prefs = prefs,
                    themeMode = themeMode,
                    useDarkBars = useDarkBars,
                    initialTournamentId = initialTournamentId
                )
            }
        }
    }

    private fun requestPostNotificationsIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }
}

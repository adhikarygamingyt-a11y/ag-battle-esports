package com.agbattle.app.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

class ThemePreferences(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private val _themeMode = MutableStateFlow(ThemeMode.fromKey(prefs.getString(KEY_THEME, ThemeMode.DARK.key)))
    val themeMode: StateFlow<ThemeMode> = _themeMode.asStateFlow()

    private val _matchAlertsEnabled = MutableStateFlow(prefs.getBoolean(KEY_MATCH_ALERTS, true))
    val matchAlertsEnabled: StateFlow<Boolean> = _matchAlertsEnabled.asStateFlow()

    private val _rewardAlertsEnabled = MutableStateFlow(prefs.getBoolean(KEY_REWARD_ALERTS, true))
    val rewardAlertsEnabled: StateFlow<Boolean> = _rewardAlertsEnabled.asStateFlow()

    fun setThemeMode(mode: ThemeMode) {
        prefs.edit().putString(KEY_THEME, mode.key).apply()
        _themeMode.value = mode
    }

    fun setMatchAlertsEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_MATCH_ALERTS, enabled).apply()
        _matchAlertsEnabled.value = enabled
    }

    fun setRewardAlertsEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_REWARD_ALERTS, enabled).apply()
        _rewardAlertsEnabled.value = enabled
    }

    companion object {
        private const val PREFS_NAME = "agbattle_prefs"
        private const val KEY_THEME = "theme_mode"
        private const val KEY_MATCH_ALERTS = "match_alerts_enabled"
        private const val KEY_REWARD_ALERTS = "reward_alerts_enabled"
    }
}

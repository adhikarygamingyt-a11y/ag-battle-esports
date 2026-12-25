package com.agbattle.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.agbattle.app.data.ThemeMode

object AGBattleColors {
    val NavyBg = Color(0xFF04060B)
    val NavySurface = Color(0xFF0B1530)
    val NavyCard = Color(0xFF0F1B3A)
    val NavyBorder = Color(0xFF1F3563)

    val AmoledBg = Color(0xFF000000)
    val AmoledSurface = Color(0xFF0A0D14)
    val AmoledCard = Color(0xFF10141E)

    val ElectricBlue = Color(0xFF1EA1FF)
    val EmberRed = Color(0xFFEF4444)
    val Amber = Color(0xFFF59E0B)
    val Gold = Color(0xFFFACC15)
    val SuccessGreen = Color(0xFF10B981)
    val RoyalViolet = Color(0xFF8B5CF6)

    val LightBg = Color(0xFFF4F7FB)
    val LightSurface = Color(0xFFFFFFFF)
    val LightBorder = Color(0xFFDCE4F0)
    val LightText = Color(0xFF0B1220)
    val LightMuted = Color(0xFF52627A)
}

private val DarkPalette = darkColorScheme(
    primary = AGBattleColors.ElectricBlue,
    onPrimary = Color(0xFF041122),
    secondary = AGBattleColors.Amber,
    onSecondary = Color(0xFF1A0E00),
    tertiary = AGBattleColors.EmberRed,
    onTertiary = Color.White,
    background = AGBattleColors.NavyBg,
    onBackground = Color(0xFFF3F7FF),
    surface = AGBattleColors.NavySurface,
    onSurface = Color(0xFFF3F7FF),
    surfaceVariant = AGBattleColors.NavyCard,
    onSurfaceVariant = Color(0xFF9EB0D1),
    outline = AGBattleColors.NavyBorder,
    error = AGBattleColors.EmberRed
)

private val AmoledPalette = DarkPalette.copy(
    background = AGBattleColors.AmoledBg,
    surface = AGBattleColors.AmoledSurface,
    surfaceVariant = AGBattleColors.AmoledCard,
    outline = Color(0xFF1D2433)
)

private val LightPalette = lightColorScheme(
    primary = Color(0xFF0284C7),
    onPrimary = Color.White,
    secondary = Color(0xFFD97706),
    onSecondary = Color.White,
    tertiary = AGBattleColors.EmberRed,
    onTertiary = Color.White,
    background = AGBattleColors.LightBg,
    onBackground = AGBattleColors.LightText,
    surface = AGBattleColors.LightSurface,
    onSurface = AGBattleColors.LightText,
    surfaceVariant = Color(0xFFEAF0F8),
    onSurfaceVariant = AGBattleColors.LightMuted,
    outline = AGBattleColors.LightBorder,
    error = AGBattleColors.EmberRed
)

private val AGBattleTypography = Typography(
    headlineLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Black,
        fontSize = 26.sp,
        lineHeight = 31.sp,
        letterSpacing = (-0.5).sp
    ),
    headlineMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 21.sp,
        lineHeight = 26.sp
    ),
    titleLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 18.sp,
        lineHeight = 23.sp
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 15.sp,
        lineHeight = 20.sp
    ),
    bodyLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 14.sp,
        lineHeight = 20.sp
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 13.sp,
        lineHeight = 18.sp
    ),
    labelLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.4.sp
    ),
    labelSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 10.sp,
        lineHeight = 13.sp,
        letterSpacing = 0.6.sp
    )
)

@Composable
fun AGBattleTheme(
    themeMode: ThemeMode,
    content: @Composable () -> Unit
) {
    val systemDark = isSystemInDarkTheme()
    val colorScheme = when (themeMode) {
        ThemeMode.DARK -> DarkPalette
        ThemeMode.AMOLED -> AmoledPalette
        ThemeMode.LIGHT -> LightPalette
        ThemeMode.SYSTEM -> if (systemDark) DarkPalette else LightPalette
    }

    MaterialTheme(
        colorScheme = colorScheme,
        typography = AGBattleTypography,
        content = content
    )
}

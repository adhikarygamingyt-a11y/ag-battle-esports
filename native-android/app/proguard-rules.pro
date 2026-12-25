# Keep Kotlin/Compose models used by Firestore reflection
-keep class com.agbattle.app.data.** { *; }

# Google Mobile Ads SDK
-keep class com.google.android.gms.ads.** { *; }
-keep class com.google.android.ump.** { *; }

# Credential Manager & Google Identity
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }

# OkHttp warnings
-dontwarn okhttp3.**
-dontwarn okio.**

# AG-BATTLE — Native Android Application (Kotlin + Jetpack Compose)

This directory contains a **genuine native Android Studio project** written in **Kotlin and Jetpack Compose** — **no WebView, no PWA wrapper, no browser chrome**.

It lives alongside the existing web app (`src/`, `server.ts`, `api/`) without modifying or removing it.

---

## Architecture

| Layer | Technology |
| --- | --- |
| UI & Edge-to-Edge | Kotlin 2.0 + Jetpack Compose + Material 3 |
| Navigation | Navigation Compose (`Earn`, `Home`, `Matches`, `Wallet`, `Account`, `Notifications`, `Settings`, `MatchDetail`, `Admin`) |
| Auth | Firebase Authentication (Email/Password + Google Sign-In via Credential Manager) |
| Database | Cloud Firestore (named database **`agbattle-india-mumbai`** in project **`gen-lang-client-0372029095`**) |
| Push | Firebase Cloud Messaging (`AGBattleMessagingService`) |
| Rewarded Ads | Native **Google Mobile Ads SDK** (`play-services-ads:23.6.0`) + **UMP consent** + server-verified backend callbacks (`/api/admob/reward/session` & `/api/admob/reward/verify`) |
| Theme Engine | Dark Navy (default), AMOLED Pitch Black, Light, System — persisted in `SharedPreferences` |

---

## Important: Replace `google-services.json` Before Release Build

The existing root `/google-services.json` and `/android/app/google-services.json` belong to an **older Firebase project (`ag-battle-db463`)**.

Your live AG-BATTLE database runs on:
- **Firebase Project ID**: `gen-lang-client-0372029095`
- **Firestore Database ID**: `agbattle-india-mumbai`
- **Android Package Name**: `com.agbattle.app`

At build time, `app/build.gradle.kts` automatically reads the active project config from `../firebase-applet-config.json` into `BuildConfig`, so Auth and Firestore connect immediately to the right project.

For **Firebase Cloud Messaging (FCM)** and **Google Sign-In SHA-1 verification**, also download the matching Android `google-services.json`:
1. Open **Firebase Console** → select **`gen-lang-client-0372029095`**.
2. Add an Android app with package name **`com.agbattle.app`**.
3. Add your debug & release **SHA-1 / SHA-256** fingerprints (needed for Google Sign-In).
4. Download `google-services.json` and place it at:
   `native-android/app/google-services.json`

`app/build.gradle.kts` automatically applies the `com.google.gms.google-services` plugin once that file exists.

---

## Opening & Building in Android Studio

1. Open **Android Studio** (Ladybug / 2024.2 or newer with JDK 17).
2. Choose **File → Open** and select the **`native-android/`** folder.
3. Let Gradle sync (AGP `8.7.3`, Gradle `8.10.2`, `compileSdk = 35`).
4. Run on an Android device or emulator (`minSdk = 24`, `targetSdk = 35`).
   - **Debug builds** automatically use Google's **test rewarded ad unit ID** (`ca-app-pub-3940256099942544/5224354917`).
   - **Release builds** use the production **AG-BATTLE AdMob App ID** (`ca-app-pub-1024293863647092~1122755107`) and rewarded unit (`ca-app-pub-1024293863647092/2458044195`, overridable from Firestore `settings/public.admobRewardedUnitId`).

---

## Generating a Signed Release APK

Configure signing keys via environment variables or `native-android/local.properties` (never commit keystores or passwords):

```properties
# native-android/local.properties
ag.apiBaseUrl=https://ag-battle.vercel.app
ag.keystorePath=/absolute/path/to/agbattle-release.jks
ag.keystorePassword=YOUR_STORE_PASSWORD
ag.keyAlias=agbattle
ag.keyPassword=YOUR_KEY_PASSWORD
```

Then run:

```bash
cd native-android
./gradlew assembleRelease
```

The signed APK is output to:
`native-android/app/build/outputs/apk/release/app-release.apk`

> **Note:** This build container does not include a JDK or Android SDK (`java` and `ANDROID_HOME` are unavailable), so run Gradle / APK compilation in Android Studio or your CI runner.

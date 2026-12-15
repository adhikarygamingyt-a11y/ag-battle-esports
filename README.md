# AG BATTLE — Official Esports & Tournament Platform

## 📱 DOWNLOAD AG BATTLE APK

Download the compiled Android APK directly (no HTML wrapper):

- **Direct Repository APK (`/releases/AG-BATTLE.apk`):**
  [⬇️ Download AG-BATTLE.apk (Direct Repo Binary)](https://github.com/adhikarygamingyt-a11y/ag-battle-esports/raw/main/releases/AG-BATTLE.apk)
- **Direct Latest GitHub Release APK Asset:**
  [⬇️ Download AG-BATTLE.apk (Latest Release Asset)](https://github.com/adhikarygamingyt-a11y/ag-battle-esports/releases/latest/download/AG-BATTLE.apk)
- **All Versioned Releases & Checksums:**
  [📦 View All APK Releases](https://github.com/adhikarygamingyt-a11y/ag-battle-esports/releases)

---

### Android Package Details

- **Package ID:** `com.agbattle.app`
- **Minimum Android:** Android 6.0 (API 23)
- **Target Android:** Android 15 (API 35)
- **Architecture:** Capacitor 7 Native Android Wrapper + Vite React App + Express Backend + Firebase Firestore/Auth/FCM + Google AdMob SDK

### Automated APK Builds (GitHub Actions)

Every push to `main` automatically runs [Build & Release AG BATTLE Android APK](./.github/workflows/build-android-apk.yml):
1. Validates TypeScript (`npm run lint`) and builds the production web bundle (`npm run build`).
2. Syncs the Capacitor Android project (`npx cap sync android`).
3. Compiles the Android APK with Java 21 & Android SDK 35 (`assembleDebug`, plus signed `assembleRelease` when keystore secrets are configured).
4. Verifies APK integrity, signature (`apksigner verify`), and package ID (`com.agbattle.app` via `aapt2 dump badging`).
5. Publishes a new versioned GitHub Release (`AG-BATTLE-v<version>.apk`, `AG-BATTLE.apk`, and `SHA256SUMS.txt`) while preserving all previous releases.
6. Updates `/releases/AG-BATTLE.apk` directly on `main`.

#### Optional GitHub Secrets for Production Release Signing & AdMob
- `ANDROID_KEYSTORE_BASE64` — Base64-encoded `.jks`/`.keystore` signing file
- `AG_KEYSTORE_PASSWORD` — Keystore password
- `AG_KEY_ALIAS` — Key alias
- `AG_KEY_PASSWORD` — Key password
- `ADMOB_ANDROID_APP_ID` — Production AdMob App ID (`ca-app-pub-...~...`)

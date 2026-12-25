import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

// Read active public Firebase web/project config from the repository root so Kotlin
// code never hardcodes project identifiers or API keys.
val firebaseConfigFile = rootProject.file("../firebase-applet-config.json")
@Suppress("UNCHECKED_CAST")
val firebaseCfg: Map<String, Any?> = if (firebaseConfigFile.exists()) {
    (JsonSlurper().parse(firebaseConfigFile) as? Map<String, Any?>).orEmpty()
} else {
    emptyMap()
}

fun fbProp(key: String, envFallback: String = ""): String {
    val fromFile = firebaseCfg[key]?.toString()?.trim().orEmpty()
    if (fromFile.isNotEmpty()) return fromFile
    if (envFallback.isNotEmpty()) {
        val fromEnv = System.getenv(envFallback)?.trim().orEmpty()
        if (fromEnv.isNotEmpty()) return fromEnv
    }
    return ""
}

val localProps = Properties().apply {
    val lp = rootProject.file("local.properties")
    if (lp.exists()) lp.inputStream().use { load(it) }
}

val apiBaseUrl: String = (
    project.findProperty("AG_API_BASE_URL") as? String
        ?: localProps.getProperty("ag.apiBaseUrl")
        ?: System.getenv("AG_API_BASE_URL")
        ?: "https://ag-battle.vercel.app"
).trim().trimEnd('/')

val prodAdmobAppId = "ca-app-pub-1024293863647092~1122755107"
val prodRewardedUnitId = "ca-app-pub-1024293863647092/2458044195"
val testRewardedUnitId = "ca-app-pub-3940256099942544/5224354917"

val keystorePath = System.getenv("AG_KEYSTORE_PATH") ?: localProps.getProperty("ag.keystorePath")
val keystorePassword = System.getenv("AG_KEYSTORE_PASSWORD") ?: localProps.getProperty("ag.keystorePassword")
val keyAlias = System.getenv("AG_KEY_ALIAS") ?: localProps.getProperty("ag.keyAlias")
val keyPassword = System.getenv("AG_KEY_PASSWORD") ?: localProps.getProperty("ag.keyPassword")

android {
    namespace = "com.agbattle.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.agbattle.app"
        minSdk = 24
        targetSdk = 35
        versionCode = 240
        versionName = "2.4.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables {
            useSupportLibrary = true
        }

        manifestPlaceholders["admobAppId"] = prodAdmobAppId

        buildConfigField("String", "API_BASE_URL", "\"$apiBaseUrl\"")
        buildConfigField("String", "FIREBASE_PROJECT_ID", "\"${fbProp("projectId", "FIREBASE_PROJECT_ID")}\"")
        buildConfigField("String", "FIREBASE_APP_ID", "\"${fbProp("appId", "FIREBASE_APP_ID")}\"")
        buildConfigField("String", "FIREBASE_API_KEY", "\"${fbProp("apiKey", "FIREBASE_API_KEY")}\"")
        buildConfigField("String", "FIREBASE_DATABASE_ID", "\"${fbProp("firestoreDatabaseId").ifEmpty { "agbattle-india-mumbai" }}\"")
        buildConfigField("String", "FIREBASE_STORAGE_BUCKET", "\"${fbProp("storageBucket")}\"")
        buildConfigField("String", "FIREBASE_SENDER_ID", "\"${fbProp("messagingSenderId")}\"")
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"${fbProp("oAuthClientId")}\"")
        buildConfigField("String", "ADMOB_APP_ID", "\"$prodAdmobAppId\"")
        buildConfigField("String", "ADMOB_REWARDED_UNIT_ID", "\"$prodRewardedUnitId\"")
        buildConfigField("String", "ADMOB_TEST_REWARDED_UNIT_ID", "\"$testRewardedUnitId\"")
        buildConfigField("String", "OWNER_EMAIL", "\"adhikarygamingyt@gmail.com\"")
    }

    signingConfigs {
        if (!keystorePath.isNullOrBlank() &&
            !keystorePassword.isNullOrBlank() &&
            !keyAlias.isNullOrBlank() &&
            !keyPassword.isNullOrBlank() &&
            file(keystorePath).exists()
        ) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = keystorePassword
                this.keyAlias = keyAlias
                this.keyPassword = keyPassword
            }
        }
    }

    buildTypes {
        debug {
            buildConfigField("boolean", "USE_TEST_ADS", "true")
            applicationIdSuffix = ""
            isMinifyEnabled = false
        }
        release {
            buildConfigField("boolean", "USE_TEST_ADS", "false")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfigs.findByName("release")?.let {
                signingConfig = it
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    implementation(libs.androidx.navigation.compose)
    debugImplementation(libs.androidx.ui.tooling)

    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)

    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.auth.ktx)
    implementation(libs.firebase.firestore.ktx)
    implementation(libs.firebase.messaging.ktx)

    implementation(libs.play.services.ads)
    implementation(libs.google.ump)

    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services)
    implementation(libs.googleid)

    implementation(libs.coil.compose)
    implementation(libs.okhttp)
}

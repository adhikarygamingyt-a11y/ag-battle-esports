package com.agbattle.app.data

import android.content.Context
import com.agbattle.app.BuildConfig
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreSettings
import com.google.firebase.firestore.PersistentCacheSettings
import com.google.firebase.messaging.FirebaseMessaging

/**
 * Central Firebase initializer for AG-BATTLE native Android.
 *
 * Reads active project configuration from BuildConfig (sourced from root
 * firebase-applet-config.json at build time) so this app connects to the exact
 * same Firebase project (gen-lang-client-0372029095) and named Firestore database
 * (agbattle-india-mumbai) as the live AG-BATTLE web app & backend.
 */
object FirebaseProvider {
    @Volatile
    private var appInstance: FirebaseApp? = null

    @Volatile
    private var firestoreInstance: FirebaseFirestore? = null

    fun ensureInitialized(context: Context): FirebaseApp {
        appInstance?.let { return it }
        synchronized(this) {
            appInstance?.let { return it }

            val targetProjectId = BuildConfig.FIREBASE_PROJECT_ID.trim()
            val existingDefault = FirebaseApp.getApps(context).firstOrNull {
                it.name == FirebaseApp.DEFAULT_APP_NAME
            }

            val resolved = if (existingDefault != null &&
                (targetProjectId.isEmpty() || existingDefault.options.projectId == targetProjectId)
            ) {
                existingDefault
            } else {
                val options = FirebaseOptions.Builder()
                    .setProjectId(targetProjectId)
                    .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                    .setApiKey(BuildConfig.FIREBASE_API_KEY)
                    .setStorageBucket(BuildConfig.FIREBASE_STORAGE_BUCKET)
                    .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
                    .build()

                val namedApp = FirebaseApp.getApps(context).firstOrNull { it.name == "agbattle_active" }
                namedApp ?: FirebaseApp.initializeApp(context.applicationContext, options, "agbattle_active")
            }

            appInstance = resolved
            return resolved
        }
    }

    val app: FirebaseApp
        get() = checkNotNull(appInstance) { "FirebaseProvider.ensureInitialized(context) must be called first." }

    val auth: FirebaseAuth
        get() = FirebaseAuth.getInstance(app)

    val firestore: FirebaseFirestore
        get() {
            firestoreInstance?.let { return it }
            synchronized(this) {
                firestoreInstance?.let { return it }
                val dbId = BuildConfig.FIREBASE_DATABASE_ID.ifBlank { "agbattle-india-mumbai" }
                val db = FirebaseFirestore.getInstance(app, dbId)
                db.firestoreSettings = FirebaseFirestoreSettings.Builder()
                    .setLocalCacheSettings(
                        PersistentCacheSettings.newBuilder()
                            .setSizeBytes(50L * 1024L * 1024L)
                            .build()
                    )
                    .build()
                firestoreInstance = db
                return db
            }
        }

    val messaging: FirebaseMessaging
        get() = FirebaseMessaging.getInstance()

    fun isOwnerEmail(email: String?): Boolean {
        val clean = email?.trim()?.lowercase().orEmpty()
        return clean.isNotEmpty() && clean == BuildConfig.OWNER_EMAIL.trim().lowercase()
    }
}

package com.agbattle.app.data

import android.Manifest
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.agbattle.app.MainActivity
import com.agbattle.app.R
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.SetOptions
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class AGBattleMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val uid = runCatching { FirebaseProvider.auth.currentUser?.uid }.getOrNull() ?: return
        val docId = "android_${uid}_${token.takeLast(12)}".replace(Regex("[^a-zA-Z0-9_-]"), "_")
        runCatching {
            FirebaseProvider.firestore
                .collection("fcmTokens")
                .document(docId)
                .set(
                    mapOf(
                        "userId" to uid,
                        "token" to token,
                        "platform" to "android_native",
                        "updatedAt" to FieldValue.serverTimestamp()
                    ),
                    SetOptions.merge()
                )
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val title = message.notification?.title
            ?: message.data["title"]
            ?: getString(R.string.app_name)
        val body = message.notification?.body
            ?: message.data["body"]
            ?: message.data["message"]
            ?: return

        showTrayNotification(
            title = title,
            body = body,
            tournamentId = message.data["tournamentId"].orEmpty()
        )
    }

    private fun showTrayNotification(title: String, body: String, tournamentId: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            if (tournamentId.isNotBlank()) {
                putExtra("tournamentId", tournamentId)
            }
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            tournamentId.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(
            this,
            getString(R.string.default_notification_channel_id)
        )
            .setSmallIcon(R.drawable.ag_logo)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        runCatching {
            NotificationManagerCompat.from(this).notify(
                (System.currentTimeMillis() and 0x7FFFFFFF).toInt(),
                notification
            )
        }
    }
}

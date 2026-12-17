package com.agbattle.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/**
 * Crash-proof Firebase Cloud Messaging service for AG BATTLE (Android 10-16).
 * Handles foreground, background, locked-screen, and terminated delivery cleanly
 * without throwing exceptions when POST_NOTIFICATIONS is off or revoked.
 */
public class AGMessagingService extends FirebaseMessagingService {

    public static final String CHANNEL_TOURNAMENTS = "ag_battle_tournaments";
    public static final String CHANNEL_REWARDS = "ag_battle_rewards";
    public static final String CHANNEL_ALERTS = "ag_battle_alerts";

    private static final int MAX_RECENT_IDS = 64;
    private static final Set<String> RECENT_MESSAGE_IDS =
            Collections.synchronizedSet(new LinkedHashSet<>());

    public static synchronized void ensureNotificationChannels(@NonNull Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        try {
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) {
                return;
            }

            Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            AudioAttributes audioAttrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build();
            int accentColor = ContextCompat.getColor(context, R.color.ag_notification_accent);

            createOrUpdateChannel(
                    manager,
                    CHANNEL_TOURNAMENTS,
                    "Match & Room Alerts",
                    "High-priority Room ID, password, match start, and schedule alerts.",
                    NotificationManager.IMPORTANCE_HIGH,
                    accentColor,
                    soundUri,
                    audioAttrs
            );

            createOrUpdateChannel(
                    manager,
                    CHANNEL_REWARDS,
                    "Rewards & Coin Credits",
                    "Tournament winnings, AG Coin drops, and payout status updates.",
                    NotificationManager.IMPORTANCE_HIGH,
                    accentColor,
                    soundUri,
                    audioAttrs
            );

            createOrUpdateChannel(
                    manager,
                    CHANNEL_ALERTS,
                    "AG BATTLE Announcements",
                    "Important announcements, fair-play notices, and support replies.",
                    NotificationManager.IMPORTANCE_HIGH,
                    accentColor,
                    soundUri,
                    audioAttrs
            );
        } catch (Throwable ignored) {
            // Never crash startup on OEM notification channel quirks
        }
    }

    private static void createOrUpdateChannel(
            @NonNull NotificationManager manager,
            @NonNull String id,
            @NonNull String name,
            @NonNull String description,
            int importance,
            int accentColor,
            Uri soundUri,
            AudioAttributes audioAttrs
    ) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationChannel existing = manager.getNotificationChannel(id);
        if (existing != null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(id, name, importance);
        channel.setDescription(description);
        channel.enableLights(true);
        channel.setLightColor(accentColor);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[]{0, 220, 120, 220});
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setShowBadge(true);
        if (soundUri != null) {
            channel.setSound(soundUri, audioAttrs);
        }
        manager.createNotificationChannel(channel);
    }

    public static boolean hasPostNotificationPermission(@NonNull Context context) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    return false;
                }
            }
            return NotificationManagerCompat.from(context).areNotificationsEnabled();
        } catch (Throwable ignored) {
            return false;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannels(getApplicationContext());
    }

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        try {
            AGPushPlugin.notifyTokenRefreshed(token);
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        try {
            Context context = getApplicationContext();
            ensureNotificationChannels(context);

            Map<String, String> data = remoteMessage.getData();
            RemoteMessage.Notification notif = remoteMessage.getNotification();

            String notificationId = safeFirstNonEmpty(
                    data != null ? data.get("notificationId") : null,
                    data != null ? data.get("tag") : null,
                    remoteMessage.getMessageId(),
                    "ag_" + System.currentTimeMillis()
            );

            if (isDuplicateAndRecord(notificationId)) {
                return;
            }

            String category = safeFirstNonEmpty(
                    data != null ? data.get("category") : null,
                    "push"
            );
            String title = safeFirstNonEmpty(
                    notif != null ? notif.getTitle() : null,
                    data != null ? data.get("title") : null,
                    "AG BATTLE"
            );
            String body = safeFirstNonEmpty(
                    notif != null ? notif.getBody() : null,
                    data != null ? data.get("body") : null,
                    data != null ? data.get("message") : null,
                    ""
            );
            String url = safeFirstNonEmpty(
                    data != null ? data.get("url") : null,
                    ""
            );
            String destination = safeFirstNonEmpty(
                    data != null ? data.get("destination") : null,
                    ""
            );

            // Forward to active in-app WebView banner/inbox if app is currently running
            JSObject jsPayload = new JSObject();
            jsPayload.put("id", notificationId);
            jsPayload.put("title", title);
            jsPayload.put("body", body);
            jsPayload.put("category", category);
            if (!url.isEmpty()) jsPayload.put("url", url);
            if (!destination.isEmpty()) jsPayload.put("destination", destination);
            AGPushPlugin.notifyForegroundMessage(jsPayload);

            // Post Android status-bar / lockscreen notification safely if OS permission is granted
            if (!body.isEmpty() && hasPostNotificationPermission(context)) {
                String channelId = resolveChannelForCategory(category, notif);
                showTrayNotification(context, channelId, notificationId, title, body, category, url, destination);
            }
        } catch (Throwable ignored) {
            // Protect background service from malformed payloads or OEM security exceptions
        }
    }

    public static void showTrayNotification(
            @NonNull Context context,
            @NonNull String channelId,
            @NonNull String notificationId,
            @NonNull String title,
            @NonNull String body,
            @NonNull String category,
            @NonNull String url,
            @NonNull String destination
    ) {
        if (!hasPostNotificationPermission(context)) {
            return;
        }
        ensureNotificationChannels(context);

        try {
            Intent intent = new Intent(context, MainActivity.class);
            intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            intent.putExtra("agNotificationTap", true);
            intent.putExtra("notificationId", notificationId);
            intent.putExtra("category", category);
            if (!url.isEmpty()) intent.putExtra("url", url);
            if (!destination.isEmpty()) intent.putExtra("destination", destination);

            int notifNumericId = Math.abs(notificationId.hashCode());
            if (notifNumericId == 0) notifNumericId = (int) (System.currentTimeMillis() & 0x7fffffff);

            PendingIntent contentIntent = PendingIntent.getActivity(
                    context,
                    notifNumericId,
                    intent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            );

            int accentColor = ContextCompat.getColor(context, R.color.ag_notification_accent);
            Notification notification = new NotificationCompat.Builder(context, channelId)
                    .setSmallIcon(R.drawable.ic_stat_ag_battle)
                    .setColor(accentColor)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setAutoCancel(true)
                    .setShowWhen(true)
                    .setWhen(System.currentTimeMillis())
                    .setContentIntent(contentIntent)
                    .build();

            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.notify(notificationId, notifNumericId, notification);
            }
        } catch (Throwable ignored) {
        }
    }

    private static String resolveChannelForCategory(String category, RemoteMessage.Notification notif) {
        if (notif != null && notif.getChannelId() != null && !notif.getChannelId().trim().isEmpty()) {
            String requested = notif.getChannelId().trim();
            if (CHANNEL_TOURNAMENTS.equals(requested) || CHANNEL_REWARDS.equals(requested) || CHANNEL_ALERTS.equals(requested)) {
                return requested;
            }
        }
        String c = category == null ? "" : category.toLowerCase();
        if ("reward".equals(c) || "wallet".equals(c)) {
            return CHANNEL_REWARDS;
        }
        if ("tournament".equals(c)) {
            return CHANNEL_TOURNAMENTS;
        }
        return CHANNEL_ALERTS;
    }

    private static boolean isDuplicateAndRecord(String id) {
        if (id == null || id.isEmpty()) return false;
        synchronized (RECENT_MESSAGE_IDS) {
            if (RECENT_MESSAGE_IDS.contains(id)) {
                return true;
            }
            if (RECENT_MESSAGE_IDS.size() >= MAX_RECENT_IDS) {
                String oldest = RECENT_MESSAGE_IDS.iterator().next();
                RECENT_MESSAGE_IDS.remove(oldest);
            }
            RECENT_MESSAGE_IDS.add(id);
            return false;
        }
    }

    private static String safeFirstNonEmpty(String... candidates) {
        if (candidates == null) return "";
        for (String c : candidates) {
            if (c != null && !c.trim().isEmpty()) {
                return c.trim();
            }
        }
        return "";
    }
}

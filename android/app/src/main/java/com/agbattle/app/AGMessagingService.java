package com.agbattle.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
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

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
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
    public static final String CHANNEL_PAYMENTS = "ag_battle_payments";
    public static final String CHANNEL_URGENT = "ag_battle_urgent";
    public static final String CHANNEL_ALERTS = "ag_battle_alerts";

    private static final String PREFS_DEDUPE = "ag_msg_dedupe_v1";
    private static final String KEY_RECENT_IDS = "recent_ids_csv";
    private static final int MAX_RECENT_IDS = 80;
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
                    "High-priority Room readiness, match start reminders, and tournament updates.",
                    NotificationManager.IMPORTANCE_HIGH,
                    accentColor,
                    soundUri,
                    audioAttrs
            );

            createOrUpdateChannel(
                    manager,
                    CHANNEL_REWARDS,
                    "Rewards & AG Coins",
                    "Tournament winnings, AG Coin drops, and task bonus alerts.",
                    NotificationManager.IMPORTANCE_HIGH,
                    accentColor,
                    soundUri,
                    audioAttrs
            );

            createOrUpdateChannel(
                    manager,
                    CHANNEL_PAYMENTS,
                    "Wallet & Payments",
                    "Deposit approvals, withdrawal updates, refunds, and redeem code deliveries.",
                    NotificationManager.IMPORTANCE_HIGH,
                    accentColor,
                    soundUri,
                    audioAttrs
            );

            createOrUpdateChannel(
                    manager,
                    CHANNEL_URGENT,
                    "Urgent & Important Updates",
                    "Critical app updates, mandatory version notices, and urgent announcements.",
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

            if (isDuplicateAndRecord(context, notificationId)) {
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
            String ticketId = safeFirstNonEmpty(
                    data != null ? data.get("ticketId") : null,
                    ""
            );
            String tournamentId = safeFirstNonEmpty(
                    data != null ? data.get("tournamentId") : null,
                    ""
            );
            String imageUrl = safeFirstNonEmpty(
                    notif != null && notif.getImageUrl() != null ? notif.getImageUrl().toString() : null,
                    data != null ? data.get("imageUrl") : null,
                    ""
            );
            boolean isUrgent = "urgent".equalsIgnoreCase(safeFirstNonEmpty(
                    data != null ? data.get("priority") : null,
                    ""
            ));

            // Forward to active in-app WebView banner/inbox if app is currently running
            JSObject jsPayload = new JSObject();
            jsPayload.put("id", notificationId);
            jsPayload.put("title", title);
            jsPayload.put("body", body);
            jsPayload.put("category", category);
            if (!url.isEmpty()) jsPayload.put("url", url);
            if (!destination.isEmpty()) jsPayload.put("destination", destination);
            if (!ticketId.isEmpty()) jsPayload.put("ticketId", ticketId);
            if (!tournamentId.isEmpty()) jsPayload.put("tournamentId", tournamentId);
            if (!imageUrl.isEmpty()) jsPayload.put("imageUrl", imageUrl);
            if (isUrgent) jsPayload.put("priority", "urgent");
            AGPushPlugin.notifyForegroundMessage(jsPayload);

            // Post Android status-bar / lockscreen notification safely if OS permission is granted
            if (!body.isEmpty() && hasPostNotificationPermission(context)) {
                String channelId = resolveChannelForCategory(category, isUrgent, notif);
                showTrayNotification(
                        context,
                        channelId,
                        notificationId,
                        title,
                        body,
                        category,
                        url,
                        destination,
                        ticketId,
                        tournamentId,
                        imageUrl
                );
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
        showTrayNotification(
                context,
                channelId,
                notificationId,
                title,
                body,
                category,
                url,
                destination,
                "",
                "",
                ""
        );
    }

    public static void showTrayNotification(
            @NonNull Context context,
            @NonNull String channelId,
            @NonNull String notificationId,
            @NonNull String title,
            @NonNull String body,
            @NonNull String category,
            @NonNull String url,
            @NonNull String destination,
            @NonNull String ticketId,
            @NonNull String tournamentId,
            @NonNull String imageUrl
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
            if (!ticketId.isEmpty()) intent.putExtra("ticketId", ticketId);
            if (!tournamentId.isEmpty()) intent.putExtra("tournamentId", tournamentId);

            int notifNumericId = Math.abs(notificationId.hashCode());
            if (notifNumericId == 0) notifNumericId = (int) (System.currentTimeMillis() & 0x7fffffff);

            PendingIntent contentIntent = PendingIntent.getActivity(
                    context,
                    notifNumericId,
                    intent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            );

            int accentColor = ContextCompat.getColor(context, R.color.ag_notification_accent);
            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channelId)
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
                    .setContentIntent(contentIntent);

            Bitmap heroBitmap = fetchNotificationBitmapSafe(imageUrl);
            if (heroBitmap != null) {
                builder.setLargeIcon(heroBitmap);
                builder.setStyle(
                        new NotificationCompat.BigPictureStyle()
                                .bigPicture(heroBitmap)
                                .setSummaryText(body)
                );
            }

            Notification notification = builder.build();
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.notify(notificationId, notifNumericId, notification);
            }
        } catch (Throwable ignored) {
        }
    }

    private static Bitmap fetchNotificationBitmapSafe(String imageUrl) {
        if (imageUrl == null || !imageUrl.startsWith("https://")) {
            return null;
        }
        HttpURLConnection conn = null;
        try {
            URL url = new URL(imageUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(1500);
            conn.setReadTimeout(1500);
            conn.setInstanceFollowRedirects(false);
            conn.connect();
            if (conn.getResponseCode() == HttpURLConnection.HTTP_OK) {
                try (InputStream is = conn.getInputStream()) {
                    return BitmapFactory.decodeStream(is);
                }
            }
        } catch (Throwable ignored) {
        } finally {
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Throwable ignored) {
                }
            }
        }
        return null;
    }

    private static String resolveChannelForCategory(
            String category,
            boolean isUrgent,
            RemoteMessage.Notification notif
    ) {
        if (notif != null && notif.getChannelId() != null && !notif.getChannelId().trim().isEmpty()) {
            String requested = notif.getChannelId().trim();
            if (CHANNEL_TOURNAMENTS.equals(requested)
                    || CHANNEL_REWARDS.equals(requested)
                    || CHANNEL_PAYMENTS.equals(requested)
                    || CHANNEL_URGENT.equals(requested)
                    || CHANNEL_ALERTS.equals(requested)) {
                return requested;
            }
        }
        if (isUrgent) {
            return CHANNEL_URGENT;
        }
        String c = category == null ? "" : category.toLowerCase();
        if ("payment".equals(c) || "wallet".equals(c)) {
            return CHANNEL_PAYMENTS;
        }
        if ("reward".equals(c) || "coins".equals(c)) {
            return CHANNEL_REWARDS;
        }
        if ("tournament".equals(c) || "match_update".equals(c)) {
            return CHANNEL_TOURNAMENTS;
        }
        if ("app_update".equals(c) || "important".equals(c) || "maintenance".equals(c)) {
            return CHANNEL_URGENT;
        }
        return CHANNEL_ALERTS;
    }

    private static boolean isDuplicateAndRecord(@NonNull Context context, String id) {
        if (id == null || id.isEmpty()) return false;
        synchronized (RECENT_MESSAGE_IDS) {
            if (RECENT_MESSAGE_IDS.isEmpty()) {
                try {
                    SharedPreferences prefs = context.getSharedPreferences(PREFS_DEDUPE, Context.MODE_PRIVATE);
                    String csv = prefs.getString(KEY_RECENT_IDS, "");
                    if (csv != null && !csv.isEmpty()) {
                        for (String part : csv.split("\\|")) {
                            if (!part.isEmpty()) {
                                RECENT_MESSAGE_IDS.add(part);
                            }
                        }
                    }
                } catch (Throwable ignored) {
                }
            }

            if (RECENT_MESSAGE_IDS.contains(id)) {
                return true;
            }
            if (RECENT_MESSAGE_IDS.size() >= MAX_RECENT_IDS) {
                String oldest = RECENT_MESSAGE_IDS.iterator().next();
                RECENT_MESSAGE_IDS.remove(oldest);
            }
            RECENT_MESSAGE_IDS.add(id);

            try {
                List<String> items = new ArrayList<>(RECENT_MESSAGE_IDS);
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < items.size(); i++) {
                    if (i > 0) sb.append('|');
                    sb.append(items.get(i));
                }
                context.getSharedPreferences(PREFS_DEDUPE, Context.MODE_PRIVATE)
                        .edit()
                        .putString(KEY_RECENT_IDS, sb.toString())
                        .apply();
            } catch (Throwable ignored) {
            }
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

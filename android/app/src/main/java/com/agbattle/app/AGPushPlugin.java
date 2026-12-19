package com.agbattle.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.messaging.FirebaseMessaging;

/**
 * Safe Android Notification Permission, FCM Token, Settings, and Deep-Link Tap Plugin.
 * Replaces unstable Startup PushNotificationsPlugin error paths on Android 10-16.
 */
@CapacitorPlugin(
        name = "AGPush",
        permissions = {
                @Permission(strings = {Manifest.permission.POST_NOTIFICATIONS}, alias = "notifications")
        }
)
public class AGPushPlugin extends Plugin {
    private static final String PREFS_NAME = "ag_push_prefs_v1";
    private static final String KEY_ASKED_BEFORE = "asked_post_notifications";
    private static final String KEY_LAST_TOKEN = "last_fcm_token";

    private static volatile AGPushPlugin activeInstance = null;
    private static volatile JSObject pendingTapPayload = null;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        try {
            AGMessagingService.ensureNotificationChannels(getContext().getApplicationContext());
            Activity activity = getActivity();
            if (activity != null) {
                inspectNotificationIntent(activity.getIntent());
            }
        } catch (Throwable ignored) {
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        try {
            super.handleOnNewIntent(intent);
            inspectNotificationIntent(intent);
        } catch (Throwable ignored) {
        }
    }

    private void inspectNotificationIntent(Intent intent) {
        if (intent == null) return;
        Bundle extras = intent.getExtras();
        if (extras == null) return;

        boolean hasNotifPayload =
                extras.getBoolean("agNotificationTap", false) ||
                        extras.containsKey("google.message_id") ||
                        extras.containsKey("notificationId") ||
                        extras.containsKey("destination") ||
                        extras.containsKey("url");
        if (!hasNotifPayload) return;

        JSObject payload = new JSObject();
        Object nid = extras.get("notificationId");
        Object msgId = extras.get("google.message_id");
        Object category = extras.get("category");
        Object destination = extras.get("destination");
        Object url = extras.get("url");
        Object ticketId = extras.get("ticketId");
        Object tournamentId = extras.get("tournamentId");

        if (nid != null) payload.put("notificationId", String.valueOf(nid));
        else if (msgId != null) payload.put("notificationId", String.valueOf(msgId));
        if (category != null) payload.put("category", String.valueOf(category));
        if (destination != null) payload.put("destination", String.valueOf(destination));
        if (url != null) payload.put("url", String.valueOf(url));
        if (ticketId != null) payload.put("ticketId", String.valueOf(ticketId));
        if (tournamentId != null) payload.put("tournamentId", String.valueOf(tournamentId));

        // Clear marker so recreating activity does not replay same tap
        try {
            intent.removeExtra("agNotificationTap");
            intent.removeExtra("google.message_id");
        } catch (Throwable ignored) {
        }

        pendingTapPayload = payload;
        notifyListeners("agNotificationTapped", payload, true);
    }

    @PluginMethod
    public void getPendingTap(PluginCall call) {
        JSObject payload = pendingTapPayload;
        pendingTapPayload = null;
        if (payload == null) {
            call.resolve(new JSObject());
        } else {
            call.resolve(payload);
        }
    }

    @PluginMethod
    public void checkPermissionStatus(PluginCall call) {
        call.resolve(buildPermissionStatusJson());
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.resolve(buildPermissionStatusJson());
            return;
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            call.resolve(buildPermissionStatusJson());
            return;
        }

        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) {
            call.resolve(buildPermissionStatusJson());
            return;
        }

        SharedPreferences prefs = activity.getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
        boolean askedBefore = prefs.getBoolean(KEY_ASKED_BEFORE, false);
        boolean shouldShowRationale = ActivityCompat.shouldShowRequestPermissionRationale(
                activity,
                Manifest.permission.POST_NOTIFICATIONS
        );
        if (askedBefore && !shouldShowRationale) {
            // Permanently denied in OS settings — return safely instead of crashing or trapping user
            JSObject res = buildPermissionStatusJson();
            res.put("receive", "denied");
            res.put("permanentlyDenied", true);
            call.resolve(res);
            return;
        }

        prefs.edit().putBoolean(KEY_ASKED_BEFORE, true).apply();
        try {
            requestPermissionForAlias("notifications", call, "notificationsPermCallback");
        } catch (Throwable t) {
            call.resolve(buildPermissionStatusJson());
        }
    }

    @PermissionCallback
    private void notificationsPermCallback(PluginCall call) {
        try {
            boolean granted = getPermissionState("notifications") == PermissionState.GRANTED;
            if (granted) {
                AGMessagingService.ensureNotificationChannels(getContext().getApplicationContext());
                fetchFcmTokenAsync(null);
            }
            call.resolve(buildPermissionStatusJson());
        } catch (Throwable t) {
            call.resolve(buildPermissionStatusJson());
        }
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.resolve(new JSObject().put("opened", false));
            return;
        }
        try {
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, activity.getPackageName());
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", activity.getPackageName(), null));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            call.resolve(new JSObject().put("opened", true));
        } catch (Throwable t) {
            call.resolve(new JSObject().put("opened", false));
        }
    }

    @PluginMethod
    public void registerFcm(PluginCall call) {
        try {
            AGMessagingService.ensureNotificationChannels(getContext().getApplicationContext());
            fetchFcmTokenAsync(call);
        } catch (Throwable t) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("error", t.getMessage() != null ? t.getMessage() : "FCM initialization unavailable");
            call.resolve(res);
        }
    }

    @PluginMethod
    public void getPushDiagnostics(PluginCall call) {
        JSObject res = buildPermissionStatusJson();
        try {
            android.content.Context ctx = getContext().getApplicationContext();
            res.put("packageName", ctx.getPackageName());
            String senderId = readStringRes(ctx, "gcm_defaultSenderId");
            String googleAppId = readStringRes(ctx, "google_app_id");
            String projectId = readStringRes(ctx, "project_id");
            res.put("gcmDefaultSenderId", senderId);
            res.put("googleAppId", googleAppId);
            res.put("projectId", projectId);

            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
            String cachedToken = prefs.getString(KEY_LAST_TOKEN, "");
            res.put("cachedTokenPresent", cachedToken != null && !cachedToken.isEmpty());
            res.put("sdkInt", Build.VERSION.SDK_INT);
        } catch (Throwable ignored) {
        }
        call.resolve(res);
    }

    private static String readStringRes(android.content.Context ctx, String name) {
        try {
            int id = ctx.getResources().getIdentifier(name, "string", ctx.getPackageName());
            return id != 0 ? ctx.getString(id) : "";
        } catch (Throwable ignored) {
            return "";
        }
    }

    private void fetchFcmTokenAsync(PluginCall call) {
        try {
            FirebaseMessaging messaging = FirebaseMessaging.getInstance();
            messaging.setAutoInitEnabled(true);
            messaging.getToken().addOnCompleteListener(task -> {
                JSObject res = new JSObject();
                try {
                    if (task.isSuccessful() && task.getResult() != null && !task.getResult().trim().isEmpty()) {
                        String token = task.getResult().trim();
                        saveLastToken(token);
                        notifyListeners("agFcmToken", new JSObject().put("value", token), true);
                        res.put("ok", true);
                        res.put("token", token);
                    } else {
                        Exception ex = task.getException();
                        String errMsg = ex != null && ex.getMessage() != null
                                ? ex.getMessage()
                                : "FCM registration unavailable";
                        res.put("ok", false);
                        res.put("error", errMsg);
                    }
                } catch (Throwable inner) {
                    res.put("ok", false);
                    res.put("error", "FCM registration handler error");
                }
                if (call != null) {
                    call.resolve(res);
                }
            });
        } catch (Throwable t) {
            if (call != null) {
                JSObject res = new JSObject();
                res.put("ok", false);
                res.put("error", t.getMessage() != null ? t.getMessage() : "FirebaseMessaging unavailable");
                call.resolve(res);
            }
        }
    }

    private JSObject buildPermissionStatusJson() {
        JSObject res = new JSObject();
        try {
            Activity activity = getActivity();
            if (activity == null) {
                res.put("receive", "prompt");
                res.put("enabled", false);
                res.put("permanentlyDenied", false);
                return res;
            }
            boolean enabled = AGMessagingService.hasPostNotificationPermission(activity);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                res.put("receive", enabled ? "granted" : "denied");
                res.put("enabled", enabled);
                res.put("permanentlyDenied", !enabled);
                return res;
            }

            boolean granted = ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
            if (granted) {
                res.put("receive", enabled ? "granted" : "denied");
                res.put("enabled", enabled);
                res.put("permanentlyDenied", !enabled);
            } else {
                SharedPreferences prefs = activity.getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
                boolean askedBefore = prefs.getBoolean(KEY_ASKED_BEFORE, false);
                boolean shouldShowRationale = ActivityCompat.shouldShowRequestPermissionRationale(
                        activity,
                        Manifest.permission.POST_NOTIFICATIONS
                );
                boolean permDenied = askedBefore && !shouldShowRationale;
                res.put("receive", permDenied ? "denied" : "prompt");
                res.put("enabled", false);
                res.put("permanentlyDenied", permDenied);
            }
        } catch (Throwable ignored) {
            res.put("receive", "prompt");
            res.put("enabled", false);
            res.put("permanentlyDenied", false);
        }
        return res;
    }

    private void saveLastToken(String token) {
        try {
            getContext()
                    .getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_LAST_TOKEN, token)
                    .apply();
        } catch (Throwable ignored) {
        }
    }

    public static void notifyTokenRefreshed(String token) {
        if (token == null || token.trim().isEmpty()) return;
        AGPushPlugin inst = activeInstance;
        if (inst != null) {
            try {
                inst.saveLastToken(token.trim());
                inst.notifyListeners("agFcmToken", new JSObject().put("value", token.trim()), true);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void notifyForegroundMessage(@NonNull JSObject payload) {
        AGPushPlugin inst = activeInstance;
        if (inst != null) {
            try {
                inst.notifyListeners("agForegroundPush", payload, true);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void handleNewIntentFromActivity(Intent intent) {
        AGPushPlugin inst = activeInstance;
        if (inst != null && intent != null) {
            inst.inspectNotificationIntent(intent);
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }
}

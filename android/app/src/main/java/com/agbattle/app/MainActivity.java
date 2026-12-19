package com.agbattle.app;

import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import com.google.android.gms.ads.MobileAds;

public class MainActivity extends BridgeActivity {
    private static final int AG_SYSTEM_BAR_BG = Color.parseColor("#04060B");

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ScreenCapturePlugin.class);
        registerPlugin(AdMobPlugin.class);
        registerPlugin(AGPushPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        super.onCreate(savedInstanceState);

        applySystemBarInsets();

        try {
            MobileAds.initialize(getApplicationContext(), initializationStatus -> {
                // Google Mobile Ads SDK ready for AG BATTLE placements.
            });
        } catch (Throwable ignored) {
        }

        try {
            AGMessagingService.ensureNotificationChannels(getApplicationContext());
        } catch (Throwable ignored) {
        }

        if (getBridge() != null) {
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
                    if (!isFinishing() && !isDestroyed()) {
                        runOnUiThread(() -> recreate());
                    }
                    return true;
                }
            });
        }
    }

    private void applySystemBarInsets() {
        try {
            Window window = getWindow();
            if (window == null) {
                return;
            }
            WindowCompat.setDecorFitsSystemWindows(window, false);
            window.setStatusBarColor(AG_SYSTEM_BAR_BG);
            window.setNavigationBarColor(AG_SYSTEM_BAR_BG);

            View decorView = window.getDecorView();
            decorView.setBackgroundColor(AG_SYSTEM_BAR_BG);
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
            if (controller != null) {
                controller.setAppearanceLightStatusBars(false);
                controller.setAppearanceLightNavigationBars(false);
            }

            View contentRoot = findViewById(android.R.id.content);
            if (contentRoot != null) {
                contentRoot.setBackgroundColor(AG_SYSTEM_BAR_BG);
                ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (view, windowInsets) -> {
                    Insets systemBars = windowInsets.getInsets(
                            WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                    );
                    Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                    int bottomInset = Math.max(systemBars.bottom, ime.bottom);
                    view.setPadding(systemBars.left, systemBars.top, systemBars.right, bottomInset);
                    return WindowInsetsCompat.CONSUMED;
                });
                ViewCompat.requestApplyInsets(contentRoot);
            }
        } catch (Throwable ignored) {
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        try {
            setIntent(intent);
            super.onNewIntent(intent);
            AGPushPlugin.handleNewIntentFromActivity(intent);
        } catch (Throwable ignored) {
        }
    }
}

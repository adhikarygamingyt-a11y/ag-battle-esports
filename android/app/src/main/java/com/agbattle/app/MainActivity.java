package com.agbattle.app;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ScreenCapturePlugin.class);
        registerPlugin(AdMobPlugin.class);
        registerPlugin(AGPushPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        super.onCreate(savedInstanceState);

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

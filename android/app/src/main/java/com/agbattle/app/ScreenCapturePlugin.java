package com.agbattle.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;

/**
 * Capacitor plugin exposing Android's native MediaProjection screen recording API
 * to AG BATTLE with explicit OS consent dialog and chunked file reading for resumable upload.
 */
@CapacitorPlugin(
        name = "AGScreenCapture",
        permissions = @Permission(strings = {Manifest.permission.RECORD_AUDIO}, alias = "microphone")
)
public class ScreenCapturePlugin extends Plugin {
    private static final int DEFAULT_CHUNK_BYTES = 1024 * 1024; // 1 MB per bridge read
    private static final int MAX_CHUNK_BYTES = 2 * 1024 * 1024;

    private PluginCall pendingStartCall = null;

    @Override
    public void load() {
        super.load();
        ScreenRecordForegroundService.setLifecycleListener(
                new ScreenRecordForegroundService.RecordingLifecycleListener() {
                    @Override
                    public void onStarted(String recordingId, long startedAtMs) {
                        PluginCall call = pendingStartCall;
                        pendingStartCall = null;
                        if (call != null) {
                            JSObject ret = new JSObject();
                            ret.put("recordingId", recordingId);
                            ret.put("startedAtMs", startedAtMs);
                            ret.put("mimeType", "video/mp4");
                            ret.put("captureSource", "android_mediaprojection");
                            call.resolve(ret);
                        }
                    }

                    @Override
                    public void onError(String recordingId, String message) {
                        PluginCall call = pendingStartCall;
                        pendingStartCall = null;
                        if (call != null) {
                            call.reject(message != null ? message : "Screen recording failed.");
                        }
                    }

                    @Override
                    public void onStoppedBySystem(String recordingId, String filePath, long sizeBytes) {
                        JSObject event = new JSObject();
                        event.put("recordingId", recordingId);
                        event.put("filePath", filePath);
                        event.put("sizeBytes", sizeBytes);
                        event.put("mimeType", "video/mp4");
                        event.put("chunkSizeBytes", DEFAULT_CHUNK_BYTES);
                        event.put(
                                "totalChunks",
                                sizeBytes > 0 ? (int) Math.ceil((double) sizeBytes / DEFAULT_CHUNK_BYTES) : 0
                        );
                        notifyListeners("screenRecordingStoppedByOs", event);
                    }
                }
        );
    }

    @PluginMethod
    public void isSupported(PluginCall call) {
        MediaProjectionManager mpm =
                (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        JSObject ret = new JSObject();
        ret.put("supported", mpm != null);
        ret.put("platform", "android");
        ret.put("nativeMediaProjection", mpm != null);
        call.resolve(ret);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("recording", ScreenRecordForegroundService.isCurrentlyRecording());
        ret.put("recordingId", ScreenRecordForegroundService.getCurrentRecordingId());
        ret.put("startedAtMs", ScreenRecordForegroundService.getCurrentStartedAtMs());
        call.resolve(ret);
    }

    @PluginMethod
    public void startScreenRecording(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("Activity unavailable for screen capture.");
            return;
        }
        String recordingId = call.getString("recordingId", "");
        if (!ScreenRecordForegroundService.isValidRecordingId(recordingId)) {
            call.reject("Invalid recordingId format.");
            return;
        }

        if (ScreenRecordForegroundService.isCurrentlyRecording()) {
            call.reject("A screen recording session is already active.");
            return;
        }

        boolean includeAudio = Boolean.TRUE.equals(call.getBoolean("includeAudio", false));
        if (includeAudio && getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "handleMicPermissionResult");
            return;
        }

        launchSystemMediaProjectionPrompt(call);
    }

    @PermissionCallback
    private void handleMicPermissionResult(PluginCall call) {
        if (call == null) return;
        launchSystemMediaProjectionPrompt(call);
    }

    private void launchSystemMediaProjectionPrompt(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("Activity unavailable for screen capture.");
            return;
        }
        MediaProjectionManager mpm =
                (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (mpm == null) {
            call.reject("Android MediaProjection is unavailable on this device.");
            return;
        }

        // Always trigger Android's official system Screen Capture consent dialog
        Intent captureIntent = mpm.createScreenCaptureIntent();
        startActivityForResult(call, captureIntent, "handleScreenCaptureResult");
    }

    @ActivityCallback
    private void handleScreenCaptureResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }

        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Screen capture permission was denied or canceled by user.");
            return;
        }

        String recordingId = call.getString("recordingId", "");
        boolean includeAudio = Boolean.TRUE.equals(call.getBoolean("includeAudio", false));
        if (!ScreenRecordForegroundService.isValidRecordingId(recordingId)) {
            call.reject("Invalid recordingId.");
            return;
        }

        pendingStartCall = call;

        Intent serviceIntent = new Intent(getContext(), ScreenRecordForegroundService.class);
        serviceIntent.setAction(ScreenRecordForegroundService.ACTION_START);
        serviceIntent.putExtra(ScreenRecordForegroundService.EXTRA_RESULT_CODE, result.getResultCode());
        serviceIntent.putExtra(ScreenRecordForegroundService.EXTRA_RESULT_DATA, result.getData());
        serviceIntent.putExtra(ScreenRecordForegroundService.EXTRA_RECORDING_ID, recordingId);
        serviceIntent.putExtra(ScreenRecordForegroundService.EXTRA_INCLUDE_AUDIO, includeAudio);

        try {
            ContextCompat.startForegroundService(getContext(), serviceIntent);
        } catch (RuntimeException e) {
            pendingStartCall = null;
            call.reject("Failed to launch Android screen capture service: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopScreenRecording(PluginCall call) {
        ScreenRecordForegroundService.FinalizedRecording finalized =
                ScreenRecordForegroundService.stopActiveRecordingSync();

        Intent stopIntent = new Intent(getContext(), ScreenRecordForegroundService.class);
        stopIntent.setAction(ScreenRecordForegroundService.ACTION_STOP);
        try {
            getContext().stopService(stopIntent);
        } catch (RuntimeException ignored) {
        }

        JSObject ret = new JSObject();
        if (finalized == null) {
            ret.put("recordingId", "");
            ret.put("filePath", "");
            ret.put("sizeBytes", 0);
            ret.put("mimeType", "video/mp4");
            ret.put("chunkSizeBytes", DEFAULT_CHUNK_BYTES);
            ret.put("totalChunks", 0);
            call.resolve(ret);
            return;
        }

        ret.put("recordingId", finalized.recordingId);
        ret.put("filePath", finalized.filePath);
        ret.put("sizeBytes", finalized.sizeBytes);
        ret.put("startedAtMs", finalized.startedAtMs);
        ret.put("mimeType", "video/mp4");
        ret.put("chunkSizeBytes", DEFAULT_CHUNK_BYTES);
        ret.put(
                "totalChunks",
                finalized.sizeBytes > 0
                        ? (int) Math.ceil((double) finalized.sizeBytes / DEFAULT_CHUNK_BYTES)
                        : 0
        );
        call.resolve(ret);
    }

    @PluginMethod
    public void readRecordingChunk(PluginCall call) {
        String recordingId = call.getString("recordingId", "");
        long offset = call.getInt("offset", 0);
        if (call.getData().has("offset")) {
            offset = call.getData().optLong("offset", 0L);
        }
        int length = call.getInt("length", DEFAULT_CHUNK_BYTES);
        if (length <= 0 || length > MAX_CHUNK_BYTES) {
            length = DEFAULT_CHUNK_BYTES;
        }

        File file = resolveConfinedRecordingFile(recordingId);
        if (file == null || !file.exists() || !file.isFile()) {
            call.reject("Recording file not found on device.");
            return;
        }

        long totalSize = file.length();
        if (offset < 0 || offset >= totalSize) {
            JSObject eofRet = new JSObject();
            eofRet.put("base64", "");
            eofRet.put("bytesRead", 0);
            eofRet.put("offset", offset);
            eofRet.put("totalSize", totalSize);
            eofRet.put("eof", true);
            call.resolve(eofRet);
            return;
        }

        int toRead = (int) Math.min(length, totalSize - offset);
        byte[] buffer = new byte[toRead];
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            raf.seek(offset);
            int bytesRead = raf.read(buffer, 0, toRead);
            if (bytesRead < 0) bytesRead = 0;
            String encoded = Base64.encodeToString(buffer, 0, bytesRead, Base64.NO_WRAP);
            JSObject ret = new JSObject();
            ret.put("base64", encoded);
            ret.put("bytesRead", bytesRead);
            ret.put("offset", offset);
            ret.put("totalSize", totalSize);
            ret.put("eof", (offset + bytesRead) >= totalSize);
            call.resolve(ret);
        } catch (IOException e) {
            call.reject("Failed to read recording chunk: " + e.getMessage());
        }
    }

    @PluginMethod
    public void deleteLocalRecording(PluginCall call) {
        String recordingId = call.getString("recordingId", "");
        File file = resolveConfinedRecordingFile(recordingId);
        boolean deleted = false;
        if (file != null && file.exists()) {
            deleted = file.delete();
        }
        JSObject ret = new JSObject();
        ret.put("deleted", deleted);
        call.resolve(ret);
    }

    private File resolveConfinedRecordingFile(String recordingId) {
        if (!ScreenRecordForegroundService.isValidRecordingId(recordingId)) {
            return null;
        }
        try {
            File baseDir = ScreenRecordForegroundService.getRecordingsDirectory(getContext()).getCanonicalFile();
            File candidate = new File(baseDir, recordingId + ".mp4").getCanonicalFile();
            if (!candidate.getPath().startsWith(baseDir.getPath() + File.separator)) {
                return null;
            }
            return candidate;
        } catch (IOException e) {
            return null;
        }
    }
}

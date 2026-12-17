package com.agbattle.app;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.io.File;
import java.io.IOException;

/**
 * Android Foreground Service managing authorized MediaProjection gameplay screen recording.
 * Displays an unmistakable persistent notification while active and never records secretly.
 */
public class ScreenRecordForegroundService extends Service {
    public static final String ACTION_START = "com.agbattle.app.action.START_SCREEN_RECORD";
    public static final String ACTION_STOP = "com.agbattle.app.action.STOP_SCREEN_RECORD";
    public static final String EXTRA_RESULT_CODE = "result_code";
    public static final String EXTRA_RESULT_DATA = "result_data";
    public static final String EXTRA_RECORDING_ID = "recording_id";
    public static final String EXTRA_INCLUDE_AUDIO = "include_audio";

    private static final String CHANNEL_ID = "ag_battle_screen_capture";
    private static final int NOTIFICATION_ID = 7401;
    private static final String RECORDINGS_SUBDIR = "monitoring_recordings";

    public interface RecordingLifecycleListener {
        void onStarted(String recordingId, long startedAtMs);
        void onError(String recordingId, String message);
        void onStoppedBySystem(String recordingId, String filePath, long sizeBytes);
    }

    public static final class FinalizedRecording {
        public final String recordingId;
        public final String filePath;
        public final long sizeBytes;
        public final long startedAtMs;

        public FinalizedRecording(String recordingId, String filePath, long sizeBytes, long startedAtMs) {
            this.recordingId = recordingId;
            this.filePath = filePath;
            this.sizeBytes = sizeBytes;
            this.startedAtMs = startedAtMs;
        }
    }

    private static final Object LOCK = new Object();
    private static volatile ScreenRecordForegroundService activeInstance = null;
    private static volatile RecordingLifecycleListener lifecycleListener = null;

    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private MediaRecorder mediaRecorder;
    private MediaProjection.Callback projectionCallback;

    private volatile boolean recordingActive = false;
    private volatile String currentRecordingId = null;
    private volatile File currentOutputFile = null;
    private volatile long currentStartedAtMs = 0L;

    public static void setLifecycleListener(@Nullable RecordingLifecycleListener listener) {
        lifecycleListener = listener;
    }

    public static File getRecordingsDirectory(Context context) {
        File dir = new File(context.getFilesDir(), RECORDINGS_SUBDIR);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    public static boolean isValidRecordingId(@Nullable String id) {
        return id != null && id.matches("^[a-zA-Z0-9_-]{8,96}$");
    }

    public static boolean isCurrentlyRecording() {
        ScreenRecordForegroundService inst = activeInstance;
        return inst != null && inst.recordingActive;
    }

    @Nullable
    public static String getCurrentRecordingId() {
        ScreenRecordForegroundService inst = activeInstance;
        return inst != null ? inst.currentRecordingId : null;
    }

    public static long getCurrentStartedAtMs() {
        ScreenRecordForegroundService inst = activeInstance;
        return inst != null ? inst.currentStartedAtMs : 0L;
    }

    @Nullable
    public static FinalizedRecording stopActiveRecordingSync() {
        ScreenRecordForegroundService inst = activeInstance;
        if (inst == null) {
            return null;
        }
        return inst.stopRecordingInternal(false);
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopRecordingInternal(false);
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(action)) {
            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED);
            Intent resultData = extractParcelableIntent(intent, EXTRA_RESULT_DATA);
            String recordingId = intent.getStringExtra(EXTRA_RECORDING_ID);
            boolean includeAudio = intent.getBooleanExtra(EXTRA_INCLUDE_AUDIO, false);

            if (resultCode != Activity.RESULT_OK || resultData == null || !isValidRecordingId(recordingId)) {
                notifyError(recordingId, "Missing valid Android screen capture authorization.");
                stopSelf();
                return START_NOT_STICKY;
            }

            // Android 14+ requires foreground service promotion BEFORE obtaining MediaProjection
            Notification notification = buildRecordingNotification();
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                            NOTIFICATION_ID,
                            notification,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                    );
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
            } catch (Exception e) {
                notifyError(recordingId, "Unable to start Android screen-capture notification service: " + e.getMessage());
                stopSelf();
                return START_NOT_STICKY;
            }

            startRecordingInternal(resultCode, resultData, recordingId, includeAudio);
        }

        return START_NOT_STICKY;
    }

    @SuppressWarnings("deprecation")
    @Nullable
    private Intent extractParcelableIntent(Intent source, String key) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return source.getParcelableExtra(key, Intent.class);
        }
        return source.getParcelableExtra(key);
    }

    private void startRecordingInternal(
            int resultCode,
            Intent resultData,
            String recordingId,
            boolean includeAudio
    ) {
        synchronized (LOCK) {
            if (recordingActive) {
                stopRecordingInternal(false);
            }

            try {
                MediaProjectionManager mpm =
                        (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
                if (mpm == null) {
                    throw new IllegalStateException("MediaProjectionManager unavailable on this device.");
                }

                MediaProjection projection = mpm.getMediaProjection(resultCode, resultData);
                if (projection == null) {
                    throw new IllegalStateException("Android MediaProjection session was denied.");
                }

                DisplayMetrics metrics = new DisplayMetrics();
                WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
                if (wm != null && wm.getDefaultDisplay() != null) {
                    wm.getDefaultDisplay().getRealMetrics(metrics);
                } else {
                    metrics = getResources().getDisplayMetrics();
                }

                int rawWidth = Math.max(360, metrics.widthPixels);
                int rawHeight = Math.max(640, metrics.heightPixels);
                int densityDpi = Math.max(160, metrics.densityDpi);

                // Scale cleanly to max 720p while keeping H.264 16-pixel aligned dimensions
                double scale = Math.min(1.0, Math.min(720.0 / Math.min(rawWidth, rawHeight), 1280.0 / Math.max(rawWidth, rawHeight)));
                int videoWidth = makeMultipleOf16(Math.max(320, (int) Math.round(rawWidth * scale)));
                int videoHeight = makeMultipleOf16(Math.max(320, (int) Math.round(rawHeight * scale)));

                File outDir = getRecordingsDirectory(this);
                File outFile = new File(outDir, recordingId + ".mp4");
                if (outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }

                boolean canRecordAudio = includeAudio
                        && ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED;

                MediaRecorder recorder;
                try {
                    recorder = prepareConfiguredRecorder(outFile, videoWidth, videoHeight, 2_200_000, 24, canRecordAudio);
                } catch (IOException | RuntimeException primaryErr) {
                    // Fallback safely to 480p video-only if audio or 720p codec profile fails on this GPU
                    double fallbackScale = Math.min(1.0, Math.min(480.0 / Math.min(rawWidth, rawHeight), 854.0 / Math.max(rawWidth, rawHeight)));
                    videoWidth = makeMultipleOf16(Math.max(320, (int) Math.round(rawWidth * fallbackScale)));
                    videoHeight = makeMultipleOf16(Math.max(320, (int) Math.round(rawHeight * fallbackScale)));
                    if (outFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                    }
                    recorder = prepareConfiguredRecorder(outFile, videoWidth, videoHeight, 1_200_000, 20, false);
                }

                projectionCallback = new MediaProjection.Callback() {
                    @Override
                    public void onStop() {
                        FinalizedRecording finalized = stopRecordingInternal(true);
                        stopSelf();
                        RecordingLifecycleListener listener = lifecycleListener;
                        if (listener != null && finalized != null) {
                            listener.onStoppedBySystem(
                                    finalized.recordingId,
                                    finalized.filePath,
                                    finalized.sizeBytes
                            );
                        }
                    }
                };
                projection.registerCallback(projectionCallback, new Handler(Looper.getMainLooper()));

                VirtualDisplay display = projection.createVirtualDisplay(
                        "AGBattleFairPlayCapture",
                        videoWidth,
                        videoHeight,
                        densityDpi,
                        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                        recorder.getSurface(),
                        null,
                        null
                );

                recorder.start();

                this.mediaProjection = projection;
                this.virtualDisplay = display;
                this.mediaRecorder = recorder;
                this.currentRecordingId = recordingId;
                this.currentOutputFile = outFile;
                this.currentStartedAtMs = System.currentTimeMillis();
                this.recordingActive = true;

                RecordingLifecycleListener listener = lifecycleListener;
                if (listener != null) {
                    listener.onStarted(recordingId, this.currentStartedAtMs);
                }
            } catch (IOException | RuntimeException e) {
                releaseHardwareResources();
                notifyError(recordingId, "Screen recorder initialization failed: " + e.getMessage());
                stopForegroundCompat();
                stopSelf();
            }
        }
    }

    private MediaRecorder prepareConfiguredRecorder(
            File outFile,
            int videoWidth,
            int videoHeight,
            int bitrate,
            int fps,
            boolean withAudio
    ) throws IOException {
        MediaRecorder recorder = createMediaRecorder();
        try {
            if (withAudio) {
                recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            }
            recorder.setVideoSource(MediaRecorder.VideoSource.SURFACE);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setOutputFile(outFile.getAbsolutePath());
            recorder.setVideoSize(videoWidth, videoHeight);
            recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264);
            if (withAudio) {
                recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                recorder.setAudioEncodingBitRate(96_000);
                recorder.setAudioSamplingRate(44_100);
            }
            recorder.setVideoEncodingBitRate(bitrate);
            recorder.setVideoFrameRate(fps);
            recorder.prepare();
            return recorder;
        } catch (IOException | RuntimeException e) {
            try {
                recorder.reset();
            } catch (RuntimeException ignored) {
            }
            try {
                recorder.release();
            } catch (RuntimeException ignored) {
            }
            throw e;
        }
    }

    @SuppressWarnings("deprecation")
    private MediaRecorder createMediaRecorder() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return new MediaRecorder(this);
        }
        return new MediaRecorder();
    }

    @Nullable
    private FinalizedRecording stopRecordingInternal(boolean triggeredByProjectionCallback) {
        synchronized (LOCK) {
            if (!recordingActive && currentOutputFile == null) {
                stopForegroundCompat();
                return null;
            }

            String recId = currentRecordingId;
            File outFile = currentOutputFile;
            long startedAt = currentStartedAtMs;
            recordingActive = false;

            if (mediaRecorder != null) {
                try {
                    mediaRecorder.stop();
                } catch (RuntimeException ignored) {
                    // May throw if stopped immediately after start before first video frame
                }
                try {
                    mediaRecorder.reset();
                } catch (RuntimeException ignored) {
                }
                try {
                    mediaRecorder.release();
                } catch (RuntimeException ignored) {
                }
                mediaRecorder = null;
            }

            if (virtualDisplay != null) {
                try {
                    virtualDisplay.release();
                } catch (RuntimeException ignored) {
                }
                virtualDisplay = null;
            }

            if (mediaProjection != null) {
                try {
                    if (projectionCallback != null) {
                        mediaProjection.unregisterCallback(projectionCallback);
                    }
                } catch (RuntimeException ignored) {
                }
                if (!triggeredByProjectionCallback) {
                    try {
                        mediaProjection.stop();
                    } catch (RuntimeException ignored) {
                    }
                }
                mediaProjection = null;
            }
            projectionCallback = null;

            long sizeBytes = (outFile != null && outFile.exists()) ? outFile.length() : 0L;
            String filePath = outFile != null ? outFile.getAbsolutePath() : "";

            currentRecordingId = null;
            currentOutputFile = null;
            currentStartedAtMs = 0L;

            stopForegroundCompat();

            if (recId == null) {
                return null;
            }
            return new FinalizedRecording(recId, filePath, sizeBytes, startedAt);
        }
    }

    private void releaseHardwareResources() {
        if (mediaRecorder != null) {
            try {
                mediaRecorder.reset();
            } catch (RuntimeException ignored) {
            }
            try {
                mediaRecorder.release();
            } catch (RuntimeException ignored) {
            }
            mediaRecorder = null;
        }
        if (virtualDisplay != null) {
            try {
                virtualDisplay.release();
            } catch (RuntimeException ignored) {
            }
            virtualDisplay = null;
        }
        if (mediaProjection != null) {
            try {
                if (projectionCallback != null) {
                    mediaProjection.unregisterCallback(projectionCallback);
                }
                mediaProjection.stop();
            } catch (RuntimeException ignored) {
            }
            mediaProjection = null;
        }
        projectionCallback = null;
        recordingActive = false;
    }

    private void notifyError(@Nullable String recordingId, String message) {
        RecordingLifecycleListener listener = lifecycleListener;
        if (listener != null) {
            listener.onError(recordingId != null ? recordingId : "", message);
        }
    }

    @SuppressWarnings("deprecation")
    private void stopForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (RuntimeException ignored) {
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Fair-Play Screen Recording",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Visible indicator while you voluntarily record gameplay in AG BATTLE.");
            channel.setShowBadge(false);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildRecordingNotification() {
        Intent openAppIntent = new Intent(this, MainActivity.class);
        openAppIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
                this,
                0,
                openAppIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );

        Intent stopIntent = new Intent(this, ScreenRecordForegroundService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPendingIntent = PendingIntent.getService(
                this,
                1,
                stopIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_ag_battle)
                .setContentTitle("AG BATTLE · Screen Recording Active")
                .setContentText("Voluntary Fair-Play gameplay recording is running. Tap to open or Stop.")
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setContentIntent(contentIntent)
                .addAction(0, "Stop Recording", stopPendingIntent)
                .build();
    }

    private static int makeMultipleOf16(int value) {
        return Math.max(320, (value / 16) * 16);
    }

    @Override
    public void onDestroy() {
        stopRecordingInternal(false);
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.onDestroy();
    }
}

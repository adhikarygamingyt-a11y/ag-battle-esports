package com.agbattle.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native Capacitor plugin for verified in-app Android APK version detection,
 * HTTPS APK downloading, package & signing certificate verification,
 * unknown-sources install permission handling, and Android PackageInstaller launch.
 */
@CapacitorPlugin(name = "AGAppUpdate")
public class AppUpdatePlugin extends Plugin {
    private static final String TAG = "AGAppUpdate";
    private static final String EXPECTED_PACKAGE_NAME = "com.agbattle.app";
    private static final String APK_UPDATE_FILENAME = "ag-battle-update.apk";
    private static final int MIN_VALID_APK_BYTES = 262144; // 256 KB minimum sanity guard
    private static final int MAX_REDIRECTS = 6;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean downloadInProgress = new AtomicBoolean(false);

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        executor.shutdownNow();
    }

    @PluginMethod
    public void getInstalledAppInfo(PluginCall call) {
        Activity activity = getActivity();
        android.content.Context ctx = activity != null ? activity : getContext();
        if (ctx == null) {
            call.reject("Android context unavailable.");
            return;
        }
        try {
            PackageManager pm = ctx.getPackageManager();
            String pkgName = ctx.getPackageName();
            PackageInfo pInfo = pm.getPackageInfo(pkgName, 0);
            long versionCode = PackageInfoCompat.getLongVersionCode(pInfo);
            String versionName = pInfo.versionName != null ? pInfo.versionName : "2.4.0";
            boolean canRequestPackageInstalls =
                    Build.VERSION.SDK_INT < Build.VERSION_CODES.O || pm.canRequestPackageInstalls();

            JSObject res = new JSObject();
            res.put("packageName", pkgName);
            res.put("versionCode", versionCode);
            res.put("versionName", versionName);
            res.put("canRequestPackageInstalls", canRequestPackageInstalls);
            res.put("sdkInt", Build.VERSION.SDK_INT);
            res.put("hasCachedApk", getUpdateApkFile(ctx).exists());
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Failed to read installed APK version info: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("Activity unavailable.");
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(intent);
                JSObject res = new JSObject();
                res.put("opened", true);
                call.resolve(res);
            } else {
                JSObject res = new JSObject();
                res.put("opened", false);
                call.resolve(res);
            }
        } catch (Exception e) {
            call.reject("Could not open Android install permission settings: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openExternalBrowserUrl(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("Activity unavailable.");
            return;
        }
        String rawUrl = call.getString("url", "");
        if (!isSafeHttpsUrl(rawUrl)) {
            call.reject("Only official HTTPS URLs can be opened.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl.trim()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Could not open browser URL: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("Activity unavailable.");
            return;
        }
        String rawUrl = call.getString("url", "");
        if (!isSafeHttpsUrl(rawUrl)) {
            call.reject("Invalid APK download URL. An official HTTPS URL is required.");
            return;
        }
        String expectedPackage = call.getString("expectedPackageName", EXPECTED_PACKAGE_NAME);
        if (expectedPackage == null || expectedPackage.trim().isEmpty()) {
            expectedPackage = EXPECTED_PACKAGE_NAME;
        }
        final String targetPackage = expectedPackage.trim();
        final long minVersionCode = call.getInt("minVersionCode", 1);
        final boolean forceRedownload = call.getBoolean("forceRedownload", false);

        if (!downloadInProgress.compareAndSet(false, true)) {
            call.reject("An update download is already in progress.");
            return;
        }

        final String downloadUrl = rawUrl.trim();
        executor.execute(() -> {
            try {
                File updateDir = new File(activity.getCacheDir(), "apk_updates");
                if (!updateDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    updateDir.mkdirs();
                }
                File apkFile = new File(updateDir, APK_UPDATE_FILENAME);

                boolean reuseCached = false;
                if (!forceRedownload && apkFile.exists() && apkFile.length() >= MIN_VALID_APK_BYTES) {
                    VerificationResult cachedCheck = verifyApkArchive(activity, apkFile, targetPackage, minVersionCode);
                    if (cachedCheck.valid) {
                        reuseCached = true;
                        emitProgress("verifying", 100, apkFile.length(), apkFile.length());
                    } else {
                        //noinspection ResultOfMethodCallIgnored
                        apkFile.delete();
                    }
                }

                if (!reuseCached) {
                    File tempFile = new File(updateDir, APK_UPDATE_FILENAME + ".part");
                    if (tempFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        tempFile.delete();
                    }
                    downloadHttpsApkWithRedirects(downloadUrl, tempFile);
                    emitProgress("verifying", 100, tempFile.length(), tempFile.length());

                    VerificationResult verify = verifyApkArchive(activity, tempFile, targetPackage, minVersionCode);
                    if (!verify.valid) {
                        //noinspection ResultOfMethodCallIgnored
                        tempFile.delete();
                        call.reject(verify.errorMessage);
                        return;
                    }

                    if (apkFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        apkFile.delete();
                    }
                    if (!tempFile.renameTo(apkFile)) {
                        call.reject("Failed to stage verified APK file for installation.");
                        return;
                    }
                }

                VerificationResult finalMeta = verifyApkArchive(activity, apkFile, targetPackage, minVersionCode);
                if (!finalMeta.valid) {
                    //noinspection ResultOfMethodCallIgnored
                    apkFile.delete();
                    call.reject(finalMeta.errorMessage);
                    return;
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        && !activity.getPackageManager().canRequestPackageInstalls()) {
                    JSObject needPermRes = new JSObject();
                    needPermRes.put("installed", false);
                    needPermRes.put("needsInstallPermission", true);
                    needPermRes.put("apkReady", true);
                    needPermRes.put("downloadedVersionCode", finalMeta.versionCode);
                    needPermRes.put("downloadedVersionName", finalMeta.versionName);
                    call.resolve(needPermRes);
                    return;
                }

                emitProgress("installing", 100, apkFile.length(), apkFile.length());
                Uri contentUri = FileProvider.getUriForFile(
                        activity,
                        activity.getPackageName() + ".fileprovider",
                        apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                installIntent.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true);
                activity.startActivity(installIntent);

                JSObject res = new JSObject();
                res.put("installed", true);
                res.put("installerLaunched", true);
                res.put("needsInstallPermission", false);
                res.put("downloadedVersionCode", finalMeta.versionCode);
                res.put("downloadedVersionName", finalMeta.versionName);
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "APK update failure", e);
                call.reject(e.getMessage() != null ? e.getMessage() : "APK download failed.");
            } finally {
                downloadInProgress.set(false);
            }
        });
    }

    private File getUpdateApkFile(android.content.Context ctx) {
        return new File(new File(ctx.getCacheDir(), "apk_updates"), APK_UPDATE_FILENAME);
    }

    private void emitProgress(String status, int progress, long downloadedBytes, long totalBytes) {
        JSObject ev = new JSObject();
        ev.put("status", status);
        ev.put("progress", Math.max(0, Math.min(100, progress)));
        ev.put("downloadedBytes", downloadedBytes);
        ev.put("totalBytes", totalBytes);
        notifyListeners("apkDownloadProgress", ev);
    }

    private boolean isSafeHttpsUrl(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > 600) return false;
        try {
            URL u = new URL(trimmed);
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            if (u.getUserInfo() != null && !u.getUserInfo().isEmpty()) return false;
            String host = u.getHost();
            if (host == null || host.trim().isEmpty()) return false;
            String lower = host.toLowerCase(Locale.US);
            if ("localhost".equals(lower)
                    || "127.0.0.1".equals(lower)
                    || "::1".equals(lower)
                    || lower.endsWith(".local")
                    || lower.endsWith(".internal")) {
                return false;
            }
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void downloadHttpsApkWithRedirects(String initialUrl, File outFile) throws Exception {
        String currentUrl = initialUrl;
        HttpURLConnection conn = null;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!isSafeHttpsUrl(currentUrl)) {
                throw new IllegalArgumentException("Blocked unsafe non-HTTPS redirect URL.");
            }
            URL urlObj = new URL(currentUrl);
            InetAddress addr = InetAddress.getByName(urlObj.getHost());
            if (addr.isAnyLocalAddress() || addr.isLoopbackAddress() || addr.isSiteLocalAddress() || addr.isLinkLocalAddress()) {
                throw new SecurityException("Blocked internal network address during APK download.");
            }

            conn = (HttpURLConnection) urlObj.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(30_000);
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*");
            conn.setRequestProperty("User-Agent", "AG-BATTLE-Updater/1.0 Android");

            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IllegalStateException("APK download redirect had no destination URL.");
                }
                URL resolved = new URL(urlObj, location);
                currentUrl = resolved.toString();
                continue;
            }

            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IllegalStateException("Update server returned HTTP " + code + " while downloading APK.");
            }

            long totalBytes = conn.getContentLengthLong();
            emitProgress("downloading", 0, 0, totalBytes);

            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 FileOutputStream fos = new FileOutputStream(outFile)) {
                byte[] buf = new byte[16384];
                long downloaded = 0;
                int lastPct = -1;
                long lastEmitAt = 0;
                int read;
                while ((read = in.read(buf)) != -1) {
                    if (Thread.currentThread().isInterrupted()) {
                        throw new InterruptedException("APK download interrupted.");
                    }
                    fos.write(buf, 0, read);
                    downloaded += read;
                    int pct = totalBytes > 0
                            ? (int) Math.min(99, (downloaded * 100L) / totalBytes)
                            : 0;
                    long now = System.currentTimeMillis();
                    if (pct != lastPct && (pct - lastPct >= 2 || now - lastEmitAt >= 180)) {
                        lastPct = pct;
                        lastEmitAt = now;
                        emitProgress("downloading", pct, downloaded, totalBytes);
                    }
                }
                fos.getFD().sync();
            } finally {
                conn.disconnect();
            }
            return;
        }
        throw new IllegalStateException("Too many redirects while downloading APK.");
    }

    private static class VerificationResult {
        final boolean valid;
        final String errorMessage;
        final long versionCode;
        final String versionName;

        VerificationResult(boolean valid, String errorMessage, long versionCode, String versionName) {
            this.valid = valid;
            this.errorMessage = errorMessage;
            this.versionCode = versionCode;
            this.versionName = versionName;
        }
    }

    @SuppressWarnings("deprecation")
    private VerificationResult verifyApkArchive(
            Activity activity,
            File apkFile,
            String expectedPackage,
            long minVersionCode
    ) {
        if (!apkFile.exists() || apkFile.length() < MIN_VALID_APK_BYTES) {
            return new VerificationResult(false, "Downloaded APK file is incomplete or corrupted.", 0, "");
        }

        try (FileInputStream fis = new FileInputStream(apkFile)) {
            byte[] header = new byte[4];
            int n = fis.read(header);
            if (n < 4 || header[0] != 0x50 || header[1] != 0x4B) {
                return new VerificationResult(false, "Downloaded file is not a valid Android APK package.", 0, "");
            }
        } catch (Exception e) {
            return new VerificationResult(false, "Unable to inspect downloaded APK: " + e.getMessage(), 0, "");
        }

        PackageManager pm = activity.getPackageManager();
        int flags = PackageManager.GET_SIGNATURES;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            flags |= PackageManager.GET_SIGNING_CERTIFICATES;
        }
        PackageInfo archiveInfo = pm.getPackageArchiveInfo(apkFile.getAbsolutePath(), flags);
        if (archiveInfo == null) {
            return new VerificationResult(false, "Could not parse downloaded Android APK manifest.", 0, "");
        }

        if (!expectedPackage.equals(archiveInfo.packageName)) {
            return new VerificationResult(
                    false,
                    "Security check failed: APK package ID (" + archiveInfo.packageName + ") does not match AG BATTLE.",
                    0,
                    ""
            );
        }

        long downloadedVersionCode = PackageInfoCompat.getLongVersionCode(archiveInfo);
        String downloadedVersionName = archiveInfo.versionName != null ? archiveInfo.versionName : "";
        if (downloadedVersionCode <= 0 || (minVersionCode > 0 && downloadedVersionCode < minVersionCode)) {
            return new VerificationResult(
                    false,
                    "Downloaded APK versionCode (" + downloadedVersionCode + ") is older than the required update.",
                    downloadedVersionCode,
                    downloadedVersionName
            );
        }

        try {
            PackageInfo installedInfo = pm.getPackageInfo(activity.getPackageName(), flags);
            Set<String> installedHashes = extractSignatureSha256Set(installedInfo);
            Set<String> archiveHashes = extractSignatureSha256Set(archiveInfo);
            if (!installedHashes.isEmpty() && !archiveHashes.isEmpty()) {
                boolean hasMatch = false;
                for (String h : archiveHashes) {
                    if (installedHashes.contains(h)) {
                        hasMatch = true;
                        break;
                    }
                }
                if (!hasMatch) {
                    return new VerificationResult(
                            false,
                            "Signing certificate mismatch with installed AG BATTLE APK. Please download from official source.",
                            downloadedVersionCode,
                            downloadedVersionName
                    );
                }
            }
        } catch (Exception ignored) {
            // If OS hides installed signatures in restricted profile, Android installer still enforces signature match natively.
        }

        return new VerificationResult(true, "", downloadedVersionCode, downloadedVersionName);
    }

    @SuppressWarnings("deprecation")
    private Set<String> extractSignatureSha256Set(PackageInfo pInfo) {
        Set<String> hashes = new HashSet<>();
        if (pInfo == null) return hashes;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && pInfo.signingInfo != null) {
                SigningInfo si = pInfo.signingInfo;
                Signature[] sigs = si.hasMultipleSigners() ? si.getApkContentsSigners() : si.getSigningCertificateHistory();
                if (sigs != null) {
                    for (Signature s : sigs) {
                        String digest = sha256Hex(s.toByteArray());
                        if (digest != null) hashes.add(digest);
                    }
                }
            }
            if (hashes.isEmpty() && pInfo.signatures != null) {
                for (Signature s : pInfo.signatures) {
                    String digest = sha256Hex(s.toByteArray());
                    if (digest != null) hashes.add(digest);
                }
            }
        } catch (Exception ignored) {
        }
        return hashes;
    }

    private String sha256Hex(byte[] bytes) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] d = md.digest(bytes);
            StringBuilder sb = new StringBuilder(d.length * 2);
            for (byte b : d) {
                sb.append(String.format(Locale.US, "%02X", b));
            }
            return sb.toString();
        } catch (Exception ignored) {
            return null;
        }
    }
}

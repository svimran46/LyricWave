package app.lyricwave.twa;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Updates of the whole app from this repository's GitHub release (the app isn't on Google Play).
 * It looks once a day, downloads only when the user taps Update, and hands the file to Android's
 * own installer, which refuses any APK that isn't signed with the same key as the installed app.
 */
final class AppUpdater {

    interface Listener {
        void onAppUpdate(String json);
    }

    private static final String BASE = WebUpdater.RELEASES_URL + "twa-latest/";
    private static final String INFO = BASE + "lyricwave-app.json";
    private static final String APK = BASE + "LyricWave.apk";
    private static final String PREFS = "app_update";
    private static final long INTERVAL_MS = 24L * 60 * 60 * 1000;
    private static final long MAX_APK_BYTES = 80L * 1024 * 1024;
    static final String DIR = "updates";
    private static AppUpdater instance;

    private final Context app;
    private final SharedPreferences prefs;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile String state = "idle";
    private volatile int progress;
    private volatile Listener listener;

    static synchronized AppUpdater get(Context c) {
        if (instance == null) instance = new AppUpdater(c.getApplicationContext());
        return instance;
    }

    private AppUpdater(Context app) {
        this.app = app;
        prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        File apk = file();
        if (apk.isFile() && !isUsable(apk)) {
            //noinspection ResultOfMethodCallIgnored
            apk.delete(); // already installed, or left from an interrupted download
        }
    }

    void setListener(Listener l) {
        listener = l;
    }

    boolean isAvailable() {
        return prefs.getLong("versionCode", 0) > BuildConfig.VERSION_CODE;
    }

    String versionName() {
        return prefs.getString("versionName", "");
    }

    /** One notification per version. */
    boolean shouldNotify() {
        return isAvailable() && prefs.getLong("notified", 0) != prefs.getLong("versionCode", 0);
    }

    void markNotified() {
        prefs.edit().putLong("notified", prefs.getLong("versionCode", 0)).apply();
    }

    /** {state, version, size, progress}; state: idle, checking, current, available, downloading, ready, error. */
    String json() {
        String s = state;
        if (s.equals("idle") && isAvailable()) s = isUsable(file()) ? "ready" : "available";
        try {
            return new JSONObject().put("state", s).put("version", versionName())
                    .put("size", prefs.getLong("size", 0)).put("progress", progress).toString();
        } catch (JSONException e) {
            return "{}";
        }
    }

    void check(boolean manual) {
        if (!manual && System.currentTimeMillis() - prefs.getLong("checked", 0) < INTERVAL_MS) return;
        if (state.equals("checking") || state.equals("downloading")) return;
        set("checking");
        executor.execute(() -> set(checkBlocking() ? "idle" : "error"));
    }

    /** Reads which version is published. Debug builds have another name and key, so they never update. */
    boolean checkBlocking() {
        if (BuildConfig.DEBUG) return true;
        try {
            String body = LyricsRepository.get(INFO);
            if (body == null) return true; // nothing published yet
            JSONObject o = new JSONObject(body);
            prefs.edit().putLong("versionCode", o.getLong("versionCode")).putString("versionName", o.getString("versionName"))
                    .putString("sha256", o.getString("sha256")).putLong("size", o.getLong("size"))
                    .putLong("checked", System.currentTimeMillis()).apply();
            return true;
        } catch (IOException | JSONException e) {
            return false;
        }
    }

    void download() {
        if (!isAvailable() || state.equals("downloading")) return;
        progress = 0;
        set("downloading");
        executor.execute(() -> {
            try {
                fetch();
                set("idle"); // json() reports it as ready
            } catch (IOException | RuntimeException e) {
                //noinspection ResultOfMethodCallIgnored
                file().delete();
                set("error");
            }
        });
    }

    /** Opens Android's installer, or first the setting that allows LyricWave to use it. */
    void install(Context activity) {
        File apk = file();
        if (!isUsable(apk)) return;
        Intent i;
        if (!app.getPackageManager().canRequestPackageInstalls()) {
            i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + app.getPackageName()));
        } else {
            i = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(FileProvider.getUriForFile(app, app.getPackageName() + ".fileprovider", apk), "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        activity.startActivity(i);
    }

    boolean needsInstallPermission() {
        return !app.getPackageManager().canRequestPackageInstalls();
    }

    private void set(String s) {
        state = s;
        Listener l = listener;
        if (l != null) l.onAppUpdate(json());
    }

    private File file() {
        return new File(new File(app.getCacheDir(), DIR), "LyricWave.apk");
    }

    private boolean isUsable(File apk) {
        if (!apk.isFile()) return false;
        PackageInfo info = app.getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
        return info != null && app.getPackageName().equals(info.packageName) && info.versionCode > BuildConfig.VERSION_CODE;
    }

    private void fetch() throws IOException {
        long size = prefs.getLong("size", 0);
        if (size <= 0 || size > MAX_APK_BYTES) throw new IOException("bad size");
        File out = file();
        File dir = out.getParentFile();
        if (dir == null || (!dir.isDirectory() && !dir.mkdirs())) throw new IOException("no folder");
        File part = new File(dir, "download.part");
        HttpURLConnection c = (HttpURLConnection) new URL(APK).openConnection();
        c.setConnectTimeout(15_000);
        c.setReadTimeout(30_000);
        try {
            if (c.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + c.getResponseCode());
            long total = 0;
            try (InputStream in = c.getInputStream(); OutputStream os = new FileOutputStream(part)) {
                byte[] buf = new byte[32 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > size) throw new IOException("larger than announced");
                    os.write(buf, 0, n);
                    int p = (int) (total * 100 / size);
                    if (p >= progress + 5) {
                        progress = p;
                        set("downloading");
                    }
                }
            }
        } finally {
            c.disconnect();
        }
        if (!prefs.getString("sha256", "").equalsIgnoreCase(WebUpdateCore.sha256Hex(part))) throw new IOException("sha256 mismatch");
        //noinspection ResultOfMethodCallIgnored
        out.delete();
        if (!part.renameTo(out) || !isUsable(out)) throw new IOException("not a newer LyricWave");
    }
}

package app.lyricwave.twa;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.SystemBarStyle;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.RequiresApi;
import androidx.appcompat.app.AppCompatActivity;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends AppCompatActivity {

    /** WebView getUserMedia (mic) permission flow — see WebChromeClient.onPermissionRequest. */
    private static final int PERMISSION_REQUEST_RECORD_AUDIO = 101;
    /** Native audio-reactive (Visualizer) permission flow, requested via the bridge. */
    private static final int PERMISSION_REQUEST_AUDIO_REACTIVE = 102;
    private static final int PERMISSION_REQUEST_NOTIFICATIONS = 103;
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String APP_START_URL = "https://" + APP_HOST + "/assets/index.html";

    /** What a tile, shortcut or share asked for; the page collects it with takeLaunchAction(). */
    static final String EXTRA_LAUNCH = "launch";
    static final String LAUNCH_IDENTIFY = "identify";
    static final String LAUNCH_SEARCH = "search";
    static final String LAUNCH_FLOATING_SETUP = "floating-setup";
    private volatile String launchJson = "";
    private OnBackPressedCallback backCallback;
    private final java.util.concurrent.ExecutorService background = java.util.concurrent.Executors.newSingleThreadExecutor();

    private WebView webView;
    private NowPlayingMonitor nowPlayingMonitor;
    private boolean nowPlayingPushQueued;
    private PermissionRequest pendingAudioPermissionRequest;
    private int lastChromeColor = Color.TRANSPARENT;
    private Boolean lastChromeLight = null;

    // ---- audio-reactive (beat / vocal sync) — all fields below are touched on the UI thread only,
    // except the volatile flags which the bridge threads may read. ----
    private View contentRoot;
    private AudioReactiveMonitor audioMonitor;
    /** JS called startAudioReactive() and has not stopped it; drives auto-resume in onResume. */
    private volatile boolean audioReactiveWanted;
    private volatile boolean resumed;
    private volatile boolean destroyed;
    private final Runnable nowPlayingPushRunnable = () -> {
        nowPlayingPushQueued = false;
        if (destroyed || !resumed || webView == null || nowPlayingMonitor == null) return;
        String json = nowPlayingMonitor.snapshotJson();
        webView.evaluateJavascript(
                "window.__lyricwaveNowPlaying && window.__lyricwaveNowPlaying(" + json + ")", null);
    };
    /** JS is waiting for window.__lyricwaveAudioPermission(...). */
    private boolean audioPermissionPending;

    /** Downloads signed web bundles so UI changes don't need a new APK (see WebUpdater). */
    private WebUpdater webUpdater;

    /** Pending <input type="file"> request from the page (library restore). UI thread only. */
    private ValueCallback<Uri[]> fileChooserCallback;
    private final ActivityResultLauncher<Intent> fileChooserLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(), result -> {
                ValueCallback<Uri[]> callback = fileChooserCallback;
                fileChooserCallback = null;
                if (callback == null) return;
                callback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.getResultCode(), result.getData()));
            });

    /** True only for the bundled app origin served by WebViewAssetLoader. */
    static boolean isAppHost(String host) {
        return APP_HOST.equals(host);
    }

    /** lyricwave://callback?... — the Spotify OAuth redirect coming back from the Custom Tab. */
    static boolean isAuthCallback(Uri uri) {
        return uri != null && "lyricwave".equals(uri.getScheme()) && "callback".equals(uri.getHost());
    }

    /** Only Spotify's real authorize endpoint may be opened by the page bridge. */
    static boolean isSpotifyAuthorizeUrl(Uri uri) {
        return uri != null && "https".equals(uri.getScheme())
                && "accounts.spotify.com".equals(uri.getHost())
                && "/authorize".equals(uri.getPath());
    }

    /** Start URL, carrying the OAuth callback query (code/state/error) when present. */
    static String startUrlFor(Intent intent) {
        Uri data = intent != null ? intent.getData() : null;
        if (isAuthCallback(data) && data.getEncodedQuery() != null) {
            return APP_START_URL + "?" + data.getEncodedQuery();
        }
        return APP_START_URL;
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // NOTE: the screen is NOT kept on unconditionally. The web app asks for it
        // only while lyrics are playing via the LyricWaveNative bridge below.

        // targetSdk 35+ always draws edge-to-edge (status/nav bar colors are ignored), so
        // opt in explicitly with light-on-dark bar icons and pad the content by the insets.
        EdgeToEdge.enable(this,
                SystemBarStyle.dark(Color.TRANSPARENT),
                SystemBarStyle.dark(Color.TRANSPARENT));

        setContentView(R.layout.activity_main);
        webView = findViewById(R.id.webview);

        // Keep the web content clear of the status bar, navigation bar, display cutouts and
        // the on-screen keyboard. The root's dark background shows behind the bars.
        View root = (View) webView.getParent();
        contentRoot = root;
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout()
                    | WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        // Serve the app from the newest verified web update, falling back to the APK's assets.
        // Same origin either way, so localStorage and the native bridge checks are unchanged.
        webUpdater = WebUpdater.get(this);
        try {
            UpdateCheckJobService.schedule(this);
        } catch (RuntimeException ignored) {
            // Update notifications are optional; never block the app from opening.
        }
        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .setDomain(APP_HOST)
                .addPathHandler("/assets/", webUpdater.pathHandler())
                .build();

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUserAgentString(settings.getUserAgentString() + " LyricWaveNativeApp/1.0");

        // Rely on window-level hardware acceleration (AndroidManifest) instead of an extra
        // offscreen GPU layer on WebView, which doubles VRAM and causes WebGL/animation glitches.
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        webView.addJavascriptInterface(new NativeBridge(), "LyricWaveNative");

        // Follows the phone's music apps via media sessions (needs notification access).
        nowPlayingMonitor = new NowPlayingMonitor(this, this::queueNowPlayingPush);

        // Beat / vocal analysis of the phone's audio output. Idle (no Visualizer) until JS starts it.
        audioMonitor = new AudioReactiveMonitor(this::pushAudioFrame);

        applyFontScale(getResources().getConfiguration());
        final FontCache fonts = new FontCache(this, settings.getUserAgentString());
        if (savedInstanceState == null) takeLaunchIntent(getIntent());
        AppUpdater.get(this).setListener(this::pushAppUpdate);

        // Configure WebViewClient for local asset interception and external URL routing
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (FontCache.isFont(request.getUrl())) return fonts.get(request.getUrl());
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            /** Back is only ours while the page has something to close; otherwise Android shows its go-home preview. */
            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                if (backCallback != null) backCallback.setEnabled(view.canGoBack());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost();

                // Only the bundled app runs inside the WebView. Spotify login uses a Custom Tab.
                if (isAppHost(host)) {
                    return false;
                }

                // Only hand ordinary web/mail links to other apps; swallow anything else
                // (intent:, javascript:, file:, custom schemes) so pages can't launch arbitrary components.
                String scheme = uri.getScheme();
                if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)
                        && !"mailto".equalsIgnoreCase(scheme)) {
                    return true;
                }

                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                    intent.addCategory(Intent.CATEGORY_BROWSABLE);
                    startActivity(intent);
                } catch (ActivityNotFoundException ignored) {
                    // No app can handle it; stay put rather than loading a foreign page in-app.
                }
                return true;
            }

            @RequiresApi(api = Build.VERSION_CODES.O)
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // Without this override a WebView renderer crash kills the whole app.
                if (webView != null) {
                    webView.removeCallbacks(nowPlayingPushRunnable);
                    ViewGroup parent = (ViewGroup) webView.getParent();
                    if (parent != null) parent.removeView(webView);
                    webView.destroy();
                    webView = null;
                }
                if (!destroyed && !isFinishing()) {
                    recreate();
                }
                return true;
            }
        });

        // Microphone is the only web permission this app needs, and only the bundled
        // app origin may receive it. Everything else is denied.
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                Uri origin = request.getOrigin();
                boolean fromApp = origin != null && isAppHost(origin.getHost());
                boolean wantsAudio = false;
                for (String resource : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                        wantsAudio = true;
                        break;
                    }
                }

                if (!fromApp || !wantsAudio) {
                    request.deny();
                    return;
                }

                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    return;
                }

                if (pendingAudioPermissionRequest != null) {
                    pendingAudioPermissionRequest.deny();
                }
                pendingAudioPermissionRequest = request;
                ActivityCompat.requestPermissions(MainActivity.this,
                        new String[]{Manifest.permission.RECORD_AUDIO},
                        PERMISSION_REQUEST_RECORD_AUDIO);
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (request == pendingAudioPermissionRequest) {
                    pendingAudioPermissionRequest = null;
                }
            }

            /** <input type="file"> (restoring a library backup): opens the system file picker. */
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                // Only the bundled app origin may open the picker, as with the microphone above
                String pageUrl = view.getUrl();
                if (pageUrl == null || !isAppHost(Uri.parse(pageUrl).getHost())) return false;
                if (fileChooserCallback != null) fileChooserCallback.onReceiveValue(null);
                fileChooserCallback = callback;
                try {
                    Intent pick = params.createIntent();
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    if (acceptsJson(params.getAcceptTypes())) {
                        // createIntent() keeps only the first accept type; list the labels JSON files get
                        pick.setType("*/*");
                        pick.putExtra(Intent.EXTRA_MIME_TYPES, JSON_PICKER_TYPES.clone());
                    }
                    fileChooserLauncher.launch(pick);
                    return true;
                } catch (ActivityNotFoundException | IllegalStateException e) {
                    fileChooserCallback = null;
                    return false;
                }
            }
        });

        // Register modern OnBackPressedCallback
        backCallback = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);

        // Load the self-contained local web app bundle (with OAuth params on a cold-start callback)
        webView.loadUrl(startUrlFor(getIntent()));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        boolean authCallback = isAuthCallback(intent.getData());
        if (!authCallback) takeLaunchIntent(intent);
        if (intent.getBooleanExtra(EXTRA_APPLY_WEB_UPDATE, false) && webUpdater != null && !destroyed && webView != null) {
            if (webUpdater.applyReadyUpdate()) {
                webView.clearCache(false);
                webView.loadUrl(authCallback ? startUrlFor(intent) : APP_START_URL);
                return;
            }
        }
        // Returning from the Spotify login tab: hand code/state to the web app's callback handler.
        if (webView != null && authCallback) {
            webView.loadUrl(startUrlFor(intent));
        }
    }

    /** Android 13+ needs a runtime grant before the "update ready" notification can show. */
    void askNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) return;
        ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS},
                PERMISSION_REQUEST_NOTIFICATIONS);
    }

    /** Opens the app from a tile, widget, notification or the floating window. */
    static Intent launchIntent(android.content.Context c, String action) {
        Intent i = new Intent(c, MainActivity.class).setAction(Intent.ACTION_MAIN)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (action != null) i.putExtra(EXTRA_LAUNCH, action);
        return i;
    }

    /** Remembers what the intent asks for and tells the page if it is already running. */
    private void takeLaunchIntent(Intent intent) {
        if (intent == null) return;
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            final String text = intent.getStringExtra(Intent.EXTRA_TEXT), subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            background.execute(() -> setLaunch("share", sharedSong(text, subject)));
            return;
        }
        String action = intent.getStringExtra(EXTRA_LAUNCH);
        if (LAUNCH_IDENTIFY.equals(action) || LAUNCH_SEARCH.equals(action) || LAUNCH_FLOATING_SETUP.equals(action)) setLaunch(action, "");
    }

    private void setLaunch(String action, String query) {
        try {
            launchJson = new org.json.JSONObject().put("action", action).put("query", query).toString();
        } catch (org.json.JSONException e) {
            return;
        }
        runScript("window.__lyricwaveLaunch && window.__lyricwaveLaunch()");
    }

    /** A Spotify or YouTube link becomes the song's name; other shared text is searched as it is. */
    private static String sharedSong(String text, String subject) {
        String oembed = LyricsCore.oembedFor(LyricsCore.sharedUrl(text));
        if (!oembed.isEmpty()) {
            try {
                String body = LyricsRepository.get(oembed);
                if (body != null) {
                    org.json.JSONObject o = new org.json.JSONObject(body);
                    String author = o.optString("author_name").replaceAll("(?i)\\s*-\\s*Topic$|VEVO$", "");
                    String[] names = LyricsCore.cleanNames(o.optString("title"), "", "");
                    String artist = names[1].isEmpty() ? author : names[1];
                    if (!names[0].isEmpty()) return (names[0] + " " + artist).trim();
                }
            } catch (IOException | org.json.JSONException ignored) {
                // Offline or an unknown link: fall back to the text itself
            }
        }
        String query = LyricsCore.sharedQuery(text);
        return query.isEmpty() ? LyricsCore.sharedQuery(subject) : query;
    }

    private void runScript(final String js) {
        runOnUiThread(() -> {
            if (!destroyed && webView != null) webView.evaluateJavascript(js, null);
        });
    }

    private void pushAppUpdate(String json) {
        runScript("window.__lyricwaveAppUpdate && window.__lyricwaveAppUpdate(" + json + ")");
    }

    /** The app's own text size (Settings > Text size), in percent. */
    private int textSize() {
        return getSharedPreferences("look", MODE_PRIVATE).getInt("text_size", 92);
    }

    /** Text follows the phone's font size setting times the app's own size, without restarting the page. */
    private void applyFontScale(Configuration c) {
        if (webView != null) webView.getSettings().setTextZoom(Math.round(Math.max(0.8f, Math.min(2f, c.fontScale)) * textSize()));
    }

    private static boolean isNight(Configuration c) {
        return (c.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyFontScale(newConfig);
        runScript("window.__lyricwaveSystemTheme && window.__lyricwaveSystemTheme()");
    }

    @Override
    protected void onStart() {
        super.onStart();
        LiveLyrics.get(this).setAppVisible(true);
    }

    @Override
    protected void onStop() {
        super.onStop();
        LiveLyrics.get(this).setAppVisible(false);
    }

    /** Set by the "update ready" notification: switch to the downloaded bundle and reload. */
    static final String EXTRA_APPLY_WEB_UPDATE = "apply_web_update";

    private void applyUpdateFromNotification() {
        if (destroyed || webView == null || webUpdater == null) return;
        if (webUpdater.applyReadyUpdate()) {
            webView.clearCache(false);
            webView.loadUrl(APP_START_URL);
        }
    }

    /** Push the current track to the page (coalesced to at most one pending push). */
    private void queueNowPlayingPush() {
        if (destroyed || !resumed || nowPlayingPushQueued || webView == null) return;
        nowPlayingPushQueued = true;
        webView.postDelayed(nowPlayingPushRunnable, 150);
    }

    // ---------------------------------------------------------------------------------------
    // Audio-reactive support (contract C1)
    // ---------------------------------------------------------------------------------------

    private boolean hasRecordAudioPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
    }

    /** Main thread. Delivers one analysed frame to the page; coalescing/throttling is done upstream. */
    private void pushAudioFrame(@NonNull AudioReactiveMonitor.Frame frame) {
        if (!resumed || destroyed || webView == null) return;
        webView.evaluateJavascript(
                "window.__lyricwaveAudioFrame && window.__lyricwaveAudioFrame(" + frame.toJson() + ")", null);
    }

    /** Main thread. Starts the Visualizer now if resumed, otherwise defers to onResume. */
    private boolean startAudioReactiveOnUi() {
        if (destroyed || audioMonitor == null) return false;
        if (!AudioReactiveMonitor.isSupported() || !hasRecordAudioPermission()) return false;
        audioReactiveWanted = true;
        if (!resumed) return true; // onResume starts it
        if (audioMonitor.start()) return true;
        audioReactiveWanted = false; // device refused; don't retry on every resume
        return false;
    }

    /** Runs {@link #startAudioReactiveOnUi()} on the UI thread and waits briefly for the answer. */
    private boolean startAudioReactiveBlocking() {
        if (Looper.myLooper() == Looper.getMainLooper()) return startAudioReactiveOnUi();
        final boolean[] result = new boolean[1];
        final CountDownLatch done = new CountDownLatch(1);
        final AtomicBoolean abandoned = new AtomicBoolean(false);
        runOnUiThread(() -> {
            try {
                // The caller gave up waiting: don't start a Visualizer nobody is listening to.
                if (abandoned.get()) return;
                result[0] = startAudioReactiveOnUi();
            } catch (RuntimeException e) {
                result[0] = false;
            } finally {
                done.countDown();
            }
        });
        boolean finished;
        try {
            finished = done.await(2, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            finished = false;
        }
        if (!finished) {
            abandoned.set(true);
            return false;
        }
        return result[0];
    }

    /** Main thread. Tells the page whether RECORD_AUDIO is now granted. */
    private void deliverAudioPermissionResult() {
        audioPermissionPending = false;
        if (destroyed || webView == null) return;
        webView.evaluateJavascript("window.__lyricwaveAudioPermission && window.__lyricwaveAudioPermission("
                + hasRecordAudioPermission() + ")", null);
    }

    /**
     * Accepts "#RGB", "#RRGGBB" (leading '#' optional). Returns an opaque ARGB int, or null when the
     * input is not a valid colour. Pure Java so it can be unit-tested without Android.
     */
    static Integer parseChromeColor(String hex) {
        if (hex == null) return null;
        String h = hex.trim();
        if (h.startsWith("#")) h = h.substring(1);
        if (h.length() == 3) {
            h = "" + h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
        }
        if (h.length() != 6) return null;
        for (int i = 0; i < 6; i++) {
            if (Character.digit(h.charAt(i), 16) < 0) return null;
        }
        try {
            return 0xFF000000 | Integer.parseInt(h, 16);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** Maps the bridge's haptic kind to a HapticFeedbackConstants value for the given API level, or -1. */
    @SuppressLint("InlinedApi")
    static int hapticConstantFor(String kind, int sdkInt) {
        if (kind == null) return -1;
        boolean r = sdkInt >= Build.VERSION_CODES.R;
        switch (kind) {
            case "light":
                return HapticFeedbackConstants.CLOCK_TICK;
            case "confirm":
                return r ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY;
            case "success":
                return r ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.KEYBOARD_TAP;
            case "reject":
                return r ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS;
            default:
                return -1;
        }
    }

    /** Main thread. Paints the area behind the transparent system bars and sets the bar icon tint. */
    private void applyChromeColor(int color, boolean lightBackground) {
        if (destroyed) return;
        if (lastChromeLight != null && lastChromeColor == color && lastChromeLight == lightBackground) {
            return;
        }
        lastChromeColor = color;
        lastChromeLight = lightBackground;
        if (contentRoot != null) contentRoot.setBackgroundColor(color);
        getWindow().setBackgroundDrawable(new ColorDrawable(color));
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(lightBackground);
        controller.setAppearanceLightNavigationBars(lightBackground);
    }

    // ---------------------------------------------------------------------------------------
    // Lyrics-card share / save (the WebView has no Web Share API and ignores blob downloads)
    // ---------------------------------------------------------------------------------------

    /** Largest card image the bridge accepts (a 1080x1920 PNG is a few MB). */
    static final int MAX_CARD_BYTES = 12 * 1024 * 1024;
    private static final String CARD_DIR = "cards";
    /** Library backups (JSON) the page saves or shares; see saveFile / shareFile. */
    static final int MAX_EXPORT_BYTES = 16 * 1024 * 1024;
    private static final String EXPORT_DIR = "exports";
    static final String EXPORT_MIME = "application/json";
    /** What the restore picker lists: other apps often store .json files as text/plain or octet-stream. */
    private static final String[] JSON_PICKER_TYPES = {EXPORT_MIME, "text/plain", "application/octet-stream"};

    /** True when an <input type="file"> accept list asks for JSON (".json" or application/json). */
    static boolean acceptsJson(String[] acceptTypes) {
        if (acceptTypes == null) return false;
        for (String entry : acceptTypes) {
            if (entry == null) continue;
            // Some WebView versions pass the whole accept attribute as one comma-separated entry
            for (String type : entry.split(",")) {
                String t = type.trim().toLowerCase(Locale.ROOT);
                if (t.equals(".json") || t.equals(EXPORT_MIME)) return true;
            }
        }
        return false;
    }

    /** "lyricwave-library-2026-10-17.json" style name: lower-case [a-z0-9-] plus .json. */
    static String safeExportFileName(String name) {
        String base = name == null ? "" : name.trim().toLowerCase(Locale.ROOT);
        if (base.endsWith(".json")) base = base.substring(0, base.length() - 5);
        base = base.replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
        if (base.length() > 80) base = base.substring(0, 80).replaceAll("-+$", "");
        return (base.isEmpty() ? "lyricwave-library" : base) + ".json";
    }

    /** Decodes a base64 JSON export. Null unless it is a sane size and starts like a JSON object. */
    static byte[] decodeExportJson(String base64) {
        if (base64 == null || base64.isEmpty() || base64.length() > MAX_EXPORT_BYTES / 3 * 4 + 4) return null;
        byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            return null;
        }
        int i = 0;
        // Skip a UTF-8 BOM and leading whitespace
        if (bytes.length >= 3 && (bytes[0] & 0xFF) == 0xEF && (bytes[1] & 0xFF) == 0xBB && (bytes[2] & 0xFF) == 0xBF) i = 3;
        while (i < bytes.length && (bytes[i] == ' ' || bytes[i] == '\n' || bytes[i] == '\r' || bytes[i] == '\t')) i++;
        return i < bytes.length && bytes[i] == '{' ? bytes : null;
    }

    /**
     * "lyricwave-artist-song.png" style name: lowercase [a-z0-9-], at most 80 chars, always ".png".
     * Pure Java; never lets a path separator or ".." through.
     */
    static String safeCardFileName(String name) {
        String base = name == null ? "" : name.trim().toLowerCase(Locale.ROOT);
        if (base.endsWith(".png")) base = base.substring(0, base.length() - 4);
        base = base.replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
        if (base.length() > 80) base = base.substring(0, 80).replaceAll("-+$", "");
        return (base.isEmpty() ? "lyricwave-card" : base) + ".png";
    }

    /** True when the bytes start with the 8-byte PNG signature. */
    static boolean isPng(byte[] bytes) {
        if (bytes == null || bytes.length < 8) return false;
        int[] sig = {0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
        for (int i = 0; i < 8; i++) {
            if ((bytes[i] & 0xFF) != sig[i]) return false;
        }
        return true;
    }

    /** Decodes a base64 PNG (a "data:image/png;base64," prefix is allowed). Null if not a sane PNG. */
    private static byte[] decodeCardPng(String base64) {
        if (base64 == null) return null;
        String data = base64;
        int comma = data.indexOf(',');
        if (data.startsWith("data:") && comma > 0) data = data.substring(comma + 1);
        // base64 is 4/3 the size of the bytes; refuse oversized input before allocating
        if (data.isEmpty() || data.length() > MAX_CARD_BYTES / 3 * 4 + 4) return null;
        byte[] bytes;
        try {
            bytes = Base64.decode(data, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            return null;
        }
        return isPng(bytes) ? bytes : null;
    }

    /** Writes the card into cache/cards/ (replacing older cards) and returns a content:// URI. */
    private Uri writeCardToCache(byte[] png, String fileName) throws IOException {
        File dir = new File(getCacheDir(), CARD_DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Could not create " + dir);
        File[] old = dir.listFiles();
        if (old != null) {
            for (File f : old) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
        File out = new File(dir, fileName);
        try (FileOutputStream fos = new FileOutputStream(out)) {
            fos.write(png);
        }
        return FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", out);
    }

    /** Writes a backup into cache/exports/ (replacing older ones) and returns a content:// URI. */
    private Uri writeExportToCache(byte[] json, String fileName) throws IOException {
        File dir = new File(getCacheDir(), EXPORT_DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Could not create " + dir);
        File[] old = dir.listFiles();
        if (old != null) {
            for (File f : old) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
        File out = new File(dir, fileName);
        try (FileOutputStream fos = new FileOutputStream(out)) {
            fos.write(json);
        }
        return FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", out);
    }

    /** Android 10+: saves into Download/LyricWave through MediaStore (no storage permission needed). */
    @RequiresApi(api = Build.VERSION_CODES.Q)
    private boolean saveExportToDownloads(byte[] json, String fileName) {
        ContentResolver resolver = getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
        values.put(MediaStore.Downloads.MIME_TYPE, EXPORT_MIME);
        values.put(MediaStore.Downloads.RELATIVE_PATH, "Download/LyricWave");
        values.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri item = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (item == null) return false;
        try (OutputStream os = resolver.openOutputStream(item)) {
            if (os == null) throw new IOException("No output stream");
            os.write(json);
        } catch (IOException | RuntimeException e) {
            resolver.delete(item, null, null);
            return false;
        }
        values.clear();
        values.put(MediaStore.Downloads.IS_PENDING, 0);
        resolver.update(item, values, null, null);
        return true;
    }

    /** Android 10+: saves into Pictures/LyricWave through MediaStore (no storage permission needed). */
    @RequiresApi(api = Build.VERSION_CODES.Q)
    private boolean saveCardToGallery(byte[] png, String fileName) {
        ContentResolver resolver = getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, fileName);
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
        values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/LyricWave");
        values.put(MediaStore.Images.Media.IS_PENDING, 1);
        Uri item = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (item == null) return false;
        try (OutputStream os = resolver.openOutputStream(item)) {
            if (os == null) throw new IOException("No output stream");
            os.write(png);
        } catch (IOException | RuntimeException e) {
            resolver.delete(item, null, null);
            return false;
        }
        values.clear();
        values.put(MediaStore.Images.Media.IS_PENDING, 0);
        resolver.update(item, values, null, null);
        return true;
    }

    /** Music apps the idle screen offers to open; also listed under <queries> in the manifest. */
    static final String[] MUSIC_APPS = {"com.spotify.music", "com.google.android.apps.youtube.music", "com.google.android.youtube",
            "com.apple.android.music", "com.jio.media.jiobeats", "com.gaana", "com.amazon.mp3", "com.soundcloud.android",
            "deezer.android.app", "com.aspiro.tidal", "com.sec.android.app.music", "com.miui.player"};

    static final int MAX_VIDEO_BYTES = 48 * 1024 * 1024;

    /** Decodes a base64 MP4; null unless it is a sane size and has the MP4 file mark. */
    static byte[] decodeMp4(String base64) {
        if (base64 == null || base64.length() > MAX_VIDEO_BYTES / 3 * 4 + 4) return null;
        try {
            byte[] b = Base64.decode(base64, Base64.DEFAULT);
            return b.length > 12 && b[4] == 'f' && b[5] == 't' && b[6] == 'y' && b[7] == 'p' ? b : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static String videoName(String name) {
        String base = safeCardFileName(name == null ? "lyricwave-video" : name.replaceAll("(?i)\\.mp4$", ""));
        return base.substring(0, base.length() - 4) + ".mp4";
    }

    /** Android 10+: saves through MediaStore, no storage permission needed. */
    @RequiresApi(api = Build.VERSION_CODES.Q)
    private boolean saveMedia(Uri collection, String folder, String mime, byte[] data, String name) {
        ContentResolver resolver = getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, folder);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri item = null;
        try {
            item = resolver.insert(collection, values);
            if (item == null) return false;
            try (OutputStream os = resolver.openOutputStream(item)) {
                if (os == null) throw new IOException("No output stream");
                os.write(data);
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(item, values, null, null);
            return true;
        } catch (IOException | RuntimeException e) {
            if (item != null) resolver.delete(item, null, null);
            return false;
        }
    }

    /** Tells the page about an update check; status is one of the WebUpdater.STATUS_* values. */
    private void pushWebUpdateStatus(String status, boolean manual) {
        runOnUiThread(() -> {
            if (destroyed || webView == null) return;
            webView.evaluateJavascript("window.__lyricwaveWebUpdate && window.__lyricwaveWebUpdate({status:'"
                    + status + "',manual:" + manual + "})", null);
        });
    }

    /** Exposed to the bundled page as window.LyricWaveNative; other origins never load in this WebView. */
    private class NativeBridge {

        // ---- Lyrics outside the app: floating window, notification, widget ----

        /** {access, overlay, notificationsAllowed, floating, notification}. */
        @JavascriptInterface
        public String getLiveLyrics() {
            LiveLyrics live = LiveLyrics.get(MainActivity.this);
            return "{\"access\":" + live.hasAccess()
                    + ",\"overlay\":" + Settings.canDrawOverlays(MainActivity.this)
                    + ",\"notificationsAllowed\":" + androidx.core.app.NotificationManagerCompat.from(MainActivity.this).areNotificationsEnabled()
                    + ",\"floating\":" + live.isFloating()
                    + ",\"notification\":" + live.isNotification() + "}";
        }

        /** Turning it on without the permission opens Android's screen for it; the page then asks again. */
        @JavascriptInterface
        public void setFloatingLyrics(final boolean on) {
            runOnUiThread(() -> {
                if (destroyed) return;
                if (on && !Settings.canDrawOverlays(MainActivity.this)) {
                    try {
                        startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
                    } catch (ActivityNotFoundException ignored) {
                        // This Android version has no such screen (Android Go).
                    }
                    return;
                }
                LiveLyrics.get(MainActivity.this).setFloating(on);
            });
        }

        @JavascriptInterface
        public void setNotificationLyrics(final boolean on) {
            runOnUiThread(() -> {
                if (destroyed) return;
                LiveLyrics.get(MainActivity.this).setNotification(on);
                if (on) askNotificationPermission();
            });
        }

        /** Opens Android's notification settings for LyricWave (after the user has said no twice). */
        @JavascriptInterface
        public void openNotificationSettings() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
                } catch (ActivityNotFoundException ignored) {
                    // No such screen.
                }
            });
        }

        @JavascriptInterface
        public void setLyricOffset(final double ms) {
            runOnUiThread(() -> LiveLyrics.get(MainActivity.this).setOffsetMs((long) ms));
        }

        /** LRC text of the song on screen, so the floating window shows exactly the same lyrics. */
        @JavascriptInterface
        public void putLyrics(final String title, final String artist, final String lrc) {
            if (title == null || lrc == null || lrc.length() > 200_000) return;
            runOnUiThread(() -> LiveLyrics.get(MainActivity.this).onPageLyrics(title, artist == null ? "" : artist, lrc));
        }

        /** Like putLyrics, for the song playing now: found by the player's own title for it. */
        @JavascriptInterface
        public void putPlayingLyrics(final String rawTitle, final String lrc) {
            if (rawTitle == null || lrc == null || lrc.length() > 400_000) return;
            runOnUiThread(() -> LiveLyrics.get(MainActivity.this).onPlayingLyrics(rawTitle, lrc));
        }

        /** One lyrics request to YouTube for youtube-lyrics.js, which a web page may not make itself. */
        @JavascriptInterface
        public void askYoutube(final int id, final String host, final String endpoint, final String body) {
            if (!("www.youtube.com".equals(host) || "music.youtube.com".equals(host)) || body == null || body.length() > 4000
                    || endpoint == null || !endpoint.matches("search|next|browse")) return;
            new Thread(() -> {
                String text = "";
                try {
                    text = LyricsRepository.post("https://" + host + "/youtubei/v1/" + endpoint + "?prettyPrint=false", body);
                } catch (java.io.IOException e) {
                    // the page counts no text as "YouTube did not answer"
                }
                final String js = "window.__lyricwaveYoutube && window.__lyricwaveYoutube(" + id + "," + org.json.JSONObject.quote(text) + ")";
                runScript(js);
            }, "youtube-lyrics").start();
        }

        @JavascriptInterface
        public void setRomanize(final boolean on) {
            runOnUiThread(() -> LiveLyrics.get(MainActivity.this).setRomanize(on));
        }

        /** Cover of the song playing as a data: address, for players that only send a picture. "" if none. */
        @JavascriptInterface
        public String getNowPlayingArt() {
            Bitmap art = nowPlayingMonitor == null ? null : nowPlayingMonitor.snapshot().art;
            Bitmap small = art == null ? null : LyricsNotifier.scaled(art, 512);
            if (small == null) return "";
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            try {
                if (!small.compress(Bitmap.CompressFormat.JPEG, 88, out)) return "";
            } catch (RuntimeException e) {
                return "";
            }
            return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        }

        /** {action, query} from a tile, shortcut or share, once; "" when there is nothing. */
        @JavascriptInterface
        public String takeLaunchAction() {
            String json = launchJson;
            launchJson = "";
            return json;
        }

        // ---- The phone's own look ----

        /** App text size in percent: 85 small, 92 normal, 100 large. */
        @JavascriptInterface
        public void setTextSize(int percent) {
            getSharedPreferences("look", MODE_PRIVATE).edit().putInt("text_size", Math.max(80, Math.min(120, percent))).apply();
            runOnUiThread(() -> applyFontScale(getResources().getConfiguration()));
        }

        /** {dark, fontScale, textSize, colors}: colors are the wallpaper colours of Android 12+, or null. */
        @JavascriptInterface
        public String getSystemTheme() {
            StringBuilder colors = new StringBuilder("null");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                int[] ids = {android.R.color.system_accent1_200, android.R.color.system_accent1_600, android.R.color.system_accent2_200,
                        android.R.color.system_accent2_700, android.R.color.system_accent3_200, android.R.color.system_accent3_600,
                        android.R.color.system_neutral1_10, android.R.color.system_neutral1_50, android.R.color.system_neutral1_800,
                        android.R.color.system_neutral1_900, android.R.color.system_neutral2_300, android.R.color.system_neutral2_700};
                String[] names = {"accent200", "accent600", "second200", "second700", "third200", "third600",
                        "neutral10", "neutral50", "neutral800", "neutral900", "muted300", "muted700"};
                colors = new StringBuilder("{");
                for (int i = 0; i < ids.length; i++) {
                    colors.append(i == 0 ? "" : ",").append('"').append(names[i]).append("\":\"")
                            .append(String.format(Locale.ROOT, "#%06x", 0xFFFFFF & getColor(ids[i]))).append('"');
                }
                colors.append('}');
            }
            return "{\"dark\":" + isNight(getResources().getConfiguration())
                    + ",\"fontScale\":" + getResources().getConfiguration().fontScale + ",\"textSize\":" + textSize() + ",\"colors\":" + colors + "}";
        }

        // ---- Music apps ----

        /** JSON list of the installed music apps LyricWave can open: [{package, name}]. */
        @JavascriptInterface
        public String getMusicApps() {
            org.json.JSONArray out = new org.json.JSONArray();
            PackageManager pm = getPackageManager();
            for (String pkg : MUSIC_APPS) {
                try {
                    if (pm.getLaunchIntentForPackage(pkg) == null) continue;
                    out.put(new org.json.JSONObject().put("package", pkg).put("name", pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()));
                } catch (PackageManager.NameNotFoundException | org.json.JSONException ignored) {
                    // Not installed.
                }
            }
            return out.toString();
        }

        @JavascriptInterface
        public void openMusicApp(final String pkg) {
            if (!java.util.Arrays.asList(MUSIC_APPS).contains(pkg)) return;
            final Intent i = getPackageManager().getLaunchIntentForPackage(pkg);
            if (i != null) runOnUiThread(() -> startActivity(i));
        }

        // ---- App updates from GitHub (see AppUpdater) ----

        @JavascriptInterface
        public String getAppUpdate() {
            return AppUpdater.get(MainActivity.this).json();
        }

        @JavascriptInterface
        public void checkAppUpdate() {
            AppUpdater.get(MainActivity.this).check(true);
        }

        @JavascriptInterface
        public void downloadAppUpdate() {
            AppUpdater.get(MainActivity.this).download();
        }

        /** False when Android first needs the user to allow installs from LyricWave (that screen opens). */
        @JavascriptInterface
        public boolean installAppUpdate() {
            final AppUpdater u = AppUpdater.get(MainActivity.this);
            boolean allowed = !u.needsInstallPermission();
            runOnUiThread(() -> {
                try {
                    if (!destroyed) u.install(MainActivity.this);
                } catch (ActivityNotFoundException ignored) {
                    // No installer on this device.
                }
            });
            return allowed;
        }

        // ---- Library copy that Android backs up and brings to a new phone (res/xml/backup_rules.xml) ----

        @JavascriptInterface
        public boolean saveAutoBackup(final String base64Json) {
            byte[] json = decodeExportJson(base64Json);
            if (json == null) return false;
            File dir = new File(getFilesDir(), "backup");
            File tmp = new File(dir, "library.tmp");
            if (!dir.isDirectory() && !dir.mkdirs()) return false;
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(json);
            } catch (IOException e) {
                return false;
            }
            return tmp.renameTo(new File(dir, "library.json"));
        }

        /** The backed-up library (base64 JSON), or "". */
        @JavascriptInterface
        public String readAutoBackup() {
            File f = new File(new File(getFilesDir(), "backup"), "library.json");
            if (!f.isFile() || f.length() > MAX_EXPORT_BYTES) return "";
            try {
                return Base64.encodeToString(java.nio.file.Files.readAllBytes(f.toPath()), Base64.NO_WRAP);
            } catch (IOException e) {
                return "";
            }
        }

        /** "Clear all data": lyrics and the library copy kept outside the page. */
        @JavascriptInterface
        public void clearNativeData() {
            LiveLyrics.get(MainActivity.this).repository().clear();
            //noinspection ResultOfMethodCallIgnored
            new File(new File(getFilesDir(), "backup"), "library.json").delete();
        }

        // ---- Lyric videos ----

        @JavascriptInterface
        public boolean saveVideo(final String base64Mp4, final String fileName) {
            if (destroyed || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false;
            byte[] mp4 = decodeMp4(base64Mp4);
            return mp4 != null && saveMedia(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "Movies/LyricWave", "video/mp4", mp4, videoName(fileName));
        }

        @JavascriptInterface
        public boolean shareVideo(final String base64Mp4, final String fileName, final String title) {
            byte[] mp4 = decodeMp4(base64Mp4);
            if (destroyed || mp4 == null) return false;
            final Uri uri;
            try {
                uri = writeCardToCache(mp4, videoName(fileName));
            } catch (IOException | RuntimeException e) {
                return false;
            }
            runOnUiThread(() -> {
                if (destroyed) return;
                Intent send = new Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri(title == null ? "" : title, uri));
                try {
                    startActivity(Intent.createChooser(send, null));
                } catch (ActivityNotFoundException ignored) {
                    // No app can receive videos.
                }
            });
            return true;
        }

        /** True once "Notification access" is enabled for LyricWave. */
        @JavascriptInterface
        public boolean hasMediaAccess() {
            return nowPlayingMonitor != null && nowPlayingMonitor.hasAccess();
        }

        /** Opens the system screen where the user can grant notification access. */
        @JavascriptInterface
        public void openMediaAccessSettings() {
            runOnUiThread(() -> {
                if (destroyed || nowPlayingMonitor == null) return;
                ComponentName cn = nowPlayingMonitor.getListenerComponent();
                Intent intent;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                            .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, cn.flattenToString());
                } else {
                    intent = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
                }
                try {
                    startActivity(intent);
                } catch (ActivityNotFoundException e) {
                    try {
                        startActivity(new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS"));
                    } catch (ActivityNotFoundException ignored) {
                        // Very old / unusual ROM without the settings screen.
                    }
                }
            });
        }

        /** Play / pause / seek the followed music app ("play", "pause", "seek", "next", "previous"). */
        @JavascriptInterface
        public void mediaControl(final String action, final double positionMs) {
            if (nowPlayingMonitor == null || action == null) return;
            runOnUiThread(() -> nowPlayingMonitor.control(action, (long) positionMs));
        }

        /** JSON snapshot: {access, active, package, title, artist, album, artUri, durationMs, positionMs, isPlaying}. */
        @JavascriptInterface
        public String getNowPlaying() {
            if (nowPlayingMonitor == null) return "{\"access\":false,\"active\":false}";
            return nowPlayingMonitor.snapshotJson();
        }

        /** Opens Spotify's authorize page in a Chrome Custom Tab (never inside the WebView). */
        @JavascriptInterface
        public void openSpotifyLogin(final String url) {
            final Uri uri = Uri.parse(url);
            if (!isSpotifyAuthorizeUrl(uri)) return;
            runOnUiThread(() -> {
                try {
                    new CustomTabsIntent.Builder().build().launchUrl(MainActivity.this, uri);
                } catch (ActivityNotFoundException e) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (ActivityNotFoundException ignored) {
                        // No browser at all; nothing we can do.
                    }
                }
            });
        }

        @JavascriptInterface
        public void setKeepScreenOn(final boolean keepOn) {
            runOnUiThread(() -> {
                if (destroyed) return;
                if (keepOn) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        // ---- Sprint 2 (contract C1): audio-reactive beat/vocal sync, haptics, system-bar colour ----

        /** True if this device can run the Visualizer (class present, not repeatedly failing). */
        @JavascriptInterface
        public boolean audioReactiveSupported() {
            try {
                return AudioReactiveMonitor.isSupported();
            } catch (RuntimeException e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean hasAudioPermission() {
            try {
                return hasRecordAudioPermission();
            } catch (RuntimeException e) {
                return false;
            }
        }

        /**
         * Asks for RECORD_AUDIO. The answer arrives later as window.__lyricwaveAudioPermission(bool).
         * Uses its own request code so it cannot be confused with the WebView getUserMedia flow.
         */
        @JavascriptInterface
        public void requestAudioPermission() {
            runOnUiThread(() -> {
                try {
                    if (destroyed) return;
                    if (hasRecordAudioPermission()) {
                        deliverAudioPermissionResult();
                        return;
                    }
                    audioPermissionPending = true;
                    // If the mic flow already has the dialog up, its result will resolve us too.
                    if (pendingAudioPermissionRequest == null) {
                        ActivityCompat.requestPermissions(MainActivity.this,
                                new String[]{Manifest.permission.RECORD_AUDIO},
                                PERMISSION_REQUEST_AUDIO_REACTIVE);
                    }
                } catch (RuntimeException e) {
                    deliverAudioPermissionResult();
                }
            });
        }

        /**
         * Starts the Visualizer (if permitted and the device allows it). Returns false otherwise.
         * Frames then arrive via window.__lyricwaveAudioFrame while the activity is resumed.
         */
        @JavascriptInterface
        public boolean startAudioReactive() {
            try {
                return startAudioReactiveBlocking();
            } catch (RuntimeException e) {
                return false;
            }
        }

        @JavascriptInterface
        public void stopAudioReactive() {
            runOnUiThread(() -> {
                audioReactiveWanted = false;
                if (audioMonitor != null) audioMonitor.stop();
            });
        }

        /** kind: 'light' | 'confirm' | 'success' | 'reject'. Unknown kinds are ignored. */
        @JavascriptInterface
        public void haptic(final String kind) {
            final int type = hapticConstantFor(kind, Build.VERSION.SDK_INT);
            if (type < 0) return;
            runOnUiThread(() -> {
                try {
                    if (!destroyed) getWindow().getDecorView().performHapticFeedback(type);
                } catch (RuntimeException ignored) {
                    // Haptics are best-effort.
                }
            });
        }

        /** JSON: {versionName, versionCode, webVersion, builtInWebVersion, updatesEnabled, updateReady}. */
        @JavascriptInterface
        public String getAppVersionInfo() {
            WebUpdater u = webUpdater;
            if (u == null) return "{}";
            return "{\"versionName\":\"" + BuildConfig.VERSION_NAME.replaceAll("[^0-9A-Za-z._-]", "")
                    + "\",\"versionCode\":" + BuildConfig.VERSION_CODE
                    + ",\"webVersion\":" + u.servingVersion()
                    + ",\"builtInWebVersion\":" + u.builtInVersion()
                    + ",\"updatesEnabled\":" + u.isEnabled()
                    + ",\"updateReady\":" + u.isUpdateReady() + "}";
        }

        /** Checks for a web update now; the result arrives via window.__lyricwaveWebUpdate. */
        @JavascriptInterface
        public void checkForWebUpdate() {
            WebUpdater u = webUpdater;
            if (u != null) u.check(true, MainActivity.this::pushWebUpdateStatus);
        }

        /** JSON for the update panel: channel, versions, last check, notification setting. */
        @JavascriptInterface
        public String getUpdateAdminInfo() {
            WebUpdater u = webUpdater;
            if (u == null) return "{}";
            return "{\"channel\":\"" + u.channel()
                    + "\",\"serving\":" + u.servingVersion()
                    + ",\"builtIn\":" + u.builtInVersion()
                    + ",\"latest\":" + u.latestSeenVersion()
                    + ",\"lastCheck\":" + u.lastCheckTime()
                    + ",\"lastStatus\":\"" + u.lastStatus().replaceAll("[^a-z-]", "")
                    + "\",\"ready\":" + u.isUpdateReady()
                    + ",\"paused\":" + u.isAutoCheckPaused()
                    + ",\"notifications\":" + u.notificationsEnabled()
                    + ",\"notificationsAllowed\":"
                    + androidx.core.app.NotificationManagerCompat.from(MainActivity.this).areNotificationsEnabled() + "}";
        }

        /** "stable" or "test": which published bundle channel this app follows. */
        @JavascriptInterface
        public void setUpdateChannel(String channel) {
            WebUpdater u = webUpdater;
            if (u != null) u.setChannel(channel);
        }

        @JavascriptInterface
        public void setUpdateNotifications(boolean enabled) {
            WebUpdater u = webUpdater;
            if (u == null) return;
            u.setNotificationsEnabled(enabled);
            if (enabled) runOnUiThread(MainActivity.this::askNotificationPermission);
        }

        /** Drops downloaded updates and reloads on the files inside the APK. */
        @JavascriptInterface
        public void rollbackWebUpdate() {
            runOnUiThread(() -> {
                if (destroyed || webView == null || webUpdater == null) return;
                webUpdater.rollbackToBuiltIn();
                webView.clearCache(false);
                webView.loadUrl(APP_START_URL);
            });
        }

        /** Switches to the downloaded update and reloads the app. */
        @JavascriptInterface
        public void applyWebUpdate() {
            runOnUiThread(() -> {
                if (destroyed || webView == null || webUpdater == null) return;
                if (!webUpdater.applyReadyUpdate()) return;
                webView.clearCache(false);
                webView.loadUrl(APP_START_URL);
            });
        }

        /**
         * Opens the system share sheet for a lyrics-card PNG (base64). Returns false when the image
         * is invalid or could not be written, so the page can fall back. Decoding and the file write
         * run on the bridge thread; only the chooser launch hops to the UI thread.
         */
        @JavascriptInterface
        public boolean shareImage(final String base64Png, final String fileName, final String title) {
            if (destroyed) return false;
            final byte[] png = decodeCardPng(base64Png);
            if (png == null) return false;
            final Uri uri;
            try {
                uri = writeCardToCache(png, safeCardFileName(fileName));
            } catch (IOException | RuntimeException e) {
                return false;
            }
            final String text = title == null ? "" : title.trim();
            runOnUiThread(() -> {
                if (destroyed) return;
                Intent send = new Intent(Intent.ACTION_SEND)
                        .setType("image/png")
                        .putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                // ClipData carries the read grant through the chooser to the picked app
                send.setClipData(ClipData.newRawUri(text, uri));
                if (!text.isEmpty()) {
                    send.putExtra(Intent.EXTRA_TITLE, text);
                    send.putExtra(Intent.EXTRA_TEXT, text);
                }
                try {
                    startActivity(Intent.createChooser(send, null));
                } catch (ActivityNotFoundException ignored) {
                    // No app can receive images; nothing else to try.
                }
            });
            return true;
        }

        /**
         * Saves a lyrics-card PNG (base64) to Pictures/LyricWave. Android 10+ only (MediaStore, no
         * permission); returns false on older versions or on failure so the page can offer Share.
         */
        @JavascriptInterface
        public boolean saveImage(final String base64Png, final String fileName) {
            if (destroyed || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false;
            final byte[] png = decodeCardPng(base64Png);
            if (png == null) return false;
            try {
                return saveCardToGallery(png, safeCardFileName(fileName));
            } catch (RuntimeException e) {
                return false;
            }
        }

        /** True when saveImage() can work on this Android version. */
        @JavascriptInterface
        public boolean canSaveImage() {
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
        }

        /**
         * Saves a library backup (base64 JSON) to Download/LyricWave. Android 10+ only (MediaStore,
         * no permission); returns false otherwise so the page can offer shareFile instead.
         */
        @JavascriptInterface
        public boolean saveFile(final String base64Json, final String fileName) {
            if (destroyed || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false;
            final byte[] json = decodeExportJson(base64Json);
            if (json == null) return false;
            try {
                return saveExportToDownloads(json, safeExportFileName(fileName));
            } catch (RuntimeException e) {
                return false;
            }
        }

        /** True when saveFile() can work on this Android version. */
        @JavascriptInterface
        public boolean canSaveFile() {
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
        }

        /** Opens the share sheet for a library backup (base64 JSON), e.g. to Drive or email. */
        @JavascriptInterface
        public boolean shareFile(final String base64Json, final String fileName, final String title) {
            if (destroyed) return false;
            final byte[] json = decodeExportJson(base64Json);
            if (json == null) return false;
            final Uri uri;
            try {
                uri = writeExportToCache(json, safeExportFileName(fileName));
            } catch (IOException | RuntimeException e) {
                return false;
            }
            final String text = title == null ? "" : title.trim();
            runOnUiThread(() -> {
                if (destroyed) return;
                Intent send = new Intent(Intent.ACTION_SEND)
                        .setType(EXPORT_MIME)
                        .putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri(text, uri));
                if (!text.isEmpty()) send.putExtra(Intent.EXTRA_TITLE, text);
                try {
                    startActivity(Intent.createChooser(send, null));
                } catch (ActivityNotFoundException ignored) {
                    // No app can receive files; nothing else to try.
                }
            });
            return true;
        }

        /** hex: "#RGB" or "#RRGGBB". Ignored if malformed. */
        @JavascriptInterface
        public void setChromeColor(final String hex, final boolean lightBackground) {
            final Integer color = parseChromeColor(hex);
            if (color == null) return;
            final int argb = color;
            runOnUiThread(() -> {
                try {
                    applyChromeColor(argb, lightBackground);
                } catch (RuntimeException ignored) {
                    // Cosmetic only.
                }
            });
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == PERMISSION_REQUEST_RECORD_AUDIO) {
            if (pendingAudioPermissionRequest != null) {
                if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                    pendingAudioPermissionRequest.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                } else {
                    pendingAudioPermissionRequest.deny();
                }
            }
            pendingAudioPermissionRequest = null;
            // The bridge's audio-reactive request may have piggy-backed on this dialog.
            if (audioPermissionPending) deliverAudioPermissionResult();
        } else if (requestCode == PERMISSION_REQUEST_AUDIO_REACTIVE) {
            // An empty result means the request was interrupted. If the WebView mic dialog is the
            // one in flight, its own result will resolve us; otherwise report what we have now.
            boolean interrupted = grantResults.length == 0;
            if (!(interrupted && pendingAudioPermissionRequest != null)) {
                deliverAudioPermissionResult();
            }
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        if (nowPlayingMonitor != null) nowPlayingMonitor.start();
        if (audioReactiveWanted && audioMonitor != null) {
            if (!hasRecordAudioPermission() || !audioMonitor.start()) {
                audioReactiveWanted = false; // revoked or refused; JS falls back to lyric rhythm
            }
        }
        if (webView != null) {
            webView.onResume();
        }
        // Background check for a newer web bundle (throttled inside WebUpdater).
        if (webUpdater != null) webUpdater.check(false, this::pushWebUpdateStatus);
        AppUpdater.get(this).check(false);
        // A permission screen may have just been closed
        LiveLyrics.get(this).refresh();
        runScript("window.__lyricwaveResumed && window.__lyricwaveResumed()");
    }

    @Override
    protected void onPause() {
        super.onPause();
        resumed = false;
        // Release the Visualizer while hidden (battery); onResume restarts it if JS still wants it.
        if (audioMonitor != null) audioMonitor.stop();
        if (nowPlayingMonitor != null) nowPlayingMonitor.stop();
        // Never hold the screen on while the app is not visible.
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (webView != null) {
            webView.removeCallbacks(nowPlayingPushRunnable);
            nowPlayingPushQueued = false;
            webView.onPause();
        }
    }

    @Override
    protected void onDestroy() {
        destroyed = true;
        audioReactiveWanted = false;
        if (pendingAudioPermissionRequest != null) {
            pendingAudioPermissionRequest.deny();
            pendingAudioPermissionRequest = null;
        }
        if (fileChooserCallback != null) {
            fileChooserCallback.onReceiveValue(null);
            fileChooserCallback = null;
        }
        if (audioMonitor != null) audioMonitor.stop();
        if (nowPlayingMonitor != null) nowPlayingMonitor.stop();
        if (webUpdater != null) webUpdater.shutdown();
        AppUpdater.get(this).setListener(null);
        background.shutdown();
        if (webView != null) {
            webView.removeCallbacks(nowPlayingPushRunnable);
            nowPlayingPushQueued = false;
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}

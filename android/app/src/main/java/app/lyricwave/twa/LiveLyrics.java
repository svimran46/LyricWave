package app.lyricwave.twa;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Keeps lyrics in time with the music app while LyricWave itself is not on screen, and hands each
 * new line to the floating window, the notification and the widget.
 *
 * It lives in the process Android keeps for {@link MediaListenerService} (notification access), so
 * no extra always-on service is needed. It only wakes when a line changes, and rests while the
 * music is paused or the screen is off. Main thread only, except the lyric lookup.
 */
final class LiveLyrics {

    static final int LOADING = 0;
    static final int FOUND = 1;
    static final int NONE = 2;
    static final int OFFLINE = 3;

    static final class State {
        boolean active;
        boolean playing;
        String title = "";
        String artist = "";
        /** Which saved lyrics belong to it (LyricsCore.cacheKey). */
        String songKey = "";
        String line = "";
        String next = "";
        /** The original of a line shown in English letters, or "". */
        String original = "";
        int status = NONE;
        @Nullable Bitmap art;

        /** The smaller second line: the original script first, else the coming lyric. */
        String under() {
            return original.isEmpty() ? next : original;
        }

        String key() {
            return title + "\n" + artist;
        }
    }

    private static final String PREFS = "live_lyrics";
    static final String KEY_FLOATING = "floating";
    static final String KEY_NOTIFICATION = "notification";
    private static final String KEY_OFFSET = "offset_ms";
    private static final String KEY_ROMAN = "romanize";
    private static final long MAX_SLEEP_MS = 5000;
    private static final long RETRY_MS = 30_000;
    private static LiveLyrics instance;

    private final Context app;
    private final SharedPreferences prefs;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final LyricsRepository repository;
    private final NowPlayingMonitor monitor;
    private final FloatingLyrics floating;
    private final LyricsNotifier notifier;

    private State state = new State();
    private List<LyricsCore.Line> lines = Collections.emptyList();
    private String songKey = "";
    private boolean appVisible;
    private boolean screenOn = true;
    private boolean receiverOn;
    private final Runnable tick = this::update;
    private final Runnable retry = () -> load(true);

    static synchronized LiveLyrics get(Context context) {
        if (instance == null) instance = new LiveLyrics(context.getApplicationContext());
        return instance;
    }

    private LiveLyrics(Context app) {
        this.app = app;
        prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        repository = new LyricsRepository(app);
        monitor = new NowPlayingMonitor(app, this::onSongEvent);
        floating = new FloatingLyrics(app, prefs, () -> setFloating(false));
        notifier = new LyricsNotifier(app);
    }

    private final BroadcastReceiver screen = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            screenOn = !Intent.ACTION_SCREEN_OFF.equals(intent.getAction());
            if (screenOn) update();
            else handler.removeCallbacks(tick);
        }
    };

    LyricsRepository repository() {
        return repository;
    }

    NowPlayingMonitor monitor() {
        return monitor;
    }

    State state() {
        return state;
    }

    boolean hasAccess() {
        return monitor.hasAccess();
    }

    boolean isFloating() {
        return prefs.getBoolean(KEY_FLOATING, false) && Settings.canDrawOverlays(app);
    }

    boolean isNotification() {
        return prefs.getBoolean(KEY_NOTIFICATION, false);
    }

    void setFloating(boolean on) {
        prefs.edit().putBoolean(KEY_FLOATING, on).apply();
        if (on) floating.unlock();
        refresh();
        FloatingTileService.requestUpdate(app);
    }

    FloatingLyrics floating() {
        return floating;
    }

    LyricsNotifier notifier() {
        return notifier;
    }

    void setNotification(boolean on) {
        prefs.edit().putBoolean(KEY_NOTIFICATION, on).apply();
        refresh();
    }

    /** The timing nudge the user set for music apps on the Now Playing screen. */
    void setOffsetMs(long ms) {
        prefs.edit().putLong(KEY_OFFSET, Math.max(-5000, Math.min(5000, ms))).apply();
        update();
    }

    /** The page is on screen: it shows the lyrics itself, so the floating window steps aside. */
    void setAppVisible(boolean visible) {
        appVisible = visible;
        refresh();
    }

    /** The page's lyrics for a song (edited by the user, or from a source only the page knows). */
    void onPageLyrics(String title, String artist, String lrc) {
        executor.execute(() -> {
            repository.savePageLyrics(title, artist, lrc);
            handler.post(() -> {
                if (LyricsCore.cacheKey(title, artist).equals(state.songKey)) load(false);
            });
        });
    }

    /** The page's lines for the song playing right now, known by the player's own title for it. */
    void onPlayingLyrics(String rawTitle, String lrc) {
        if (!rawTitle.equals(monitor.snapshot().title) || state.songKey.isEmpty()) return;
        final String key = state.songKey;
        executor.execute(() -> {
            repository.savePlayingLyrics(key, lrc);
            handler.post(() -> {
                if (key.equals(state.songKey)) load(false);
            });
        });
    }

    /** English letters above lyrics in another script. */
    void setRomanize(boolean on) {
        if (prefs.getBoolean(KEY_ROMAN, true) == on) return;
        prefs.edit().putBoolean(KEY_ROMAN, on).apply();
        update();
    }

    /** Starts or stops following the music after a setting, permission or widget change. */
    void refresh() {
        boolean wanted = monitor.hasAccess() && (isFloating() || isNotification() || LyricsWidget.isPlaced(app));
        if (wanted) {
            if (!receiverOn) {
                IntentFilter f = new IntentFilter(Intent.ACTION_SCREEN_ON);
                f.addAction(Intent.ACTION_SCREEN_OFF);
                app.registerReceiver(screen, f);
                receiverOn = true;
                PowerManager power = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
                screenOn = power == null || power.isInteractive();
            }
            monitor.start();
            update();
        } else {
            stop();
        }
    }

    /** Notification access went away or nothing needs lyrics any more. */
    void stop() {
        monitor.stop();
        handler.removeCallbacks(tick);
        handler.removeCallbacks(retry);
        if (receiverOn) {
            app.unregisterReceiver(screen);
            receiverOn = false;
        }
        songKey = "";
        lines = Collections.emptyList();
        state = new State();
        show();
    }

    private void onSongEvent() {
        update();
    }

    private void update() {
        handler.removeCallbacks(tick);
        if (!monitor.isStarted()) return;
        NowPlayingMonitor.Snapshot s = monitor.snapshot();
        State next = new State();
        next.active = s.active;
        next.playing = s.playing;
        if (s.active) {
            String[] names = LyricsCore.cleanNames(s.title, s.artist, s.packageName);
            next.title = names[0];
            next.artist = names[1];
            next.songKey = LyricsCore.cacheKey(names[2], names[1]);
            next.art = s.art;
        }
        String key = next.active ? next.key() : "";
        boolean changed = !key.equals(songKey);
        next.status = state.status;
        state = next;
        if (changed) {
            songKey = key;
            lines = Collections.emptyList();
            handler.removeCallbacks(retry);
            state.status = next.active ? LOADING : NONE;
            if (next.active) load(true);
        }

        long sleep = -1;
        if (state.status == FOUND) {
            long at = s.positionMs + prefs.getLong(KEY_OFFSET, 0);
            // Apps that don't report a position can't be followed line by line
            int i = s.positionMs < 0 ? -1 : LyricsCore.indexAt(lines, at);
            boolean roman = prefs.getBoolean(KEY_ROMAN, true);
            state.line = i >= 0 ? LyricsCore.top(lines.get(i), roman) : "";
            state.original = i >= 0 && roman && !lines.get(i).roman.isEmpty() ? lines.get(i).text : "";
            state.next = LyricsCore.nextText(lines, i, roman);
            if (state.playing && s.positionMs >= 0 && i + 1 < lines.size()) {
                sleep = Math.max(40, Math.min(MAX_SLEEP_MS, (long) ((lines.get(i + 1).ms - at) / s.speed) + 15));
            }
        }
        show();
        if (sleep > 0 && screenOn) handler.postDelayed(tick, sleep);
    }

    private void load(boolean online) {
        final String key = songKey;
        final State s = state;
        if (key.isEmpty()) return;
        final NowPlayingMonitor.Snapshot snap = monitor.snapshot();
        executor.execute(() -> {
            LyricsRepository.Result r;
            try {
                boolean video = LyricsCore.isVideoApp(snap.packageName);
                r = repository.find(s.title, s.artist, snap.album, snap.durationMs, s.songKey,
                        video ? snap.title : "", video ? snap.artist : "");
                r = new LyricsRepository.Result(Romanizer.fill(r.lines), r.failed);
            } catch (RuntimeException e) {
                r = new LyricsRepository.Result(Collections.emptyList(), true);
            }
            final LyricsRepository.Result result = r;
            handler.post(() -> {
                if (!key.equals(songKey)) return; // another song started meanwhile
                lines = result.lines;
                state.status = !lines.isEmpty() ? FOUND : result.failed ? OFFLINE : NONE;
                if (result.failed && online) handler.postDelayed(retry, RETRY_MS);
                update();
            });
        });
    }

    private void show() {
        floating.show(state, isFloating() && !appVisible);
        notifier.show(state, isNotification());
        LyricsWidget.show(app, state);
    }

    /** One line for the user about what is going on when there is no lyric to show. */
    @NonNull
    static String statusText(Context c, State s) {
        if (!s.line.isEmpty()) return s.line;
        if (s.status == LOADING) return c.getString(R.string.live_loading);
        if (s.status == OFFLINE) return c.getString(R.string.live_offline);
        if (s.status == NONE) return c.getString(R.string.live_none);
        return "♪";
    }
}

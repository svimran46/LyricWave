package app.lyricwave.twa;

import android.content.ComponentName;
import android.content.Context;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.service.notification.NotificationListenerService;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.List;

/**
 * Follows whatever music app is playing on the phone (Spotify, YouTube Music, Apple Music...)
 * through Android media sessions, and reports title / artist / position to the web app.
 *
 * Requires notification access for {@link MediaListenerService}; without it every method is a
 * safe no-op. Only media-session metadata is read — never notification contents.
 */
final class NowPlayingMonitor {

    interface Listener {
        /** Called on the main thread whenever the active track or its playback state changes. */
        void onNowPlayingChanged();
    }

    private final Context context;
    private final ComponentName listenerComponent;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Listener listener;

    @Nullable private MediaSessionManager sessionManager;
    @Nullable private volatile MediaController current;
    private boolean started;
    private long lastRebindRequestMs;
    private static final long REBIND_THROTTLE_MS = 60_000L;

    private final MediaSessionManager.OnActiveSessionsChangedListener sessionsChanged =
            controllers -> selectController(controllers);

    private final MediaController.Callback controllerCallback = new MediaController.Callback() {
        @Override
        public void onMetadataChanged(@Nullable MediaMetadata metadata) {
            listener.onNowPlayingChanged();
        }

        @Override
        public void onPlaybackStateChanged(@Nullable PlaybackState state) {
            // If this app paused, another app may have started playing: re-check.
            if (state == null || state.getState() != PlaybackState.STATE_PLAYING) {
                refreshSessions();
            }
            listener.onNowPlayingChanged();
        }

        @Override
        public void onSessionDestroyed() {
            refreshSessions();
        }
    };

    NowPlayingMonitor(@NonNull Context context, @NonNull Listener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
        this.listenerComponent = new ComponentName(this.context, MediaListenerService.class);
    }

    /** True once the user has enabled notification access for LyricWave. */
    boolean hasAccess() {
        return NotificationManagerCompat.getEnabledListenerPackages(context)
                .contains(context.getPackageName());
    }

    ComponentName getListenerComponent() {
        return listenerComponent;
    }

    /** Start following media sessions (call from onResume). */
    void start() {
        if (started || !hasAccess()) return;
        sessionManager = (MediaSessionManager) context.getSystemService(Context.MEDIA_SESSION_SERVICE);
        if (sessionManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                // Some OEMs unbind the listener in the background; throttle rebind requests to avoid resume stutter.
                long now = SystemClock.elapsedRealtime();
                if (lastRebindRequestMs == 0 || now - lastRebindRequestMs >= REBIND_THROTTLE_MS) {
                    lastRebindRequestMs = now;
                    NotificationListenerService.requestRebind(listenerComponent);
                }
            }
            sessionManager.addOnActiveSessionsChangedListener(sessionsChanged, listenerComponent, mainHandler);
            started = true;
            selectController(sessionManager.getActiveSessions(listenerComponent));
        } catch (SecurityException e) {
            // Access was revoked between the check and the call.
            started = false;
        }
    }

    /** Stop following media sessions (call from onPause). */
    void stop() {
        if (sessionManager != null && started) {
            try {
                sessionManager.removeOnActiveSessionsChangedListener(sessionsChanged);
            } catch (Exception ignored) {
            }
        }
        mainHandler.removeCallbacksAndMessages(null);
        MediaController old = current;
        if (old != null) {
            try {
                old.unregisterCallback(controllerCallback);
            } catch (RuntimeException ignored) {
            }
        }
        current = null;
        started = false;
    }

    /** Re-read the active session list (main thread). */
    void refreshSessions() {
        mainHandler.post(() -> {
            if (!started || sessionManager == null) return;
            try {
                selectController(sessionManager.getActiveSessions(listenerComponent));
            } catch (SecurityException e) {
                stop();
            }
        });
    }

    /** Prefer a session that is actually playing; otherwise the highest-priority one. Never our own. */
    private void selectController(@Nullable List<MediaController> controllers) {
        MediaController best = null;
        if (controllers != null) {
            String own = context.getPackageName();
            for (MediaController c : controllers) {
                try {
                    if (own.equals(c.getPackageName())) continue;
                    PlaybackState s = c.getPlaybackState();
                    if (s != null && s.getState() == PlaybackState.STATE_PLAYING) {
                        best = c;
                        break;
                    }
                    if (best == null) best = c;
                } catch (RuntimeException ignored) {
                    // Skip dead or revoked media sessions without failing other apps.
                }
            }
        }

        MediaController old = current;
        boolean same = old != null && best != null && old.getSessionToken().equals(best.getSessionToken());
        if (!same) {
            if (old != null) {
                try {
                    old.unregisterCallback(controllerCallback);
                } catch (RuntimeException ignored) {
                }
            }
            if (best != null) {
                try {
                    best.registerCallback(controllerCallback, mainHandler);
                } catch (RuntimeException ignored) {
                    best = null;
                }
            }
            current = best;
        }
        listener.onNowPlayingChanged();
    }

    /**
     * Control the followed music app from LyricWave's own play/pause/seek buttons.
     * @param action "play", "pause", "next", "previous" or "seek"
     */
    void control(String action, long positionMs) {
        MediaController c = current;
        if (c == null) return;
        try {
            MediaController.TransportControls t = c.getTransportControls();
            switch (action) {
                case "play":
                    t.play();
                    break;
                case "pause":
                    t.pause();
                    break;
                case "next":
                    t.skipToNext();
                    break;
                case "previous":
                    t.skipToPrevious();
                    break;
                case "seek":
                    if (positionMs >= 0) t.seekTo(positionMs);
                    break;
                default:
                    break;
            }
        } catch (RuntimeException ignored) {
            // Session may have been destroyed between selection and button tap.
        }
    }

    /** What the followed app is playing right now. */
    static final class Snapshot {
        boolean active;
        boolean playing;
        String packageName = "";
        String title = "";
        String artist = "";
        String album = "";
        String artUri = "";
        long durationMs;
        /** -1 when the app doesn't report a position. */
        long positionMs = -1;
        float speed = 1f;
        @Nullable Bitmap art;
    }

    boolean isStarted() {
        return started;
    }

    /** Safe to call from any thread; a misbehaving media app must never crash LyricWave. */
    @NonNull
    Snapshot snapshot() {
        Snapshot out = new Snapshot();
        MediaController c = current;
        if (c == null) return out;
        try {
            MediaMetadata md = c.getMetadata();
            PlaybackState ps = c.getPlaybackState();
            out.packageName = String.valueOf(c.getPackageName());
            out.title = text(md, MediaMetadata.METADATA_KEY_TITLE);
            if (out.title.isEmpty()) out.title = text(md, MediaMetadata.METADATA_KEY_DISPLAY_TITLE);
            out.artist = text(md, MediaMetadata.METADATA_KEY_ARTIST);
            if (out.artist.isEmpty()) out.artist = text(md, MediaMetadata.METADATA_KEY_ALBUM_ARTIST);
            if (out.artist.isEmpty()) out.artist = text(md, MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE);
            out.album = text(md, MediaMetadata.METADATA_KEY_ALBUM);
            String artUri = text(md, MediaMetadata.METADATA_KEY_ALBUM_ART_URI);
            if (artUri.isEmpty()) artUri = text(md, MediaMetadata.METADATA_KEY_ART_URI);
            if (artUri.startsWith("https://") || artUri.startsWith("http://")) out.artUri = artUri;
            if (md != null) {
                out.durationMs = Math.max(0, md.getLong(MediaMetadata.METADATA_KEY_DURATION));
                out.art = md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
                if (out.art == null) out.art = md.getBitmap(MediaMetadata.METADATA_KEY_ART);
                if (out.art == null) out.art = md.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON);
            }
            out.playing = ps != null && ps.getState() == PlaybackState.STATE_PLAYING;
            if (ps != null && ps.getPosition() != PlaybackState.PLAYBACK_POSITION_UNKNOWN) {
                long position = ps.getPosition();
                long updated = ps.getLastPositionUpdateTime();
                out.speed = ps.getPlaybackSpeed() > 0 ? ps.getPlaybackSpeed() : 1f;
                if (out.playing && updated > 0) position += (long) ((SystemClock.elapsedRealtime() - updated) * out.speed);
                if (out.durationMs > 0) position = Math.min(position, out.durationMs);
                out.positionMs = Math.max(0, position);
            }
            out.active = !out.title.isEmpty();
        } catch (RuntimeException e) {
            out.active = false;
        }
        return out;
    }

    /** JSON snapshot of the current track for the web app. Safe to call from any thread. */
    String snapshotJson() {
        JSONObject out = new JSONObject();
        try {
            Snapshot s = snapshot();
            out.put("access", hasAccess());
            out.put("active", s.active);
            if (!s.active) return out.toString();
            out.put("package", s.packageName);
            out.put("title", s.title);
            out.put("artist", s.artist);
            out.put("album", s.album);
            out.put("artUri", s.artUri);
            out.put("hasArt", s.art != null);
            out.put("durationMs", s.durationMs);
            out.put("positionMs", s.positionMs);
            out.put("isPlaying", s.playing);
        } catch (JSONException e) {
            return "{\"access\":true,\"active\":false}";
        }
        return out.toString();
    }

    private static String text(@Nullable MediaMetadata md, String key) {
        if (md == null) return "";
        CharSequence v = md.getText(key);
        return v == null ? "" : v.toString().trim();
    }
}

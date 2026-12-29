package app.lyricwave.twa;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

/** The current lyric line in the notification shade and on the lock screen, with song buttons. Silent. */
final class LyricsNotifier {

    static final String CHANNEL_ID = "now_playing_lyrics";
    private static final int ID = 4720;
    private static final long KEEP_PAUSED_MS = 5 * 60_000;
    private static final int ART_PX = 256;

    private final Context app;
    private final NotificationManagerCompat manager;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable cancelPaused = this::cancel;
    private String shown = "";
    private String dismissedSong = "";
    private String artSong = "";
    private Bitmap art;
    private String currentSong = "";

    LyricsNotifier(Context app) {
        this.app = app;
        manager = NotificationManagerCompat.from(app);
    }

    /** The user swiped it away: stay quiet until the next song. */
    void dismissed() {
        dismissedSong = currentSong;
        shown = "";
    }

    void show(LiveLyrics.State s, boolean wanted) {
        if (!wanted || !s.active || !manager.areNotificationsEnabled()) {
            cancel();
            return;
        }
        currentSong = s.key();
        if (currentSong.equals(dismissedSong)) return;
        dismissedSong = "";
        handler.removeCallbacks(cancelPaused);
        if (!s.playing) handler.postDelayed(cancelPaused, KEEP_PAUSED_MS);
        boolean floatingLocked = LiveLyrics.get(app).isFloating() && LiveLyrics.get(app).floating().isLocked();
        String line = LiveLyrics.statusText(app, s);
        String now = currentSong + "\n" + line + "\n" + s.under() + "\n" + s.playing + floatingLocked + (s.art != null);
        if (now.equals(shown)) return;
        shown = now;

        NotificationManager nm = app.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, app.getString(R.string.channel_lyrics), NotificationManager.IMPORTANCE_LOW);
            ch.setDescription(app.getString(R.string.channel_lyrics_about));
            ch.setShowBadge(false);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        String song = s.title + (s.artist.isEmpty() ? "" : " · " + s.artist);
        String under = s.under().isEmpty() ? song : s.under();
        PendingIntent open = PendingIntent.getActivity(app, 20, MainActivity.launchIntent(app, null),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(app, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_lyrics)
                .setColor(0xFFC8F169)
                .setContentTitle(line)
                .setContentText(under)
                .setSubText(song)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(under))
                .setLargeIcon(artFor(s))
                .setContentIntent(open)
                .setDeleteIntent(LiveActionReceiver.intent(app, LiveActionReceiver.DISMISS))
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setShowWhen(false)
                .setOngoing(s.playing)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .addAction(R.drawable.ic_previous, app.getString(R.string.previous_song), LiveActionReceiver.intent(app, LiveActionReceiver.PREVIOUS))
                .addAction(s.playing ? R.drawable.ic_pause : R.drawable.ic_play,
                        app.getString(s.playing ? R.string.pause : R.string.play), LiveActionReceiver.intent(app, LiveActionReceiver.TOGGLE));
        // Three buttons fit; unlocking the floating window matters more than Next while it is locked
        if (floatingLocked) b.addAction(R.drawable.ic_lock, app.getString(R.string.float_unlock), LiveActionReceiver.intent(app, LiveActionReceiver.UNLOCK));
        else b.addAction(R.drawable.ic_next, app.getString(R.string.next_song), LiveActionReceiver.intent(app, LiveActionReceiver.NEXT));
        try {
            manager.notify(ID, b.build());
        } catch (SecurityException e) {
            shown = ""; // permission taken back
        }
    }

    private Bitmap artFor(LiveLyrics.State s) {
        if (s.art == null) return s.key().equals(artSong) ? art : null;
        if (!s.key().equals(artSong)) {
            artSong = s.key();
            art = scaled(s.art, ART_PX);
        }
        return art;
    }

    /** A small copy: full-size covers are too big to hand to the system on every line. */
    static Bitmap scaled(Bitmap in, int max) {
        try {
            float k = Math.min(1f, max / (float) Math.max(in.getWidth(), in.getHeight()));
            return Bitmap.createScaledBitmap(in, Math.max(1, Math.round(in.getWidth() * k)), Math.max(1, Math.round(in.getHeight() * k)), true);
        } catch (RuntimeException | OutOfMemoryError e) {
            return null; // the music app recycled it
        }
    }

    private void cancel() {
        handler.removeCallbacks(cancelPaused);
        if (shown.isEmpty()) return;
        shown = "";
        manager.cancel(ID);
    }
}

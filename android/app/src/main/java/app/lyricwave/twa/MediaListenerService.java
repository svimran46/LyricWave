package app.lyricwave.twa;

import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/**
 * Exists only so Android lets LyricWave see which media sessions are active
 * (MediaSessionManager.getActiveSessions requires an enabled notification listener).
 *
 * Privacy: notification contents are never read, stored or transmitted. The two notification
 * callbacks below deliberately do nothing. Song info comes from MediaController metadata in
 * {@link NowPlayingMonitor}, not from notifications.
 */
public class MediaListenerService extends NotificationListenerService {

    /** Android connects this after a reboot or an app update too, so lyrics come back by themselves. */
    @Override
    public void onListenerConnected() {
        LiveLyrics.get(this).refresh();
    }

    @Override
    public void onListenerDisconnected() {
        LiveLyrics live = LiveLyrics.get(this);
        if (!live.hasAccess()) live.stop();
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        // Intentionally ignored.
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        // Intentionally ignored.
    }
}

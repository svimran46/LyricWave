package app.lyricwave.twa;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Buttons on the lyrics notification and the widget. Not exported: only our own PendingIntents reach it. */
public class LiveActionReceiver extends BroadcastReceiver {

    static final String PREVIOUS = "app.lyricwave.twa.PREVIOUS";
    static final String TOGGLE = "app.lyricwave.twa.TOGGLE";
    static final String NEXT = "app.lyricwave.twa.NEXT";
    static final String UNLOCK = "app.lyricwave.twa.UNLOCK";
    static final String DISMISS = "app.lyricwave.twa.DISMISS";

    static PendingIntent intent(Context c, String action) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, LiveActionReceiver.class).setAction(action),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        LiveLyrics live = LiveLyrics.get(context);
        String action = String.valueOf(intent.getAction());
        switch (action) {
            case PREVIOUS:
                live.monitor().control("previous", -1);
                break;
            case NEXT:
                live.monitor().control("next", -1);
                break;
            case TOGGLE:
                live.monitor().control(live.state().playing ? "pause" : "play", -1);
                break;
            case UNLOCK:
                live.setFloating(true); // also unlocks
                break;
            case DISMISS:
                live.notifier().dismissed();
                break;
            default:
                break;
        }
    }
}

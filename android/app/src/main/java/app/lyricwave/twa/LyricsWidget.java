package app.lyricwave.twa;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.graphics.Bitmap;
import android.view.View;
import android.widget.RemoteViews;

/** Home screen widget: cover, song, the line being sung and the next one, with song buttons. */
public class LyricsWidget extends AppWidgetProvider {

    private static String shown = "";
    private static String artSong = "";
    private static Bitmap art;

    static boolean isPlaced(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        return m != null && m.getAppWidgetIds(new ComponentName(c, LyricsWidget.class)).length > 0;
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        shown = "";
        LiveLyrics live = LiveLyrics.get(context);
        live.refresh();
        show(context.getApplicationContext(), live.state());
    }

    @Override
    public void onDisabled(Context context) {
        LiveLyrics.get(context).refresh();
    }

    static void show(Context c, LiveLyrics.State s) {
        if (!isPlaced(c)) return;
        LiveLyrics live = LiveLyrics.get(c);
        String line = s.active ? LiveLyrics.statusText(c, s)
                : c.getString(live.hasAccess() ? R.string.widget_idle : R.string.widget_setup);
        String now = s.key() + "\n" + line + "\n" + s.under() + s.playing + s.active + (s.art != null);
        if (now.equals(shown)) return;
        shown = now;

        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_lyrics);
        v.setTextViewText(R.id.widget_line, line);
        v.setTextViewText(R.id.widget_next, s.under());
        v.setViewVisibility(R.id.widget_next, s.under().isEmpty() ? View.GONE : View.VISIBLE);
        v.setTextViewText(R.id.widget_song, s.active ? s.title + (s.artist.isEmpty() ? "" : " · " + s.artist) : "LyricWave");
        v.setViewVisibility(R.id.widget_buttons, s.active ? View.VISIBLE : View.GONE);
        if (s.art != null && !s.key().equals(artSong)) {
            artSong = s.key();
            art = LyricsNotifier.scaled(s.art, 160);
        }
        if (s.active && art != null && s.key().equals(artSong)) v.setImageViewBitmap(R.id.widget_art, art);
        else v.setImageViewResource(R.id.widget_art, R.drawable.widget_art_empty);
        v.setImageViewResource(R.id.widget_toggle, s.playing ? R.drawable.ic_pause : R.drawable.ic_play);
        v.setContentDescription(R.id.widget_toggle, c.getString(s.playing ? R.string.pause : R.string.play));
        v.setOnClickPendingIntent(R.id.widget_previous, LiveActionReceiver.intent(c, LiveActionReceiver.PREVIOUS));
        v.setOnClickPendingIntent(R.id.widget_toggle, LiveActionReceiver.intent(c, LiveActionReceiver.TOGGLE));
        v.setOnClickPendingIntent(R.id.widget_next_song, LiveActionReceiver.intent(c, LiveActionReceiver.NEXT));
        v.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(c, 21, MainActivity.launchIntent(c, null),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        try {
            AppWidgetManager.getInstance(c).updateAppWidget(new ComponentName(c, LyricsWidget.class), v);
        } catch (RuntimeException e) {
            shown = "";
        }
    }
}

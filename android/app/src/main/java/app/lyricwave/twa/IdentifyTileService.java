package app.lyricwave.twa;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.TileService;

/** Quick Settings button that opens LyricWave and starts listening for the song around you. */
public class IdentifyTileService extends TileService {

    @Override
    public void onClick() {
        super.onClick();
        if (isLocked()) unlockAndRun(() -> open(MainActivity.LAUNCH_IDENTIFY));
        else open(MainActivity.LAUNCH_IDENTIFY);
    }

    private void open(String action) {
        openApp(this, action);
    }

    @SuppressLint("StartActivityAndCollapseDeprecated")
    static void openApp(TileService tile, String action) {
        Intent intent = MainActivity.launchIntent(tile, action);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            tile.startActivityAndCollapse(PendingIntent.getActivity(tile, action.hashCode(), intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        } else {
            tile.startActivityAndCollapse(intent);
        }
    }
}

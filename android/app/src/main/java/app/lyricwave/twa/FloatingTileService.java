package app.lyricwave.twa;

import android.content.ComponentName;
import android.content.Context;
import android.provider.Settings;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/** Quick Settings switch for floating lyrics; also unlocks a locked window. */
public class FloatingTileService extends TileService {

    static void requestUpdate(Context c) {
        try {
            TileService.requestListeningState(c, new ComponentName(c, FloatingTileService.class));
        } catch (RuntimeException ignored) {
            // The tile hasn't been added.
        }
    }

    @Override
    public void onStartListening() {
        super.onStartListening();
        paint();
    }

    @Override
    public void onClick() {
        super.onClick();
        LiveLyrics live = LiveLyrics.get(this);
        if (!Settings.canDrawOverlays(this) || !live.hasAccess()) {
            Runnable setup = () -> IdentifyTileService.openApp(this, MainActivity.LAUNCH_FLOATING_SETUP);
            if (isLocked()) unlockAndRun(setup);
            else setup.run();
            return;
        }
        if (live.isFloating() && live.floating().isLocked()) live.setFloating(true); // unlock first
        else live.setFloating(!live.isFloating());
        paint();
    }

    private void paint() {
        Tile tile = getQsTile();
        if (tile == null) return;
        tile.setState(LiveLyrics.get(this).isFloating() ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        tile.updateTile();
    }
}

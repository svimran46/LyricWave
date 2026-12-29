package app.lyricwave.twa;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.hardware.input.InputManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Lyrics in a small window over other apps. Drag it anywhere; tap it for its buttons: smaller,
 * bigger, lock, open LyricWave, close. Locked, it lets touches through to the app underneath and is
 * unlocked from the notification or the Quick Settings tile. It hides while the music is paused.
 */
final class FloatingLyrics {

    private static final String KEY_X = "float_x";
    private static final String KEY_Y = "float_y";
    private static final String KEY_SIZE = "float_size";
    private static final String KEY_LOCKED = "float_locked";
    private static final int MIN_SP = 14;
    private static final int MAX_SP = 34;
    private static final long CONTROLS_MS = 5000;
    private static final long HIDE_PAUSED_MS = 4000;

    private final Context app;
    private final SharedPreferences prefs;
    private final Runnable onClose;
    private final WindowManager windows;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private LinearLayout root;
    private LinearLayout controls;
    private TextView lineView;
    private TextView nextView;
    private boolean hiding;
    private WindowManager.LayoutParams params;
    private final Runnable hideControls = () -> setControls(false);
    private final Runnable hidePaused = this::remove;

    FloatingLyrics(Context app, SharedPreferences prefs, Runnable onClose) {
        this.app = app;
        this.prefs = prefs;
        this.onClose = onClose;
        windows = (WindowManager) app.getSystemService(Context.WINDOW_SERVICE);
    }

    boolean isLocked() {
        return prefs.getBoolean(KEY_LOCKED, false);
    }

    void unlock() {
        setLocked(false);
    }

    void show(LiveLyrics.State s, boolean wanted) {
        if (!wanted || !s.active) {
            stopHiding();
            remove();
            return;
        }
        if (!s.playing) {
            // Leave it up for a moment so a quick pause, seek or song change doesn't make it blink
            if (root != null && !hiding) {
                hiding = true;
                handler.postDelayed(hidePaused, HIDE_PAUSED_MS);
            }
            return;
        }
        stopHiding();
        if (root == null && !add()) return;
        String text = LiveLyrics.statusText(app, s);
        if (!TextUtils.equals(lineView.getText(), text)) lineView.setText(text);
        String under = s.line.isEmpty() && s.status != LiveLyrics.FOUND
                ? s.title + (s.artist.isEmpty() ? "" : " · " + s.artist) : s.under();
        if (!TextUtils.equals(nextView.getText(), under)) nextView.setText(under);
        nextView.setVisibility(under.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void stopHiding() {
        hiding = false;
        handler.removeCallbacks(hidePaused);
    }

    private int dp(float v) {
        return Math.round(v * app.getResources().getDisplayMetrics().density);
    }

    private int size() {
        return Math.max(MIN_SP, Math.min(MAX_SP, prefs.getInt(KEY_SIZE, 17)));
    }

    private boolean add() {
        build();
        DisplayMetrics screen = app.getResources().getDisplayMetrics();
        params = new WindowManager.LayoutParams(
                Math.min(screen.widthPixels - dp(24), dp(480)),
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                0,
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.LEFT;
        params.setTitle("LyricWave floating lyrics");
        params.x = prefs.getInt(KEY_X, (screen.widthPixels - params.width) / 2);
        params.y = prefs.getInt(KEY_Y, dp(96));
        keepOnScreen();
        applyLock();
        try {
            windows.addView(root, params);
            return true;
        } catch (RuntimeException e) {
            root = null; // permission taken back between the check and now
            return false;
        }
    }

    private void remove() {
        handler.removeCallbacks(hideControls);
        if (root == null) return;
        View old = root;
        root = null;
        try {
            windows.removeViewImmediate(old);
        } catch (RuntimeException ignored) {
            // The system already removed it.
        }
    }

    private void applyLock() {
        params.flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED;
        params.alpha = 1f;
        if (!isLocked()) return;
        params.flags |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        // Android 12+ only lets touches through windows that are see-through enough
        params.alpha = 0.8f;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            InputManager input = (InputManager) app.getSystemService(Context.INPUT_SERVICE);
            if (input != null) params.alpha = Math.min(params.alpha, input.getMaximumObscuringOpacityForTouch());
        }
    }

    private void setLocked(boolean locked) {
        prefs.edit().putBoolean(KEY_LOCKED, locked).apply();
        if (root == null) return;
        if (locked) setControls(false);
        applyLock();
        relayout();
    }

    private void relayout() {
        if (root == null) return;
        try {
            windows.updateViewLayout(root, params);
        } catch (RuntimeException ignored) {
            // Removed meanwhile.
        }
    }

    private void keepOnScreen() {
        DisplayMetrics screen = app.getResources().getDisplayMetrics();
        int h = root != null && root.getHeight() > 0 ? root.getHeight() : dp(96);
        params.x = Math.max(0, Math.min(params.x, screen.widthPixels - params.width));
        params.y = Math.max(0, Math.min(params.y, screen.heightPixels - h));
    }

    private void setControls(boolean on) {
        handler.removeCallbacks(hideControls);
        if (root == null) return;
        controls.setVisibility(on ? View.VISIBLE : View.GONE);
        if (on) handler.postDelayed(hideControls, CONTROLS_MS);
    }

    private void resize(int step) {
        int sp = Math.max(MIN_SP, Math.min(MAX_SP, size() + step));
        prefs.edit().putInt(KEY_SIZE, sp).apply();
        lineView.setTextSize(sp);
        nextView.setTextSize(Math.max(13, sp * 0.68f));
        setControls(true);
    }

    @SuppressLint("ClickableViewAccessibility") // a tap goes through performClick()
    private void build() {
        root = new LinearLayout(app);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(16), dp(12), dp(16), dp(12));
        GradientDrawable box = new GradientDrawable();
        box.setColor(0xE6101218);
        box.setCornerRadius(dp(20));
        box.setStroke(dp(1), 0x33FFFFFF);
        root.setBackground(box);

        controls = new LinearLayout(app);
        controls.setOrientation(LinearLayout.HORIZONTAL);
        controls.setGravity(Gravity.CENTER_VERTICAL);
        controls.addView(button(R.drawable.ic_text_smaller, R.string.float_smaller, () -> resize(-2)));
        controls.addView(button(R.drawable.ic_text_bigger, R.string.float_bigger, () -> resize(2)));
        controls.addView(button(R.drawable.ic_lock, R.string.float_lock, () -> {
            setLocked(true);
            toast(R.string.float_locked_hint);
        }));
        controls.addView(button(R.drawable.ic_open, R.string.float_open, () -> app.startActivity(MainActivity.launchIntent(app, null))));
        View gap = new View(app);
        controls.addView(gap, new LinearLayout.LayoutParams(0, 1, 1f));
        controls.addView(button(R.drawable.ic_close, R.string.float_close, () -> {
            onClose.run();
            toast(R.string.float_closed_hint);
        }));
        controls.setVisibility(View.GONE);
        root.addView(controls);

        lineView = text(size(), Color.WHITE, Typeface.BOLD, 3);
        lineView.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_NONE);
        nextView = text(Math.max(13, size() * 0.68f), 0xFFB4B8C2, Typeface.NORMAL, 2);
        nextView.setPadding(0, dp(4), 0, 0);
        root.addView(lineView);
        root.addView(nextView);

        final int slop = ViewConfiguration.get(app).getScaledTouchSlop();
        root.setOnClickListener(v -> setControls(controls.getVisibility() != View.VISIBLE));
        root.setContentDescription(app.getString(R.string.float_name));
        root.setOnTouchListener(new View.OnTouchListener() {
            private float downX, downY;
            private int startX, startY;
            private boolean dragging;

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downX = e.getRawX();
                        downY = e.getRawY();
                        startX = params.x;
                        startY = params.y;
                        dragging = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
                        if (!dragging && Math.hypot(dx, dy) < slop) return true;
                        dragging = true;
                        params.x = startX + Math.round(dx);
                        params.y = startY + Math.round(dy);
                        keepOnScreen();
                        relayout();
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (dragging) prefs.edit().putInt(KEY_X, params.x).putInt(KEY_Y, params.y).apply();
                        else v.performClick();
                        return true;
                    default:
                        return true;
                }
            }
        });
    }

    private TextView text(float sp, int color, int style, int maxLines) {
        TextView t = new TextView(app);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setTypeface(Typeface.create("sans-serif", style));
        t.setMaxLines(maxLines);
        t.setEllipsize(TextUtils.TruncateAt.END);
        t.setGravity(Gravity.CENTER_HORIZONTAL);
        t.setLayoutParams(new LinearLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        return t;
    }

    private View button(int icon, int label, Runnable action) {
        ImageButton b = new ImageButton(app);
        b.setImageResource(icon);
        b.setImageTintList(ColorStateList.valueOf(Color.WHITE));
        b.setContentDescription(app.getString(label));
        GradientDrawable mask = new GradientDrawable();
        mask.setShape(GradientDrawable.OVAL);
        mask.setColor(Color.WHITE);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x40FFFFFF), null, mask));
        b.setLayoutParams(new LinearLayout.LayoutParams(dp(48), dp(48)));
        b.setOnClickListener(v -> action.run());
        return b;
    }

    private void toast(int text) {
        android.widget.Toast.makeText(app, text, android.widget.Toast.LENGTH_LONG).show();
    }
}

package app.lyricwave.twa;

import android.content.Context;

import androidx.annotation.NonNull;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Timed lyrics for the song playing while the page is not on screen. Order: lyrics the page showed
 * or this class found before (kept on the phone), LRCLIB, then LyricWave's own backup lookup.
 * Call from a background thread.
 */
final class LyricsRepository {

    static final class Result {
        final List<LyricsCore.Line> lines;
        /** The lookup itself failed (no internet): worth trying again. */
        final boolean failed;

        Result(List<LyricsCore.Line> lines, boolean failed) {
            this.lines = lines;
            this.failed = failed;
        }
    }

    private static final int MAX_BYTES = 1024 * 1024;
    private static final int MAX_FILES = 400;
    private static final String AGENT = "LyricWave Android (https://lyricwave.pages.dev)";
    private final File dir;

    LyricsRepository(Context context) {
        dir = new File(context.getFilesDir(), "lyrics");
    }

    @NonNull
    Result find(String title, String artist, String album, long durationMs, String key, String rawTitle, String rawArtist) {
        List<LyricsCore.Line> saved = LyricsCore.parseLrc(read(key));
        if (!saved.isEmpty()) return new Result(saved, false);
        boolean failed = false;
        String[] found = new String[1];
        for (int step = 0; step < 3 && found[0] == null; step++) {
            try {
                if (step == 0) found[0] = exact(title, artist, album, durationMs);
                else if (step == 1) found[0] = search(title, artist, durationMs);
                else found[0] = backup(title, artist, durationMs, rawTitle, rawArtist);
            } catch (IOException | JSONException e) {
                failed = true;
            }
        }
        List<LyricsCore.Line> lines = LyricsCore.parseLrc(found[0]);
        if (lines.isEmpty()) return new Result(Collections.emptyList(), failed);
        save(key, found[0]);
        return new Result(lines, false);
    }

    void savePlayingLyrics(String key, String lrc) {
        if (!LyricsCore.parseLrc(lrc).isEmpty()) save(key, lrc);
    }

    /** Lyrics the page is showing for this song, including ones the user timed or corrected. */
    void savePageLyrics(String title, String artist, String lrc) {
        if (!LyricsCore.parseLrc(lrc).isEmpty()) save(LyricsCore.cacheKey(title, artist), lrc);
    }

    void clear() {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private static String exact(String title, String artist, String album, long durationMs) throws IOException, JSONException {
        if (artist.isEmpty()) return null;
        String body = get("https://lrclib.net/api/get?track_name=" + enc(title) + "&artist_name=" + enc(artist)
                + (album == null || album.isEmpty() ? "" : "&album_name=" + enc(album))
                + (durationMs > 0 ? "&duration=" + Math.round(durationMs / 1000.0) : ""));
        return body == null ? null : synced(new JSONObject(body));
    }

    private static String search(String title, String artist, long durationMs) throws IOException, JSONException {
        String body = get("https://lrclib.net/api/search?track_name=" + enc(title) + "&artist_name=" + enc(artist));
        if (body == null) return null;
        JSONArray rows = new JSONArray(body);
        String best = null;
        double bestOff = Double.MAX_VALUE;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            String lrc = synced(row);
            if (lrc == null || !LyricsCore.sameSong(title, artist, row.optString("trackName"), row.optString("artistName"))) continue;
            double off = durationMs > 0 ? Math.abs(row.optDouble("duration", 0) - durationMs / 1000.0) : 0;
            if (off < bestOff) {
                bestOff = off;
                best = lrc;
            }
        }
        // A much longer or shorter recording has other timing: the wrong line is worse than none
        return bestOff <= 12 ? best : null;
    }

    private static String backup(String title, String artist, long durationMs, String rawTitle, String rawArtist) throws IOException, JSONException {
        String body = get("https://lyricwave.pages.dev/api/lyrics?title=" + enc(title) + "&artist=" + enc(artist.isEmpty() ? "Unknown Artist" : artist)
                + (durationMs > 0 ? "&duration=" + Math.round(durationMs / 1000.0) : "")
                // A video: the server takes its full title and channel apart, and asks LRCLIB with every likely name
                + (rawTitle.isEmpty() ? "" : "&lrclib=1&raw=" + enc(rawTitle) + "&by=" + enc(rawArtist)));
        if (body == null || !body.trim().startsWith("{")) return null;
        JSONObject o = new JSONObject(body);
        // Musixmatch's terms don't allow keeping or re-showing its lyrics here
        return "musixmatch".equals(o.optString("source")) ? null : synced(o);
    }

    private static String synced(JSONObject o) {
        String s = o.isNull("syncedLyrics") ? "" : o.optString("syncedLyrics", "");
        return s.trim().isEmpty() ? null : s;
    }

    private static String enc(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8");
        } catch (java.io.UnsupportedEncodingException e) {
            return "";
        }
    }

    /** Answer to a small JSON request. */
    static String post(String url, String json) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8_000);
        c.setReadTimeout(10_000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        try {
            c.getOutputStream().write(json.getBytes(StandardCharsets.UTF_8));
            if (c.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) {
                return new String(readAll(in, 6 * MAX_BYTES), StandardCharsets.UTF_8);
            }
        } finally {
            c.disconnect();
        }
    }

    /** Response text, or null for 404. */
    static String get(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10_000);
        c.setReadTimeout(15_000);
        c.setRequestProperty("User-Agent", AGENT);
        try {
            int code = c.getResponseCode();
            if (code == HttpURLConnection.HTTP_NOT_FOUND) return null;
            if (code != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + code);
            try (InputStream in = c.getInputStream()) {
                return new String(readAll(in), StandardCharsets.UTF_8);
            }
        } finally {
            c.disconnect();
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        return readAll(in, MAX_BYTES);
    }

    private static byte[] readAll(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
            if (out.size() + n > max) throw new IOException("response too large");
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    private File fileFor(String key) {
        return new File(dir, WebUpdateCore.sha256Hex(key.getBytes(StandardCharsets.UTF_8)).substring(0, 40) + ".lrc");
    }

    private synchronized String read(String key) {
        File f = fileFor(key);
        if (!f.isFile()) return "";
        try (InputStream in = new FileInputStream(f)) {
            //noinspection ResultOfMethodCallIgnored
            f.setLastModified(System.currentTimeMillis());
            return new String(readAll(in), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return "";
        }
    }

    private synchronized void save(String key, String lrc) {
        if (lrc.length() > MAX_BYTES / 4 || (!dir.isDirectory() && !dir.mkdirs())) return;
        try (FileOutputStream out = new FileOutputStream(fileFor(key))) {
            out.write(lrc.getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            return; // storage full: lyrics still show this time
        }
        File[] files = dir.listFiles();
        if (files == null || files.length <= MAX_FILES) return;
        Arrays.sort(files, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (int i = 0; i < files.length - MAX_FILES; i++) {
            //noinspection ResultOfMethodCallIgnored
            files[i].delete();
        }
    }
}

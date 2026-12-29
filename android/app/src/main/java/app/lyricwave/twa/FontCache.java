package app.lyricwave.twa;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;

/**
 * Keeps the page's web fonts on the phone after the first download, so text looks the same offline
 * and the fonts are never downloaded twice. Runs on WebView's network threads.
 */
final class FontCache {

    private static final int MAX_BYTES = 2 * 1024 * 1024;
    private final File dir;
    private final String userAgent;

    FontCache(Context c, String userAgent) {
        dir = new File(c.getFilesDir(), "fonts");
        this.userAgent = userAgent;
    }

    static boolean isFont(Uri uri) {
        String h = uri.getHost();
        return "https".equals(uri.getScheme()) && ("api.fontshare.com".equals(h) || "cdn.fontshare.com".equals(h)
                || "fonts.googleapis.com".equals(h) || "fonts.gstatic.com".equals(h));
    }

    /** Null when offline and never downloaded: the page then uses the phone's own font. */
    WebResourceResponse get(Uri uri) {
        String url = uri.toString();
        String host = String.valueOf(uri.getHost());
        String mime = host.startsWith("api.") || host.equals("fonts.googleapis.com") ? "text/css"
                : url.contains(".woff2") ? "font/woff2" : url.contains(".woff") ? "font/woff" : "font/ttf";
        File f = new File(dir, WebUpdateCore.sha256Hex(url.getBytes(java.nio.charset.StandardCharsets.UTF_8)).substring(0, 40));
        try {
            if (!f.isFile()) download(url, f);
            return new WebResourceResponse(mime, mime.equals("text/css") ? "utf-8" : null, 200, "OK",
                    Collections.singletonMap("Access-Control-Allow-Origin", "*"), new FileInputStream(f));
        } catch (IOException e) {
            return new WebResourceResponse(mime, null, 504, "Offline", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }
    }

    private void download(String url, File dest) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) throw new IOException("no folder");
        File part = File.createTempFile("font", ".part", dir);
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8_000);
        c.setReadTimeout(12_000);
        c.setRequestProperty("User-Agent", userAgent); // the font services answer with the best format for it
        try {
            if (c.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + c.getResponseCode());
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[8192];
                int n, total = 0;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > MAX_BYTES) throw new IOException("too large");
                    out.write(buf, 0, n);
                }
            }
            if (!part.renameTo(dest)) throw new IOException("rename failed");
        } finally {
            c.disconnect();
            //noinspection ResultOfMethodCallIgnored
            part.delete();
        }
    }
}

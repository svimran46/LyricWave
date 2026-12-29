package app.lyricwave.twa;

import android.icu.text.Transliterator;
import android.os.Build;

import java.util.ArrayList;
import java.util.List;

/**
 * English letters for lyrics found while the page is closed, using Android's own converter.
 * Lines the page already converted (translate.js) keep the page's spelling.
 */
final class Romanizer {
    private Romanizer() {
    }

    static List<LyricsCore.Line> fill(List<LyricsCore.Line> lines) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return lines;
        boolean any = false;
        boolean japanese = false;
        for (LyricsCore.Line l : lines) {
            any |= l.roman.isEmpty() && LyricsCore.needsRoman(l.text);
            japanese |= l.text.matches(".*[\\u3040-\\u30ff].*");
        }
        // Android would read Japanese kanji as Chinese: no English letters beat wrong ones
        if (!any || japanese) return lines;
        try {
            Transliterator t = Transliterator.getInstance("Any-Latin; Latin-ASCII");
            List<LyricsCore.Line> out = new ArrayList<>(lines.size());
            for (LyricsCore.Line l : lines) {
                boolean convert = l.roman.isEmpty() && LyricsCore.needsRoman(l.text);
                out.add(convert ? new LyricsCore.Line(l.ms, l.text, t.transliterate(l.text)) : l);
            }
            return out;
        } catch (RuntimeException e) {
            return lines;
        }
    }
}

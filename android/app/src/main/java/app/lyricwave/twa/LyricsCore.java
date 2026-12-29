package app.lyricwave.twa;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lyric text and song-name rules used outside the web page (floating lyrics, notification, widget).
 * Plain Java on purpose: android/tests/LyricsCoreTest.java runs it without a phone.
 * The name rules mirror cleanNowPlayingMetadata (phone-source.js) and plainTitle (song-match.js).
 */
final class LyricsCore {

    static final class Line {
        final long ms;
        final String text;
        /** The same words in English letters, or "" when the line is already in them. */
        final String roman;

        Line(long ms, String text) {
            this(ms, text, "");
        }

        Line(long ms, String text, String roman) {
            this.ms = ms;
            this.text = text;
            this.roman = roman;
        }
    }

    private static final Pattern STAMP = Pattern.compile("\\[(\\d{1,3}):(\\d{2})(?:[.:](\\d{1,3}))?]");
    private static final Pattern OFFSET = Pattern.compile("^\\[offset:\\s*([+-]?\\d{1,7})\\s*]", Pattern.CASE_INSENSITIVE);
    private static final Pattern WORD_TAG = Pattern.compile("<\\d{1,3}:\\d{2}(?:[.:]\\d{1,3})?>");
    private static final Pattern NOISE_BRACKET = Pattern.compile("\\s*[(\\[][^)\\]]*(?:official|video|audio|lyrics?|visuali[sz]er|\\bmv\\b|\\bhd\\b|\\b4k\\b|\\bhq\\b|slowed|sped[\\s-]*up|reverb|nightcore|remaster(?:ed)?|feat\\.?|ft\\.?)[^)\\]]*[)\\]]",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern NOISE_TAIL = Pattern.compile("\\s+(?:slowed(?:\\s*(?:\\+|and|&)?\\s*reverb(?:ed)?)?|sped[\\s-]*up|nightcore|lyric(?:s|al)?(?:\\s+(?:video|song))*|official\\s+(?:music\\s+)?(?:video|audio)|-\\s*(?:\\d{4}\\s+)?remaster(?:ed)?(?:\\s+\\d{4})?)$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern NOISE_HEAD = Pattern.compile("^(?:full\\s+)?(?:official\\s+)?lyric(?:al|s)?(?:\\s+(?:video|song))*\\s*[:|]\\s*", Pattern.CASE_INSENSITIVE);
    private static final Pattern DASH = Pattern.compile("\\s[-–—]\\s");
    private static final Pattern VIDEO_APP = Pattern.compile("com\\.google\\.android\\.youtube|chrome|firefox|brave|emmx|opera|sbrowser|vivaldi", Pattern.CASE_INSENSITIVE);
    private static final Pattern URL = Pattern.compile("https?://\\S+", Pattern.CASE_INSENSITIVE);

    private LyricsCore() {
    }

    /** Between the English letters and the original in lines the page sends (toLrc in android-app.js). */
    static final char ROMAN_END = '\u001f';

    /** Timed lines in order. Empty lines are kept: they mark an instrumental gap. */
    static List<Line> parseLrc(String lrc) {
        List<Line> out = new ArrayList<>();
        if (lrc == null) return out;
        long offset = 0;
        for (String raw : lrc.split("\n")) {
            String line = raw.trim();
            Matcher o = OFFSET.matcher(line);
            if (o.find()) {
                offset = Long.parseLong(o.group(1).replace("+", ""));
                continue;
            }
            Matcher m = STAMP.matcher(line);
            List<Long> times = new ArrayList<>();
            while (m.find()) {
                long ms = Long.parseLong(m.group(1)) * 60_000 + Long.parseLong(m.group(2)) * 1000;
                String f = m.group(3);
                if (f != null) ms += Long.parseLong((f + "00").substring(0, 3));
                times.add(ms);
            }
            if (times.isEmpty()) continue;
            String text = WORD_TAG.matcher(STAMP.matcher(line).replaceAll("")).replaceAll("").replaceAll("\\s+", " ").trim();
            int cut = text.indexOf(ROMAN_END);
            String roman = cut < 0 ? "" : text.substring(0, cut).trim();
            text = text.substring(cut + 1).trim();
            for (long t : times) out.add(new Line(Math.max(0, t + offset), text, roman));
        }
        Collections.sort(out, (a, b) -> Long.compare(a.ms, b.ms));
        return out;
    }

    /** Index of the newest line that has started, or -1 before the first one. */
    static int indexAt(List<Line> lines, long ms) {
        int lo = 0, hi = lines.size() - 1, found = -1;
        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            if (lines.get(mid).ms <= ms) {
                found = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return found;
    }

    /** The next line with words after index i, or "". */
    static String nextText(List<Line> lines, int i, boolean roman) {
        for (int k = i + 1; k < lines.size(); k++) if (!lines.get(k).text.isEmpty()) return top(lines.get(k), roman);
        return "";
    }

    /** What is shown first: English letters when they are on and there are any. */
    static String top(Line l, boolean roman) {
        return roman && !l.roman.isEmpty() ? l.roman : l.text;
    }

    private static final Pattern OTHER_LETTERS = Pattern.compile("[\\p{L}&&[^\\p{IsLatin}]]");

    static boolean needsRoman(String text) {
        return OTHER_LETTERS.matcher(text).find();
    }

    /** {clean title, artist, title with its "(Slowed)" style marks} from what a music or video app reports. */
    static String[] cleanNames(String title, String artist, String pkg) {
        String t = title == null ? "" : title.trim();
        String a = artist == null ? "" : artist.trim();
        if (a.isEmpty() || VIDEO_APP.matcher(pkg == null ? "" : pkg).find()) {
            Matcher m = DASH.matcher(t);
            if (m.find()) {
                String left = t.substring(0, m.start()).trim(), right = t.substring(m.end()).trim();
                if (!left.isEmpty() && !right.isEmpty()) {
                    a = left;
                    t = right;
                }
            }
        }
        a = a.replaceAll("(?i)\\s*-\\s*Topic$", "").replaceAll("VEVO$", "").trim();
        return new String[]{plainTitle(t), a, t};
    }

    static boolean isVideoApp(String pkg) {
        return pkg != null && VIDEO_APP.matcher(pkg).find();
    }

    static String plainTitle(String title) {
        String raw = title == null ? "" : title.trim();
        String t = NOISE_BRACKET.matcher(NOISE_HEAD.matcher(raw).replaceAll("")).replaceAll(" ").replaceAll("\\s*[|•].*$", "").replaceAll("(?i)\\s+(?:feat\\.?|ft\\.?|featuring)\\s.*$", "").trim();
        t = NOISE_TAIL.matcher(t).replaceAll("").replaceAll("\\s+", " ").trim();
        return t.isEmpty() ? raw : t;
    }

    /** Lower-case words only, in any script: "Beyoncé & JAY-Z" -> "beyonce jay z". */
    static String words(String s) {
        String n = java.text.Normalizer.normalize(s == null ? "" : s, java.text.Normalizer.Form.NFKD);
        // Only Latin/Greek/Cyrillic accents go; vowel signs of Indic scripts are part of the word
        n = n.replaceAll("[\\u0300-\\u036f]", "").toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{M}\\p{N}]+", " ").trim();
        return java.text.Normalizer.normalize(n, java.text.Normalizer.Form.NFC);
    }

    private static final Pattern SPEED_EDIT = Pattern.compile("\\b(?:slowed|sped[\\s-]*up|nightcore)\\b", Pattern.CASE_INSENSITIVE);

    /** One key per song; slowed and sped-up versions get their own, because their lines come at other times. */
    static String cacheKey(String title, String artist) {
        String a = artist == null ? "" : artist.split("(?i)\\s*(?:,|&|;|/|\\bfeat\\.?\\b|\\bft\\.?\\b|\\bx\\b)\\s*")[0];
        return words(plainTitle(title)) + "|" + words(a) + (title != null && SPEED_EDIT.matcher(title).find() ? "|edit" : "");
    }

    /** True when a search result is the wanted song: same title words and an artist in common. */
    static boolean sameSong(String title, String artist, String rowTitle, String rowArtist) {
        String t = words(plainTitle(title)), rt = words(plainTitle(rowTitle));
        String a = words(artist), ra = words(rowArtist);
        if (t.isEmpty() || !t.equals(rt)) return false;
        if (a.isEmpty() || ra.isEmpty()) return a.equals(ra);
        if ((" " + a + " ").contains(" " + ra + " ") || (" " + ra + " ").contains(" " + a + " ")) return true;
        String first = cacheKey("x", artist).substring(2);
        return !first.isEmpty() && (" " + ra + " ").contains(" " + first + " ");
    }

    /** First web address in shared text, or "". */
    static String sharedUrl(String text) {
        Matcher m = URL.matcher(text == null ? "" : text);
        return m.find() ? m.group().replaceAll("[)\\].,!\"']+$", "") : "";
    }

    /** What to search for in shared text without a known link: quotes and share phrases removed. */
    static String sharedQuery(String text) {
        String s = URL.matcher(text == null ? "" : text).replaceAll(" ").replaceAll("\\s+", " ").trim();
        s = s.replaceAll("(?i)^(?:i(?:'|’)m listening to|listen to|check out|here(?:'|’)s a song for you(?:\\.\\.\\.|…)?|i used shazam to discover)\\s*", "");
        s = s.replaceAll("(?i)\\s+on (?:spotify|youtube(?: music)?|apple music|deezer|tidal|soundcloud)\\W*$", "").replaceAll("[\"“”]", "").trim();
        return s.length() > 120 ? s.substring(0, 120).trim() : s;
    }

    /** oEmbed address for a link the app understands (title without a login), or "". */
    static String oembedFor(String url) {
        String enc;
        try {
            enc = java.net.URLEncoder.encode(url, "UTF-8");
        } catch (java.io.UnsupportedEncodingException e) {
            return "";
        }
        Matcher m = Pattern.compile("^https://([^/?#]+)/", Pattern.CASE_INSENSITIVE).matcher(url);
        if (!m.find()) return "";
        String host = m.group(1).toLowerCase(Locale.ROOT);
        if (host.equals("open.spotify.com") || host.equals("spotify.link")) return "https://open.spotify.com/oembed?url=" + enc;
        if (host.equals("youtu.be") || host.equals("youtube.com") || host.endsWith(".youtube.com")) return "https://www.youtube.com/oembed?format=json&url=" + enc;
        return "";
    }
}

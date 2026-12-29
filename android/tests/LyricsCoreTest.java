package app.lyricwave.twa;

/** Plain-Java test of LyricsCore: run by test-android-native.js, needs no Android or download. */
public class LyricsCoreTest {
    static int failed = 0, passed = 0;

    static void eq(Object got, Object want, String what) {
        if (String.valueOf(got).equals(String.valueOf(want))) { passed++; return; }
        failed++;
        System.out.println("FAIL " + what + ": got <" + got + "> want <" + want + ">");
    }

    public static void main(String[] a) {
        java.util.List<LyricsCore.Line> l = LyricsCore.parseLrc("[ar:X]\r\n[00:10.50]Second\r\n[00:01.2][01:00.000]Twice\n[00:05.00]\n[00:12.34]<00:12.34>Word <00:12.90>tags\nno time");
        eq(l.size(), 5, "line count");
        eq(l.get(0).ms + l.get(0).text, "1200Twice", "one-digit fraction, sorted");
        eq(l.get(1).text, "", "gap kept");
        eq(l.get(3).text, "Word tags", "word tags removed");
        eq(l.get(4).ms, 60000, "repeated line");
        eq(LyricsCore.indexAt(l, 0), -1, "before the first line");
        eq(LyricsCore.indexAt(l, 1200), 0, "exactly on a line");
        eq(LyricsCore.indexAt(l, 999999), 4, "after the last line");
        eq(LyricsCore.nextText(l, 0, true), "Second", "next skips gaps");
        eq(LyricsCore.nextText(l, 4, true), "", "no next at the end");
        java.util.List<LyricsCore.Line> two = LyricsCore.parseLrc("[00:01.00]mon chay\u001fমন চায়\n[00:02.00]Plain");
        eq(LyricsCore.top(two.get(0), true) + "/" + two.get(0).text, "mon chay/মন চায়", "English letters first, original kept");
        eq(LyricsCore.top(two.get(0), false), "মন চায়", "original only when switched off");
        eq(LyricsCore.top(two.get(1), true), "Plain", "Latin lines are untouched");
        eq(String.valueOf(LyricsCore.needsRoman("মন") && !LyricsCore.needsRoman("Où es-tu? 12")), "true", "only other scripts need English letters");
        eq(LyricsCore.plainTitle("LYRICAL: Guzarish | Ghajini | Asin"), "Guzarish", "lyrical video titles are shortened");
        eq(LyricsCore.parseLrc(null).size(), 0, "no lyrics");

        String[] n = LyricsCore.cleanNames("Coldplay - Yellow (Official Video)", "ColdplayVEVO", "com.google.android.youtube");
        eq(n[0] + "/" + n[1], "Yellow/Coldplay", "YouTube title");
        n = LyricsCore.cleanNames("Pasoori (Slowed + Reverb)", "Ali Sethi - Topic", "com.google.android.apps.youtube.music");
        eq(n[0] + "/" + n[1], "Pasoori/Ali Sethi", "Topic channel and speed mark");
        eq(LyricsCore.cleanNames("Anti-Hero", "Taylor Swift", "com.spotify.music")[0], "Anti-Hero", "hyphen in a title");
        eq(LyricsCore.cleanNames(null, null, null)[0], "", "nothing playing");
        eq(LyricsCore.plainTitle("(Official Video)"), "(Official Video)", "never empties a title");

        eq(LyricsCore.words("Beyoncé & JAY-Z"), "beyonce jay z", "accents and signs");
        eq(LyricsCore.words("आमि তোমার"), "आमि তোমার", "Indic vowel signs stay");
        eq(LyricsCore.cacheKey("Yellow (Remastered 2020)", "Coldplay, X"), LyricsCore.cacheKey("yellow", "Coldplay"), "one key per song");
        eq(LyricsCore.cacheKey("Yellow (Slowed)", "Coldplay").equals(LyricsCore.cacheKey("Yellow", "Coldplay")), false, "slowed has its own key");
        eq(LyricsCore.sameSong("Yellow", "Coldplay", "Yellow", "Coldplay & Guest"), true, "same song");
        eq(LyricsCore.sameSong("Yellow", "Coldplay", "Yellow", "Other Band"), false, "other artist");
        eq(LyricsCore.sameSong("Yellow", "Coldplay", "Yellow Submarine", "Coldplay"), false, "other title");

        eq(LyricsCore.sharedUrl("Listen: https://open.spotify.com/track/abc?si=1."), "https://open.spotify.com/track/abc?si=1", "shared link");
        eq(LyricsCore.sharedQuery("Check out “Yellow” by Coldplay on Spotify! https://spoti.fi/x"), "Yellow by Coldplay", "shared words");
        eq(LyricsCore.oembedFor("https://youtu.be/abc").startsWith("https://www.youtube.com/oembed"), true, "YouTube link");
        eq(LyricsCore.oembedFor("https://evil.example/?https://youtu.be/"), "", "unknown host");
        eq(LyricsCore.oembedFor("http://open.spotify.com/x"), "", "plain http");

        System.out.println(passed + " passed, " + failed + " failed");
        if (failed > 0) System.exit(1);
    }
}

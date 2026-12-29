/** Unit tests: name guessing, backup lyrics, slowed / sped-up edits, recognition fallbacks. */
import { songGuesses, songFit, plainTitle, isSpeedEdit, uploadNames } from './song-match.js';
import { lyricsInDescription, fromYoutube } from './youtube-lyrics.js';
import { cleanNowPlayingMetadata } from './phone-source.js';
import { toLrc } from './android-app.js';
import { fetchLyrics, fitToEditSpeed } from './lyrics.js';
import { cleanNeteaseLrc, onRequestGet } from './functions/api/lyrics.js';
import { MicSource, computeTrackPosition } from './mic.js';
import { UnifiedSyncEngine } from './engine.js';

let passed = 0; let failed = 0;
const assert = (ok, msg) => { if (ok) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.error(`  ✗ FAIL: ${msg}`); } };
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
const has = (track, title, artist) => songGuesses(track).some((g) => g.title === title && g.artist === artist);
const realFetch = globalThis.fetch;

// Names
assert(plainTitle('Coldplay - Yellow (Official Video)') === 'Coldplay - Yellow', 'Upload noise removed, song name kept');
assert(plainTitle('Let Me Down Slowly - Sped Up') === 'Let Me Down Slowly', '"- Sped Up" removed');
assert(plainTitle('Bohemian Rhapsody - Remastered 2011') === 'Bohemian Rhapsody', '"- Remastered 2011" removed');
assert(plainTitle('Live Forever') === 'Live Forever' && plainTitle('Video Games') === 'Video Games', 'Real titles with those words stay');
assert(plainTitle('(Lyrics)') === '(Lyrics)', 'Never empties a title');
assert(has({ title: 'MITRAZ [Slowed & Reverb]', artist: 'Gulaab' }, 'Gulaab', 'MITRAZ'), 'Swapped title and artist are tried');
assert(songGuesses({ title: 'Arijit Singh - Channa Mereya (Lyrics)', artist: 'T-Series' })[0].title === 'Channa Mereya', '"Artist - Title" uploads are taken apart');
assert(has({ title: 'Pasoori', artist: 'Ali Sethi x Shae Gill' }, 'Pasoori', 'Shae Gill'), 'Each credited artist is tried');
assert(isSpeedEdit('Pasoori (Slowed + Reverb)') && !isSpeedEdit('Slow Dancing'), 'Speed edits detected');

const g = { title: 'Gulaab', artist: 'MITRAZ' };
assert(songFit(g, { title: 'mitraz - gulaab', artist: 'mitraz' }) === 0, 'Artist prefix in the title is an exact fit');
assert(songFit(g, { title: 'Gulaab', artist: 'Dilpreet Dhillon' }) === -1, 'Another artist is rejected');
assert(songFit({ title: '夜に駆ける', artist: 'YOASOBI' }, { title: '夜に駆ける(inst)', artist: 'YOASOBI' }) === -1, 'Instrumental versions are rejected');
assert(songFit({ title: 'Hello', artist: 'Adele' }, { title: 'A Different Song', artist: 'Adele' }) === -1, 'Same artist, other song is rejected');

// Titles of real lyrical videos
const up = (t, by = 'T-Series') => uploadNames(t, by);
assert(up('LYRICAL: Main Agar Kahoon | Om Shanti Om | Shahrukh Khan,Deepika Padukone | Sonu Nigam,Shreya Ghosal').titles[0] === 'Main Agar Kahoon', 'Lyrical video: song name');
assert(up('Lyrical: Tum Hi Aana | Marjaavaan | Riteish D |Jubin Nautiyal,Payal Dev').people.includes('Jubin Nautiyal'), 'Lyrical video: singers');
assert(up('Arijit Singh | Saanson Ko - Lyrical Video | Mannara', 'Sony Music India').titles[0] === 'Saanson Ko', 'The part marked as lyric video is the song');
assert(up('Samjhawan (Lyrics) - Arijit Singh & Shreya Ghoshal', 'Samjhawan Fans').titles[0] === 'Samjhawan', '"Song (Lyrics) - Artist"');
assert(up('Bruno Mars - Just The Way You Are (Lyrics)', 'Airwave').titles[0] === 'Just The Way You Are', '"Artist - Song (Lyrics)"');
assert(up('Tumi Ele || তুমি এলে || Hridoy Khan', 'G Series').titles.includes('তুমি এলে'), 'The name in the other script is tried too');
assert(up('Lana Del Rey - Video Games', 'LanaDelReyVEVO').titles[0] === 'Video Games', 'Real names with "video" stay');
const lyrical = { title: 'Guzarish', artist: 'T-Series', uploadTitle: 'LYRICAL: Guzarish | Ghajini | Javed Ali | T-Series', uploader: 'T-Series' };
assert(songFit(songGuesses(lyrical)[0], { title: 'Guzarish', artist: 'Javed Ali, A.R. Rahman' }) === 0, 'Any credited person confirms the song');
assert(songFit(songGuesses(lyrical)[0], { title: 'Guzarish', artist: 'Someone Else' }) === -1, 'A stranger does not');
const shown = cleanNowPlayingMetadata({ title: 'Meghomilon (মেঘ মিলন) - Tanjib Sarowar | Lyrics Video', artist: 'LYRICS FORMATION', package: 'com.google.android.youtube' });
assert(shown.title && !/Lyrics/.test(shown.title), 'Shown title has no upload noise');

const words8 = ['one line here', 'two line here', 'three line here', 'four line here', 'five line here', 'six line here', 'seven line here', 'eight line here'];
assert(lyricsInDescription(`Buy it: https://x.y\n\n🎤 Lyrics: A - B\nSinger: C\n${words8.join('\n')}\n\nFollow us\nhttps://z`) === words8.join('\n'), 'Lyrics are taken from a description');
assert(lyricsInDescription(`Great song, no words.\nSinger: A\nLabel: B`) === '', 'A description without lyrics gives nothing');
assert(toLrc({ status: 'synced', syncedLines: [{ timeMs: 1000, text: 'মন' }, { timeMs: 2000, text: 'Hi' }] }, ['mon']) === '[00:01.000]mon\u001fমন\n[00:02.000]Hi', 'Phone gets English letters first, then the original');

// NetEase text
const lrc = '[00:00.00] 作词 : Chris Martin\n[00:01.00] Produced by: X\n[00:33.79]Look at the stars\n[00:36.78]Look how they shine\n[00:42.07]And everything you do\n[00:45.00]Note: keep this';
assert(cleanNeteaseLrc(lrc).startsWith('[00:33.79]') && cleanNeteaseLrc(lrc).includes('Note: keep'), 'Credit lines dropped, sung lines kept');
assert(cleanNeteaseLrc('[00:00.00]纯音乐，请欣赏') === null, 'Placeholder text is not lyrics');

// YouTube source, inside the backup endpoint
const timed = Array.from({ length: 6 }, (_, i) => ({ lyricLine: `Sung line ${i}`, cueRange: { startTimeMilliseconds: String(1000 + i * 65000) } }));
globalThis.fetch = async (u, o) => {
  const s = String(u); const b = o?.body ? JSON.parse(o.body) : {};
  if (s.includes('www.youtube.com/youtubei/v1/search')) return reply({ x: [{ videoRenderer: { videoId: 'vid', title: { runs: [{ text: 'LYRICAL: Guzarish | Javed Ali' }] }, ownerText: { runs: [{ text: 'T-Series' }] }, lengthText: { simpleText: '5:48' } } }] });
  if (s.includes('music.youtube.com/youtubei/v1/next')) return reply({ a: { browseId: 'MPLYabc' } });
  if (s.includes('/browse') && b.context.client.clientName === 'ANDROID_MUSIC') return reply({ q: { timedLyricsData: timed } });
  return s.includes('youtube.com') ? reply({}) : reply({}, 404);
};
const yt = await (await onRequestGet({ request: new Request(`https://x.test/api/lyrics?${new URLSearchParams({ title: 'Guzarish', artist: 'T-Series', duration: '348', raw: 'LYRICAL: Guzarish | Javed Ali', by: 'T-Series' })}`) })).json();
assert(yt.source === 'youtube-music' && yt.syncedLyrics.includes('[01:06.00]Sung line 1'), 'Timed YouTube lyrics of the playing video');

let ytAsked = 0;
await fromYoutube({ raw: 'A - B', guesses: [{ title: 'B', artist: 'A' }] }, async () => { ytAsked++; throw new Error('429'); }).catch(() => {});
assert(ytAsked === 1, 'YouTube is not asked again after it refuses');

// Backup endpoint
const songs = (artist) => ({ result: { songs: [{ id: 5, name: 'Yellow', duration: 267000, artists: [{ name: artist }] }] } });
let artistName = 'Coldplay';
globalThis.fetch = async (u) => (String(u).includes('search/get') ? reply(songs(artistName)) : String(u).includes('song/lyric') ? reply({ lrc: { lyric: lrc } }) : reply({}, 404));
const call = async (q) => (await onRequestGet({ request: new Request(`https://x.test/api/lyrics?${q}`) }));
let r = await (await call('title=Yellow&artist=Coldplay')).json();
assert(r.source === 'netease' && r.syncedLyrics.includes('Look at the stars'), 'Backup returns synced lyrics');
artistName = 'Somebody Else';
r = await (await call('title=Yellow&artist=Coldplay')).json();
assert(r.source === null, "Backup never returns another artist's song");
assert((await call('title=Yellow')).status === 400, 'Artist is required');
globalThis.fetch = async () => reply({}, 500);
const down = await call('title=Yellow&artist=Coldplay');
assert(down.status === 200 && down.headers.get('cache-control') === 'no-store', 'A failing source is not remembered as a miss');

// Musixmatch (only with a key)
const mxm = (over = {}) => async (u) => {
  const s = String(u); asked.push(s);
  const body = (b, code = 200) => reply({ message: { header: { status_code: code }, body: b } });
  if (s.includes('matcher.track.get')) return body({ track: { commontrack_id: 9, track_name: 'Yellow', artist_name: 'Coldplay', track_length: 267, has_lyrics: 1, has_subtitles: 1, restricted: 0, ...over.track } });
  if (s.includes('track.subtitle.get')) return over.noSync ? body([], 403) : body({ subtitle: { subtitle_body: '[00:33.79] Look at the stars', lyrics_copyright: 'Writer(s): A\nCopyright: B', pixel_tracking_url: 'https://tracking.musixmatch.com/p', ...over.sub } });
  if (s.includes('track.lyrics.get')) return body({ lyrics: { lyrics_body: over.text || 'whole song', lyrics_copyright: 'C', backlink_url: 'https://www.musixmatch.com/lyrics/x' } });
  return reply({}, 404);
};
let asked = [];
const callKey = async (country = 'BD') => { asked = []; return onRequestGet({ request: new Request('https://x.test/api/lyrics?title=Yellow&artist=Coldplay', { headers: { 'CF-IPCountry': country } }), env: { MUSIXMATCH_API_KEY: 'k' } }); };
globalThis.fetch = mxm();
let res = await callKey(); r = await res.json();
assert(r.source === 'musixmatch' && r.syncedLyrics && r.copyright && res.headers.get('cache-control') === 'no-store' && !JSON.stringify(r).includes('apikey'), 'Musixmatch comes first with a key, uncached, key not exposed');
globalThis.fetch = mxm({ sub: { region_restriction: { allowed: ['US'], blocked: [] } }, noSync: false, text: 'x ******* This Lyrics is NOT for Commercial use *******' });
r = await (await callKey('BD')).json();
assert(r.source === null, 'Country limits respected and excerpts skipped');
globalThis.fetch = mxm({ noSync: true });
r = await (await callKey()).json();
assert(r.source === 'musixmatch' && r.plainLyrics === 'whole song', 'Plain lyrics when the plan has no synced ones');
globalThis.fetch = mxm({ track: { artist_name: 'Tribute Band' } });
assert((await (await callKey()).json()).source === null, 'A wrong Musixmatch match is rejected');
globalThis.fetch = mxm(); asked = [];
await call('title=Yellow&artist=Coldplay');
assert(!asked.some((u) => u.includes('musixmatch')), 'Without a key Musixmatch is never asked');

// Whole lookup
const backup = { source: 'netease', id: 5, duration: 267, syncedLyrics: '[00:01.00]backup line\n[00:02.00]two', plainLyrics: '' };
const route = (lrclib, api) => async (u) => (String(u).includes('/api/lyrics') ? api() : lrclib(String(u)));
globalThis.fetch = route((u) => (u.includes('/get') ? reply({}, 404) : reply([])), () => reply(backup));
r = await fetchLyrics({ id: 'b1', title: 'B One', artist: 'Zed' });
assert(r.status === 'synced' && /NetEase/.test(r.rights.credit) && !r.lrclibId, 'Backup used, with its own credit, when LRCLIB has nothing');
globalThis.fetch = route(() => { throw new TypeError('down'); }, () => reply(backup));
r = await fetchLyrics({ id: 'b2', title: 'B Two', artist: 'Zed' });
assert(r.status === 'synced', 'Backup still answers when LRCLIB is down');
globalThis.fetch = route((u) => (u.includes('/get') ? reply({ id: 1, instrumental: true }) : reply([])), () => reply(backup));
r = await fetchLyrics({ id: 'b3', title: 'B Three', artist: 'Zed' });
assert(r.status === 'synced', 'A wrong "instrumental" mark does not hide lyrics');
globalThis.fetch = async () => { throw new TypeError('offline'); };
r = await fetchLyrics({ id: 'b4', title: 'B Four', artist: 'Zed' });
assert(r.status === 'error', 'No connection is an error, not "no lyrics"');

globalThis.fetch = route((u) => (u.includes('/get') ? reply({}, 404) : reply([])), () => reply({ ...backup, source: 'musixmatch', copyright: 'Writer(s): A\nCopyright: B', link: 'https://www.musixmatch.com/lyrics/x', trackingUrl: 'https://evil.test/p' }));
r = await fetchLyrics({ id: 'b5', title: 'B Five', artist: 'Zed' });
assert(r.rights.credit === 'Writer(s): A · Copyright: B' && r.rights.link.endsWith('/x') && r.rights.trackingUrl === '', 'Musixmatch copyright and link kept, foreign tracking address dropped');

// Speed edits
const base = { status: 'synced', durationSec: 100, syncedLines: [{ timeMs: 10000, text: 'a', words: [{ text: 'a', startMs: 10000 }] }] };
const slow = fitToEditSpeed(base, { title: 'X (Slowed)', duration: 120 });
assert(slow.syncedLines[0].timeMs === 12000 && slow.syncedLines[0].words[0].startMs === 12000 && base.syncedLines[0].timeMs === 10000, 'Slowed upload stretches the timing on a copy');
assert(fitToEditSpeed(base, { title: 'X', duration: 120 }) === base, 'Normal songs keep their timing');
assert(Math.abs(computeTrackPosition({ offsetMs: 10000, offsetRef: 'start' }, { sampleMs: 8000, captureEndAt: 0, now: 2000, rate: 0.85 }) - 19.7) < 0.001, 'Position follows the edit speed');
globalThis.fetch = realFetch;

const originalNow = performance.now.bind(performance);
let clock = originalNow(); performance.now = () => clock;
globalThis.requestAnimationFrame = globalThis.requestAnimationFrame || (() => 0);
const engine = new UnifiedSyncEngine({});
engine.track = { playbackRate: 0.8 }; engine.isPlaying = true; engine.durationSec = 200; engine.anchorPositionSec = 10; engine.anchorLocalTime = clock; clock += 10000;
assert(Math.abs(engine.getPositionSeconds() - 18) < 0.001, 'Clock runs at the speed of the edit');
performance.now = originalNow;

// Microphone fallbacks
const audio = () => ({ float: new Float32Array(16000 * 4), pcm: new Int16Array(16000 * 4), signature: { uri: 'x', samplems: 4000 }, captureEndAt: 0, rate: 16000 });
const makeMic = (recognize, dispatch) => { const m = new MicSource({}); m.matches = []; m.handleMatch = (res, t) => m.matches.push(t.rate); m.recognize = recognize; m.dispatchToBackend = dispatch; return m; };
let n = 0;
let mic = makeMic(async () => (++n === 1 ? { success: true, title: 'S', raw: { timeskew: -0.034 } } : { success: false }), async () => ({}));
assert((await mic.tryFallbacks(audio(), { success: false, backupAvailable: false }, null, () => true)) && Math.abs(mic.matches[0] - 0.85) < 0.001, 'Slowed edit found, exact speed worked out');
let sentAudio = null;
mic = makeMic(async () => ({ success: false, backupAvailable: true }), async (_s, pcm) => { sentAudio = pcm; return { success: true, title: 'B' }; });
assert((await mic.tryFallbacks(audio(), { success: false }, null, () => true)) && sentAudio?.length > 0, 'Audio goes to the backup only when one is set up');
sentAudio = null;
mic = makeMic(async () => ({ success: false, backupAvailable: false }), async (_s, pcm) => { sentAudio = pcm; return {}; });
assert(!(await mic.tryFallbacks(audio(), { success: false }, null, () => true)) && !sentAudio, 'No backup: audio never leaves the device');

mic = makeMic(async () => ({ success: true, title: 'Original', raw: {} }), async () => ({}));
mic.currentTrack = { title: 'Remix' }; mic.matchedAudio = audio();
assert((await mic.findOriginal(async (t) => t.title === 'Original')) && mic.matches.length === 1, 'A re-upload without lyrics switches to the original song');
mic.matches = []; mic.matchedAudio = audio();
assert(!(await mic.findOriginal(async () => false)) && !mic.matches.length, 'It stays put when the other match has no lyrics either');

console.log(`\nLyric backup results: ${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);

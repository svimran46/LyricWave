/**
 * Unit tests: search ranking, translation helpers, tap-to-sync, word times, favourites, MP4 files,
 * charts API, and the list of files the website publishes.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { sameSong, sameArtist, coreTitle, scoreSong, cleanArtist, withoutArtistPrefix } from './song-match.js';
import { batchLines, defaultTranslationLang, sameWords, translateMeaning, TranslationError } from './translation.js';
import { linesToTime, buildLrc, lrcStamp } from './user-lyrics.js';
import { parseLRC } from './lyrics.js';
import { LibraryStore, LibraryCollector, MemoryBackend } from './library.js';
import { buildMp4 } from './mp4.js';
import { planClip } from './lyric-video.js';
import { onRequestGet } from './functions/api/charts.js';
import { webFiles } from './scripts/build-web.mjs';

let passed = 0;
let failed = 0;
function assert(ok, desc) {
  if (ok) { passed++; console.log(`  ✓ ${desc}`); } else { failed++; console.error(`  ✗ FAIL: ${desc}`); }
}
const realFetch = globalThis.fetch;
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

console.log('--- Matching and ranking ---');
assert(coreTitle('Singer - Song (Remastered 2011)', 'Singer') === 'song', 'Artist prefix and bracketed extras are ignored');
assert(sameSong({ title: 'Song (feat. B)', artist: 'A' }, { title: 'Song', artist: 'A & B' }), 'Same song written two ways');
assert(!sameSong({ title: 'Song', artist: 'A' }, { title: 'Song', artist: 'C' }), 'A cover by someone else is a different song');
assert(sameArtist('Name - Topic', 'name') && cleanArtist('NameVEVO') === 'Name', 'Uploader noise is ignored');
assert(withoutArtistPrefix('A - Song', 'A') === 'Song' && withoutArtistPrefix('Song', 'A') === 'Song', 'Only the artist prefix is removed');
assert(coreTitle('তুমি', '') === 'তুমি', 'Titles in other scripts are kept');
const original = scoreSong({ title: 'Song', artist: 'Star' }, 'song', 5, 8);
assert(original > scoreSong({ title: 'Song', artist: 'Cover Act', syncedLyrics: 'x' }, 'song', 1, 1), 'The original beats a cover listed higher');
assert(original > scoreSong({ title: 'Song (Karaoke Version)', artist: 'Star' }, 'song', 0, 8), 'Karaoke versions go down');

console.log('--- Translation ---');
const batches = batchLines(Array.from({ length: 40 }, (_, i) => `${i} это строка песни`));
assert(batches.every((b) => new TextEncoder().encode(b.join('\n')).length <= 480) && batches.flat().length === 40, 'Requests stay under the size limit and keep every line');
assert(batchLines(['я'.repeat(900)]).length === 1, 'One very long line still fits a request');
assert(defaultTranslationLang(['bn-BD', 'en']) === 'bn' && defaultTranslationLang(['xx']) === 'en', 'Language follows the browser');
assert(sameWords('Hello, my love.', 'hello my love') && !sameWords('hola', 'hello'), 'Punctuation alone is not a translation');
globalThis.fetch = async () => reply({ responseData: { translatedText: 'One\nTwo', detectedLanguage: 'es' }, responseStatus: 200 });
const out = await translateMeaning({ status: 'plain', plainLyrics: 'Uno\nDos\n\nUno' }, 'en');
assert(out.join('|') === 'One|Two||One', 'Repeated lines share one translation');
globalThis.fetch = async () => reply({ responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS' }, responseStatus: 429 });
const err = await translateMeaning({ status: 'plain', plainLyrics: 'Tres\nCuatro' }, 'en').catch((e) => e);
assert(err instanceof TranslationError && err.code === 'limit', 'The daily limit is reported, never shown as lyrics');
globalThis.fetch = realFetch;

console.log('--- Tap to sync and word times ---');
assert(linesToTime('[Chorus]\nOne\n\n[00:01.00]Two').join('|') === 'One|Two', 'Headings, blanks and old times are dropped');
assert(lrcStamp(83450) === '[01:23.45]' && lrcStamp(59999) === '[01:00.00]', 'Timestamps round correctly');
const lines = parseLRC(buildLrc(['One', 'Two', 'Three'], [1000, 2500]));
assert(lines.length === 2 && lines[1].timeMs === 2500 && lines[1].text === 'Two', 'Tapped times read back as synced lyrics');
const [timed] = parseLRC('[00:12.00]<00:12.00>Hello <00:12.80>there');
assert(timed.text === 'Hello there' && timed.words[1].startMs === 12800, 'Word tags become word times, not text');

console.log('--- Favourites ---');
const store = new LibraryStore(new MemoryBackend());
const collector = new LibraryCollector({ store, mb: { searchRecording: async () => null, searchRecordings: async () => [] } });
const song = { title: 'Fav Song', artist: 'Fav Artist', source: 'search' };
await collector.setFavorite(song, true);
assert(await collector.isFavorite(song), 'A song can be a favourite before its play is saved');
await collector.collect(song);
assert(await collector.isFavorite(song), 'Playing it again keeps the favourite');
await collector.setFavorite(song, false);
assert(!(await collector.isFavorite(song)), 'A favourite can be removed');

console.log('--- Lyric video ---');
const plan = planClip([{ text: 'a b', timeMs: 0 }, { text: 'c', timeMs: 60000 }], null);
assert(plan.items[0].endMs - plan.items[0].startMs === 6000 && plan.items[1].startMs === plan.items[0].endMs, 'A long gap between lines is shortened');
const parts = buildMp4({ width: 64, height: 32, fps: 30, avcC: new Uint8Array([1, 2]), frames: [0, 2, 1].map((index) => ({ data: new Uint8Array(5), key: index === 0, index })) });
const file = Buffer.concat(parts.map((p) => Buffer.from(p)));
let at = 0;
const names = [];
while (at < file.length) { names.push(file.toString('latin1', at + 4, at + 8)); at += file.readUInt32BE(at); }
assert(names.join() === 'ftyp,mdat,moov' && at === file.length, 'MP4 boxes add up to the file size');
assert(file.includes('ctts'), 'Reordered frames get display offsets');

console.log('--- Charts API ---');
const get = (q) => onRequestGet({ request: new Request(`https://example.test/api/charts?${q}`) });
let asked = [];
globalThis.fetch = async (url) => { asked.push(String(url)); return reply({ feed: { results: [{ id: '1', name: 'S', artistName: 'A' }] } }); };
const chart = await (await get('genre=all&country=gb')).json();
assert(asked[0].includes('/gb/music/most-played/') && chart.songs[0].title === 'S' && chart.provider === 'apple-music', 'All genres uses the country’s most-played list');
asked = [];
await get('genre=rock&country=../evil');
assert(asked[0].includes('/us/rss/') && asked[0].includes('genre=21'), 'A bad country falls back to US');
globalThis.fetch = async () => reply({}, 500);
assert((await get('genre=all&country=us')).status === 502, 'No data is an error, not an invented chart');
globalThis.fetch = realFetch;

console.log('--- Published files ---');
const files = webFiles();
const modules = readdirSync('.').filter((f) => f.endsWith('.js') && !f.startsWith('test-') && !['create-icons.js', 'playwright.config.js'].includes(f));
assert(modules.every((f) => files.includes(f)), `Every app module is published and works offline (${modules.filter((f) => !files.includes(f)).join() || 'all'})`);
assert(!files.some((f) => /^((android|desktop|docs|tests|scripts)\/|README)/.test(f)), 'Repository files are not published');
const csp = readFileSync('_headers', 'utf8');
assert(csp.includes('https://api.fontshare.com') && csp.includes('https://cdn.fontshare.com'), 'The main font is allowed by the security policy');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

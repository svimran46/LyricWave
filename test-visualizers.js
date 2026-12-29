/** Song visualizers: the song model, meanings, rhymes, scenes, plants and the picker list. */
import { readFileSync, existsSync } from 'node:fs';
import { buildSong, splitWords, rhymes, meaningOf, sceneNames, planPlants, lineIndexAt, clothGround, drawLoom, drawConstellation, drawSky, drawGarden, drawLetters, drawActing, drawValley } from './song-visuals.js';
import { VISUALIZERS, DEFAULT_VISUALIZER, findVisualizer, fakeWave } from './visualizers.js';
import { PRESETS } from './butterchurn-presets.js';

let passed = 0, failed = 0;
const ok = (c, d) => { if (c) { passed++; console.log(`  ✓ ${d}`); } else { failed++; console.error(`  ✗ FAIL: ${d}`); } };
const synced = (texts, gap = 4000) => ({ status: 'synced', syncedLines: texts.map((text, i) => ({ timeMs: 1000 + i * gap, text })) });
const T = ['Rain is falling on the sea', 'Nobody is here with me', 'Sing it loud', 'All the stars tonight', '', 'Walking slowly by', 'Sing it loud', 'Goodbye'];
const song = buildSong(synced(T), { title: 'Test', artist: 'A' });

console.log('--- Song model ---');
ok(song.lines.length === 7 && !song.synthetic, 'empty lines are dropped');
ok(song.lines.filter((l) => l.chorus).length === 2, 'repeated lines are the chorus');
ok(song.lines.every((l) => l.words.every((w, i) => w.end > w.start && (!i || w.start >= l.words[i - 1].start) && w.end <= l.end + 0.01)), 'word times rise and stay inside the line');
ok(lineIndexAt(song, 0) === -1 && lineIndexAt(song, 5.5) === 1 && lineIndexAt(song, 999) === 6, 'the line at a time');
const timed = buildSong({ status: 'synced', syncedLines: [{ timeMs: 0, text: 'one two', words: [{ startMs: 100 }, { startMs: 1900 }] }] }, {});
ok(timed.words[1].start === 1.9, 'real word times are used when the lyrics have them');
ok(splitWords('夜に駆ける').length > 1 && splitWords('夜に駆ける').join('') === '夜に駆ける', 'Japanese is split into words without losing letters');
ok(buildSong(synced(['আমার সোনার বাংলা']), {}).words.length === 3, 'Bengali words');
for (const lyrics of [null, { status: 'plain', plainText: 'x' }, { status: 'synced', syncedLines: [] }, { status: 'synced', syncedLines: [{ timeMs: 0, text: '♪' }] }]) ok(buildSong(lyrics, { title: 'No Words', duration: 200 }).synthetic, `falls back to the title (${lyrics?.status || 'none'})`);
ok(buildSong(null, {}).lines.length > 0, 'no title and no length still gives a picture');

console.log('--- Words ---');
ok(rhymes('light', 'night') && rhymes('sea', 'tea') && !rhymes('sea', 'sea') && !rhymes('love', 'stone'), 'rhymes');
ok(meaningOf('rain') === 'rain' && meaningOf('বৃষ্টি') === 'rain' && meaningOf('raat') === 'night' && meaningOf('星') === 'night' && meaningOf('table') === null, 'meanings in several languages');
ok(meaningOf('constructor') === null, 'object names are not words with a meaning');
const sc = sceneNames(song);
ok(sc[0].name === 'rain' && sc[3].name === 'night', 'the sky follows the words');
ok(planPlants(song).every((p) => p.opens.length > 0) && planPlants(buildSong(synced(['Hey']), {})).length === 1, 'every plant flowers, even in a one-line song');
ok(clothGround('#808080') === null && /^hsl/.test(clothGround('#aa3311')), 'grey covers keep the default cloth');

console.log('--- Drawing never throws ---');
globalThis.document = { createElement: () => ({ getContext: () => ctx(), width: 0, height: 0 }) };
function ctx() { return new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? (s) => ({ width: s.length * 9 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop() {} }) : (...a) => { if (a.some((v) => typeof v === 'number' && !Number.isFinite(v))) throw new Error(`${String(k)} got ${a}`); }), set: (o, k, v) => ((o[k] = v), true) }); }
const songs = { normal: song, 'one line': buildSong(synced(['Hey']), { title: 'Hey' }), 'no lyrics': buildSong(null, { title: 'Instrumental', duration: 100 }), untitled: buildSong(null, {}), arabic: buildSong(synced(['يا ليل يا عين', 'قلبي معاك']), { title: 'ليل' }), 'same time': buildSong({ status: 'synced', syncedLines: [{ timeMs: 0, text: 'a b' }, { timeMs: 0, text: 'c d' }] }, { title: 'x' }), long: buildSong(synced(Array.from({ length: 160 }, (_, i) => `word${i} and word${i * 3} go on and on and on and on and on and on and on and on`), 1500), { title: 'Long '.repeat(20) }) };
for (const [name, draw] of Object.entries({ loom: drawLoom, constellation: drawConstellation, sky: drawSky, garden: drawGarden, letters: drawLetters, acting: drawActing, valley: drawValley })) {
  let err = null;
  for (const [k, s] of Object.entries(songs)) for (const [w, h] of [[1280, 720], [360, 740], [1, 1]]) for (const t of [0, 0.5, 6, 13.3, s.end, s.end + 10]) { try { draw(ctx(), w, h, t, s, { beat: 0.5 }); draw(ctx(), w, h, t, s, {}); } catch (e) { err ||= `${k} ${w}x${h} t=${t}: ${e.message}`; } }
  ok(!err, `${name} draws every song, size and moment${err ? ` (${err})` : ''}`);
}

console.log('--- The list ---');
ok(new Set(VISUALIZERS.map((v) => v.id)).size === 10 && VISUALIZERS.every((v) => v.name && v.hint), 'ten visualizers, each with a name and a hint');
ok(findVisualizer('nope').id === DEFAULT_VISUALIZER && findVisualizer('classic').id === 'classic' && findVisualizer('dancers').id === DEFAULT_VISUALIZER, 'saved choices work; removed or unknown ones fall back');
const wave = fakeWave(new Uint8Array(1024), { beat: 1, vocal: 1, energy: 1 }, 1);
ok(Math.max(...wave) > 200 && Math.min(...wave) < 60, 'the beat signal becomes a waveform');
ok(PRESETS.length >= 5 && PRESETS.every((p) => typeof p.init_eqs === 'function' && typeof p.frame_eqs === 'function' && !('frame_eqs_str' in p)), 'Dreamscape needs no eval');
ok(existsSync('icons/visualizers.jpg') && /visualizers\.jpg/.test(readFileSync('sw.js', 'utf8')), 'picker pictures are cached for offline use');
const gradle = readFileSync('android/app/build.gradle', 'utf8');
ok(['visualizers.js', 'song-visuals.js', 'butterchurn.min.js', 'butterchurn-presets.js'].every((f) => gradle.includes(`'${f}'`) && existsSync(`android/app/src/main/assets/${f}`)), 'all files are packed into the APK');
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

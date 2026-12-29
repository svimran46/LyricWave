/** Android app: the page module (android-app.js), its bridge, and the plain-Java lyric rules. */
import { readFileSync, existsSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveTheme, toLrc, resumePoint } from './android-app.js';

let failed = 0;
const ok = (cond, name) => { console.log(`${cond ? '✓' : '✗'} ${name}`); if (!cond) failed++; };

const colors = Object.fromEntries(['accent200', 'accent600', 'second200', 'second700', 'third200', 'third600', 'neutral10', 'neutral50', 'neutral800', 'neutral900', 'muted300', 'muted700'].map((k) => [k, '#123456']));
ok(resolveTheme('system', { dark: true }).base === 'indigo' && resolveTheme('system', { dark: false }).base === 'paper', 'the Phone setting theme follows light and dark');
ok(resolveTheme('material', { dark: true, colors: null }).base === 'mono', 'phones without wallpaper colours get plain black');
ok([true, false].every((dark) => Object.values(resolveTheme('material', { dark, colors }).vars).every((v) => v && !String(v).includes('undefined'))), 'every wallpaper colour used is one Android sends');
ok(resolveTheme('ocean').base === 'ocean' && Object.keys(resolveTheme('ocean').vars).length === 0, 'other themes are unchanged');

ok(toLrc({ status: 'synced', syncedLines: [{ timeMs: 61234, text: 'a\nb' }, { timeMs: 0, text: '' }] }) === '[01:01.234]a b\n[00:00.000]', 'lyrics are handed to Android as timed text');
ok(toLrc({ status: 'synced', rights: { source: 'musixmatch' }, syncedLines: [{ timeMs: 1, text: 'x' }] }) === '' && toLrc({ status: 'plain' }) === '', 'Musixmatch and untimed lyrics are not');

const saved = { track: { title: 'T', durationMs: 200000 }, positionMs: 10000, playing: true, at: 1000 };
ok(resumePoint(saved, 61000).positionMs === 70000, 'a playing song comes back where it would be now');
ok(resumePoint({ ...saved, playing: false }, 61000).positionMs === 10000, 'a paused song comes back where it was');
ok(!resumePoint(saved, 1000 + 195000) && !resumePoint(saved, 1000 + 31 * 60000) && !resumePoint(null), 'finished or old songs do not come back');

const page = readdirSync('.').filter((f) => f.endsWith('.js') && !f.startsWith('test-')).map((f) => readFileSync(f, 'utf8')).join('\n');
const dir = 'android/app/src/main/java/app/lyricwave/twa/';
const java = readdirSync(dir).map((f) => readFileSync(dir + f, 'utf8')).join('\n');
const used = new Set([...page.matchAll(/(?:call|has)\('(\w+)'/g), ...page.matchAll(/LyricWaveNative\??\.(\w+)/g)].map((m) => m[1]));
const missing = [...used].filter((n) => !new RegExp(`@JavascriptInterface\\s+public [\\w.<>\\[\\]]+ ${n}\\(`).test(java));
ok(used.size > 15 && !missing.length, `every Android method the page calls exists${missing.length ? `: missing ${missing}` : ''}`);
const callbacks = new Set([...java.matchAll(/window\.(__lyricwave\w+)/g)].map((m) => m[1]));
ok(callbacks.size > 3 && [...callbacks].every((c) => page.includes(c)), 'every page function Android calls exists');

const home = process.env.JAVA_HOME, exe = (n) => (home && existsSync(join(home, 'bin')) ? join(home, 'bin', n) : n);
if (spawnSync(exe('javac'), ['-version']).status === 0) {
  const out = mkdtempSync(join(tmpdir(), 'lw-java-'));
  const c = spawnSync(exe('javac'), ['-encoding', 'UTF-8', '-d', out, `${dir}LyricsCore.java`, 'android/tests/LyricsCoreTest.java'], { encoding: 'utf8' });
  const r = c.status === 0 ? spawnSync(exe('java'), ['-Dfile.encoding=UTF-8', '-cp', out, 'app.lyricwave.twa.LyricsCoreTest'], { encoding: 'utf8' }) : c;
  ok(r.status === 0, `Java lyric rules: ${(r.stdout + r.stderr).trim()}`);
  rmSync(out, { recursive: true, force: true });
} else console.log('- Java lyric rules skipped: no javac here');

if (failed) { console.error(`${failed} failed`); process.exit(1); }

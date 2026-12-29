/**
 * LyricWave song visuals: drawings that follow the words of the song itself.
 *
 * `buildSong()` turns synced lyrics (any language) into timed lines and words. Every draw function
 * is a pure function of (2D context, width, height, seconds, song, frame), so seeking just works and
 * the same song always gives the same picture. `frame` is { beat, energy } from audio-reactive.js.
 * No DOM access except offscreen canvases; visualizers.js owns the on-screen canvas.
 */

export const hash = (s) => {
  let h = 2166136261;
  for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  h ^= h >>> 13; h = Math.imul(h, 1540483477);
  return (h ^ (h >>> 15)) >>> 0;
};
const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
const mix = (a, b, k) => a + (b - a) * k;
const FONT = '"Switzer",system-ui,sans-serif';

// ---------------------------------------------------------------------
// The song model
// ---------------------------------------------------------------------

const wordKey = (w) => w.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}'’]/gu, '');
const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/;
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
/** Scripts whose letters join or stack: animate whole words there, never single letters. */
const JOINED = /[\u0590-\u109f\u1780-\u17ff]/;

/** Words of a line; languages written without spaces are split with Intl.Segmenter. */
export function splitWords(text) {
  const t = String(text || '').trim();
  if (UNSPACED.test(t) && typeof Intl !== 'undefined' && Intl.Segmenter) {
    const out = [];
    for (const s of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(t)) {
      if (s.isWordLike || !out.length) { if (s.segment.trim()) out.push(s.segment.trim()); } else if (s.segment.trim()) out[out.length - 1] += s.segment.trim();
    }
    return out;
  }
  return t.split(/\s+/).filter(Boolean);
}

/** True when two different words end alike ("sea"/"tea", "रात"/"बात"). */
export function rhymes(a, b) {
  if (!a || !b || a === b) return false;
  const x = [...a], y = [...b];
  const n = x.length > 4 && y.length > 4 ? 3 : 2;
  return x.length >= n && y.length >= n && x.slice(-n).join('') === y.slice(-n).join('');
}

/**
 * @param {Object|null} lyrics lyricsData ({ status, syncedLines })
 * @param {{title?:string, artist?:string, duration?:number}} track
 */
export function buildSong(lyrics, track = {}) {
  const title = String(track.title || '').trim();
  const raw = lyrics?.status === 'synced' ? (lyrics.syncedLines || []).filter((l) => wordKey(String(l.text || ''))) : [];
  const all = lyrics?.syncedLines || [];
  const seen = new Map();
  raw.forEach((l) => { const k = splitWords(l.text).map(wordKey).join(' '); seen.set(k, (seen.get(k) || 0) + 1); });
  let lines = raw.map((l, i) => {
    const start = l.timeMs / 1000;
    const next = all.find((o) => o.timeMs > l.timeMs)?.timeMs / 1000 || start + 5;
    const end = Math.min(next, start + 9);
    const texts = splitWords(l.text).slice(0, 16);
    const span = Math.min(end - start, Math.max(1.2, texts.length * 0.5)) * 0.92;
    const total = texts.reduce((n, w) => n + w.length + 2, 0);
    const timed = Array.isArray(l.words) && l.words.length === texts.length ? l.words : null;
    let at = start;
    const words = texts.map((w, j) => { const d = (w.length + 2) / total * span, s = timed ? timed[j].startMs / 1000 : at; at += d; return { text: w, key: wordKey(w) || w, start: s, end: s + d }; });
    return { i, text: l.text, key: words.map((w) => w.key).join(' '), start, end: Math.max(end, start + 0.4), words };
  });
  const synthetic = lines.length === 0;
  if (synthetic) { // no timed lyrics: the title sets the pattern, one "line" every four seconds
    const len = clamp(Number(track.duration) || 180, 30, 600), base = splitWords(title || 'LyricWave').slice(0, 8);
    for (let i = 0, s = 1; s < len - 8; i++, s += 4) {
      const part = i % 8 < 4 ? `v${i}` : `c${i % 4}`;
      lines.push({ i, text: title, key: part, start: s, end: s + 4, words: Array.from({ length: Math.max(5, base.length) }, (_, j) => ({ text: '', key: `${title}${part}${j}`, start: s + j * 0.5, end: s + j * 0.5 + 0.5 })) });
      seen.set(part, part[0] === 'c' ? 2 : 1);
    }
  }
  let section = 0;
  lines.forEach((l, i) => {
    l.chorus = (seen.get(l.key) || 0) > 1;
    if (i && (l.chorus !== lines[i - 1].chorus || l.start - lines[i - 1].end > 6)) section++;
    l.section = section;
  });
  const words = lines.flatMap((l) => l.words.map((w) => ({ ...w, line: l.i })));
  return { title, artist: String(track.artist || ''), lines, words, synthetic, end: lines.at(-1).end, seed: hash(`${title}|${track.artist || ''}`), cover: null, cache: {} };
}

/** Index of the newest line that has started, or -1. */
export function lineIndexAt(song, t) {
  const L = song.lines; let lo = 0, hi = L.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (L[m].start <= t) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
}
const lineAt = (song, t) => { const l = song.lines[lineIndexAt(song, t)]; return l && t < l.end + 0.6 ? l : null; };
const finaleAt = (song, t) => ease((t - song.end - 0.6) / 2.6);

/** Meaning of a word, from a small dictionary of common song words in several languages. */
const MEANING = Object.entries({
  rain: 'rain raining rainy storm thunder lluvia chuva pluie regen barish baarish brishti বৃষ্টি ঝড় बारिश बरसात 雨 비',
  snow: 'snow snowman winter ice frozen cold christmas nieve frío neige schnee winter বরফ শীত बर्फ सर्दी 雪 冬 눈 겨울',
  fire: 'fire burn burning flame flames fuego fogo feu feuer aag agun আগুন आग 火 炎 불',
  night: 'night nights tonight midnight dark darkness moon moonlight star stars noche luna estrella estrellas noite lua nuit étoile nacht raat raatein chand chaand taare sitare raater তারা চাঁদ রাত রাতে अंधेरा रात रातें चाँद चांद तारे 夜 星 月 밤 별',
  sun: 'sun sunshine sunlight light lights bright morning day daylight shine shining gold golden luz sol día soleil jour sonne subah suraj roshni সূর্য সকাল আলো दिन सूरज सुबह रोशनी 光 朝 太陽 빛 해',
  sea: 'sea ocean water river wave waves boat beach shore swim mar agua océano mer meer samundar dariya nodi সাগর নদী সমুদ্র জল পানি समंदर समुंदर दरिया पानी 海 川 바다',
  wind: 'wind winds fly flying sky skies air breeze blow viento cielo volar vent ciel himmel hawa aasman akash হাওয়া বাতাস আকাশ हवा आसमान 風 空 하늘 바람',
  love: 'love loved lover loving heart hearts kiss amor corazón corazon coração amour coeur cœur liebe herz dil pyar pyaar ishq mohabbat bhalobasha ভালোবাসা ভালবাসা মন হৃদয় প্রেম प्यार दिल इश्क़ इश्क मोहब्बत 愛 恋 心 사랑',
  fall: 'fall falls falling fell drop down caer cae tomber'
}).flatMap(([tag, list]) => list.split(' ').map((w) => [w.normalize('NFC'), tag]));
const MEANINGS = new Map(MEANING);
export function meaningOf(key) {
  const k = String(key || '').replace(/['’]s$/, '');
  if (MEANINGS.has(k)) return MEANINGS.get(k);
  if (/[\u3040-\u30ff\u3400-\u9fff]/.test(k)) for (const c of k) if (MEANINGS.has(c)) return MEANINGS.get(c);
  return null;
}

function finaleTitle(g, song, w, h, y, a, colour, sub = '') {
  if (a <= 0 || !song.title) return;
  let s = clamp(Math.min(w * 0.05, h * 0.07), 20, 50); g.globalAlpha = a; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = colour;
  g.font = `700 ${s}px ${FONT}`; const m = g.measureText(song.title).width; if (m > w * 0.88) { s = Math.max(14, s * w * 0.88 / m); g.font = `700 ${s}px ${FONT}`; }
  g.fillText(song.title, w / 2, y, w * 0.92); if (sub) { g.globalAlpha = a * 0.75; g.font = `500 ${clamp(s * 0.42, 13, 18)}px ${FONT}`; g.fillText(sub, w / 2, y + s * 0.95, w * 0.92); } g.globalAlpha = 1;
}
const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

// ---------------------------------------------------------------------
// The Loom: each line is a band of cloth, each word a motif in its own colour
// ---------------------------------------------------------------------
const COLS = 120, BODY = 16, BAND = 20, CELL = 5;
const YARN = ['#f3e3c2', '#e9b23c', '#e2553a', '#2f9c95', '#f08f6d', '#8fc1b5', '#d98fae'];
const MOTIFS = [
  (x, y, n) => (Math.abs(x - n / 2 + 0.5) + Math.abs(y - 7.5)) % 6 < 2,
  (x, y, n) => (Math.abs(x - n / 2 + 0.5) + y) % 8 < 3,
  (x, y, n) => Math.abs(Math.abs(x - n / 2 + 0.5) - Math.abs(y - 7.5)) < 1.6,
  (x, y, n) => { const d = Math.abs(x - n / 2 + 0.5) + Math.abs(y - 7.5); return d < 3 || (d > 5 && d < 7.5); },
  (x, y) => (x >> 1) % 3 === (Math.min(y, 15 - y) >> 1) % 3,
  (x, y, n) => Math.max(Math.abs(x - n / 2 + 0.5) * 0.9, Math.abs(y - 7.5)) % 5 < 2
];
/** Dark, rich cloth ground from a cover colour; null when the colour is nearly grey. */
export function clothGround(hex, light = 0.27) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return null;
  const n = parseInt(m[1], 16), c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => v / 255), hi = Math.max(...c), lo = Math.min(...c), d = hi - lo;
  if (d < 0.12) return null;
  const hue = (hi === c[0] ? ((c[1] - c[2]) / d + 6) % 6 : hi === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4) * 60;
  return `hsl(${Math.round(hue)} ${Math.round(clamp(d / hi, 0.45, 0.62) * 100)}% ${Math.round(light * 100)}%)`;
}
function loomGrounds(song) {
  const c = (song.cover || []).map((x) => clothGround(x)).filter(Boolean), u = [...new Set(c)];
  return u.length >= 2 ? { a: u[0], b: u[2] || u[0], c: u[1] } : { a: '#23355e', b: '#1d4a4f', c: '#8e2433' };
}
function loomBand(song, l) {
  const st = song.cache.loom; const key = `${l.key}|${l.chorus ? 'c' : l.section % 4 < 2 ? 'a' : 'b'}`;
  let cv = st.bands.get(key); if (cv) return cv;
  const ground = st.grounds[key.slice(-1)]; cv = makeCanvas(COLS * CELL, BAND * CELL); const g = cv.getContext('2d');
  const ws = l.words, total = ws.reduce((n, w) => n + Math.max(2, w.text.length) + 1, 0); let x0 = 0;
  const spans = ws.map((w, i) => { const x1 = i === ws.length - 1 ? COLS : Math.min(COLS, x0 + Math.max(4, Math.round((Math.max(2, w.text.length) + 1) / total * COLS))); const s = { x0, n: x1 - x0, h: hash(w.key) }; x0 = x1; return s; });
  for (let r = 0; r < BAND; r++) {
    const y = (BAND - 1 - r) * CELL;
    for (const s of spans) for (let i = 0; i < s.n; i++) {
      const x = s.x0 + i; let col = ground, fig = false;
      if (r >= BODY) { fig = r === BODY + 1 || r === BODY + 2; if (fig) col = (x >> 1) % 2 ? '#f3e3c2' : '#e9b23c'; }
      else if (i > 0 && MOTIFS[s.h % MOTIFS.length](i, r, s.n)) { fig = true; col = YARN[(s.h >>> 5) % YARN.length]; }
      g.fillStyle = col; g.fillRect(x * CELL, y, CELL, CELL);
      g.fillStyle = (x + r) % 2 ? 'rgba(255,255,255,.13)' : 'rgba(0,0,0,.2)'; g.fillRect(x * CELL, y, CELL, fig ? 1.3 : 2.1);
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(x * CELL, y + CELL - 1, CELL, 1); g.fillRect(x * CELL + CELL - 0.7, y, 0.7, CELL);
    }
  }
  st.bands.set(key, cv); return cv;
}
/** The whole cloth, laid out as strips sewn side by side so any song length fills the screen. */
function loomCloth(song, w, h) {
  const st = song.cache.loom, id = `${Math.round(w)}x${Math.round(h)}`; if (st.clothId === id) return st.cloth;
  const n = song.lines.length, side = w > h * 1.1, W = w * 0.86, H = h * 0.68; let best = null;
  for (let p = 1; p <= 8; p++) { const len = Math.ceil(n / p) * BAND, c = side ? Math.min(W / len, H / (p * COLS)) : Math.min(H / len, W / (p * COLS)); if (!best || c > best.c) best = { p, c, per: Math.ceil(n / p) }; }
  const { p, c, per } = best, long = per * BAND * c, wide = COLS * c, fr = Math.min(w, h) * 0.03, cv = makeCanvas((side ? long : wide * p) + fr * 2, (side ? wide * p : long) + fr * 2), g = cv.getContext('2d');
  for (let s = 0; s < p; s++) {
    g.save(); if (side) { g.translate(fr, fr + s * wide); g.rotate(Math.PI / 2); g.translate(0, -long); } else g.translate(fr + s * wide, fr); // first line at the start of the strip
    for (let i = 0; i < per; i++) { const l = song.lines[Math.min(n - 1, s * per + i)]; g.drawImage(loomBand(song, l), 0, long - (i + 1) * BAND * c, wide + 0.5, BAND * c + 0.6); }
    g.fillStyle = 'rgba(0,0,0,.35)'; if (s) g.fillRect(-1, 0, 2, long);
    g.strokeStyle = '#f3e3c2'; g.lineWidth = Math.max(1, fr * 0.07);
    for (let i = 0; i < 26; i++) { const x = (i + 0.5) * wide / 26; for (const [y, d] of [[0, -1], [long, 1]]) { g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.sin(i * 7) * 2, y + d * fr * 0.5, x + Math.sin(i * 3) * 3, y + d * fr * 0.95); g.stroke(); } }
    g.restore();
  }
  st.cloth = cv; st.clothId = id; return cv;
}
export function drawLoom(g, w, h, t, song, f) {
  const cover = (song.cover || []).join(); let st = song.cache.loom;
  if (!st || st.cover !== cover) st = song.cache.loom = { cover, bands: new Map(), grounds: loomGrounds(song) };
  const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, '#3a2a24'); bg.addColorStop(1, '#1c1412'); g.fillStyle = bg; g.fillRect(0, 0, w, h);
  const fin = finaleAt(song, t);
  if (fin < 1) {
    g.globalAlpha = 1 - fin;
    const cw = Math.min(w * 0.94, h * 1.3), cell = cw / COLS, x0 = (w - cw) / 2, F = h * 0.52, bh = BAND * cell, idx = lineIndexAt(song, t);
    const l = song.lines[Math.max(0, idx)], dur = Math.min(l.end - l.start, 8), passes = dur >= 3.4 ? 10 : 5, per = BAND / passes, done = idx < 0 ? 0 : clamp((t - l.start) / dur) * passes;
    const pass = Math.min(passes, Math.floor(done)), k = done - pass, lift = Math.cos((idx * passes + done) * Math.PI);
    for (let i = 0; i < COLS; i += w < 700 ? 2 : 1) {
      const up = ((w < 700 ? i / 2 : i) % 2 ? 1 : -1) * lift; g.strokeStyle = `rgba(243,227,194,${0.32 + up * 0.2})`; g.lineWidth = Math.max(0.8, cell * 0.2);
      const x = x0 + (i + 0.5) * cell; g.beginPath(); g.moveTo(x, F); g.lineTo(x + up * cell * 0.35, F - h * 0.2); g.lineTo(x, 0); g.stroke();
    }
    const rows = pass * per; g.fillStyle = '#0006'; g.fillRect(x0 - 5, F + 4, cw + 10, h);
    if (idx >= 0) {
      if (rows > 0) g.drawImage(loomBand(song, l), 0, (BAND - rows) * CELL, COLS * CELL, rows * CELL, x0, F, cw, rows * cell + 0.6);
      for (let i = idx - 1, y = F + rows * cell; i >= 0 && y < h; i--, y += bh) g.drawImage(loomBand(song, song.lines[i]), x0, y, cw, bh + 0.6);
      if (pass < passes) {
        const dir = (idx * passes + pass) % 2 ? -1 : 1, p = ease(k / 0.8), sx = dir > 0 ? x0 + cw * p : x0 + cw * (1 - p), a = dir > 0 ? 0 : 1 - p, y = F - per * cell;
        g.drawImage(loomBand(song, l), a * COLS * CELL, (BAND - rows - per) * CELL, Math.max(1, p * COLS * CELL), per * CELL, x0 + a * cw, y, p * cw, per * cell + 0.6);
        const yarn = YARN[(hash(l.words[pass % l.words.length].key) >>> 5) % YARN.length], sy = y - 5, sw = clamp(w * 0.09, 46, 110), edge = dir > 0 ? x0 : x0 + cw;
        reed(g, x0, cw, F - per * cell - 14 - h * 0.11 * (1 - Math.exp(-k * 9)));
        g.strokeStyle = yarn; g.lineWidth = 3; g.beginPath(); g.moveTo(edge, y + cell); g.quadraticCurveTo(mix(edge, sx, 0.6), sy - 2, sx, sy); g.stroke();
        g.fillStyle = '#c98b52'; g.beginPath(); g.moveTo(sx - sw / 2, sy); g.quadraticCurveTo(sx, sy - 17, sx + sw / 2, sy); g.quadraticCurveTo(sx, sy + 17, sx - sw / 2, sy); g.fill();
        g.fillStyle = yarn; g.fillRect(sx - sw * 0.2, sy - 4, sw * 0.4, 8);
      } else reed(g, x0, cw, F - 14 - h * 0.11);
    } else reed(g, x0, cw, F - 14 - h * 0.11);
    const s = g.createLinearGradient(0, 0, 0, h * 0.38); s.addColorStop(0, '#1c1412f2'); s.addColorStop(0.65, '#1c1412d0'); s.addColorStop(1, '#1c141200'); g.fillStyle = s; g.fillRect(0, 0, w, h * 0.38);
    g.globalAlpha = 1;
  }
  if (fin > 0) {
    const cv = loomCloth(song, w, h), s = mix(1.12, 1, fin); g.globalAlpha = fin; g.save(); g.translate(w / 2, h * 0.43); g.scale(s, s); g.shadowColor = '#000a'; g.shadowBlur = 24; g.shadowOffsetY = 10; g.drawImage(cv, -cv.width / 2, -cv.height / 2); g.restore(); g.globalAlpha = 1;
    finaleTitle(g, song, w, h, h * 0.87, fin, '#fff3dc', song.synthetic ? '' : `${song.lines.length} lines, ${song.words.length} words, one cloth`);
  }
  return fin;
}
function reed(g, x0, cw, y) {
  g.fillStyle = '#0005'; g.fillRect(x0 - 14, y + 5, cw + 28, 14);
  const wood = g.createLinearGradient(0, y - 12, 0, y + 8); wood.addColorStop(0, '#d9a066'); wood.addColorStop(1, '#8a5630'); g.fillStyle = wood; g.fillRect(x0 - 16, y - 12, cw + 32, 18);
}

// ---------------------------------------------------------------------
// Constellation: each word is a star, rhymes are joined in gold
// ---------------------------------------------------------------------
const TINT = ['#fff6e0', '#bfe3ff', '#ffd2b0'];
function skyMap(song) {
  const r = rng(song.seed), stars = new Map(), order = []; let px = 0, py = 0, ang = r() * 6;
  for (const w of song.words) {
    let s = stars.get(w.key);
    if (!s) {
      if (stars.size >= 150) continue;
      let best = null, bd = -1e9;
      for (let i = 0; i < 26; i++) {
        const a = ang + (r() - 0.5) * 2.6, d = 110 + r() * 130, x = px + Math.cos(a) * d * 1.35, y = py + Math.sin(a) * d * 0.8;
        let near = 1e9; for (const o of stars.values()) near = Math.min(near, Math.hypot(o.x - x, (o.y - y) * 1.4));
        const spread = 0.1 * Math.min(1, 60 / (stars.size + 20)), score = Math.min(near, 135) - Math.hypot(x / 2.3, y * 1.15) * spread; if (score > bd) { bd = score; best = { x, y }; }
      }
      s = { ...best, text: w.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, ''), hits: [], tint: hash(w.key) % 3 }; ang = Math.atan2(best.y - py, best.x - px); stars.set(w.key, s);
    }
    s.hits.push(w.start); px = s.x; py = s.y; order.push({ s, t: w.start, line: w.line });
  }
  const all = [...stars.values()], xs = all.map((s) => s.x), ys = all.map((s) => s.y), links = [], seen = new Set();
  order.forEach((o, i) => { const p = order[i - 1]; if (!p || p.line !== o.line || p.s === o.s) return; const k = `${all.indexOf(p.s)}-${all.indexOf(o.s)}`; if (!seen.has(k)) { seen.add(k); links.push({ a: p.s, b: o.s, t: o.t }); } });
  const gold = [], pairs = new Set();
  if (!song.synthetic) song.lines.forEach((l, i) => { const a = l.words.at(-1).key; for (const o of [song.lines[i + 1], song.lines[i + 2]]) { const b = o?.words.at(-1).key, k = [a, b].sort().join('|'); if (b && !pairs.has(k) && gold.length < 24 && rhymes(a, b) && stars.get(a) && stars.get(b)) { pairs.add(k); gold.push({ a: stars.get(a), b: stars.get(b), t: o.words.at(-1).start }); } } });
  const dust = Array.from({ length: 260 }, () => { const x = r(); return { x, y: r() < 0.6 ? 0.25 + x * 0.4 + (r() + r() + r() - 1.5) * 0.28 : r(), s: r() ** 3 * 1.6 + 0.4, p: r() * 6 }; });
  return { all: all.sort((p, q) => q.hits.length - p.hits.length || q.text.length - p.text.length), order, links, gold, dust, box: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, w: Math.max(...xs) - Math.min(...xs) + 220, h: Math.max(...ys) - Math.min(...ys) + 170 } };
}
let glowSprites = null;
function glows() {
  return glowSprites ||= TINT.map((c) => { const cv = makeCanvas(64, 64), q = cv.getContext('2d'), gr = q.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, `${c}aa`); gr.addColorStop(1, `${c}00`); q.fillStyle = gr; q.fillRect(0, 0, 64, 64); return cv; });
}
export function drawConstellation(g, w, h, t, song, f) {
  const M = song.cache.stars ||= skyMap(song), { order, box } = M, tall = h > w * 1.1, bw = tall ? box.h * 1.15 : box.w, bh = tall ? box.w : box.h, out = finaleAt(song, t);
  let q = g.createLinearGradient(0, 0, w * 0.4, h); q.addColorStop(0, '#071a2c'); q.addColorStop(0.6, '#0e3145'); q.addColorStop(1, '#1f4a50'); g.fillStyle = q; g.fillRect(0, 0, w, h);
  let x = 0, y = 0, n = 0, last = order[0]; // the camera glides along the words being sung
  for (const o of order) { if (o.t > t + 5) break; if (o.t <= t + 0.3) last = o; if (o.t < t - 5) continue; const d = Math.exp(-(((t + 0.3 - o.t) / 1.5) ** 2)); x += o.s.x * d; y += o.s.y * d; n += d; }
  const k0 = 0.002; x = (x + last.s.x * k0) / (n + k0); y = (y + last.s.y * k0) / (n + k0);
  const fit = Math.min(w / bw, h * 0.82 / bh), z = mix(Math.max(fit * 1.2, Math.min(w / 560, h / 420)), fit, out), cx = mix(x, box.x, out), cy = mix(y, box.y, out);
  const X = (s) => w / 2 + (tall ? cy - s.y : s.x - cx) * z, Y = (s) => h * 0.43 + (tall ? s.x - cx : s.y - cy) * z;
  g.fillStyle = '#dff1ff'; for (const d of M.dust) { g.globalAlpha = 0.35 + 0.3 * Math.sin(t * 1.5 + d.p); g.fillRect((((d.x * w - cx * 0.12 * z) % w) + w) % w, d.y * h, d.s, d.s); }
  g.globalAlpha = 1; g.lineCap = 'round'; g.lineWidth = 1.3;
  for (const l of M.links) { const k = ease((t - l.t) / 0.35); if (k <= 0) continue; const ax = X(l.a), ay = Y(l.a), bx = X(l.b), by = Y(l.b); if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > w || Math.max(ay, by) < 0 || Math.min(ay, by) > h) continue; g.strokeStyle = `rgba(190,226,240,${mix(0.5, M.links.length > 200 ? 0.2 : 0.32, clamp((t - l.t) / 6)) * clamp(260 / Math.hypot(l.a.x - l.b.x, l.a.y - l.b.y), 0.25, 1)})`; g.beginPath(); g.moveTo(ax, ay); g.lineTo(mix(ax, bx, k), mix(ay, by, k)); g.stroke(); }
  for (const l of M.gold) {
    const k = ease((t - l.t) / 0.9); if (k <= 0) continue; const ax = X(l.a), ay = Y(l.a), bx = X(l.b), by = Y(l.b), mx = (ax + bx) / 2 + (by - ay) * 0.22, my = (ay + by) / 2 - (bx - ax) * 0.22;
    for (const [lw, c] of [[7, '#ffb45e30'], [2.2, '#ffb45e']]) { g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); g.moveTo(ax, ay); for (let i = 1; i <= 20; i++) { const p = i / 20 * k; g.lineTo((1 - p) ** 2 * ax + 2 * p * (1 - p) * mx + p * p * bx, (1 - p) ** 2 * ay + 2 * p * (1 - p) * my + p * p * by); } g.stroke(); }
  }
  const fs = clamp(w * 0.017, 13, 20), taken = [], sprites = glows(); g.textAlign = 'center'; g.textBaseline = 'top';
  for (const s of M.all) {
    let sung = 0; while (sung < s.hits.length && s.hits[sung] <= t) sung++; if (!sung) continue;
    const sx = X(s), sy = Y(s); if (sx < -60 || sx > w + 60 || sy < -60 || sy > h + 60) continue;
    const flash = Math.exp(-(t - s.hits[sung - 1]) * 2.2), size = (2.2 + Math.min(sung, 8) * 0.8 + flash * 7) * Math.sqrt(clamp(z, 0.4, 1.6));
    g.drawImage(sprites[s.tint], sx - size * 5, sy - size * 5, size * 10, size * 10); g.fillStyle = '#fff'; g.beginPath(); g.arc(sx, sy, size, 0, 7); g.fill();
    g.strokeStyle = TINT[s.tint]; g.lineWidth = 1; g.globalAlpha = 0.5 + flash * 0.5; g.beginPath(); g.moveTo(sx - size * 3, sy); g.lineTo(sx + size * 3, sy); g.moveTo(sx, sy - size * 3); g.lineTo(sx, sy + size * 3); g.stroke();
    if (flash > 0.05 && sung > 1) { g.beginPath(); g.arc(sx, sy, size + (1 - flash) * 50, 0, 7); g.stroke(); }
    const lw = s.text.length * fs * 0.55, clear = s.text && !taken.some((p) => Math.abs(p[0] - sx) < (p[2] + lw) / 2 + 6 && Math.abs(p[1] - sy) < fs * 1.7); if (clear) taken.push([sx, sy, lw]);
    if (s.text && (clear || flash > 0.3)) { g.globalAlpha = clamp(Math.max(flash, out * (s.text.length > 3 ? 0.75 : 0), 0.28 * (1 - out)) * 1.6); g.fillStyle = '#eaf6ff'; g.font = `600 ${fs * (1 + flash * 0.5)}px ${FONT}`; g.fillText(s.text, sx, sy + size + 7); }
    g.globalAlpha = 1;
  }
  shade(g, w, h, '7,26,44', 1 - out * 0.4); finaleTitle(g, song, w, h, h * 0.91, out, '#fff');
  return out;
}
/** Dark foot of the picture, behind the lyric line. */
function shade(g, w, h, rgb, a = 1) { const s = g.createLinearGradient(0, h * 0.66, 0, h); s.addColorStop(0, `rgba(${rgb},0)`); s.addColorStop(0.6, `rgba(${rgb},${0.7 * a})`); s.addColorStop(1, `rgba(${rgb},${0.9 * a})`); g.fillStyle = s; g.fillRect(0, h * 0.66, w, h * 0.34); }

// ---------------------------------------------------------------------
// Living Sky: the weather follows the meaning of the words
// ---------------------------------------------------------------------
const Sc = (top, low, sea, o = {}) => ({ top, low, sea, sun: -1, stars: 0, moon: 0, rain: 0, wind: 0, snow: 0, fire: 0, boat: 0, ribbon: 0, cloud: 0.2, ...o });
const SCENE = {
  dawn: Sc([86, 150, 190], [255, 214, 170], [58, 122, 150], { sun: 0.12 }), sun: Sc([92, 172, 214], [255, 236, 200], [36, 128, 156], { sun: 0.6 }),
  sea: Sc([92, 172, 214], [226, 240, 232], [36, 128, 156], { sun: 0.5, boat: 1 }), wind: Sc([112, 148, 170], [214, 214, 196], [62, 112, 128], { sun: 0.4, wind: 1, cloud: 0.8 }),
  rain: Sc([52, 68, 88], [122, 138, 150], [38, 62, 80], { rain: 1, cloud: 1, wind: 0.4 }), night: Sc([9, 16, 44], [38, 58, 104], [14, 28, 58], { stars: 1, moon: 1 }),
  fire: Sc([18, 14, 38], [96, 44, 52], [28, 22, 46], { stars: 0.8, fire: 1 }), snow: Sc([58, 76, 112], [170, 190, 214], [74, 98, 130], { snow: 1, stars: 0.2, moon: 0.5, cloud: 0.7 }),
  dusk: Sc([94, 74, 120], [240, 150, 120], [86, 62, 104], { sun: 0.05, stars: 0.25 }), gold: Sc([222, 92, 78], [255, 205, 132], [140, 62, 84], { sun: 0.18, ribbon: 1, cloud: 0.35 })
};
/** One scene per line: from its words, else from where it sits in the song. */
export function sceneNames(song) {
  const calm = ['dawn', 'sea', 'dusk', 'night']; let held = null, heldUntil = -1;
  return song.lines.map((l, i) => {
    const tags = l.words.map((w) => meaningOf(w.key)).filter((x) => x && x !== 'fall');
    const main = tags.find((x) => x !== 'love');
    if (main) { held = main; heldUntil = i + 2; return { name: main, tags }; }
    if (held && i <= heldUntil && song.lines[i - 1]?.section === l.section) return { name: held, tags };
    return { name: l.chorus ? 'gold' : calm[(l.section + (song.seed % 4)) % 4], tags };
  });
}
function skyScenes(song) {
  return sceneNames(song).map(({ name, tags }) => { const s = { ...SCENE[name] }; for (const x of tags) { if (x === 'love') s.ribbon = 1; else if (x === 'sea') s.boat = 1; else if (x === 'night' && name !== 'sun') s.stars = 1; else if (x === 'rain' || x === 'snow' || x === 'fire' || x === 'wind') s[x] = Math.max(s[x], 0.8); } return s; });
}
const RND = (() => { const r = rng(11); return Array.from({ length: 220 }, () => [r(), r(), r()]); })();
const rgb = (c, k = 1) => `rgb(${c.map((v) => Math.round(clamp(v * k, 0, 255))).join()})`;
const ridge = (x, s) => Math.sin(x * 3.1 + s) * 0.5 + Math.sin(x * 7.3 + s * 2) * 0.22 + Math.sin(x * 17 + s) * 0.06;
export function drawSky(g, w, h, t, song, f) {
  const list = song.cache.sky ||= skyScenes(song), i0 = Math.max(0, lineIndexAt(song, t)), A = list[Math.max(0, i0 - 1)], B = list[i0], kk = ease((t - song.lines[i0].start) / 1.6), s = {};
  for (const key in B) s[key] = Array.isArray(B[key]) ? B[key].map((c, j) => mix(A[key][j], c, kk)) : mix(A[key], B[key], kk);
  const H = h * 0.64, m = Math.min(w, h), b = f.beat || 0;
  let q = g.createLinearGradient(0, 0, 0, H); q.addColorStop(0, rgb(s.top)); q.addColorStop(1, rgb(s.low)); g.fillStyle = q; g.fillRect(0, 0, w, H + 1);
  if (s.stars > 0.02) { g.fillStyle = '#fff'; for (const [x, y, z] of RND) { g.globalAlpha = s.stars * (0.4 + 0.6 * Math.abs(Math.sin(t * (0.6 + z) + x * 40))) * (1 - y * 0.7); const d = 0.8 + z * z * 2.4; g.fillRect(x * w, y * H, d, d); } g.globalAlpha = 1; }
  if (s.moon > 0.02) { const x = w * 0.76, y = h * 0.2, R = m * 0.065; g.globalAlpha = s.moon; q = g.createRadialGradient(x, y, R * 0.8, x, y, R * 4); q.addColorStop(0, '#fdf6d855'); q.addColorStop(1, '#fdf6d800'); g.fillStyle = q; g.fillRect(x - R * 4, y - R * 4, R * 8, R * 8); disc(g, x, y, R, '#fbf3d6'); for (const [a, c, d] of [[-0.3, -0.2, 0.2], [0.3, 0.3, 0.15], [0.1, -0.5, 0.1]]) disc(g, x + a * R, y + c * R, d * R, '#e5dcbc'); g.globalAlpha = 1; }
  const sunY = H - s.sun * h * 0.55;
  if (s.sun > -0.6) { const R = m * 0.1 * (1 + b * 0.05); q = g.createRadialGradient(w * 0.34, sunY, R * 0.5, w * 0.34, sunY, R * 6); q.addColorStop(0, '#fff2c8cc'); q.addColorStop(0.3, '#ffe2a044'); q.addColorStop(1, '#ffe2a000'); g.fillStyle = q; g.fillRect(0, 0, w, H); disc(g, w * 0.34, sunY, R, '#fff4d4'); }
  for (let i = 0; i < 7; i++) {
    const [a, y0, c] = RND[i], x = ((a * 1.4 + t * (0.006 + s.wind * 0.02) * (1 + c)) % 1.4 - 0.2) * w, y = h * (0.07 + y0 * 0.26), R = m * (0.07 + c * 0.06); g.globalAlpha = clamp(s.cloud * 1.1 - i * 0.07) * 0.75; if (g.globalAlpha < 0.02) continue;
    g.fillStyle = rgb(s.low.map((v, j) => mix(v, s.rain > 0.3 ? s.top[j] : 255, 0.45))); g.beginPath(); for (const [dx, dy, k] of [[-1.5, 0.25, 0.6], [-0.7, -0.1, 0.9], [0.2, -0.3, 1.1], [1.1, 0, 0.8], [1.8, 0.3, 0.5]]) { g.moveTo(x + dx * R + k * R, y + dy * R); g.ellipse(x + dx * R, y + dy * R, k * R, k * R * 0.62, 0, 0, 7); } g.fill();
  } g.globalAlpha = 1;
  const hill = (base, amp, seed, col) => { g.fillStyle = col; g.beginPath(); g.moveTo(0, H); for (let i = 0; i <= 50; i++) g.lineTo(i / 50 * w, base - ridge(i / 50, seed) * amp - amp * 0.4); g.lineTo(w, H); g.fill(); }, white = (c) => c.map((v) => mix(v, 232, s.snow * 0.85));
  hill(H - h * 0.03, h * 0.09, 1.2, rgb(white(s.low.map((v, i) => mix(v, s.top[i], 0.45))), 0.92)); hill(H, h * 0.07, 4.4, rgb(white(s.top.map((v, i) => mix(v, s.sea[i], 0.6))), 0.72));
  const fx = w * 0.72, fy = H - ridge(0.72, 4.4) * h * 0.07 - h * 0.028;
  if (s.fire > 0.02) {
    q = g.createRadialGradient(fx, fy, 0, fx, fy, m * 0.55); q.addColorStop(0, `rgba(255,150,60,${0.6 * s.fire})`); q.addColorStop(1, 'rgba(255,110,40,0)'); g.fillStyle = q; g.fillRect(0, 0, w, h); g.globalAlpha = s.fire;
    ['#d8401f', '#ee6a25', '#fb9a35', '#ffc95c', '#fff1b8'].forEach((c, i) => { const k = 1 - i * 0.19, fl = Math.sin(t * 9 + i * 2) * 0.12; g.fillStyle = c; g.beginPath(); g.moveTo(fx - m * 0.05 * k, fy); g.quadraticCurveTo(fx - m * 0.06 * k, fy - m * 0.07 * k, fx + fl * m * 0.12, fy - m * (0.17 + fl * 0.1 + b * 0.03) * k); g.quadraticCurveTo(fx + m * 0.06 * k, fy - m * 0.07 * k, fx + m * 0.05 * k, fy); g.fill(); });
    g.fillStyle = '#ffc070'; for (let i = 0; i < 26; i++) { const [a, c] = RND[i + 20], k = (t * (0.25 + c * 0.3) + a) % 1; g.globalAlpha = s.fire * (1 - k); g.fillRect(fx + (a - 0.5) * m * 0.12 + Math.sin(t * 3 + i) * k * 20, fy - m * 0.1 - k * h * 0.4, 2.5, 2.5); } g.globalAlpha = 1;
  }
  q = g.createLinearGradient(0, H, 0, h); q.addColorStop(0, rgb(s.sea.map((v, i) => mix(v, s.low[i], 0.45)))); q.addColorStop(1, rgb(s.sea, 0.6)); g.fillStyle = q; g.fillRect(0, H, w, h - H);
  for (let i = 0; i < 20; i++) { const k = (i / 20) ** 1.6, y = H + k * (h - H); g.strokeStyle = `rgba(255,255,255,${0.05 + 0.13 * (1 - k)})`; g.lineWidth = 1 + k * 2; g.beginPath(); for (let j = 0; j <= 28; j++) g.lineTo(j / 28 * w, y + Math.sin(j * 1.15 * (1.4 - k) + t * (1 + s.wind) + i * 1.7) * (1 + k * 6)); g.stroke(); }
  const [lx, lc] = s.sun > -0.2 ? [w * 0.34, '#fff0c0'] : s.fire > 0.3 ? [fx, '#ff9a4a'] : [w * 0.76, '#eef0dc']; g.fillStyle = lc;
  for (let i = 0; i < 22; i++) { const k = i / 22, L = m * (0.05 + k * 0.1) * (0.6 + 0.4 * Math.sin(t * 2.4 + i * 1.9)); g.globalAlpha = 0.45 * (1 - k); g.fillRect(lx - L + Math.sin(t + i) * 6, H + 4 + k * (h - H), L * 2, 2 + k * 2); } g.globalAlpha = 1;
  if (s.ribbon > 0.02) { g.globalAlpha = s.ribbon; g.lineCap = 'round'; for (const [lw, off, c] of [[18, 0, '#ffd25e30'], [6, 0, '#ffe08a'], [2, 9, '#ffe08a']]) { g.strokeStyle = c; g.lineWidth = lw * (1 + b * 0.4); g.beginPath(); for (let i = 0; i <= 60; i++) { const x = i / 60; g.lineTo(x * w * 1.02 - w * 0.01, h * 0.4 + Math.sin(x * 6 + t * 0.9) * h * 0.09 + Math.sin(x * 13 - t * 1.3) * h * 0.025 + off); } g.stroke(); } g.globalAlpha = 1; }
  if (s.boat > 0.02) { const k = m * 0.0022, tri = (c, ...p) => { g.fillStyle = c; g.beginPath(); p.forEach(([a, d]) => g.lineTo(a, d)); g.fill(); }; g.save(); g.globalAlpha = s.boat; g.translate(w * (0.5 - 0.3 * Math.cos(t * 0.05)), H + h * 0.07 + Math.sin(t * 1.5) * 5); g.rotate(Math.sin(t * 1.2) * 0.06 * (1 + s.wind)); g.scale(k, k); tri('#fffaf0', [0, -52], [-26, -8], [0, -8]); tri('#dccfc0', [0, -52], [26, -8], [0, -8]); tri('#fff', [-48, -14], [0, -6], [0, 16], [-28, 16]); tri('#e9ddd0', [48, -14], [0, -6], [0, 16], [28, 16]); g.restore(); }
  if (s.rain > 0.02) { g.strokeStyle = 'rgba(214,230,240,.55)'; g.lineWidth = 1.5; g.globalAlpha = s.rain; g.beginPath(); for (const [a, c, d] of RND) { const y = ((c + t * (1.1 + d * 0.6)) % 1) * h, x = ((a + y / h * 0.08) % 1) * w; g.moveTo(x, y); g.lineTo(x - 3, y - 16 - d * 14); } g.stroke(); for (let i = 0; i < 24; i++) { const [a, c, d] = RND[i + 60], k = (t * 1.6 + d) % 1; g.globalAlpha = s.rain * (1 - k) * 0.6; g.beginPath(); g.ellipse(a * w, H + 10 + c * (h - H), k * 18, k * 5, 0, 0, 7); g.stroke(); } g.globalAlpha = 1; }
  if (s.snow > 0.02) { g.globalAlpha = s.snow * 0.9; for (const [a, c, d] of RND) disc(g, (a + Math.sin(t * 0.7 + c * 20) * 0.015) * w, ((c + t * (0.05 + d * 0.07)) % 1) * h, 1.2 + d * 3, '#fff'); g.globalAlpha = 1; }
  shade(g, w, h, '10,16,24', 0.8);
  return 0;
}
function disc(g, x, y, r, c) { g.fillStyle = c; g.beginPath(); g.arc(x, y, Math.max(0, r), 0, 7); g.fill(); }

// ---------------------------------------------------------------------
// Lyric Garden: verses grow eight plants, choruses open the flowers
// ---------------------------------------------------------------------
const PETALS = [['#e8443a', '#ffb199'], ['#ffffff', '#f7d6de'], ['#f4b41f', '#fff0ae'], ['#d9468c', '#ffc3dc']];
const SPOT = [0.31, 0.68, 0.14, 0.86, 0.42, 0.57, 0.225, 0.775], TALL = [0.62, 0.57, 0.46, 0.5, 0.36, 0.42, 0.33, 0.3];
/** Shares the song's lines out over eight plants: growth, leaves and the moments their flowers open. */
export function planPlants(song) {
  const verse = song.lines.filter((l) => !l.chorus), grow = verse.length >= 4 ? verse : song.lines, n = Math.min(8, grow.length), plants = [];
  for (let p = 0; p < n; p++) {
    const mine = grow.slice(Math.floor(p * grow.length / n), Math.floor((p + 1) * grow.length / n)); let words = mine.flatMap((l) => l.words);
    words = words.some((w) => w.text.length < 11) ? words.filter((w) => w.text.length < 11) : words; if (words.length > 9) { const keep = new Set([...words].sort((a, b) => b.text.length - a.text.length).slice(0, 9)); words = words.filter((w) => keep.has(w)); }
    plants.push({ start: mine[0].start, end: mine.at(-1).end, mine, leaves: words, seed: hash(mine[0].key), petals: 5 + (mine[0].words.length % 6), opens: [] });
  }
  for (const c of song.lines.filter((l) => l.chorus && !grow.includes(l))) { // open the least-bloomed plant that is already up
    const up = plants.filter((p) => p.start < c.start); if (!up.length) continue;
    const pick = up.reduce((a, b) => (b.opens.length < a.opens.length ? b : a)); pick.opens.push(c.start);
  }
  for (const p of plants) if (!p.opens.length) p.opens.push(p.end);
  return plants;
}
const GRASS = (() => { const r = rng(3); return Array.from({ length: 130 }, () => [r(), r(), r()]); })();
export function drawGarden(g, w, h, t, song, f) {
  const plants = song.cache.garden ||= planPlants(song), m = Math.min(w, h), G = h * 0.8, b = f.beat || 0, fin = finaleAt(song, t);
  let q = g.createLinearGradient(0, 0, 0, h); q.addColorStop(0, '#f9b9a0'); q.addColorStop(0.7, '#fde2b8'); q.addColorStop(1, '#fbeccb'); g.fillStyle = q; g.fillRect(0, 0, w, h); disc(g, w * 0.5, h * 0.4, m * (0.3 + b * 0.008), '#fff4dc');
  g.fillStyle = '#e59f86'; g.beginPath(); g.moveTo(0, h); for (let i = 0; i <= 40; i++) g.lineTo(i / 40 * w, G - h * 0.05 - Math.sin(i / 40 * 5 + 1) * h * 0.035); g.lineTo(w, h); g.fill();
  for (let i = plants.length - 1; i >= 0; i--) {
    const P = plants[i]; if (t <= P.start) continue;
    let sung = 0; for (const l of P.mine) sung += clamp((t - l.start) / Math.min(3.6, l.end - l.start)); const p = sung / P.mine.length, grow = 1 - (1 - p) ** 1.6;
    const sway = Math.sin(t * 0.9 + i * 1.3) * 0.005 * w, x0 = SPOT[i] * w, top = TALL[i] * h, bend = (P.seed % 100 / 100 - 0.5) * w * 0.07, pt = (k) => [x0 + bend * Math.sin(k * 2.6) + sway * k * k * 4, G + 8 - top * k];
    g.strokeStyle = i % 2 ? '#2f6b4f' : '#1f5a45'; g.lineWidth = clamp(m * 0.011, 4, 9); g.lineCap = 'round'; g.beginPath(); for (let k = 0; k <= 20; k++) g.lineTo(...pt(k / 20 * grow)); g.stroke();
    P.leaves.forEach((wd, j) => { const at = 0.12 + j / P.leaves.length * 0.74, k = ease((t - wd.start - 0.1) / 0.7) * clamp((grow - at) * 12); if (k <= 0) return; const [x, y] = pt(at), sd = j % 2; leaf(g, x, y, (sd ? -0.45 : Math.PI + 0.45) + sway * 0.004, Math.min(m * 0.17, w * 0.125) * k * (1 - at * 0.25), i % 2 ? '#3f8a62' : '#2d7554', wd.text.replace(/[^\p{L}\p{M}\p{N}'’-]/gu, '')); });
    const [x, y] = pt(grow), opened = P.opens.filter((o) => o <= t), o = opened.length ? ease((t - opened[0]) / 1.5) : 0, pal = PETALS[i % 4];
    if (o <= 0) { g.fillStyle = '#2d7554'; g.beginPath(); g.ellipse(x, y - m * 0.012, m * 0.016 * grow, m * 0.028 * grow, 0, 0, 7); g.fill(); g.fillStyle = pal[0]; g.beginPath(); g.ellipse(x, y - m * 0.03, m * 0.009 * grow, m * 0.018 * grow, 0, 0, 7); g.fill(); continue; }
    const since = t - opened.at(-1), more = opened.length > 1 ? Math.min(3, opened.length - 2 + ease(since / 1.2)) : 0, R = m * 0.085 * (1 + more * 0.12), pulse = 1 + b * (since < 5 ? 0.08 : 0.03);
    g.save(); g.translate(x, y); g.rotate(Math.sin(t * 0.8 + i) * 0.08 + (1 - o) * 1.2);
    for (const [ring, sz] of more > 0.05 ? [[0.25, 1.12], [0, 1], [0.5, 0.66]] : [[0, 1], [0.5, 0.66]]) for (let k = 0; k < P.petals; k++) { g.save(); g.rotate((k + ring) / P.petals * Math.PI * 2); g.fillStyle = ring === 0.5 ? pal[1] : pal[0]; g.strokeStyle = '#7a1f2a22'; g.beginPath(); g.ellipse(0, -R * sz * o * pulse * 0.62, R * sz * Math.min(0.42, 3 / P.petals) * o, R * sz * 0.56 * o, 0, 0, 7); g.fill(); g.stroke(); g.restore(); }
    disc(g, 0, 0, R * 0.2 * o, '#5b2c1c'); for (let k = 0; k < 9; k++) disc(g, Math.cos(k * 0.7) * R * 0.14 * o, Math.sin(k * 0.7) * R * 0.14 * o, R * 0.03 * o, '#f6c343'); g.restore();
    for (let k = 0; k < 10; k++) { const a = (since - 0.6) / 4 - k * 0.05; if (a <= 0 || a >= 1) continue; g.globalAlpha = 1 - a; g.fillStyle = pal[0]; g.beginPath(); g.ellipse(x + Math.sin(k * 2.4) * R + a * w * 0.09, y + a * h * 0.4 + Math.sin(a * 9 + k) * 9, 5, 3, a * 8 + k, 0, 7); g.fill(); g.globalAlpha = 1; }
  }
  g.fillStyle = '#2b5f46'; g.beginPath(); g.moveTo(0, h); for (let i = 0; i <= 40; i++) g.lineTo(i / 40 * w, G + Math.sin(i * 0.8) * 4); g.lineTo(w, h); g.fill();
  g.strokeStyle = '#2b5f46'; g.lineWidth = 3; g.beginPath(); for (const [a, c, d] of GRASS) { const x = a * w, L = h * (0.02 + c * 0.05); g.moveTo(x, G + 6); g.quadraticCurveTo(x, G - L * 0.6, x + (d - 0.5) * 18 + Math.sin(t * 1.3 + a * 12) * 5, G - L); } g.stroke();
  finaleTitle(g, song, w, h, h * 0.9, fin, '#fff8e2');
  return fin;
}
function leaf(g, x, y, a, L, c, word) {
  g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = c; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(L * 0.45, -L * 0.34, L, 0); g.quadraticCurveTo(L * 0.45, L * 0.34, 0, 0); g.fill(); g.strokeStyle = '#ffffff44'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, 0); g.lineTo(L * 0.9, 0); g.stroke();
  if (word && L > 34) { if (Math.cos(a) < 0) { g.translate(L, 0); g.rotate(Math.PI); } g.fillStyle = '#fffbe9'; g.font = `600 ${Math.min(L * 0.2, L * 1.05 / Math.max(3, word.length))}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(word, L * 0.5, 0, L * 0.8); } g.restore();
}

// ---------------------------------------------------------------------
// Jumping Letters and Acting Words: the lyrics are the picture
// ---------------------------------------------------------------------
/** Rows of words that fit `max`, each with its x position (right to left for Arabic, Urdu, Hebrew). */
function setRows(g, l, w, max, fontOf, gap) {
  if (UNSPACED.test(l.text) && !/\s/.test(l.text)) gap *= 0.15; // written without spaces
  const rows = [[]]; let x = 0;
  for (const wd of l.words) { g.font = fontOf(wd); const m = g.measureText(wd.text).width; if (x && x + m > max) { rows.push([]); x = 0; } rows.at(-1).push({ wd, m }); x += m + gap; }
  const rtl = RTL.test(l.text);
  for (const row of rows) { let px = (w - row.reduce((n, q) => n + q.m + gap, -gap)) / 2; for (const q of rtl ? [...row].reverse() : row) { q.x = px; px += q.m + gap; } }
  return rows;
}
/** Largest size at which the line fits the box. */
function fitRows(g, l, w, h, size, make) { for (let k = 0; k < 8; k++, size *= 0.85) { const rows = make(size); if (rows.length * size * 1.15 <= h && rows.every((r) => r.every((q) => q.m <= w * 0.92))) return { rows, size }; } return { rows: make(size), size }; }
const titleLine = (song, t) => ({ i: Math.floor(t / 4), text: song.title, words: splitWords(song.title || '♪').map((x, j) => ({ text: x, key: wordKey(x), start: Math.floor(t / 4) * 4 + j * 0.35, end: Math.floor(t / 4) * 4 + j * 0.35 + 0.35 })) });
const PAINT = [['#f2c230', '#1d1a16', '#e2412e'], ['#e2412e', '#fff4e0', '#1d1a16'], ['#1f6f78', '#fff4e0', '#e08a1e'], ['#f3e9d8', '#1d1a16', '#e2412e']];
export function drawLetters(g, w, h, t, song, f) {
  const l = song.synthetic ? titleLine(song, t) : lineAt(song, t), b = f.beat || 0, [bg, ink, pop] = PAINT[(l ? l.i : 3) % 4]; g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.globalAlpha = 0.9; disc(g, w * (0.2 + 0.6 * ((l ? l.i * 0.37 : 0.5) % 1)), h * 0.5, Math.min(w, h) * (0.22 + b * 0.05), pop); g.globalAlpha = 1; if (!l) return 0;
  const font = (s) => `800 ${s}px ${FONT}`, { rows, size } = fitRows(g, l, w, h * 0.72, Math.min(w * 0.13, h * 0.2), (s) => setRows(g, l, w, w * 0.88, () => font(s), s * 0.27));
  g.font = font(size); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = ink; const whole = JOINED.test(l.text);
  rows.forEach((row, r) => { const y = h / 2 + (r - (rows.length - 1) / 2) * size * 1.1; for (const { wd, m, x } of row) {
    const parts = whole ? [wd.text] : [...wd.text]; let px = x; const sum = parts.reduce((n, c) => n + g.measureText(c).width, 0) || 1;
    parts.forEach((c, i) => { const cw = g.measureText(c).width * m / sum, k = clamp((t - wd.start - (wd.end - wd.start) * i / parts.length * 0.7) / 0.22); if (k > 0) { const e = 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2; g.save(); g.translate(px + cw / 2, y - b * 6 * (i % 2)); g.rotate((1 - e) * (i % 2 ? 1 : -1)); g.scale(e, e); g.fillText(c, 0, 0); g.restore(); } px += cw; });
  } }); return 0;
}
export function drawActing(g, w, h, t, song, f) {
  g.fillStyle = '#efe6d6'; g.fillRect(0, 0, w, h); const l = song.synthetic ? titleLine(song, t) : lineAt(song, t); if (!l) return 0;
  // Words with a meaning act it out; if the line has none, its longest word takes the stage
  const longest = l.words.reduce((a, c) => (c.text.length > a.text.length ? c : a)), any = l.words.some((x) => meaningOf(x.key)), role = (x) => meaningOf(x.key) || (!any && x === longest ? 'big' : null);
  const font = (x, s) => (role(x) ? `800 ${s * 1.4}px ${FONT}` : `500 ${s * 0.75}px ${FONT}`), { rows, size } = fitRows(g, l, w, h * 0.5, Math.min(w * 0.1, h * 0.14), (s) => setRows(g, l, w, w * 0.86, (x) => font(x, s), s * 0.3));
  g.textBaseline = 'middle'; const b = f.beat || 0;
  rows.forEach((row, r) => { const y = h / 2 + (r - (rows.length - 1) / 2) * size * 1.8; for (const { wd, m, x } of row) {
    const a = t - wd.start; if (a <= 0) continue; const act = role(wd), M = m / 2, s = act ? size * 1.4 : size, k = ease(a / 0.35), put = (c = '#2b2320') => { g.fillStyle = c; g.fillText(wd.text, 0, 0); };
    g.save(); g.globalAlpha = k; g.translate(x + M, y); g.font = font(wd, size); g.textAlign = 'center';
    if (act === 'rain') { g.strokeStyle = '#2d7fb0'; g.lineWidth = 3; g.beginPath(); for (let i = 0; i < 14; i++) { const p = (t * 1.4 + i * 0.37) % 1; g.moveTo(-M + i * M / 7, s * 0.35 + p * s * 1.4); g.lineTo(-M + i * M / 7, s * 0.35 + p * s * 1.4 + 11); } g.stroke(); put('#2d7fb0'); }
    else if (act === 'fall') { const p = clamp(a - 0.3, 0, 1); g.translate(0, p * p * s * 0.5); g.rotate(p * 0.16); put(); }
    else if (act === 'fire') { for (let i = 0; i < 9; i++) { const p = (t * 1.1 + i * 0.29) % 1; g.globalAlpha = k * (1 - p); disc(g, -M * 0.8 + i * M * 0.2, -s * 0.3 - p * s * 0.9, (1 - p) * s * 0.13, '#ee7a25'); } g.globalAlpha = k; put('#d9441f'); }
    else if (act === 'snow') { put('#5f86a8'); for (let i = 0; i < 20; i++) { const p = (t * 0.35 + i * 0.137) % 1; disc(g, Math.sin(i * 4) * M, -s + p * s * 1.9, 4, '#fff'); } }
    else if (act === 'sea') { g.rotate(Math.sin(t * 2) * 0.07); g.translate(0, Math.sin(t * 2.4) * 6); put('#1f6f78'); g.strokeStyle = '#1f6f78'; g.lineWidth = 4; g.beginPath(); for (let i = 0; i <= 24; i++) g.lineTo(-M + i * M / 12, s * 0.62 + Math.sin(i * 0.8 + t * 4) * 5); g.stroke(); }
    else if (act === 'wind') { g.transform(1, 0, -0.25 - Math.sin(t * 5) * 0.12, 1, 0, 0); put('#5b7d74'); }
    else if (act === 'sun') { g.fillStyle = '#e8a417'; for (let i = 0; i < 12; i++) { g.save(); g.rotate(i * Math.PI / 6 + t * 0.3); g.fillRect(M * 1.04, -2, s * 0.22 * (1 + b), 4); g.restore(); } put('#d8920a'); }
    else if (act === 'love') { const p = 1 + b * 0.12; g.scale(p, p); put('#c9264f'); }
    else if (act === 'night') { g.fillStyle = '#1b2a52'; g.fillRect(-M - s * 0.12, -s * 0.6, m + s * 0.24, s * 1.2); put('#fff3c9'); for (let i = 0; i < 6; i++) { g.globalAlpha = k * Math.abs(Math.sin(t * 2 + i)); disc(g, Math.sin(i * 5) * M, (i % 2 ? -0.48 : 0.48) * s, 2.5, '#fff'); } }
    else if (act === 'big') { const p = 1 + 0.25 * Math.exp(-a * 5) + b * 0.04; g.scale(p, p); put('#b3263a'); } else put();
    g.restore();
  } }); return 0;
}

// ---------------------------------------------------------------------
// Beat Valley: a landscape that jumps with the beat
// ---------------------------------------------------------------------
export function drawValley(g, w, h, t, song, f) {
  const b = f.beat || 0, H = h * 0.42, c = clothGround(song.cover?.[0], 0.46) || '#c2432f'; let q = g.createLinearGradient(0, 0, 0, H); q.addColorStop(0, '#0b1d1f'); q.addColorStop(1, c); g.fillStyle = q; g.fillRect(0, 0, w, H + 1); g.fillStyle = '#0c1112'; g.fillRect(0, H, w, h);
  disc(g, w / 2, H - h * 0.08, Math.min(w * 0.22, h * 0.13) * (1 + b * 0.12), '#ffd9a0');
  const N = 24, C = 20, step = t * 3, z0 = step % 1, base = Math.floor(step), hgt = (x, z) => { const s = Math.abs(x) / 10; return (Math.sin(x * 1.3 + z * 0.7) + Math.sin(z * 1.1 - x * 0.4)) * s * 1.1 * (0.55 + b * 0.9) + s * s * 1.4; }, fo = Math.max(h * 0.95, w * 0.5);
  for (let i = N; i > 0; i--) { const z = i - z0 + 0.6, pts = []; for (let j = 0; j <= C; j++) { const x = j - C / 2, k = fo / z; pts.push([w / 2 + x * k, H + (1.5 - hgt(x, i + base)) * k]); } g.fillStyle = '#0c1112'; g.strokeStyle = `rgba(255,${150 + i * 3},${90 + i * 4},${clamp(1.2 - z / N)})`; g.lineWidth = clamp(5 / z, 0.7, 3); g.beginPath(); pts.forEach((p) => g.lineTo(...p)); g.stroke(); g.lineTo(w * 3, h * 2); g.lineTo(-w * 2, h * 2); g.fill(); }
  shade(g, w, h, '8,12,12', 0.8); return 0;
}

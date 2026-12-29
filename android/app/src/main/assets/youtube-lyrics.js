/**
 * Lyrics YouTube itself shows for a song: the timed or plain lyrics of YouTube Music, and lyrics the
 * uploader wrote in the video's description. YouTube has no public lyrics API, so this may stop
 * working at any time; every caller treats a failure as "nothing found". Asked last, for one song at
 * a time, and it stops at the first refusal. A web page may not call YouTube, so the website asks
 * through /api/lyrics and the Android app through its own connection (phoneTransport).
 */
import { songFit, plainTitle } from './song-match.js';

const WEB = { clientName: 'WEB', clientVersion: '2.20261201.00.00', hl: 'en' };
const MUSIC = { clientName: 'WEB_REMIX', clientVersion: '1.20261201.01.00', hl: 'en' };
const MUSIC_TIMED = { clientName: 'ANDROID_MUSIC', clientVersion: '7.21.50', hl: 'en' };
const SONGS_ONLY = 'EgWKAQIIAWoKEAkQBRAKEAMQBA==';

async function direct(host, endpoint, body) {
  const res = await fetch(`https://${host}/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(7000)
  });
  if (!res.ok) throw new Error(`YouTube HTTP ${res.status}`);
  return res.text();
}

/** Every value stored under `key`, anywhere in the answer. */
function pick(node, key, out = []) {
  if (!node || typeof node !== 'object') return out;
  for (const [k, v] of Object.entries(node)) {
    if (k === key) out.push(v);
    pick(v, key, out);
  }
  return out;
}

const textOf = (t) => t?.simpleText || (t?.runs || []).map((r) => r.text).join('') || '';
const seconds = (s) => (/^\d+(?::\d{2}){1,2}$/.test(s) ? s.split(':').reduce((a, b) => a * 60 + Number(b), 0) : 0);
const squash = (s) => String(s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

const stamp = (ms) => `[${String(Math.floor(ms / 60000)).padStart(2, '0')}:${((ms % 60000) / 1000).toFixed(2).padStart(5, '0')}]`;

/** YouTube Music's lyrics for one video, timed when it has them. */
async function musicLyrics(ask, videoId) {
  const next = await ask('music.youtube.com', 'next', MUSIC, { videoId });
  const browseId = pick(next, 'browseId').find((id) => /^MPLY/.test(id));
  if (!browseId) return null;
  const timed = await ask('music.youtube.com', 'browse', MUSIC_TIMED, { browseId }).catch(() => null);
  const lines = (pick(timed, 'timedLyricsData')[0] || [])
    .map((l) => ({ ms: Number(l?.cueRange?.startTimeMilliseconds), text: String(l?.lyricLine || '').trim() }))
    .filter((l) => Number.isFinite(l.ms));
  if (lines.filter((l) => /\p{L}/u.test(l.text)).length >= 4) {
    return { syncedLyrics: lines.map((l) => `${stamp(l.ms)}${l.text === '♪' ? '' : l.text}`).join('\n'), plainLyrics: '' };
  }
  const page = await ask('music.youtube.com', 'browse', MUSIC, { browseId });
  const plain = textOf(pick(page, 'musicDescriptionShelfRenderer')[0]?.description).replace(/\r/g, '').trim();
  return plain.length > 60 ? { syncedLyrics: '', plainLyrics: plain } : null;
}

const HEADING = /^[^\p{L}]*(?:(?:full|song|video)\s+)*(?:lyrics?|লিরিক্স?|গানের কথা|কথা|लिरिक्स|गीत के बोल|बोल|பாடல் வரிகள்)(?![\p{L}\p{M}]).{0,80}$/iu;
const NOT_LYRICS = /https?:|www\.|[#©®►▶]|\b(?:subscribe|follow|copyright|spotify|itunes|apple music|instagram|facebook|stream|download|all rights|playlist|credits?)\b/i;
const CREDIT_LINE = /^[\p{L}\p{M} .&/]{2,28}\s*[:：–-]\s*\S/u;

/** The lyrics an uploader typed under a "Lyrics:" heading; "" when the description has none. */
export function lyricsInDescription(description) {
  const lines = String(description || '').replace(/\r/g, '').split('\n').map((l) => l.trim());
  let best = [];
  lines.forEach((line, at) => {
    if (line.length > 110 || !HEADING.test(line) || NOT_LYRICS.test(line)) return;
    const block = [];
    let gaps = 0;
    for (const l of lines.slice(at + 1)) {
      if (!l) { if (block.length && ++gaps > 2) break; if (block.length) block.push(''); continue; }
      gaps = 0;
      if (NOT_LYRICS.test(l) || l.length > 140) break;
      if (CREDIT_LINE.test(l) && !block.some(Boolean)) continue; // "Singer: ..." above the first line
      if (!/^\[.*\]$/.test(l)) block.push(l);
    }
    if (block.filter(Boolean).length > best.filter(Boolean).length) best = block;
  });
  const text = best.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const sung = best.filter(Boolean);
  const credits = sung.filter((l) => CREDIT_LINE.test(l)).length;
  return sung.length >= 8 && credits < sung.length / 3 ? text : '';
}

/** The very video that is playing: same title, same length. */
async function findUpload(ask, raw, uploader, duration) {
  const found = await ask('www.youtube.com', 'search', WEB, { query: `${raw} ${uploader}`.trim().slice(0, 200) });
  const rows = pick(found, 'videoRenderer').map((v) => ({ id: v.videoId, title: textOf(v.title), by: textOf(v.ownerText), sec: seconds(textOf(v.lengthText)) }));
  const same = rows.filter((r) => squash(r.title) === squash(raw) && (!duration || !r.sec || Math.abs(r.sec - duration) <= 2));
  return same.find((r) => squash(r.by) === squash(uploader)) || same[0] || null;
}

/** The song on YouTube Music, when the video itself has no lyrics there. */
async function findSong(ask, guess, duration) {
  const who = guess.people ? guess.people.slice(0, 2).join(' ') : guess.artist;
  const found = await ask('music.youtube.com', 'search', MUSIC, { query: `${guess.title} ${who}`.trim(), params: SONGS_ONLY });
  return pick(found, 'musicResponsiveListItemRenderer').slice(0, 10).map((r) => {
    const cols = pick(r.flexColumns, 'text').map(textOf);
    const meta = String(cols[1] || '').split(' • ');
    return { id: pick(r, 'videoId')[0], title: cols[0] || '', artist: meta[0] || '', sec: seconds(meta[meta.length - 1] || '') };
  }).filter((r) => r.id)
    .map((r) => ({ ...r, fit: songFit(guess, r), off: duration && r.sec ? Math.abs(r.sec - duration) : 0 }))
    .filter((r) => r.fit >= 0)
    .sort((a, b) => a.fit - b.fit || a.off - b.off)[0] || null;
}

/** Requests made by the Android app itself; null in a browser. */
export function phoneTransport(bridge = globalThis.window?.LyricWaveNative) {
  if (typeof bridge?.askYoutube !== 'function') return null;
  const waiting = phoneTransport.waiting || (phoneTransport.waiting = new Map());
  window.__lyricwaveYoutube = (id, text) => { waiting.get(id)?.(text); waiting.delete(id); };
  return (host, endpoint, body) => new Promise((resolve, reject) => {
    const id = (phoneTransport.last = (phoneTransport.last || 0) + 1);
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('YouTube timed out')); }, 12000);
    waiting.set(id, (text) => { clearTimeout(timer); if (text) resolve(text); else reject(new Error('YouTube did not answer')); });
    bridge.askYoutube(id, host, endpoint, body);
  });
}

/**
 * @param {{raw?:string, uploader?:string, guesses:Object[], duration?:number}} song `raw` is the title of the playing video
 */
export async function fromYoutube({ raw = '', uploader = '', guesses, duration = 0 }, send = direct) {
  const ask = async (host, endpoint, client, body) => JSON.parse(await send(host, endpoint, JSON.stringify({ context: { client }, ...body })));
  const result = (row, lyrics, source) => ({ source, id: row.id, trackName: plainTitle(row.title), artistName: row.artist || row.by || '', duration: row.sec || 0, ...lyrics });
  // The playing video itself, then the song on YouTube Music, then the video's description
  const video = raw ? await findUpload(ask, raw, uploader, duration) : null;
  let plain = null;
  if (video) {
    const own = await musicLyrics(ask, video.id);
    if (own?.syncedLyrics) return result(video, own, 'youtube-music');
    if (own) plain = result(video, own, 'youtube-music');
  }
  for (const g of plain ? guesses.slice(0, 1) : guesses.slice(0, 2)) {
    const song = await findSong(ask, g, duration);
    if (!song || song.id === video?.id) continue;
    const lyrics = await musicLyrics(ask, song.id);
    if (lyrics?.syncedLyrics) return result(song, lyrics, 'youtube-music');
    if (lyrics) { plain = plain || result(song, lyrics, 'youtube-music'); break; }
  }
  if (plain || !video) return plain;
  const page = await ask('www.youtube.com', 'next', WEB, { videoId: video.id });
  const text = lyricsInDescription(pick(page, 'attributedDescription')[0]?.content);
  return text ? result(video, { syncedLyrics: '', plainLyrics: text }, 'youtube-video') : null;
}

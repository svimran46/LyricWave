/**
 * Cloudflare Pages Function - backup lyrics
 * Endpoint: GET /api/lyrics?title=&artist=&duration=<sec>&alt=[["title","artist"],...]
 *
 * Asked when LRCLIB has no synced lyrics for a song. Looks in Musixmatch (licensed; only when
 * MUSIXMATCH_API_KEY is set, see https://docs.musixmatch.com), NetEase Cloud Music (synced) and
 * Lyrics.ovh (plain text) and YouTube (Music lyrics, video descriptions), none of which can be called
 * from a browser page. Only a song whose title AND artist fit is returned.
 * yt=0  leaves YouTube out. raw=, by=  the title and channel of a playing video, untouched; lrclib=1 asks LRCLIB too (for the
 * Android background service); fresh=1 skips the cached answer (the "Force check" button). Nothing is stored except the edge cache.
 */

import { songGuesses, songFit } from '../../song-match.js';
import { fromYoutube } from '../../youtube-lyrics.js';

const HIT_TTL = 86400;
const MISS_TTL = 1800;
const NETEASE = 'https://music.163.com/api';
const HEADERS = { Referer: 'https://music.163.com/', 'User-Agent': 'Mozilla/5.0 (compatible; LyricWave; +https://lyricwave.pages.dev)' };

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };

function json(body, status = 200, ttl = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': ttl ? `public, max-age=${ttl}` : 'no-store', ...cors }
  });
}

/** JSON or null for "not there"; throws when the service itself failed. */
async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return JSON.parse(await res.text());
}

const TIMED = /^\s*(?:\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\])+/;
const CREDIT = /^[^:：]{1,24}\s*[:：]/;
const CREDIT_WORDS = /[作词詞曲编編制监監录錄混音唱和声聲吉他贝贝斯鼓键键盘出品发行翻译]|lyric|compos|arrang|produc|written|mix|master|vocal|guitar|bass|drum|engineer|publish|label|artist|singer|^(?:op|sp)\b/i;

/** NetEase puts credits ("作词 : ...") on the first timed lines; drop them. Null when no real lyrics are left. */
export function cleanNeteaseLrc(lrc) {
  const lines = String(lrc || '').split(/\r?\n/).filter((l) => TIMED.test(l)).map((l) => l.replace(/\[(\d{1,2}):(\d{2}):(\d{1,3})\]/g, '[$1:$2.$3]'));
  const kept = lines.filter((l) => {
    const text = l.replace(TIMED, '').trim();
    const label = CREDIT.test(text) ? text.split(/[:：]/)[0] : '';
    return !(label && CREDIT_WORDS.test(label)) && !/纯音乐|暂无歌词/.test(text);
  });
  const withText = kept.filter((l) => l.replace(TIMED, '').trim());
  return withText.length >= 4 ? kept.join('\n') : null;
}

async function fromLrclib(guesses, duration) {
  let plain = null;
  for (const g of guesses.slice(0, 3)) {
    const rows = await getJson(`https://lrclib.net/api/search?q=${encodeURIComponent(`${g.title} ${g.artist}`.trim())}`, HEADERS) || [];
    const fits = rows.map((r) => ({ r, fit: songFit(g, { title: r.trackName, artist: r.artistName }), off: duration ? Math.abs((Number(r.duration) || 0) - duration) : 0 }))
      .filter((x) => x.fit >= 0 && x.off <= 12).sort((a, b) => a.fit - b.fit || a.off - b.off).map((x) => x.r);
    const shape = (r) => ({ source: 'lrclib', id: r.id, trackName: r.trackName, artistName: r.artistName, duration: r.duration, syncedLyrics: r.syncedLyrics || '', plainLyrics: r.plainLyrics || '' });
    const synced = fits.find((r) => r.syncedLyrics);
    if (synced) return shape(synced);
    plain = plain || (fits.find((r) => r.plainLyrics) ? shape(fits.find((r) => r.plainLyrics)) : null);
  }
  return plain;
}

async function fromNetease(guesses, duration) {
  for (const g of guesses.slice(0, 4)) {
    const found = await getJson(`${NETEASE}/search/get?type=1&limit=8&s=${encodeURIComponent(`${g.artist} ${g.title}`.trim())}`, HEADERS);
    const rows = (found?.result?.songs || [])
      .map((s) => ({ id: s.id, title: s.name, artist: (s.artists || []).map((a) => a.name).join(', '), duration: Math.round((s.duration || 0) / 1000) }))
      .map((r) => ({ ...r, fit: songFit(g, r), off: duration ? Math.abs(r.duration - duration) : 0 }))
      .filter((r) => r.fit >= 0)
      .sort((a, b) => a.fit - b.fit || a.off - b.off);
    for (const r of rows.slice(0, 2)) {
      const d = await getJson(`${NETEASE}/song/lyric?id=${encodeURIComponent(r.id)}&lv=-1&tv=-1`, HEADERS);
      const lrc = cleanNeteaseLrc(d?.lrc?.lyric);
      if (lrc) return { source: 'netease', id: r.id, trackName: r.title, artistName: r.artist, duration: r.duration, syncedLyrics: lrc, plainLyrics: '' };
    }
  }
  return null;
}

const MUSIXMATCH = 'https://api.musixmatch.com/ws/1.1';

/** Musixmatch says per song where its lyrics may be shown ("XW" is the whole world). */
export function allowedIn(restriction, country) {
  const list = (v) => (Array.isArray(v) ? v.map(String) : []);
  const allowed = list(restriction?.allowed);
  const blocked = list(restriction?.blocked);
  if (blocked.includes('XW') || (country && blocked.includes(country))) return false;
  return !allowed.length || allowed.includes('XW') || Boolean(country && allowed.includes(country));
}

/**
 * Musixmatch, through its official API. Its rules: show the copyright text, link back, load the
 * tracking image, respect country limits, don't keep copies. Plans that only return an excerpt are
 * skipped, because part of a song is worse than another source's whole one.
 */
async function fromMusixmatch(guesses, duration, key, country) {
  const ask = async (method, params) => {
    const d = await getJson(`${MUSIXMATCH}/${method}?${new URLSearchParams({ ...params, apikey: key })}`);
    const code = d?.message?.header?.status_code;
    if (code === 404) return null;
    if (code !== 200) throw new Error(`Musixmatch status ${code}`);
    return d.message.body || null;
  };
  for (const g of guesses.slice(0, 3)) {
    const track = (await ask('matcher.track.get', { q_track: g.title, q_artist: g.artist }))?.track;
    if (!track || track.restricted || songFit(g, { title: track.track_name, artist: track.artist_name }) < 0) continue;
    const id = { commontrack_id: String(track.commontrack_id) };
    const result = (item, extra) => ({
      source: 'musixmatch', id: track.commontrack_id, trackName: track.track_name, artistName: track.artist_name, duration: track.track_length || 0,
      syncedLyrics: '', plainLyrics: '', copyright: String(item.lyrics_copyright || ''), trackingUrl: String(item.pixel_tracking_url || ''),
      link: String(item.backlink_url || track.track_share_url || ''), noStore: true, ...extra
    });
    if (track.has_subtitles) {
      const near = duration ? { f_subtitle_length: String(duration), f_subtitle_length_max_deviation: '3' } : {};
      // A plan without synced lyrics answers 401/403 here; its plain lyrics may still work
      const sub = (await ask('track.subtitle.get', { ...id, subtitle_format: 'lrc', ...near }).catch(() => null))?.subtitle;
      if (sub?.subtitle_body && !sub.restricted && allowedIn(sub.region_restriction, country) && TIMED.test(sub.subtitle_body)) {
        return result(sub, { syncedLyrics: sub.subtitle_body, duration: Number(sub.subtitle_length) || track.track_length || 0 });
      }
    }
    if (track.has_lyrics) {
      const lyr = (await ask('track.lyrics.get', id))?.lyrics;
      const text = String(lyr?.lyrics_body || '').trim();
      if (text && !lyr.restricted && allowedIn(lyr.region_restriction, country) && !/not for commercial use/i.test(text)) return result(lyr, { plainLyrics: text });
    }
  }
  return null;
}

async function fromLyricsOvh(guesses) {
  // It takes about 5 seconds to say no, so the likely names are asked together
  const answers = await Promise.allSettled(guesses.filter((g) => g.artist).slice(0, 2).map(async (g) => {
    const d = await getJson(`https://api.lyrics.ovh/v1/${encodeURIComponent(g.artist)}/${encodeURIComponent(g.title)}`);
    const text = String(d?.lyrics || '').replace(/\r/g, '').replace(/^Paroles de la chanson .*\n/i, '').replace(/\n{3,}/g, '\n\n').trim();
    return text.length > 60 ? { source: 'lyrics.ovh', id: null, trackName: g.title, artistName: g.artist, duration: 0, syncedLyrics: '', plainLyrics: text } : null;
  }));
  const hit = answers.find((a) => a.value)?.value;
  if (!hit && answers.length && answers.every((a) => a.status === 'rejected')) throw answers[0].reason;
  return hit || null;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: cors });
}

export async function onRequestGet({ request, env = {}, waitUntil }) {
  const url = new URL(request.url);
  const get = (k, max) => (url.searchParams.get(k) || '').trim().slice(0, max);
  const title = get('title', 200);
  const artist = get('artist', 200);
  if (!title || !artist) return json({ error: 'title and artist are required' }, 400);
  let alt = [];
  try { alt = JSON.parse(get('alt', 600) || '[]'); } catch {}
  const raw = get('raw', 300);
  const uploader = get('by', 200);
  const guesses = songGuesses({
    title,
    artist,
    ...(raw ? { uploadTitle: raw, uploader } : {}),
    lookupCandidates: (Array.isArray(alt) ? alt : []).filter(Array.isArray).slice(0, 3).map(([t, a]) => ({ title: String(t || ''), artist: String(a || '') }))
  });
  const duration = Number(get('duration', 6)) || 0;

  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const fresh = url.searchParams.get('fresh') === '1';
  url.searchParams.delete('fresh');
  const cached = cache && !fresh ? await cache.match(url.toString()).catch(() => null) : null;
  if (cached) return cached;

  // Licensed source first. Never cached: its terms don't allow keeping copies.
  const failed = [];
  let licensed = null;
  if (env.MUSIXMATCH_API_KEY) {
    licensed = await fromMusixmatch(guesses, duration, env.MUSIXMATCH_API_KEY, request.cf?.country || request.headers.get('CF-IPCountry') || '')
      .catch(() => { failed.push('musixmatch'); return null; });
    if (licensed?.syncedLyrics) return json(licensed);
  }

  const attempt = (name, job) => job.catch(() => { failed.push(name); return null; });
  const jobs = [
    ...(url.searchParams.get('lrclib') === '1' ? [['lrclib', fromLrclib(guesses, duration)]] : []),
    ['netease', fromNetease(guesses, duration)],
    ['lyrics.ovh', fromLyricsOvh(guesses)]
  ].map(([name, job]) => attempt(name, job));
  // Timed lyrics from the first source in the list that has them; plain ones only when nobody does
  let hit = null;
  for (const job of jobs.slice(0, -1)) {
    const found = await job;
    if (found?.syncedLyrics) { hit = found; break; }
    hit = hit || found;
  }
  if (!hit?.syncedLyrics) {
    if (licensed) return json(licensed);
    // The Android app asks YouTube itself (yt=0)
    const video = url.searchParams.get('yt') === '0' ? null : await attempt('youtube', fromYoutube({ raw, uploader, guesses, duration }));
    if (video?.syncedLyrics || !hit) hit = video;
    hit = hit || await jobs[jobs.length - 1];
  }
  // A miss is only remembered when every source really answered
  const response = json(hit || { source: null, failed }, 200, hit ? HIT_TTL : failed.length ? 0 : MISS_TTL);
  if (cache && (hit || !failed.length)) waitUntil?.(cache.put(url.toString(), response.clone()));
  return response;
}

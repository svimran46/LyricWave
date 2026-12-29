/**
 * LyricWave Lyrics Service (Phase 3)
 * 
 * Fetches synced lyrics from LRCLIB API (lrclib.net), then from the backups behind /api/lyrics,
 * parses LRC timestamp formats, handles caching,
 * provides fallbacks for plain/instrumental tracks,
 * and manages user offset calibration.
 */

import { openAppDB, LYRICS_STORE } from './db.js';
import { CONFIG } from './config.js';
import { songGuesses, songFit, isSpeedEdit, plainTitle } from './song-match.js';
import { fromYoutube, phoneTransport } from './youtube-lyrics.js';

const LRCLIB_GET_URL = 'https://lrclib.net/api/get';
const LRCLIB_SEARCH_URL = 'https://lrclib.net/api/search';
const LRCLIB_HEADERS = {
  'Lrclib-Client': 'LyricWave/2.0.0 (https://github.com/svimran46/LyricWave)'
};
const STORAGE_OFFSET_KEY = 'lyricwave_manual_offset_ms';
const STORAGE_CACHE_PREFIX = 'lyricwave_lrc_';

// 30 days expiry in milliseconds (30 * 24 * 60 * 60 * 1000)
const IDB_CACHE_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;
const STORE_NAME = LYRICS_STORE;

/**
 * Open LyricWaveDB (shared with the Library, see db.js)
 */
function openLyricsDB() {
  return openAppDB();
}

/**
 * Normalize artist and title into a robust cache key
 */
export function normalizeLyricCacheKey(artist, title) {
  const normArtist = String(artist || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  const normTitle = cleanTrackTitle(String(title || ''))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return `${normArtist}__${normTitle}`.trim();
}

/**
 * Retrieve cached lyrics from IndexedDB (with 30-day expiry check)
 */
async function getIdbCachedLyrics(key, { expired = false } = {}) {
  const db = await openLyricsDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const entry = req.result;
        if (entry && entry.data && entry.data.status !== 'not_found' && entry.cachedAt && (expired || Date.now() - entry.cachedAt < IDB_CACHE_EXPIRY_MS)) {
          resolve(entry.data);
        } else {
          // Expired, missing, or negative not_found entry
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Save lyrics to IndexedDB with timestamp
 */
async function setIdbCachedLyrics(key, data) {
  const db = await openLyricsDB();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put({
      key,
      data,
      cachedAt: Date.now()
    });
  } catch {
    // Fail silently on private browsing / storage quota restrictions
  }
}

// In-memory runtime cache for rapid track switching
const memoryCache = new Map();

/**
 * Clean track title by removing common suffixes that hurt API match rates
 */
export function cleanTrackTitle(title) {
  if (!title) return '';
  return title
    .replace(/^["'“‘]+|["'”’]+$/g, '')
    .replace(/\s*-\s*.*?(remaster(?:ed)?|deluxe|bonus|radio edit|live|mono|stereo|anniversary|edit|version|session(?:s)?|audio|video|visualizer|mix).*$/i, '')
    .replace(/\s*-\s*\d{4}\s+remaster.*$/i, '')
    .replace(/\s*\(feat\..*?\)/i, '')
    .replace(/\s*\(with.*?\)/i, '')
    .replace(/\s*\[feat\..*?\]/i, '')
    .replace(/\s*\[with.*?\]/i, '')
    .replace(/\s*(?:feat\.|ft\.|featuring)\s+.*$/i, '')
    .replace(/\s*\(.*?(remaster(?:ed)?|deluxe|bonus|anniversary|session(?:s)?|live|edit|acoustic|official|audio|video|visualizer|lyrics?).*?\)/i, '')
    .replace(/\s*\[.*?(remaster(?:ed)?|deluxe|bonus|anniversary|session(?:s)?|live|edit|acoustic|official|audio|video|visualizer|lyrics?).*?\]/i, '')
    .replace(/\s*-\s*(?:single|ep|single version).*$/i, '')
    .trim();
}

/**
 * Loose-but-safe artist comparison for LRCLIB search candidates.
 * Empty names never match, and containment only counts on word boundaries for
 * names of 3+ characters (so "" or "Ed" can't match every artist).
 */
export function artistsMatch(wanted, candidate) {
  const norm = (v) => String(v || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const a = norm(wanted);
  const b = norm(candidate);
  if (!a || !b) return false;
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.length < 3) return false;
  return ` ${longer} `.includes(` ${shorter} `);
}

/**
 * Title comparison for search candidates: equal after cleanup, or one contains the other
 * on word boundaries (min 4 chars) — "Get Lucky" vs "Get Lucky (Radio Edit)".
 */
export function titlesMatch(wanted, candidate) {
  const norm = (v) => cleanTrackTitle(String(v || '')).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const a = norm(wanted);
  const b = norm(candidate);
  if (!a || !b) return false;
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.length < 4) return false;
  return ` ${longer} `.includes(` ${shorter} `);
}

const WORD_TAG_RE = /<\d{1,2}:\d{2}(?:\.\d{1,3})?>/g;

/** [{ text, startMs }] from "<00:12.00>Hello <00:12.80>world"; [] when the line has no word tags. */
function parseWordTags(body, offsetMs) {
  const out = [];
  for (const m of body.matchAll(/<(\d{1,2}):(\d{2}(?:\.\d{1,3})?)>([^<]*)/g)) {
    const text = m[3].trim();
    if (!text) continue;
    const startMs = Math.max(0, Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000) + offsetMs);
    for (const word of text.split(/\s+/)) out.push({ text: word, startMs });
  }
  return out;
}

/**
 * Parse raw LRC string into a sorted array of timed lyric objects
 * Returns: Array<{ timeMs: number, text: string }>
 */
export function parseLRC(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];

  const lines = lrcText.split('\n');
  const parsed = [];
  const timestampRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  let fileOffsetMs = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Check for [offset: +/- ms] metadata tag
    const offsetMatch = trimmed.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
    if (offsetMatch) {
      fileOffsetMs = parseInt(offsetMatch[1], 10) || 0;
      continue;
    }

    // Skip metadata tags (e.g. [ar:Artist], [ti:Title], [length:...])
    if (/^\[(ar|ti|al|by|length|re|ve):/i.test(trimmed)) {
      continue;
    }

    // Collect all timestamps in the line
    const timestamps = [];
    let match;
    while ((match = timestampRegex.exec(trimmed)) !== null) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      let ms = 0;

      if (match[3]) {
        // Handle 1, 2, or 3 digit fractions of seconds
        const fraction = match[3];
        if (fraction.length === 1) ms = parseInt(fraction, 10) * 100;
        else if (fraction.length === 2) ms = parseInt(fraction, 10) * 10;
        else ms = parseInt(fraction.slice(0, 3), 10);
      }

      timestamps.push(minutes * 60 * 1000 + seconds * 1000 + ms);
    }

    // Extract text portion after stripping all timestamp tags
    const body = trimmed.replace(timestampRegex, '');
    // Enhanced LRC puts <mm:ss.xx> before each word: use those times for word-by-word lyrics
    const words = parseWordTags(body, fileOffsetMs);
    const text = body.replace(WORD_TAG_RE, '').replace(/\s+/g, ' ').trim();

    // Map each timestamp to this text, adjusting for file [offset: ms]
    for (const timeMs of timestamps) {
      const adjustedTimeMs = Math.max(0, timeMs + fileOffsetMs);
      // Word times only fit the first of several repeats of a line
      parsed.push(words.length && timestamps.length === 1 ? { timeMs: adjustedTimeMs, text, words } : { timeMs: adjustedTimeMs, text });
    }
  }

  // Sort chronologically
  parsed.sort((a, b) => a.timeMs - b.timeMs);

  return parsed;
}

/**
 * Rights for lyrics that come from LRCLIB. Its database is openly shared, but the lyrics stay
 * their songwriters' copyright, so they are shown with this credit and cards keep the short quote.
 */
export const LRCLIB_RIGHTS = Object.freeze({
  source: 'lrclib',
  rights: 'community',
  license: 'unverified',
  licenseUrl: '',
  label: 'Community lyrics',
  allowsFull: false,
  credit: 'Lyrics from LRCLIB community; rights stay with the songwriters'
});

/** Copy of an LRCLIB result with LRCLIB_RIGHTS attached when it has lyrics. */
export function withLrclibRights(result) {
  if (!result || result.rights || (result.status !== 'synced' && result.status !== 'plain')) return result;
  return { ...result, rights: LRCLIB_RIGHTS };
}

let userLyricsProvider = null;

/**
 * Lyrics people added themselves (user-lyrics.js) take priority over LRCLIB. The provider gets
 * the track and resolves lyricsData or null; app.js registers UserLyricsStore.lyricsFor.
 */
export function setUserLyricsProvider(provider) {
  userLyricsProvider = typeof provider === 'function' ? provider : null;
}

/**
 * Lyrics for a track: the user's own lyrics when they saved some, else LRCLIB (with its rights).
 */
export async function fetchLyrics(track) {
  if (userLyricsProvider && track && track.title) {
    try {
      const own = await userLyricsProvider(track);
      if (own) return own;
    } catch (err) {
      console.warn('User lyrics lookup failed:', err);
    }
  }
  return fitToEditSpeed(withLrclibRights(await fetchLrclibLyrics(track)), track);
}

/**
 * "Slowed" and "sped up" uploads run longer or shorter than the song the lyrics were timed to.
 * When both lengths are known, stretch the times to match (returns a copy; the cache keeps the original).
 */
export function fitToEditSpeed(lyrics, track) {
  const real = Number(track?.durationMs) / 1000 || Number(track?.duration) || 0;
  const timed = Number(lyrics?.durationSec) || 0;
  if (lyrics?.status !== 'synced' || !real || !timed || track.durationEstimated || !isSpeedEdit(track.title)) return lyrics;
  const ratio = real / timed;
  if (Math.abs(ratio - 1) < 0.03 || ratio < 0.7 || ratio > 1.4) return lyrics;
  const scale = (ms) => (typeof ms === 'number' ? Math.round(ms * ratio) : ms);
  return {
    ...lyrics,
    durationSec: real,
    syncedLines: lyrics.syncedLines.map((l) => ({
      ...l,
      timeMs: scale(l.timeMs),
      ...(Array.isArray(l.words) ? { words: l.words.map((w) => ({ ...w, startMs: scale(w.startMs) })) } : {})
    }))
  };
}

const BACKUP_NAMES = { netease: 'NetEase Cloud Music', 'lyrics.ovh': 'Lyrics.ovh', 'youtube-music': 'YouTube Music', 'youtube-video': 'the YouTube video’s description' };

/** Musixmatch asks for its copyright text, a link to the song and a view counter with every lyric. */
function musixmatchRights(row) {
  const https = (v) => (/^https:\/\/([a-z0-9-]+\.)*musixmatch\.com\//i.test(String(v || '')) ? String(v) : '');
  return {
    ...LRCLIB_RIGHTS,
    source: 'musixmatch',
    rights: 'licensed',
    label: 'Lyrics from Musixmatch',
    credit: String(row.copyright || '').replace(/\s*\n\s*/g, ' · ').trim() || 'Lyrics powered by Musixmatch',
    link: https(row.link) || 'https://www.musixmatch.com/',
    trackingUrl: https(row.trackingUrl)
  };
}

function backupRights(row) {
  if (row.backup === 'musixmatch') return musixmatchRights(row);
  const source = row.backup;
  const name = BACKUP_NAMES[source] || source;
  return { ...LRCLIB_RIGHTS, source, label: `Lyrics from ${name}`, credit: `Lyrics from ${name}; rights stay with the songwriters` };
}

/** Lyrics from the other sources, through our own endpoint (they don't answer browsers directly). */
async function fetchBackupLyrics(track, durationSec) {
  const params = new URLSearchParams({ title: String(track.title).slice(0, 200), artist: String(track.artists || track.artist || '').slice(0, 200) });
  if (durationSec) params.set('duration', String(durationSec));
  const alt = (Array.isArray(track.lookupCandidates) ? track.lookupCandidates : []).slice(0, 3).map((c) => [c?.title || '', c?.artist || '']);
  if (alt.length) params.set('alt', JSON.stringify(alt).slice(0, 600));
  if (track.uploadTitle) {
    params.set('raw', String(track.uploadTitle).slice(0, 300));
    params.set('by', String(track.uploader || '').slice(0, 200));
  }
  if (track.force) params.set('fresh', '1');
  const send = phoneTransport();
  if (send) params.set('yt', '0');
  let d = null;
  try {
    const res = await fetch(`${CONFIG.API_BASE_URL || ''}/api/lyrics?${params}`, { signal: timeoutSignal(track.force ? 25000 : 18000) });
    if (res.ok) d = await res.json();
  } catch {}
  if (send && !d?.syncedLyrics) {
    const video = await fromYoutube({ raw: track.uploadTitle || '', uploader: track.uploader || '', guesses: songGuesses(track), duration: durationSec }, send).catch(() => null);
    if (video?.syncedLyrics || (video && !d?.plainLyrics)) d = video;
  }
  if (!d || (!d.syncedLyrics && !d.plainLyrics)) return null;
  return { ...d, backup: d.source };
}

function timeoutSignal(ms) {
  if (typeof AbortController === 'undefined') return undefined;
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

/**
 * The best lyrics any source has for the track. Order of preference: synced from LRCLIB, synced
 * from a backup, plain from LRCLIB, plain from a backup, "instrumental".
 * @returns {Promise<{row:Object|null, failure?:Object}>}
 */
async function searchLyricSources(track, primaryArtist) {
  const durationSec = track.durationEstimated ? 0 : Math.round((track.durationMs || 0) / 1000 || Number(track.duration) || 0);
  const speedEdit = isSpeedEdit(track.title);
  let answered = 0;
  let limited = false;
  const ask = async (url, params) => {
    try {
      const get = () => fetch(params ? `${url}?${new URLSearchParams(params)}` : url, { headers: LRCLIB_HEADERS, signal: timeoutSignal(9000) });
      let res = await get();
      if (res.status === 429) { await new Promise((r) => setTimeout(r, 1500)); res = await get(); }
      if (res.status === 429) limited = true;
      else if (res.status < 500) answered++;
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  };
  const quality = (r) => (r?.syncedLyrics ? 3 : r?.plainLyrics ? 2 : r?.instrumental ? 1 : 0);
  let best = null;
  const consider = (row) => { if (quality(row) > quality(best)) best = row; };

  const guesses = songGuesses(track);
  if (!guesses.length) guesses.push({ title: track.title, artist: primaryArtist });

  let backup = null;
  const startBackup = () => { backup = backup || fetchBackupLyrics(track, speedEdit ? 0 : durationSec).catch(() => null); };

  // Direct lookups: by id, by the exact name, and by the cleaned name
  const direct = (async () => {
    const id = track.lrclibId || (typeof track.id === 'string' && track.id.startsWith('lrclib_') ? track.id.slice(7) : null);
    if (id) {
      consider(await ask(`${LRCLIB_GET_URL}/${id}`));
      if (quality(best) === 3) return;
    }
    const exact = { track_name: track.title, artist_name: primaryArtist };
    if (durationSec) exact.duration = String(durationSec);
    const jobs = [ask(LRCLIB_GET_URL, exact)];
    const g = guesses[0];
    if (g.title !== track.title || g.artist !== primaryArtist) jobs.push(ask(LRCLIB_GET_URL, { track_name: g.title, artist_name: g.artist }));
    (await Promise.all(jobs)).forEach(consider);
  })();
  // A slow LRCLIB must not hold everything up
  await Promise.race([direct, new Promise((r) => setTimeout(r, 2500))]);

  if (quality(best) < 3) {
    startBackup();
    const pick = (rows, fit) => {
      const scored = (Array.isArray(rows) ? rows : []).map((r) => ({ r, fit: fit(r), off: durationSec && !speedEdit ? Math.abs((Number(r.duration) || 0) - durationSec) : 0 }))
        .filter((x) => x.fit >= 0 && quality(x.r) > 0);
      scored.sort((x, y) => quality(y.r) - quality(x.r) || x.fit - y.fit || (x.off > 3) - (y.off > 3) || x.off - y.off);
      return scored[0]?.r || null;
    };
    // A video's names are looser evidence, so its length has to be close as well
    const nearLength = (r) => !track.uploadTitle || speedEdit || !durationSec || Math.abs((Number(r.duration) || 0) - durationSec) <= 45;
    const asSong = (r) => ({ title: r.trackName || r.name, artist: r.artistName });
    const search = (async () => {
      // Names the recognizer gave besides the main one are exact spellings: look them up directly
      const known = (Array.isArray(track.lookupCandidates) ? track.lookupCandidates : [])
        .filter((c) => c?.title && c.artist && !(titlesMatch(c.title, guesses[0].title) && artistsMatch(c.artist, guesses[0].artist))).slice(0, 2);
      (await Promise.all(known.map((c) => ask(LRCLIB_GET_URL, { track_name: plainTitle(c.title), artist_name: c.artist })))).forEach(consider);
      for (let i = 0; i < guesses.length && quality(best) < 3; i += 3) {
        const found = await Promise.all(guesses.slice(i, i + 3).map(async (g) =>
          pick(await ask(LRCLIB_SEARCH_URL, { q: `${g.artist} ${g.title}`.trim() }), (r) => (nearLength(r) ? songFit(g, asSong(r)) : -1))));
        found.forEach(consider);
      }
      // The artist may be written differently there (another script, "Weeknd, The"): then the
      // title has to be the same and the length has to agree within 3 seconds.
      if (quality(best) < 3 && durationSec && !speedEdit) {
        // For a video only the likeliest name, or the one in its own script, is safe without an artist
        const sure = track.uploadTitle ? guesses.filter((g, i) => !i || /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(g.title)) : guesses;
        const titles = [...new Set(sure.map((g) => g.title))].slice(0, 3);
        const found = await Promise.all(titles.map(async (t) =>
          pick(await ask(LRCLIB_SEARCH_URL, { track_name: t }), (r) =>
            (titlesMatch(t, r.trackName) && Math.abs((Number(r.duration) || 0) - durationSec) <= (track.force ? 8 : 3) ? 0 : -1))));
        found.forEach(consider);
      }
    })();
    const all = Promise.all([direct, search]);
    const synced = await Promise.race([
      all.then(() => quality(best) === 3),
      // LRCLIB still searching after the backup found synced lyrics: give it 2 more seconds
      backup.then(async (b) => {
        if (!b?.syncedLyrics) { await all; return quality(best) === 3; }
        await Promise.race([all, new Promise((r) => setTimeout(r, 2000))]);
        return quality(best) === 3;
      })
    ]);
    if (!synced) consider(await backup);
  }

  if (best) return { row: best };
  const fail = (status, message) => ({ row: null, failure: { status, type: 'none', message, syncedLines: [], plainLyrics: '' } });
  if (limited) return fail('quota', 'The lyrics service is busy. Please wait a moment and try again.');
  if (!answered) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    return fail('error', offline
      ? 'You are currently offline. Connect to the internet to load new lyrics.'
      : 'Could not reach the lyrics service. Check your connection and try again.');
  }
  return { row: null };
}

/**
 * Fetch lyrics from LRCLIB with multi-tier fallback (Exact GET -> Cleaned GET -> Search API)
 */
export async function fetchLrclibLyrics(track) {
  if (!track || !track.title) {
    return { status: 'none', message: 'No track provided' };
  }

  const rawArtistStr = String(track.artists || track.artist || '').trim();
  const primaryArtist = rawArtistStr.split(/,|\bfeat\b\.?|\bft\b\.?|\bwith\b/i)[0].trim() || rawArtistStr;
  const idbKey = normalizeLyricCacheKey(primaryArtist, track.title);
  const cacheKey = `${track.id || track.title}__${track.artists || track.artist}`.toLowerCase();

  // 0. Fast-path: pre-attached lyrics on track object (e.g. from rich search results)
  if (track.syncedLyrics || track.plainLyrics) {
    const lines = track.syncedLyrics ? parseLRC(track.syncedLyrics) : [];
    const directResult = {
      status: lines.length > 0 ? 'synced' : (track.plainLyrics ? 'plain' : 'none'),
      type: lines.length > 0 ? 'synced' : (track.plainLyrics ? 'plain' : 'none'),
      syncedLines: lines,
      plainLyrics: track.plainLyrics || '',
      lrclibId: track.lrclibId || (typeof track.id === 'string' && track.id.startsWith('lrclib_') ? track.id.replace('lrclib_', '') : null)
    };
    memoryCache.set(cacheKey, directResult);
    memoryCache.set(idbKey, directResult);
    return directResult;
  }

  // 1. Check in-memory cache (ignore stale negative not_found entries)
  if (track.force) {
    memoryCache.delete(cacheKey);
    memoryCache.delete(idbKey);
  }
  if (memoryCache.has(cacheKey)) {
    const mem = memoryCache.get(cacheKey);
    if (mem && mem.status !== 'not_found') return mem;
    memoryCache.delete(cacheKey);
  }
  if (memoryCache.has(idbKey)) {
    const mem = memoryCache.get(idbKey);
    if (mem && mem.status !== 'not_found') return mem;
    memoryCache.delete(idbKey);
  }

  // 2. Check IndexedDB 30-day cache
  try {
    const idbCached = track.force ? null : await getIdbCachedLyrics(idbKey);
    if (idbCached && idbCached.status !== 'not_found' && (idbCached.status !== 'instrumental' || idbCached.confirmed)) {
      memoryCache.set(cacheKey, idbCached);
      memoryCache.set(idbKey, idbCached);
      return idbCached;
    }
  } catch (err) {
    console.warn('IndexedDB read error:', err);
  }

  // 3. Check localStorage cache fallback
  if (typeof localStorage !== 'undefined' && !track.force) {
    try {
      const cachedItem = localStorage.getItem(`${STORAGE_CACHE_PREFIX}${cacheKey}`);
      if (cachedItem) {
        const data = JSON.parse(cachedItem);
        if (data && data.status !== 'not_found' && (data.status !== 'instrumental' || data.confirmed)) {
          memoryCache.set(cacheKey, data);
          memoryCache.set(idbKey, data);
          return data;
        } else {
          localStorage.removeItem(`${STORAGE_CACHE_PREFIX}${cacheKey}`);
        }
      }
    } catch (err) {
      console.warn('LocalStorage read error:', err);
    }
  }

  // 4. Ask LRCLIB, and the backup sources when it has nothing in time
  const found = await searchLyricSources(track, primaryArtist);
  if (found.failure || !found.row) {
    // Older than 30 days is only a reason to look for a newer copy, not to lose the lyrics offline
    const old = await getIdbCachedLyrics(idbKey, { expired: true }).catch(() => null);
    if (old) return old;
  }
  if (found.failure) return found.failure;
  const lyricResult = found.row;

  // 4. Process and format final lyrics result
  let processed;

  if (!lyricResult) {
    processed = {
      status: 'not_found',
      type: 'none',
      message: 'No lyrics found for this song.',
      syncedLines: [],
      plainLyrics: ''
    };
  } else if (lyricResult.instrumental && !lyricResult.syncedLyrics && !lyricResult.plainLyrics) {
    processed = {
      status: 'instrumental',
      confirmed: true, // no other source had words for it either
      type: 'instrumental',
      message: '🎷 Instrumental track — no lyrics available.',
      syncedLines: [],
      plainLyrics: ''
    };
  } else if (lyricResult.syncedLyrics) {
    const lines = parseLRC(lyricResult.syncedLyrics);
    processed = {
      status: 'synced',
      type: 'synced',
      syncedLines: lines,
      plainLyrics: lyricResult.plainLyrics || '',
      lrclibId: lyricResult.backup ? null : lyricResult.id,
      ...(lyricResult.backup ? { rights: backupRights(lyricResult) } : {}),
      durationSec: Number(lyricResult.duration) || 0
    };
  } else if (lyricResult.plainLyrics) {
    processed = {
      status: 'plain',
      type: 'plain',
      syncedLines: [],
      plainLyrics: lyricResult.plainLyrics,
      message: 'Plain lyrics available (unsynced).',
      lrclibId: lyricResult.backup ? null : lyricResult.id,
      ...(lyricResult.backup ? { rights: backupRights(lyricResult) } : {}),
      durationSec: Number(lyricResult.duration) || 0
    };
  } else {
    processed = {
      status: 'not_found',
      type: 'none',
      message: 'No lyrics found for this song.',
      syncedLines: [],
      plainLyrics: ''
    };
  }

  // 5. Store valid lyrics in memory, IndexedDB (30-day), and persistent localStorage cache (NEVER cache not_found)
  if (processed.status === 'synced' || processed.status === 'plain' || processed.status === 'instrumental') {
    memoryCache.set(cacheKey, processed);
    memoryCache.set(idbKey, processed);
    if (lyricResult?.noStore) return processed; // this source doesn't allow saved copies
    setIdbCachedLyrics(idbKey, processed).catch(() => {});
    try {
      localStorage.setItem(`${STORAGE_CACHE_PREFIX}${cacheKey}`, JSON.stringify(processed));
    } catch (err) {
      pruneOldCache();
    }
  }

  return processed;
}

/**
 * Prune old lyric cache items if storage is full
 */
function pruneOldCache() {
  try {
    const keys = Object.keys(localStorage).filter(k => k.startsWith(STORAGE_CACHE_PREFIX));
    for (let i = 0; i < Math.min(keys.length, 20); i++) {
      localStorage.removeItem(keys[i]);
    }
  } catch {
    // Ignore prune errors
  }
}

/**
 * Find index of active line for current playback position
 */
export function findActiveLineIndex(syncedLines, positionMs) {
  if (!syncedLines || syncedLines.length === 0) return -1;
  if (positionMs < syncedLines[0].timeMs) return -1; // Before first line

  // Binary search or linear scan for current line
  let activeIndex = 0;
  for (let i = 0; i < syncedLines.length; i++) {
    if (syncedLines[i].timeMs <= positionMs) {
      activeIndex = i;
    } else {
      break;
    }
  }
  return activeIndex;
}

/**
 * Manual Offset Management (-5000ms to +5000ms)
 * Supports global default and per-source offset retention (e.g. mic, lastfm, search, spotify).
 */
export function getStoredOffsetMs(source = null) {
  if (typeof localStorage === 'undefined') return 0;
  
  if (source) {
    const sourceKey = `${STORAGE_OFFSET_KEY}_${source.toLowerCase()}`;
    const sourceVal = localStorage.getItem(sourceKey);
    if (sourceVal !== null) {
      const num = parseInt(sourceVal, 10);
      return isNaN(num) ? 0 : Math.max(-5000, Math.min(5000, num));
    }
  }

  const val = localStorage.getItem(STORAGE_OFFSET_KEY);
  if (!val) return 0;
  const num = parseInt(val, 10);
  return isNaN(num) ? 0 : Math.max(-5000, Math.min(5000, num));
}

export function setStoredOffsetMs(offsetMs, source = null) {
  const clamped = Math.max(-5000, Math.min(5000, Math.round(offsetMs)));
  if (typeof localStorage !== 'undefined') {
    if (source) {
      localStorage.setItem(`${STORAGE_OFFSET_KEY}_${source.toLowerCase()}`, clamped.toString());
    }
    // Also keep global key synchronized as baseline
    localStorage.setItem(STORAGE_OFFSET_KEY, clamped.toString());
  }
  return clamped;
}

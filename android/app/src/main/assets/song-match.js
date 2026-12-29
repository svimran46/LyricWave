/**
 * LyricWave song matching: compares songs whose names are written differently by each service
 * ("Perfect" / "Ed Sheeran - Perfect", "X feat. Y" / "X (feat. Y)"), and ranks search results.
 * Pure functions, no DOM and no network.
 */

const fold = (v) => String(v || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const words = (v) => fold(v).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

/** Uploader noise that isn't part of an artist's name ("Adele - Topic", "AdeleVEVO"). */
export function cleanArtist(artist) {
  const a = String(artist || '').trim();
  return a.replace(/\s*[-•|]\s*(?:topic|lossless|official)$/i, '').replace(/\s*vevo$/i, '').trim() || a;
}

/** "Ed Sheeran - Perfect" by Ed Sheeran -> "Perfect" */
export function withoutArtistPrefix(title, artist) {
  const t = String(title || '').trim();
  for (const name of [artist, ...splitArtists(artist)]) {
    const n = String(name || '').trim();
    if (n && t.length > n.length + 3 && fold(t).startsWith(`${fold(n)} - `)) return t.slice(n.length + 3).trim();
  }
  return t;
}

/** Song title without the artist prefix, "feat." credits, or bracketed extras. */
export function coreTitle(title, artist = '') {
  const t = withoutArtistPrefix(title, artist);
  const stripped = t
    .replace(/\s*[([][^)\]]*[)\]]/g, ' ')
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s.*$/i, '')
    .replace(/\s+-\s+.*\b(?:remaster(?:ed)?|single|version|edit|from)\b.*$/i, '');
  return words(stripped) || words(t);
}

/** "A, B & C feat. D" -> ["A", "B", "C", "D"] */
export function splitArtists(artist) {
  return cleanArtist(artist).split(/\s*(?:,|&|;|\/|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bx\b)\s*/i).map((a) => a.trim()).filter(Boolean);
}

/** True when the two credits share at least one whole artist name. */
export function sameArtist(a, b) {
  const wa = words(cleanArtist(a));
  const wb = words(cleanArtist(b));
  if (!wa || !wb) return false;
  if (wa === wb) return true;
  const setB = new Set(splitArtists(b).map(words));
  return splitArtists(a).map(words).some((n) => n && setB.has(n));
}

export function sameSong(a, b) {
  return coreTitle(a.title, a.artist) === coreTitle(b.title, b.artist) && sameArtist(a.artist, b.artist);
}

// Versions people rarely want unless they typed the word themselves.
const VARIANT_RE = /\b(karaoke|instrumental|tribute|cover(?:ed)?|remix|mashup|slowed|reverb|sped up|nightcore|8d|lofi|lo fi|acoustic|live|kidz bop|kids|piano version|made famous|originally performed|in the style of|lullaby|ringtone|workout)\b/g;

/** How many "version" words the song has that the query didn't ask for. */
export function variantPenalty(song, query) {
  const q = words(query);
  const found = words(`${song.title} ${song.artist} ${song.album || ''}`).match(VARIANT_RE) || [];
  return new Set(found.filter((w) => !q.includes(w))).size;
}

/**
 * Relevance of a song for a query. `storeRank` is its place in the store's own results (0 = first),
 * which reflects popularity; -1 when the store didn't list it. `artistHits` is how many of the store's
 * rows are by the same artist: the original artist usually fills the list, cover acts appear once.
 */
export function scoreSong(song, query, storeRank = -1, artistHits = 0) {
  const q = words(query);
  const title = coreTitle(song.title, song.artist);
  const artist = words(song.artist);
  const hay = new Set(`${title} ${artist}`.split(' '));
  const qWords = q.split(' ').filter(Boolean);
  let score = qWords.length ? (qWords.filter((w) => hay.has(w)).length / qWords.length) * 40 : 0;
  if (title && q === title) score += 30;
  else if (title && (` ${q} `).includes(` ${title} `)) score += 25;
  else if (title.startsWith(q)) score += 12;
  if (storeRank >= 0) score += Math.max(6, 34 - storeRank * 2);
  score += Math.min(24, Math.max(0, artistHits - 1) * 6);
  if (song.syncedLyrics) score += 8;
  else if (song.plainLyrics) score += 3;
  return score - variantPenalty(song, query) * 22;
}

// ---------------------------------------------------------------------
// Finding lyrics for badly written names (YouTube uploads, slowed edits, swapped fields)
// ---------------------------------------------------------------------

const SPEED_EDIT_RE = /\b(?:slowed|sped[\s-]*up|speed[\s-]*up|nightcore|daycore|reverb)\b/i;
const NOISE_WORDS = 'slowed|reverb|sped[\\s-]*up|speed[\\s-]*up|nightcore|daycore|lo-?\\s?fi|8d|bass boosted|official|lyrics?|lyrical|audio|video|visuali[sz]er|mv|hd|hq|4k|full song|remaster(?:ed)?|deluxe|bonus|live|acoustic|version|edit|remix|flip|mix|feat\\.?|ft\\.?|featuring|with|from';
const NOISE_BRACKET_RE = new RegExp(`\\s*[(\\[【][^)\\]】]*\\b(?:${NOISE_WORDS})(?![\\p{L}\\p{N}])[^)\\]】]*[)\\]】]`, 'giu');
const NOISE_TAIL_RE = new RegExp(`\\s+[-–—]\\s+(?:\\S+\\s+){0,3}?(?:${NOISE_WORDS})(?![\\p{L}\\p{N}])(?:(?!\\s[-–—]\\s).)*$`, 'iu');
const PLAIN_TAIL_RE = /\s+(?:slowed(?:\s*(?:\+|and|&|x|n)?\s*reverb(?:ed)?)?|sped[\s-]*up|nightcore|lyrics?(?:\s+video)?|official\s+(?:music\s+)?(?:video|audio))$/i;

/** True for "slowed", "sped up", "nightcore" edits: the song doesn't run at its normal speed. */
export function isSpeedEdit(title) {
  return SPEED_EDIT_RE.test(String(title || ''));
}

/** "Yellow (Official Video) | 4K" -> "Yellow". Never returns an empty title. */
export function plainTitle(title) {
  const raw = String(title || '').trim();
  let t = raw.replace(NOISE_BRACKET_RE, ' ').replace(/\s+[|•].*$/, '').replace(/\s+(?:feat\.?|ft\.?|featuring)\s.*$/i, '');
  t = t.replace(NOISE_TAIL_RE, '').replace(PLAIN_TAIL_RE, '').replace(/\s+/g, ' ').trim();
  return t || raw;
}

/**
 * The names a song may really have, most likely first: the cleaned title, "Artist - Title" uploads
 * taken apart, each credited artist, the recognizer's other names, and title/artist swapped.
 * @returns {{title:string, artist:string}[]}
 */
export function songGuesses(track, max = 6) {
  const out = [];
  const add = (title, artist) => {
    const g = { title: plainTitle(title), artist: cleanArtist(artist) };
    if (!words(g.title)) return;
    const key = `${words(g.title)}__${words(g.artist)}`;
    if (!out.some((o) => `${words(o.title)}__${words(o.artist)}` === key)) out.push(g);
  };
  const title = String(track?.title || '');
  const artist = cleanArtist(track?.artist || track?.artists || '');
  const names = splitArtists(artist);
  const cleaned = plainTitle(title);
  const parts = cleaned.split(/\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 2) {
    if (sameArtist(parts[1], artist)) add(parts[0], parts[1]);
    else {
      add(parts[1], parts[0]);
      if (!sameArtist(parts[0], artist)) add(parts[0], parts[1]);
    }
  }
  add(cleaned, names[0] || artist);
  for (const n of names.slice(1, 3)) add(cleaned, n);
  for (const c of Array.isArray(track?.lookupCandidates) ? track.lookupCandidates.slice(0, 4) : []) {
    if (c?.title) add(c.title, splitArtists(c.artist || '')[0] || c.artist || '');
  }
  if (artist && parts.length === 1) add(names[0] || artist, cleaned);
  return out.slice(0, max);
}

const OTHER_RECORDING_RE = /\b(?:inst|instrumental|karaoke|off vocal)\b/i;

/**
 * How well a found song fits a guess: 0 exact, 1 same words with extras, -1 a different song.
 * The artist always has to agree, either in its own field or inside the title.
 */
export function songFit(guess, row) {
  const want = words(guess.title);
  const wantArtist = words(guess.artist);
  const rowTitle = String(row?.title || '');
  const rowArtist = String(row?.artist || '');
  if (!want || !wantArtist || !rowTitle) return -1;
  if (OTHER_RECORDING_RE.test(rowTitle) && !OTHER_RECORDING_RE.test(guess.title)) return -1;
  const have = words(plainTitle(withoutArtistPrefix(rowTitle, rowArtist)));
  if (have === `${wantArtist} ${want}` || have === `${want} ${wantArtist}`) return 0;
  const artistField = ` ${words(rowArtist)} `;
  const [short, long] = artistField.trim().length < wantArtist.length ? [artistField.trim(), ` ${wantArtist} `] : [wantArtist, artistField];
  const artistOk = artistField.trim() === wantArtist || sameArtist(guess.artist, rowArtist) || (short.length >= 3 && long.includes(` ${short} `));
  if (!artistOk) return -1;
  if (have === want || coreTitle(rowTitle, rowArtist) === coreTitle(guess.title, guess.artist)) return 0;
  const [a, b] = have.length < want.length ? [have, want] : [want, have];
  const ca = a.split(' ').length;
  return a.length >= 4 && (ca >= 2 || b.split(' ').length <= 2) && ` ${b} `.includes(` ${a} `) ? 1 : -1;
}

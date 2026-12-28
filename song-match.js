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

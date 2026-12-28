/**
 * Cloudflare Pages Function - Charts API
 * Endpoint: GET /api/charts?genre=all&country=us&limit=25
 *
 * genre=all: Apple Music's most-played songs in that country. Other genres, or when that list is
 * missing: the iTunes store's best-selling songs. Both are Apple's public feeds, no key needed.
 * Answers 502 when neither is available; it never makes a chart up.
 */

const CACHE_TTL_SECONDS = 900; // 15 minutes edge cache

function isAllowedOrigin(origin) {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    const host = url.hostname;
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === 'appassets.androidplatform.net' ||
      host === 'lyricwave.pages.dev' ||
      host.endsWith('.lyricwave.pages.dev')
    );
  } catch {
    return false;
  }
}

function getCorsHeaders(request) {
  const origin = request.headers.get('Origin');
  const allowed = isAllowedOrigin(origin) ? origin : '*';

  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}`,
    'Vary': 'Origin'
  };
}

export async function onRequestOptions({ request }) {
  return new Response(null, {
    status: 204,
    headers: getCorsHeaders(request)
  });
}

const ITUNES_GENRE_MAP = {
  'all': '',
  'pop': '/genre=14',
  'hip-hop': '/genre=18',
  'r&b': '/genre=15',
  'rock': '/genre=21',
  'latin': '/genre=12',
  'country': '/genre=6'
};

/** Countries offered in the app (Apple storefronts that publish these charts). */
const COUNTRY_RE = /^[a-z]{2}$/;

function json(body, status, corsHeaders) {
  const headers = { 'Content-Type': 'application/json', ...corsHeaders };
  if (status !== 200) headers['Cache-Control'] = 'no-store';
  return new Response(JSON.stringify(body), { status, headers });
}

/** Apple Music "most played" for one country: what people listen to, not what they buy. */
async function mostPlayed(country, limit) {
  const res = await fetch(`https://rss.marketingtools.apple.com/api/v2/${country}/music/most-played/${limit}/songs.json`, {
    headers: { Accept: 'application/json' },
    cf: { cacheTtl: CACHE_TTL_SECONDS, cacheEverything: true }
  });
  if (!res.ok) return [];
  const rows = (await res.json())?.feed?.results || [];
  return rows.map((r, i) => ({
    rank: i + 1,
    id: `chart_am_${r.id}`,
    appleId: String(r.id || i + 1),
    title: r.name || 'Unknown Track',
    artist: r.artistName || 'Unknown Artist',
    album: '',
    albumArt: String(r.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
    previewUrl: null,
    durationMs: 30000,
    genre: 'Hot',
    releaseDate: r.releaseDate || '',
    appleUrl: r.url || '',
    source: 'chart'
  }));
}

export async function onRequestGet({ request }) {
  const corsHeaders = getCorsHeaders(request);
  const url = new URL(request.url);
  const limit = Math.min(50, Math.max(5, parseInt(url.searchParams.get('limit') || '25', 10)));
  const genre = (url.searchParams.get('genre') || 'all').toLowerCase();

  const requested = (url.searchParams.get('country') || 'us').toLowerCase();
  const country = COUNTRY_RE.test(requested) ? requested : 'us';

  // All genres: Apple Music's most-played list. Only 10, 25 and 50 are published.
  if (genre === 'all') {
    try {
      const songs = await mostPlayed(country, limit <= 10 ? 10 : (limit <= 25 ? 25 : 50));
      if (songs.length > 0) {
        return json({ success: true, chart: 'Most played', provider: 'apple-music', country, updated: new Date().toISOString(), count: songs.length, songs }, 200, corsHeaders);
      }
    } catch (err) {
      console.warn('[Charts API] Apple Music chart error, trying the iTunes chart:', err);
    }
  }

  // Strategy 1: iTunes RSS Topsongs Feed with full genre support (Unauthenticated, reliable Apple AAC audio previews with CORS: *)
  try {
    const genreSegment = ITUNES_GENRE_MAP[genre] || '';
    const itunesUrl = `https://itunes.apple.com/${country}/rss/topsongs/limit=${limit}${genreSegment}/json`;
    const itunesRes = await fetch(itunesUrl, {
      headers: {
        'Accept': 'application/json'
      }
    });

    if (itunesRes.ok) {
      const itunesData = await itunesRes.json();
      const rawEntries = itunesData?.feed?.entry || [];
      if (rawEntries.length > 0) {
        const songs = rawEntries.map((entry, index) => {
          const title = entry?.['im:name']?.label || entry?.title?.label || 'Unknown Track';
          const artist = entry?.['im:artist']?.label || 'Unknown Artist';
          const album = entry?.['im:collection']?.['im:name']?.label || '';
          const images = entry?.['im:image'] || [];
          const rawArt = images.length > 0 ? images[images.length - 1]?.label || '' : '';
          const highResArt = rawArt.replace('170x170bb', '600x600bb');

          let previewUrl = null;
          let durationMs = 30000;
          const links = entry?.link || [];
          const linkList = Array.isArray(links) ? links : [links];
          for (const l of linkList) {
            const attrs = l?.attributes || {};
            if (attrs['im:assetType'] === 'preview' || attrs.rel === 'enclosure' || (attrs.type && attrs.type.includes('audio'))) {
              previewUrl = attrs.href || null;
              break;
            }
          }

          const appleId = entry?.id?.attributes?.['im:id'] || `${index + 1}`;
          const primaryGenre = entry?.category?.attributes?.label || 'Music';

          return {
            rank: index + 1,
            id: `chart_itunes_${appleId}`,
            appleId: appleId,
            title: title,
            artist: artist,
            album: album,
            albumArt: highResArt || rawArt,
            previewUrl: previewUrl,
            durationMs: durationMs,
            genre: genre === 'all' ? primaryGenre : genre.toUpperCase(),
            releaseDate: '',
            appleUrl: entry?.id?.label || '',
            source: 'chart'
          };
        });

        return new Response(JSON.stringify({
          success: true,
          chart: 'Top sellers',
          provider: 'itunes',
          country,
          updated: new Date().toISOString(),
          count: songs.length,
          songs: songs
        }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            ...corsHeaders
          }
        });
      }
    }
  } catch (itErr) {
    console.warn('[Charts API] iTunes RSS fetch error, trying Deezer fallback:', itErr);
  }

  return json({ error: 'Charts are unavailable right now' }, 502, corsHeaders);
}
